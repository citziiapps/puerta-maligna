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

// Rocas: cuando caen ya estás debajo. Corriendo, saltando, a pasitos o parado te aplastan; solo se salva retrocediendo
const rockRun = (name, mode) => {
  const st = makeState(lvl(name));
  for (let f = 0; f < 1500 && !st.won && st.deadT <= 0; f++) {
    const falling = st.hazards.find((h) => h.block && h.y < 400);
    const under = falling && st.x + 20 > falling.x && st.x < falling.x + falling.w;
    const inp = !falling ? I({ right: true })
      : mode === 'back' ? I({ left: under, right: false }) // dispararla y volver atrás
      : mode === 'run' ? I({ right: true })
      : mode === 'jump' ? I({ right: true, jump: true })
      : mode === 'steps' ? I({ right: f % 20 < 4 }) // pasitos
      : I(); // parado
    step(st, inp, 1 / 60);
  }
  return st;
};
for (const name of ['Mira arriba', 'Lluvia de rocas']) {
  for (const mode of ['run', 'jump', 'steps', 'stop']) assert.ok(rockRun(name, mode).deadT > 0, `${name}: ${mode} debería aplastarte`);
}
{ const st = rockRun('Lluvia de rocas', 'back'); assert.ok(st.won && st.deaths === 0, 'retrocediendo ante cada roca se pasa'); }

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
s.x = 445; run(s, I(), 1.2); // pasado el inicio (inversión y roca): gira al llegar a 450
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
  if (['Desconfía', 'Escalera', 'Ascensor'].includes(L.name)) return; // el azar no las encuentra; tienen partida guionizada abajo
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

// Desconfía: ida (controles invertidos al inicio: el jugador pulsa al revés; roca: retrocede; salta los pinchos de 560),
// la puerta huye a x 20, y vuelta saltando los pinchos fijos, el suelo 'b' que cae y los pinchos que salen en 170
const flip = (st, i) => (st.invert > 0 ? { ...i, left: i.right, right: i.left } : i); // el jugador pulsa al revés
const desconfiaIda = (st, x) => {
  const k = st.hazards.find((h) => h.block && h.y < 400), under = k && x + 20 > k.x && x < k.x + k.w;
  return k ? I({ left: under }) : I({ right: true, jump: x + 20 >= 535 && x < 595 });
};
{
  const st = makeState(lvl('Desconfía'));
  let back = false;
  for (let f = 0; f < 1200 && st.deadT <= 0 && !st.won; f++) {
    if (st.door.x < 100) back = true;
    const x = st.x;
    step(st, flip(st, back
      ? I({ left: true, jump: (x <= 605 && x > 540) || (x <= 420 && x > 330) || (x <= 240 && x > 150) })
      : desconfiaIda(st, x)), 1 / 60);
  }
  assert.ok(st.won && st.deaths === 0, 'Desconfía debería poder superarse sin morir');
  assert.ok(st.invert > 0, 'Desconfía: los controles siguen invertidos hasta el final');
  // y volver andando sin saltar el suelo 'b' te mata
  const st2 = makeState(lvl('Desconfía'));
  back = false;
  for (let f = 0; f < 1200 && st2.deadT <= 0 && !st2.won; f++) {
    if (st2.door.x < 100) back = true;
    const x = st2.x;
    step(st2, flip(st2, back ? I({ left: true, jump: x <= 605 && x > 540 }) : desconfiaIda(st2, x)), 1 / 60);
  }
  assert.ok(st2.deadT > 0, 'el suelo que cae a la vuelta debería matar');
  // al inicio, quien no se adapta a la inversión (sigue pulsando derecha para ir adelante) no puede retroceder ante la roca
  const st3 = makeState(lvl('Desconfía'));
  for (let f = 0; f < 300 && st3.deadT <= 0; f++) {
    const k = st3.hazards.find((h) => h.block && h.y < 400);
    step(st3, k ? I({ left: true }) : I({ right: st3.invert <= 0, left: st3.invert > 0 }), 1 / 60);
  }
  assert.ok(st3.deadT > 0 && st3.x < 300, 'Desconfía: retroceder sin tener en cuenta la inversión te deja bajo la roca');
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

// --- Niveles verticales: partidas guionizadas por pisos (pies = y + 28) ---
const near = (a, b) => Math.abs(a - b) < 4;
function drive(name, policy, secs = 40) {
  const st = makeState(lvl(name)), m = {};
  let inp = I();
  for (let f = 0; f < secs * 60 && st.deadT <= 0 && !st.won; f++) {
    inp = policy(st, m, st.y + 28, st.x, inp) ?? inp; // undefined = mantiene lo que pulsaba (en el aire)
    step(st, inp, 1 / 60);
  }
  return st;
}
// Sube un escalón del extremo y salta al piso de arriba en dirección contraria
const climb = (m, key, x, toRight) => {
  if (toRight ? x <= 30 : x >= 720) m[key] = 1;
  if (!m[key]) return I(toRight ? { left: true } : { right: true });
  return toRight ? I({ right: true, jump: x >= 50 }) : I({ left: true, jump: x <= 700 });
};
const escalera = (opts = {}) => (st, m, feet, x) => {
  if (st.air) return;
  if (near(feet, 230)) { // piso 4: llega al muro, retrocede, agita y salta los pinchos
    if (x + 20 >= 498) m.wall = 1;
    if (!m.wall) return I({ right: true });
    if (opts.shakeAtWall) return I({ shake: true });
    if (!st.solids.find((b) => b.id === 'w').falling) return x > 420 ? I({ left: true }) : I({ shake: true });
    return I({ right: true, jump: x + 20 >= 440 && x < 460 });
  }
  if (near(feet, 750)) return I({ right: true, jump: (!opts.noFloorJump && x + 20 >= 290 && x < 300) || x + 20 >= 630 });
  if (near(feet, 685)) return climb(m, 's0', x, false);
  if (near(feet, 620)) return I({ left: true, jump: (!opts.noT1Jump && x <= 345 && x > 330) || x <= 170 });
  if (near(feet, 555)) return climb(m, 's1', x, true);
  if (near(feet, 490)) {
    const k = st.hazards[0], wait = !opts.noWait && x > 490 && k.vy && k.y < 510; // estalactita cayendo: espera
    return I({ right: !wait, jump: x + 20 >= 630 });
  }
  if (near(feet, 425)) return climb(m, 's2', x, false);
  if (near(feet, 360)) return I({ left: true, jump: (!opts.noGapJump && x <= 482 && x > 460) || x <= 170 });
  if (near(feet, 295)) return climb(m, 's3', x, true);
};
s = drive('Escalera', escalera());
assert.ok(s.won && s.deaths === 0, 'Escalera debería poder superarse sin morir');
assert.ok(s.camY < 1, 'arriba del todo, la cámara está en lo alto del nivel');
assert.equal(s.notifyN, 1, 'Escalera: avisa de agitar el móvil junto al muro');
assert.ok(makeState(lvl('Escalera')).camY > 200, 'al empezar, la cámara mira el piso de abajo');
s = drive('Escalera', escalera({ noWait: true }));
assert.ok(s.deadT > 0 && s.y > 400 && s.y < 500, 'Escalera: sin esperar, la estalactita te pilla en el piso 2');
s = drive('Escalera', escalera({ noFloorJump: true }));
assert.ok(s.deadT > 0 && s.y > 750, 'Escalera: sin saltar, el suelo que cae te tira fuera');
s = drive('Escalera', escalera({ noT1Jump: true }));
assert.ok(s.deadT > 0 && Math.abs(s.y + 28 - 620) < 30, 'Escalera: los pinchos del piso 1 matan');
s = drive('Escalera', escalera({ shakeAtWall: true }));
assert.ok(s.deadT > 0 && s.y < 230, 'Escalera: agitar pegado al muro te deja sobre los pinchos');
s = drive('Escalera', escalera({ noGapJump: true }));
assert.ok(s.deadT > 0 && s.y > 400, 'Escalera: sin saltar el suelo que se abre, caes en los pinchos del piso 2');

// con los controles invertidos, el jugador (y el bot) pulsa al revés
const inverted = (pol) => (st, ...a) => { const i = pol(st, ...a); return i && st.invert > 0 ? { ...i, left: i.right, right: i.left } : i; };
const ascensor = (opts = {}) => inverted((st, m, feet, x) => {
  const l2 = st.solids.find((b) => b.id === 'l2');
  if (st.air && feet > 620 && x >= 630) return I({ jump: true }); // sobre el ascensor 1: deja de avanzar
  if (st.air) return;
  // en el ascensor 2: sube empujando hacia el piso 2 desde el borde; en cuanto lo pasa, te subes
  if (x < 160 && Math.abs(feet - l2.y) < 14) return l2.y > 619 ? I({ left: true }) : I({ right: !opts.stay }); // sube ~10 px por fotograma
  if (near(feet, 750)) { const k = st.hazards[2]; return I({ right: !(opts.noWait ? false : x > 310 && k.vy && k.y < 760), jump: x + 20 >= 600 }); }
  if (feet > 620 && x >= 600) return I(); // en el ascensor 1
  if (near(feet, 620) && x >= 160) return I({ left: true });
  if (near(feet, 490)) return I({ right: true, jump: (!opts.noBeltJump && x + 20 >= 538 && x < 560) || (x + 20 >= 630 && st.frame % 4 < 2) /* suelta y vuelve a pulsar */ });
  if (near(feet, 425)) return climb(m, 's2', x, false);
  if (near(feet, 360)) return I({ left: true, jump: x <= 170 });
  if (near(feet, 295)) return climb(m, 's3', x, true);
  if (near(feet, 230)) return I({ right: true, jump: !opts.noHop && x + 20 >= 270 && x < 300 });
});
s = drive('Ascensor', ascensor());
assert.ok(s.won && s.deaths === 0, 'Ascensor debería poder superarse sin morir');
assert.ok(s.invert > 0, 'Ascensor: los controles quedan invertidos en la subida final');
s = drive('Ascensor', ascensor({ stay: true }));
assert.ok(s.deadT > 0 && s.x < 160, 'Ascensor: quedarse en el 2.º ascensor te clava en los pinchos');
s = drive('Ascensor', ascensor({ noWait: true }));
assert.ok(s.deadT > 0 && s.y > 640, 'Ascensor: sin frenar, la estalactita del suelo te pilla');
s = drive('Ascensor', ascensor({ noBeltJump: true }));
assert.ok(s.deadT > 0 && Math.abs(s.y + 28 - 490) < 20, 'Ascensor: la cinta te lanza a los pinchos del piso 2');
s = drive('Ascensor', ascensor({ noHop: true }));
assert.ok(s.deadT > 0 && Math.abs(s.x - 300) < 30, 'Ascensor: la puerta falsa mata');

// Puerta falsa: andando a la de abajo, mueres
s = makeState(lvl('Puerta falsa'));
run(s, R, 4);
assert.ok(s.deaths >= 1 && !s.won, 'la puerta falsa debería matar');

// Cinta al revés: a mitad cambia de sentido y te lanza
s = makeState(lvl('Cinta al revés'));
run(s, R, 2);
assert.equal(s.solids.find((b) => b.id === 'b').push, 300, 'la cinta debería invertirse');

// Mira arriba: el bloque invisible suelta polvo al aparecer
s = makeState(lvl('Mira arriba'));
s.x = 470; s.y = 280; s.vy = -500;
step(s, I(), 1 / 60); step(s, I(), 1 / 60);
assert.ok(!s.solids.find((b) => b.id === 'h').hidden && s.parts.some((p) => p.c === 2), 'el bloque invisible debería soltar polvo');

console.log('ok');
