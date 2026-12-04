-- Ranking global. Pegar entero en Supabase → SQL Editor → Run. Se puede volver a ejecutar sin romper nada.

create table if not exists scores (
  player_id uuid not null,
  level text not null check (char_length(level) between 1 and 60),
  deaths int not null check (deaths between 0 and 100000),
  time real not null check (time between 0.5 and 86400), -- segundos; descarta tiempos imposibles
  updated_at timestamptz not null default now(),
  primary key (player_id, level)
);
create table if not exists players (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 16)
);

-- Solo lectura desde el cliente; para escribir hay que usar la función de abajo
alter table scores enable row level security;
alter table players enable row level security;
drop policy if exists read_scores on scores;
create policy read_scores on scores for select using (true);
drop policy if exists read_players on players;
create policy read_players on players for select using (true);

-- Recibe todo el progreso del jugador ({"Nivel": {"deaths": n, "time": s}, ...}) y guarda solo lo que mejora
-- ponytail: el cliente decide su propia puntuación, así que se puede falsear; validar repeticiones en servidor si algún día importa
create or replace function submit_scores(p_id uuid, p_name text, p_scores jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(p_scores) <> 'object' or (select count(*) from jsonb_object_keys(p_scores)) > 500 then
    raise exception 'bad scores';
  end if;
  insert into players (id, name) values (p_id, trim(p_name))
    on conflict (id) do update set name = excluded.name;
  insert into scores (player_id, level, deaths, time)
    select p_id, key, (value->>'deaths')::int, (value->>'time')::real from jsonb_each(p_scores)
    on conflict (player_id, level) do update set deaths = excluded.deaths, time = excluded.time, updated_at = now()
    where excluded.deaths < scores.deaths or (excluded.deaths = scores.deaths and excluded.time < scores.time);
end $$;
revoke all on function submit_scores from public;
grant execute on function submit_scores to anon;

-- Ranking general: más estrellas, luego más niveles, luego menos tiempo total (estrellas = mismas reglas que Game.tsx)
create or replace view ranking with (security_invoker = true) as
select p.id, p.name, count(*)::int as levels,
  sum(case when s.deaths = 0 then 3 when s.deaths <= 3 then 2 else 1 end)::int as stars,
  sum(s.deaths)::int as deaths, sum(s.time)::real as time
from scores s join players p on p.id = s.player_id
group by p.id, p.name
order by stars desc, levels desc, time asc;
