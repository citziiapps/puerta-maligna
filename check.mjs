// node check.mjs — comprueba física y trampas sin abrir la app.
import assert from 'node:assert';
import { LEVELS, makeState, step } from './engine.ts';
import { SOUNDS, render } from './synth.ts';

const I = (o = {}) => ({ left: false, right: false, jump: false, tilt: 0, shake: false, ...o });
const run = (s, inp, secs) => { for (let t = 0; t < secs; t += 1 / 60) step(s, inp, 1 / 60); };
const R = I({ right: true });
const lvl = (name) => LEVELS.findIndex((l) => l.name === name);

// Nivel 1: correr recto -> el suelo cae -> muere, reaparece y deja fantasma
let s = makeState(0);
run(s, R, 3);
assert.ok(s.deaths >= 1, 'el suelo que cae debería matar');
assert.ok(s.ghost.length > 0, 'debería quedar el fantasma del intento anterior');

// Salto: sube y vuelve a tocar suelo
s = makeState(0);
run(s, I(), 0.5);
const y0 = s.y;
run(s, I({ jump: true }), 0.15);
assert.ok(s.y < y0 - 20, 'el salto debería subir');
run(s, I(), 1.5);
assert.equal(s.y, y0, 'debería volver al suelo');

// Pinchos que salen
s = makeState(lvl('Puerta tímida'));
run(s, R, 2.5);
assert.ok(s.deaths >= 1, 'los pinchos deberían matar');

// Controles invertidos
s = makeState(lvl('Espejo'));
run(s, R, 1.25);
assert.ok(s.invert > 0);
let x0 = s.x;
run(s, R, 0.3);
assert.ok(s.x < x0, 'derecha debería ir a la izquierda');

// Techo aplastante: cae cuando ya estás debajo; si frenas ahí, te aplasta
s = makeState(lvl('Mira arriba'));
run(s, R, 1.4);
run(s, I(), 0.5);
assert.ok(s.deaths >= 1 || s.deadT > 0, 'el techo debería aplastar');

// Rocas: saltando por encima ya no se esquivan; frenando y esperando, sí
s = makeState(lvl('Lluvia de rocas'));
run(s, R, 0.5); run(s, I({ right: true, jump: true }), 0.8);
assert.ok(s.deaths >= 1 || s.deadT > 0, 'saltar la roca debería aplastarte');
s = makeState(lvl('Lluvia de rocas'));
for (let f = 0; f < 1200 && !s.won && s.deaths === 0; f++) {
  const near = s.hazards.some((h) => h.block && h.y < 400); // roca cayendo: espera
  step(s, I({ right: !near }), 1 / 60);
}
assert.ok(s.won && s.deaths === 0, 'frenando ante cada roca se pasa');

// Gravedad invertida: subes hasta el techo y cruzas los pinchos
s = makeState(lvl('Al revés'));
run(s, R, 1.5);
assert.equal(s.grav, -1);
assert.ok(s.y <= 121, 'debería estar pegado al techo');
assert.equal(s.notifyN, 1, 'debería salir la notificación falsa');
run(s, R, 3);
assert.ok(s.deaths >= 1, 'en el techo hay pinchos colgando: sin saltar mueres');
// Saltando (hacia abajo) al llegar a ellos, pasas
s = makeState(lvl('Al revés'));
let jumpedAt = -1;
for (let f = 0; f < 300 && !s.won && s.deaths === 0; f++) {
  if (jumpedAt < 0 && s.grav < 0 && !s.air && s.x > 360) jumpedAt = f;
  step(s, I({ right: true, jump: jumpedAt >= 0 && f - jumpedAt < 10 }), 1 / 60);
}
assert.equal(s.deaths, 0, 'saltando los pinchos del techo se pasa');

// Botones intercambiados
s = makeState(lvl('Mando loco'));
run(s, R, 0.6);
assert.ok(s.swap);

// Cinta: empuja hacia atrás
s = makeState(lvl('Cinta'));
s.x = 400; s.y = 312;
run(s, I(), 0.5);
assert.ok(s.x < 300, 'la cinta debería arrastrar hacia atrás');

// Muro: bloquea hasta agitar
s = makeState(lvl('Muro'));
run(s, R, 3);
assert.ok(s.x < 400, 'el muro debería bloquear');
run(s, I({ right: true, shake: true }), 0.1);
run(s, R, 3);
assert.ok(s.x > 450 || s.won || s.deaths > 0, 'agitar debería romper el muro');
assert.equal(s.breaks, 1, 'el muro se rompe una sola vez');

// Desconfía: el nivel gira; tras morir, el reintento es idéntico (mismos pinchos)
s = makeState(lvl('Desconfía'));
run(s, R, 2.2);
assert.equal(s.rot, 180, 'el nivel debería girar');
const fresh = JSON.stringify(makeState(lvl('Desconfía')).hazards);
s.x = 560; run(s, I(), 1); // muere en los pinchos fijos
assert.ok(s.deaths >= 1);
run(s, R, 0.5);
assert.equal(JSON.stringify(s.hazards), fresh, 'morir no debería cambiar los pinchos');

// Llegar a la puerta termina el nivel (no salta al siguiente)
s = makeState(lvl('Al revés'));
s.x = s.door.x - 60;
run(s, R, 1);
assert.ok(s.won && s.level === lvl('Al revés'), 'la puerta termina el nivel');
assert.ok(s.jumps === 0 && s.flips === 1, 'contadores de eventos');

// Animación: mira hacia donde camina y la fase avanza
s = makeState(0);
run(s, I({ left: true }), 0.3);
assert.equal(s.facing, -1);
assert.ok(s.walk > 0);

// Sonidos: cada receta da muestras audibles y sin saturar
for (const [name, r] of Object.entries(SOUNDS)) {
  const d = render(r, 44100);
  const peak = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(d.length > 1000 && peak > 0.01 && peak <= 1, `sonido ${name}`);
}

// Justicia: ningún hueco en el suelo mide más de MAX_GAP (los suelos que caen cuentan como hueco).
// Salto máximo medido: 150; un salto medio llega a ~110.
const MAX_GAP = 100;
LEVELS.forEach((L, i) => {
  const drops = new Set(L.traps.filter((t) => t.action === 'dropFloor').map((t) => t.target));
  const floors = L.solids.filter((b) => b.y === 340 && !drops.has(b.id)).sort((a, b) => a.x - b.x);
  for (let k = 1; k < floors.length; k++) {
    const gap = floors[k].x - (floors[k - 1].x + floors[k - 1].w);
    assert.ok(gap <= MAX_GAP, `nivel ${i + 1} (${L.name}): hueco de ${gap} en x=${floors[k - 1].x + floors[k - 1].w}`);
  }
});

// Cada nivel tiene una partida sin morir (búsqueda con controles aleatorios, semilla fija)
const ACTIONS = [
  { right: true }, { right: true }, { right: true, jump: true }, { right: true, jump: true },
  { jump: true }, {}, { left: true }, { left: true, jump: true },
  { right: true, shake: true }, { tilt: 1 }, { tilt: 1, jump: true },
];
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
LEVELS.forEach((L, i) => {
  if (L.name === 'Desconfía') return; // ida y vuelta: el azar no la encuentra; tiene partida guionizada abajo
  let ok = false;
  for (let n = 0; n < 20000 && !ok; n++) {
    const st = makeState(i);
    for (let t = 0; t < 14 && !st.won && st.deadT <= 0; ) {
      const a = I(ACTIONS[Math.floor(rnd() * ACTIONS.length)]);
      if (st.invert > 0) [a.left, a.right] = [a.right, a.left]; // el jugador se adapta a la inversión
      const dur = 0.05 + rnd() * 0.35;
      for (let f = 0; f < dur * 60 && !st.won && st.deadT <= 0; f++) step(st, a, 1 / 60);
      t += dur;
    }
    ok = st.won && st.deaths === 0;
  }
  assert.ok(ok, `nivel ${i + 1} (${L.name}) no se pudo superar sin morir`);
});

// Desconfía: ida (saltando los pinchos de 560), la puerta huye a x 20, y vuelta saltando
// los pinchos fijos, el suelo 'b' que cae y los pinchos que salen en 170
{
  const st = makeState(lvl('Desconfía'));
  let back = false;
  for (let f = 0; f < 1200 && st.deadT <= 0 && !st.won; f++) {
    if (st.door.x < 100) back = true;
    const x = st.x;
    step(st, back
      ? I({ left: true, jump: (x <= 605 && x > 540) || (x <= 420 && x > 330) || (x <= 240 && x > 150) })
      : I({ right: true, jump: x + 20 >= 535 && x < 595 }), 1 / 60);
  }
  assert.ok(st.won && st.deaths === 0, 'Desconfía debería poder superarse sin morir');
  // y volver andando sin saltar el suelo 'b' te mata
  const st2 = makeState(lvl('Desconfía'));
  back = false;
  for (let f = 0; f < 1200 && st2.deadT <= 0 && !st2.won; f++) {
    if (st2.door.x < 100) back = true;
    const x = st2.x;
    step(st2, back ? I({ left: true, jump: x <= 605 && x > 540 }) : I({ right: true, jump: x + 20 >= 535 && x < 595 }), 1 / 60);
  }
  assert.ok(st2.deadT > 0, 'el suelo que cae a la vuelta debería matar');
}

// Nivel 3: la inversión no se deshace sola; al morir se reinicia
{
  const st = makeState(lvl('Espejo'));
  st.x = 260; step(st, I({}), 1 / 60);
  for (let f = 0; f < 600; f++) step(st, I({}), 1 / 60);
  assert.ok(st.invert > 0, 'nivel 3: los controles siguen invertidos');
  st.y = 1000; for (let f = 0; f < 120; f++) step(st, I({}), 1 / 60); // cae, muere y reaparece
  assert.equal(st.invert, 0, 'al reaparecer vuelven a la normalidad');
}

console.log('ok');
