-- Ranking global + copia del progreso. Pegar entero en Supabase → SQL Editor → Run. Se puede volver a ejecutar sin romper nada.
-- Si vienes de la versión anterior (ids uuid), ejecuta antes una vez: drop table if exists scores, players cascade;

-- El móvil manda un secreto (id del dispositivo) y aquí solo se guarda su hash:
-- lo público (ranking) no revela el id del teléfono y nadie puede escribir en nombre de otro.
create table if not exists players (
  id text primary key, -- sha256 del secreto
  name text check (char_length(name) between 1 and 16) -- null = no sale en el ranking
);
create table if not exists scores (
  player_id text not null references players(id) on delete cascade,
  level text not null check (char_length(level) between 1 and 60),
  deaths int not null check (deaths between 0 and 100000),
  time real not null check (time between 0.5 and 86400), -- segundos; descarta tiempos imposibles
  updated_at timestamptz not null default now(),
  primary key (player_id, level)
);

-- Solo lectura desde el cliente; para escribir hay que usar submit_scores
alter table scores enable row level security;
alter table players enable row level security;
drop policy if exists read_scores on scores;
create policy read_scores on scores for select using (true);
drop policy if exists read_players on players;
create policy read_players on players for select using (true);

create or replace function player_hash(p_secret text) returns text language sql immutable as $$
  select encode(sha256(convert_to('pm:' || p_secret, 'UTF8')), 'hex')
$$;

-- Recibe todo el progreso ({"Nivel": {"deaths": n, "time": s}, ...}) y guarda solo lo que mejora.
-- p_name null o vacío = conserva el nombre que hubiera. Devuelve el id público del jugador.
-- ponytail: el cliente decide su propia puntuación, así que se puede falsear; validar repeticiones en servidor si algún día importa
drop function if exists submit_scores(uuid, text, jsonb);
create or replace function submit_scores(p_secret text, p_name text, p_scores jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare pid text;
begin
  if char_length(p_secret) not between 8 and 100 or jsonb_typeof(p_scores) <> 'object'
     or (select count(*) from jsonb_object_keys(p_scores)) > 500 then
    raise exception 'bad request';
  end if;
  pid := player_hash(p_secret);
  insert into players (id, name) values (pid, nullif(trim(p_name), ''))
    on conflict (id) do update set name = coalesce(excluded.name, players.name);
  insert into scores (player_id, level, deaths, time)
    select pid, key, (value->>'deaths')::int, (value->>'time')::real from jsonb_each(p_scores)
    where (value->>'time')::real between 0.5 and 86400 and (value->>'deaths')::int between 0 and 100000 -- un valor raro no tumba el resto
    on conflict (player_id, level) do update set deaths = excluded.deaths, time = excluded.time, updated_at = now()
    where excluded.deaths < scores.deaths or (excluded.deaths = scores.deaths and excluded.time < scores.time);
  return pid;
end $$;
revoke all on function submit_scores from public;
grant execute on function submit_scores to anon;

-- Devuelve el id público, el nombre y el progreso guardado del jugador (para recuperar tras reinstalar)
create or replace function get_progress(p_secret text)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', player_hash(p_secret),
    'name', (select name from players where id = player_hash(p_secret)),
    'scores', coalesce((select jsonb_object_agg(level, jsonb_build_object('deaths', deaths, 'time', time))
                        from scores where player_id = player_hash(p_secret)), '{}'::jsonb))
$$;
grant execute on function get_progress to anon;

-- Ranking general: más estrellas, luego más niveles, luego menos tiempo total (estrellas = mismas reglas que Game.tsx)
drop view if exists ranking;
create view ranking with (security_invoker = true) as
select p.id, p.name, count(*)::int as levels,
  sum(case when s.deaths = 0 then 3 when s.deaths <= 3 then 2 else 1 end)::int as stars,
  sum(s.deaths)::int as deaths, sum(s.time)::real as time
from scores s join players p on p.id = s.player_id
where p.name is not null
group by p.id, p.name
order by stars desc, levels desc, time asc;
