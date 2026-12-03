// Motor del juego: funciones puras marcadas 'worklet' para correr en el hilo de UI.
// Mundo virtual de 800x400; App.tsx lo escala a la pantalla.

export const W = 800;
export const H = 400;
const FLOOR = 340;
const PW = 20, PH = 28; // tamaño del jugador
const SPEED = 220, JUMP = 520, GRAVITY = 1500;
const COYOTE = 0.1, BUFFER = 0.12, DEATH_PAUSE = 0.7;

type Rect = { x: number; y: number; w: number; h: number };
// hidden: invisible hasta que lo tocas · push: cinta transportadora · breakable: se rompe agitando el móvil
type Solid = Rect & { id: string; falling?: boolean; hidden?: boolean; push?: number; breakable?: boolean; shake?: number };
// vy: cae (techo aplastante) · block: se dibuja como bloque en vez de pinchos
type Hazard = Rect & { vy?: number; block?: boolean; toX?: number; down?: boolean }; // toX: se desliza hasta esa x · down: cuelgan del techo
// jumpFrom: se dispara al saltar con el centro del jugador pasada esa x
type Trigger = { x: number } | { nearDoor: number } | { jumpFrom: number };
type Trap = { trigger: Trigger } & (
  | { action: 'dropFloor'; target: string }
  | { action: 'spawnSpikes'; at: Hazard }
  | { action: 'moveDoor'; dx: number }
  | { action: 'invertControls'; secs: number }
  | { action: 'flipGravity'; secs: number }
  | { action: 'swapButtons' }
  | { action: 'tilt'; secs: number }
  | { action: 'rotate'; deg: number }
  | { action: 'shake'; target: string } // amenaza visual: no pasa nada
  | { action: 'notify'; text: string } // notificación falsa
  | { action: 'spikeAtLastDeath' } // el nivel recuerda dónde moriste
  | { action: 'moveSpikes'; index: number; dx: number } // los pinchos se apartan... hacia donde caes
);
// lift: cuánto se sube la vista del nivel (solo dibujo) para que el suelo no quede bajo los controles
type Level = { name: string; spawn: [number, number]; door: Rect; solids: Solid[]; hazards?: Hazard[]; traps: Trap[]; lift?: number };
const LIFT = 60;

const floor = (id: string, x: number, w: number, extra?: Partial<Solid>): Solid => ({ id, x, y: FLOOR, w, h: 60, ...extra });
const ceiling: Solid = { id: 'top', x: 0, y: 0, w: W, h: 40 };
// techo bajo (base en 120): con la vista subida sigue visible bajo el marcador
const lowCeiling = (): Solid => ({ id: 'top', x: 0, y: -60, w: W, h: 180 });
const door = (x: number): Rect => ({ x, y: FLOOR - 40, w: 28, h: 40 });
const spikes = (x: number, w: number, y = FLOOR - 15): Rect => ({ x, y, w, h: 15 });
const pit = (x: number, w: number): Rect => ({ x, y: H - 15, w, h: 15 });

export const LEVELS: Level[] = [
  {
    name: 'Confía en el suelo', lift: LIFT, spawn: [40, 300], door: door(720),
    // El trozo que cae mide 100: con un salto normal desde el borde se cruza (salto máximo: 150)
    solids: [floor('a', 0, 400), floor('b', 400, 100), floor('c', 500, 300)],
    traps: [{ trigger: { x: 410 }, action: 'dropFloor', target: 'b' }],
  },
  {
    name: 'Dos veces', lift: LIFT, spawn: [40, 300], door: door(720),
    // Ya sabes que el suelo cae... ahora caen dos trozos
    solids: [floor('a', 0, 250), floor('b', 250, 80), floor('c', 330, 170), floor('d', 500, 80), floor('e', 580, 220)],
    traps: [
      { trigger: { x: 260 }, action: 'dropFloor', target: 'b' },
      { trigger: { x: 510 }, action: 'dropFloor', target: 'd' },
    ],
  },
  {
    name: 'Tres veces', lift: LIFT, spawn: [40, 300], door: door(740),
    // Tres trozos: uno cae bajo tus pies, otro antes de que llegues y el último justo al aterrizar
    solids: [floor('a', 0, 220), floor('b', 220, 80), floor('c', 300, 100), floor('d', 400, 80), floor('e', 480, 100), floor('f', 580, 70), floor('g', 650, 150)],
    traps: [
      { trigger: { x: 230 }, action: 'dropFloor', target: 'b' },
      { trigger: { x: 340 }, action: 'dropFloor', target: 'd' },
      { trigger: { x: 590 }, action: 'dropFloor', target: 'f' },
    ],
  },
  {
    name: 'Puerta tímida', lift: LIFT, spawn: [40, 300], door: door(560),
    solids: [floor('a', 0, 800)],
    traps: [
      { trigger: { x: 300 }, action: 'spawnSpikes', at: spikes(340, 40) },
      { trigger: { nearDoor: 60 }, action: 'moveDoor', dx: 190 },
    ],
  },
  {
    name: 'Más pinchos', lift: LIFT, spawn: [40, 300], door: door(740),
    // Los pinchos salen de la nada, tres veces seguidas
    solids: [floor('a', 0, 800)],
    traps: [
      { trigger: { x: 180 }, action: 'spawnSpikes', at: spikes(240, 30) },
      { trigger: { x: 400 }, action: 'spawnSpikes', at: spikes(460, 30) },
      { trigger: { x: 600 }, action: 'spawnSpikes', at: spikes(660, 30) },
    ],
  },
  {
    name: 'Pinchos traviesos', lift: LIFT, spawn: [40, 300], door: door(740),
    // Saltas los pinchos que ves... y salen otros donde ibas a caer. Mejor saltitos cortos.
    solids: [floor('a', 0, 800)],
    hazards: [spikes(300, 30), spikes(560, 30)],
    traps: [
      { trigger: { x: 330 }, action: 'spawnSpikes', at: spikes(400, 30) },
      { trigger: { x: 590 }, action: 'spawnSpikes', at: spikes(660, 30) },
    ],
  },
  {
    name: 'Puerta muy tímida', lift: LIFT, spawn: [40, 300], door: door(380),
    // La puerta huye dos veces, y la segunda deja pinchos en su sitio
    solids: [floor('a', 0, 800)],
    traps: [
      { trigger: { x: 330 }, action: 'moveDoor', dx: 200 },
      { trigger: { x: 530 }, action: 'moveDoor', dx: 160 },
      { trigger: { x: 530 }, action: 'spawnSpikes', at: spikes(580, 30) },
    ],
  },
  {
    name: 'Espejo', lift: LIFT, spawn: [40, 300], door: door(740),
    solids: [floor('a', 0, 300), floor('b', 380, 160), floor('c', 620, 180)],
    hazards: [pit(300, 80), pit(540, 80)],
    traps: [
      { trigger: { x: 250 }, action: 'invertControls', secs: Infinity },
      { trigger: { x: 600 }, action: 'spawnSpikes', at: spikes(660, 30) },
    ],
  },
  {
    name: 'Espejo roto', lift: LIFT, spawn: [40, 300], door: door(740),
    // Se invierten... y cuando ya te acostumbraste, vuelven a la normalidad
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c', 640, 160)],
    hazards: [pit(300, 80), pit(560, 80)],
    traps: [
      { trigger: { x: 200 }, action: 'invertControls', secs: Infinity },
      { trigger: { x: 480 }, action: 'invertControls', secs: 0 },
    ],
  },
  {
    name: 'Mira arriba', lift: LIFT, spawn: [40, 300], door: door(740),
    // Bloque invisible sobre el foso: su base (276) queda a 36 de la cabeza, así que cualquier salto choca
    // y caes al foso. Su parte de arriba (262) se alcanza con un salto completo (sube 86, hacen falta 78).
    solids: [floor('a', 0, 520), floor('b', 600, 200), { id: 'h', x: 520, y: 262, w: 80, h: 14, hidden: true }],
    hazards: [pit(520, 80)],
    traps: [{ trigger: { x: 280 }, action: 'spawnSpikes', at: { x: 330, y: -80, w: 70, h: 80, vy: 900, block: true } }],
  },
  {
    name: 'Lluvia de rocas', lift: LIFT, spawn: [40, 300], door: door(740),
    // Tres techos aplastantes: frena antes de cada uno
    solids: [floor('a', 0, 800)],
    traps: [
      { trigger: { x: 180 }, action: 'spawnSpikes', at: { x: 220, y: -80, w: 70, h: 80, vy: 900, block: true } },
      { trigger: { x: 400 }, action: 'spawnSpikes', at: { x: 440, y: -80, w: 70, h: 80, vy: 900, block: true } },
      { trigger: { x: 600 }, action: 'spawnSpikes', at: { x: 640, y: -80, w: 70, h: 80, vy: 900, block: true } },
    ],
  },
  {
    name: 'Al revés', lift: LIFT, spawn: [40, 300], door: door(764),
    // Techo más bajo (base en 120) para que con la vista subida no quede tapado por el marcador
    solids: [floor('a', 0, 800), lowCeiling()],
    hazards: [spikes(300, 220), { x: 420, y: 120, w: 30, h: 15, down: true }], // pinchos colgando del techo
    traps: [
      { trigger: { x: 120 }, action: 'notify', text: '🔋 Batería baja: 2%' },
      { trigger: { x: 250 }, action: 'flipGravity', secs: 1.8 },
    ],
  },
  {
    name: 'Montaña rusa', lift: LIFT, spawn: [40, 300], door: door(764),
    // La gravedad se invierte dos veces
    solids: [floor('a', 0, 800), lowCeiling()],
    // Entre las dos inversiones hay suelo de sobra: aterrizas y caminas antes de volver a subir
    hazards: [spikes(220, 140), spikes(620, 90)],
    traps: [
      { trigger: { x: 150 }, action: 'flipGravity', secs: 1 },
      { trigger: { x: 540 }, action: 'flipGravity', secs: 1.1 },
    ],
  },
  {
    name: 'Mando loco', lift: LIFT, spawn: [40, 300], door: door(740),
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c', 640, 160)],
    hazards: [pit(300, 80), pit(560, 80)],
    traps: [{ trigger: { x: 150 }, action: 'swapButtons' }],
  },
  {
    name: 'Mando más loco', lift: LIFT, spawn: [40, 300], door: door(740),
    // Los botones cambian de lado... y luego además se invierten
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c', 640, 160)],
    hazards: [pit(300, 80), pit(560, 80)],
    traps: [
      { trigger: { x: 120 }, action: 'swapButtons' },
      { trigger: { x: 450 }, action: 'invertControls', secs: Infinity },
    ],
  },
  {
    name: 'Cinta', lift: LIFT, spawn: [40, 300], door: door(760),
    // Los pinchos se ven desde el principio; al saltar cerca se deslizan hacia donde ibas a caer.
    // Solución: un saltito corto para que se aparten y luego otro saltito sobre ellos.
    solids: [floor('a', 0, 300), floor('b', 300, 220, { push: -300 }), floor('c', 520, 280)],
    hazards: [spikes(600, 30)],
    traps: [{ trigger: { jumpFrom: 530 }, action: 'moveSpikes', index: 0, dx: 110 }],
  },
  {
    name: 'Cinta traicionera', lift: LIFT, spawn: [40, 300], door: door(740),
    // Esta cinta empuja hacia delante... directo al foso
    solids: [floor('a', 0, 200), floor('b', 200, 300, { push: 260 }), floor('c', 580, 220)],
    hazards: [pit(500, 80)],
    traps: [],
  },
  {
    name: 'Muro', lift: LIFT, spawn: [40, 300], door: door(740),
    solids: [floor('a', 0, 800), ceiling, { id: 'w', x: 400, y: 40, w: 30, h: 300, breakable: true }],
    traps: [
      { trigger: { x: 330 }, action: 'notify', text: '📳 Agita el móvil' },
      { trigger: { x: 560 }, action: 'spawnSpikes', at: spikes(610, 30) },
    ],
  },
  {
    name: 'Desconfía', lift: LIFT, spawn: [40, 300], door: door(740),
    solids: [floor('a', 0, 300), floor('b', 300, 100), floor('c', 400, 400)],
    traps: [
      { trigger: { x: 60 }, action: 'spikeAtLastDeath' },
      { trigger: { x: 450 }, action: 'rotate', deg: 180 },
      { trigger: { nearDoor: 50 }, action: 'moveDoor', dx: -300 },
    ],
  },
];

export type Input = { left: boolean; right: boolean; jump: boolean; tilt: number; shake: boolean };

export function makeState(level: number) {
  'worklet';
  const L = LEVELS[level];
  return {
    level, deaths: 0, won: false,
    x: L.spawn[0], y: L.spawn[1], vy: 0, grav: 1, gravT: 0, push: 0,
    coyote: 0, buffer: 0, prevJump: false,
    invert: 0, tiltT: 0, swap: false, rot: 0, rotNow: 0, deadT: 0,
    door: { ...L.door },
    solids: L.solids.map((s) => ({ ...s })),
    hazards: (L.hazards ?? []).map((h) => ({ ...h })) as Hazard[],
    fired: L.traps.map(() => false),
    frame: 0, trail: [] as number[], ghost: [] as number[], lastDeathX: -1,
    trapsFired: 0, notify: '', notifyN: 0,
    // Animación y efectos
    facing: 1, walk: 0, moving: false, squash: 0, air: false, shakeT: 0, time: 0,
    parts: [] as Particle[],
    // Contadores de eventos: la app los vigila para lanzar sonidos y vibración
    jumps: 0, lands: 0, breaks: 0, flips: 0,
  };
}
export type State = ReturnType<typeof makeState>;
// c: 0 jugador, 1 sangre, 2 polvo, 3 escombro
export type Particle = { x: number; y: number; vx: number; vy: number; life: number; c: number };

function burst(s: State, x: number, y: number, n: number, speed: number, c: number) {
  'worklet';
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.4 + Math.random() * 0.6);
    s.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.3, life: 0.5 + Math.random() * 0.4, c });
  }
}

function hit(ax: number, ay: number, aw: number, ah: number, b: Rect) {
  'worklet';
  return ax < b.x + b.w && ax + aw > b.x && ay < b.y + b.h && ay + ah > b.y;
}

// Reintenta el nivel conservando lo que sobrevive a la muerte
function retry(s: State) {
  'worklet';
  const keep = {
    deaths: s.deaths, trapsFired: s.trapsFired, notify: s.notify, notifyN: s.notifyN, rotNow: s.rotNow,
    jumps: s.jumps, lands: s.lands, breaks: s.breaks, flips: s.flips, time: s.time, parts: s.parts,
    ghost: s.trail, lastDeathX: s.lastDeathX,
  };
  Object.assign(s, makeState(s.level), keep);
}

// Avanza el juego dt segundos. Muta s (más barato que copiar cada frame).
export function step(s: State, inp: Input, dt: number) {
  'worklet';
  dt = Math.min(dt, 1 / 30); // ponytail: evita atravesar paredes si un frame tarda mucho
  // Efectos que siguen vivos aunque estés muerto o hayas ganado
  s.rotNow += (s.rot - s.rotNow) * Math.min(1, dt * 4);
  s.squash *= Math.max(0, 1 - dt * 10);
  s.shakeT = Math.max(0, s.shakeT - dt);
  for (const b of s.solids) if (b.shake) b.shake = Math.max(0, b.shake - dt);
  for (const p of s.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 900 * dt; p.life -= dt; }
  if (s.parts.length) s.parts = s.parts.filter((p) => p.life > 0);
  if (s.won) return;

  if (s.deadT > 0) { // pausa breve al morir
    s.deadT -= dt;
    if (s.deadT <= 0) { s.deaths++; retry(s); }
    return;
  }
  s.frame++;
  s.time += dt;
  if (s.trail.length < 7200) s.trail.push(s.x, s.y); // ponytail: fantasma de 60 s como máximo

  // Input: inversión, inclinación del móvil y gravedad
  let dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (s.invert > 0) { dir = -dir; s.invert -= dt; }
  if (s.tiltT > 0) { dir = Math.max(-1, Math.min(1, inp.tilt * 1.5)); s.tiltT -= dt; }
  if (s.gravT > 0) { s.gravT -= dt; if (s.gravT <= 0) s.grav = 1; }
  const g = s.grav;
  if (dir) s.facing = dir > 0 ? 1 : -1;

  s.buffer = inp.jump && !s.prevJump ? BUFFER : s.buffer - dt;
  s.prevJump = inp.jump;
  s.coyote -= dt;
  if (s.buffer > 0 && s.coyote > 0) {
    s.vy = -JUMP * g; s.buffer = 0; s.coyote = 0;
    s.jumps++; s.squash = -0.35; s.air = true;
    burst(s, s.x + PW / 2, g > 0 ? s.y + PH : s.y, 5, 80, 2);
  }
  // Salto variable: soltar el botón corta la subida
  s.vy += GRAVITY * g * (s.vy * g < 0 && !inp.jump ? 2.5 : 1) * dt;

  if (inp.shake) for (const b of s.solids) {
    if (!b.breakable || b.falling) continue;
    b.falling = true; s.breaks++; s.shakeT = 0.4;
    burst(s, b.x + b.w / 2, b.y + b.h / 2, 24, 260, 3);
  }

  // Eje X (la cinta solo empuja si estás encima)
  const dx = (dir * SPEED + s.push) * dt;
  s.x += dx;
  for (const b of s.solids) {
    if (b.falling || !hit(s.x, s.y, PW, PH, b)) continue;
    s.x = dx > 0 ? b.x - PW : b.x + b.w;
    b.hidden = false;
  }
  s.x = Math.max(0, Math.min(W - PW, s.x));

  // Eje Y
  const fallSpeed = Math.abs(s.vy);
  s.y += s.vy * dt;
  s.push = 0;
  let grounded = false;
  for (const b of s.solids) {
    if (b.falling || !hit(s.x, s.y, PW, PH, b)) continue;
    const landing = s.vy * g > 0;
    if (landing) { s.coyote = COYOTE; s.push = b.push ?? 0; grounded = true; }
    s.y = (s.vy > 0) ? b.y - PH : b.y + b.h;
    s.vy = 0;
    b.hidden = false; // el bloque invisible se revela al chocar
  }

  if (grounded && s.air) {
    s.air = false;
    if (fallSpeed > 250) { s.lands++; s.squash = Math.min(0.4, fallSpeed / 1500); burst(s, s.x + PW / 2, g > 0 ? s.y + PH : s.y, 4, 60, 2); }
  }
  if (!grounded) s.air = true;
  s.moving = grounded && dir !== 0;
  if (s.moving) s.walk += Math.abs(dx) * 0.12; // fase de la animación de caminar

  // Trampas
  const traps = LEVELS[s.level].traps;
  for (let i = 0; i < traps.length; i++) {
    if (s.fired[i]) continue;
    const t = traps[i];
    const tr = t.trigger;
    const cx = s.x + PW / 2;
    const on = 'x' in tr ? cx > tr.x
      : 'jumpFrom' in tr ? cx > tr.jumpFrom && s.air && s.vy * s.grav < 0
      : Math.abs(cx - (s.door.x + s.door.w / 2)) < tr.nearDoor;
    if (!on) continue;
    s.fired[i] = true;
    s.trapsFired++;
    switch (t.action) {
      case 'dropFloor': for (const b of s.solids) if (b.id === t.target) b.falling = true; break;
      case 'spawnSpikes': s.hazards.push({ ...t.at }); break;
      case 'moveDoor': s.door.x += t.dx; break;
      case 'invertControls': s.invert = t.secs; break;
      case 'flipGravity': s.grav = -1; s.gravT = t.secs; s.flips++; break;
      case 'swapButtons': s.swap = true; break;
      case 'tilt': s.tiltT = t.secs; break;
      case 'rotate': s.rot = t.deg; break;
      case 'shake': for (const b of s.solids) if (b.id === t.target) b.shake = 1.2; break;
      case 'notify': s.notify = t.text; s.notifyN++; break;
      case 'moveSpikes': { const h = s.hazards[t.index]; if (h) h.toX = h.x + t.dx; break; }
      case 'spikeAtLastDeath': if (s.lastDeathX >= 0) s.hazards.push(spikes(s.lastDeathX - 5, 30)); break;
    }
  }
  for (const b of s.solids) if (b.falling) b.y += 700 * dt;
  for (const h of s.hazards) {
    if (h.vy) h.y += h.vy * dt;
    if (h.toX !== undefined) h.x = h.x < h.toX ? Math.min(h.toX, h.x + 300 * dt) : Math.max(h.toX, h.x - 300 * dt);
  }

  // Muerte / victoria
  // H + 100: muere tras salir por abajo de la pantalla, también con la vista subida (LIFT)
  const dead = s.y > H + 100 || s.y < -PH - 40 || s.hazards.some((k) => hit(s.x, s.y, PW, PH, k));
  if (dead) {
    s.deadT = DEATH_PAUSE; s.lastDeathX = s.x; s.shakeT = 0.35;
    burst(s, s.x + PW / 2, Math.max(0, Math.min(H, s.y + PH / 2)), 18, 320, 1);
    burst(s, s.x + PW / 2, Math.max(0, Math.min(H, s.y + PH / 2)), 8, 220, 0);
  } else if (hit(s.x, s.y, PW, PH, s.door)) {
    s.won = true; // nivel superado: la app vuelve al mapa
    burst(s, s.door.x + s.door.w / 2, s.door.y + s.door.h / 2, 20, 200, 2);
  }
}

export const PLAYER = { w: PW, h: PH };
