// Pixel art dibujado con Skia (worklets). Sin imágenes: sprites como texto y texturas por código.
// Rejilla: 1 píxel del juego = P unidades del mundo (el mundo mide 800x400 -> 400x200 píxeles).
import { Skia, createPicture, type SkCanvas, type SkPaint, type SkPicture } from '@shopify/react-native-skia';
import { H, LEVELS, W, type State } from './engine';

export const P = 2;
// ponytail: pistas tras la primera muerte (brillo del bloque invisible, puerta falsa sin destellos). Desactivadas por ahora; true para probarlas
const HINTS = false;

export const C = {
  ink: '#1b1725',
  cream: '#fff4e0',
  scarf: '#ff6b35',
  scarfDark: '#c2410c',
  grassLight: '#8fdc5a',
  grass: '#4fa33a',
  dirt: '#6b4a3a',
  dirtDark: '#4e3328',
  dirtLight: '#8a6248',
  rock: '#4a4458',
  rockDark: '#332e40',
  rockLight: '#625a74',
  metal: '#dcd8ea',
  metalShade: '#8d88a3',
  wood: '#c0763a',
  woodDark: '#8e4f24',
  gold: '#ffd34e',
  sky: ['#2b2152', '#4a2c6b', '#7a3b7a', '#b5507a', '#e4766b', '#f6a15c', '#ffc96b'],
  far: '#6a3f73',
  near: '#46305e',
};

// --- Sprite del personaje (10x14). Mira a la derecha. K tinta, W blanco, S/s bufanda ---
const BODY = {
  normal: [
    '...KKKKK..', '..KKKKKKK.', '.KKKKKKKKK', '.KKKKKWKKW', '.KKKKKWKKW', '.KKKKKKKKK',
    'SSSSSSSSSS', 'SsKKKKKKKK', '.sKKKKKKKK', '.KKKKKKKKK', '..KKKKKKK.',
  ],
  blink: [
    '...KKKKK..', '..KKKKKKK.', '.KKKKKKKKK', '.KKKKKKKKK', '.KKKKWWKWW', '.KKKKKKKKK',
    'SSSSSSSSSS', 'SsKKKKKKKK', '.sKKKKKKKK', '.KKKKKKKKK', '..KKKKKKK.',
  ],
  dead: [
    '...KKKKK..', '..KKKKKKK.', '.KKKWKWWKW', '.KKKKWKKWK', '.KKKWKWWKW', '.KKKKKKKKK',
    'SSSSSSSSSS', 'SsKKKKKKKK', '.sKKKKKKKK', '.KKKKKKKKK', '..KKKKKKK.',
  ],
};
const LEGS = {
  idle: ['..KK..KK..', '..KK..KK..', '.KKK.KKK..'],
  walkA: ['..KK..KK..', '.KK....KK.', '.K......K.'],
  walkB: ['...KKKK...', '...KK.KK..', '..KK...KK.'],
  jump: ['..KKKKKK..', '..K....K..', '..........'],
};
const SPRITE_COLORS: Record<string, number> = { K: 0, W: 1, S: 2, s: 3 };
const SPRITE_PALETTE = [C.ink, C.cream, C.scarf, C.scarfDark];

// Convierte filas de texto en tramos [x, y, ancho, color] (menos llamadas de dibujo)
function runs(rows: string[]) {
  const out: number[][] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let w = 1;
      while (row[x + w] === ch) w++;
      if (ch in SPRITE_COLORS) out.push([x, y, w, SPRITE_COLORS[ch]]);
      x += w;
    }
  });
  return out;
}
const frame = (body: string[], legs: string[]) => runs([...body, ...legs]);
const HERO = {
  idle: frame(BODY.normal, LEGS.idle),
  blink: frame(BODY.blink, LEGS.idle),
  walkA: frame(BODY.normal, LEGS.walkA),
  walkB: frame(BODY.normal, LEGS.walkB),
  jump: frame(BODY.normal, LEGS.jump),
  dead: frame(BODY.dead, LEGS.idle),
};
export type HeroFrame = keyof typeof HERO;

const snap = (v: number) => {
  'worklet';
  return Math.round(v / P) * P;
};
function px(c: SkCanvas, p: SkPaint, x: number, y: number, w: number, h: number, color: string, alpha = 1) {
  'worklet';
  // Los colores se convierten una vez y se guardan (en el runtime donde se dibuja)
  const g = globalThis as unknown as { __colors?: Record<string, ReturnType<typeof Skia.Color>> };
  const cols = g.__colors ?? (g.__colors = {});
  p.setColor(cols[color] ?? (cols[color] = Skia.Color(color)));
  p.setAlphaf(alpha);
  c.drawRect(Skia.XYWHRect(x, y, w, h), p);
}
// Hash entero determinista: la textura depende de la posición, no del azar de cada frame
const hash = (a: number, b: number) => {
  'worklet';
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

// Va antes que todo lo que la usa: los worklets capturan las funciones al definirse (no hay hoisting)
// Caché de dibujos estáticos (roca, tierra, pinchos quietos): se graban una vez como SkPicture
// y se reutilizan cada frame en vez de redibujar cientos de rectángulos.
// Vive en el runtime de UI (globalThis del worklet).
// ponytail: se vacía entera al pasar de 200 entradas; una LRU si algún día hace falta
// Lo que se mueve (suelo que cae, rocas, pinchos que se deslizan, personaje) se graba una vez
// y luego se desplaza con translate, en vez de redibujarse.
function cached(c: SkCanvas, key: string, record: (c: SkCanvas, p: SkPaint) => void) {
  'worklet';
  const g = globalThis as unknown as { __artCache?: Record<string, SkPicture>; __artCacheN?: number };
  if (!g.__artCache || (g.__artCacheN ?? 0) > 200) { g.__artCache = {}; g.__artCacheN = 0; }
  let pic = g.__artCache[key];
  if (!pic) {
    pic = createPicture((cc) => {
      const pp = Skia.Paint();
      pp.setAntiAlias(false);
      record(cc, pp);
    });
    g.__artCache[key] = pic;
    g.__artCacheN = (g.__artCacheN ?? 0) + 1;
  }
  c.drawPicture(pic);
}

// ponytail: nada de valores por defecto que usen constantes del módulo: el worklet no las captura
export function drawHero(c: SkCanvas, p: SkPaint, x: number, y: number, f: HeroFrame, facing: number, grav: number, alpha: number, size?: number) {
  'worklet';
  const scale = size ?? P;
  const sx = Math.round(x / scale) * scale, sy = Math.round(y / scale) * scale;
  c.save();
  c.translate(sx, sy);
  cached(c, 'hero:' + f + facing + grav + alpha + scale, (cc, pp) => {
    for (const [rx, ry, w, ci] of HERO[f]) {
      const fx = facing > 0 ? rx : 10 - rx - w;
      const fy = grav > 0 ? ry : 13 - ry;
      px(cc, pp, fx * scale, fy * scale, w * scale, scale, SPRITE_PALETTE[ci], alpha);
    }
  });
  c.restore();
}

export function heroFrame(s: State): HeroFrame {
  'worklet';
  if (s.deadT > 0) return 'dead';
  if (s.air) return 'jump';
  if (s.moving) return (['walkA', 'idle', 'walkB', 'idle'] as const)[Math.floor(s.walk / 1.5) % 4];
  return s.frame % 200 < 7 ? 'blink' : 'idle';
}

// --- Fondo estático: cielo en franjas con tramado, sol, nubes y montañas ---
export function drawBackground(c: SkCanvas, width?: number, height?: number) {
  'worklet';
  const w = width ?? W, h = height ?? H;
  const p = Skia.Paint();
  p.setAntiAlias(false);
  const band = h / C.sky.length;
  C.sky.forEach((col, i) => px(c, p, 0, i * band, w, band + P, col));
  // Tramado (dither) en la frontera entre franjas
  for (let i = 1; i < C.sky.length; i++) {
    const y = snap(i * band);
    for (let x = 0; x < w; x += P * 2) {
      px(c, p, x, y - P, P, P, C.sky[i]);
      px(c, p, x + P, y, P, P, C.sky[i - 1]);
    }
  }
  // Sol pixelado
  const cx = snap(w * 0.75), cy = snap(h * 0.42), r = 26;
  for (let dy = -r; dy <= r; dy += P) {
    const half = snap(Math.sqrt(r * r - dy * dy));
    px(c, p, cx - half, cy + dy, half * 2, P, '#ffe08a');
  }
  // Nubes
  for (const [nx, ny, nw] of [[0.12, 0.18, 60], [0.45, 0.12, 80], [0.82, 0.25, 50]]) {
    const x = snap(w * nx), y = snap(h * ny);
    px(c, p, x, y, nw, 6, '#ffd6a8', 0.7);
    px(c, p, x + 10, y - 6, nw - 24, 6, '#ffd6a8', 0.7);
  }
  // Montañas lejanas y cercanas (columnas)
  for (let x = 0; x < w; x += P * 2) {
    const far = 70 + Math.sin(x * 0.012) * 28 + Math.sin(x * 0.031) * 12;
    px(c, p, x, snap(h - far - 60), P * 2, far + 60, C.far);
  }
  for (let x = 0; x < w; x += P * 2) {
    const near = 40 + Math.sin(x * 0.02 + 1) * 18 + Math.sin(x * 0.05) * 6;
    px(c, p, x, snap(h - near - 40), P * 2, near + 40, C.near);
  }
}

// --- Texturas de bloques. Usan coordenadas globales en X: bloques vecinos no muestran juntas ---
function earth(c: SkCanvas, p: SkPaint, x0: number, y0: number, w: number, h: number) {
  'worklet';
  px(c, p, x0, y0, w, h, C.dirt);
  // Manchas de tierra en celdas de 12x10
  for (let gx = Math.floor(x0 / 12) * 12; gx < x0 + w; gx += 12) {
    for (let gy = 10; gy < h; gy += 10) {
      const hsh = hash(gx, gy);
      if (hsh % 3) continue;
      const sx = gx + (hsh % 5) * P;
      if (sx < x0 || sx + P * 2 > x0 + w) continue;
      px(c, p, sx, y0 + gy + ((hsh >> 4) % 3) * P, P * 2, P, hsh & 64 ? C.dirtDark : C.dirtLight);
    }
  }
  // Césped: dos filas y flecos irregulares
  px(c, p, x0, y0, w, P * 2, C.grass);
  px(c, p, x0, y0, w, P, C.grassLight);
  for (let gx = Math.floor(x0 / (P * 2)) * P * 2; gx < x0 + w; gx += P * 2) {
    const d = hash(gx, 7) % 3;
    if (d && gx >= x0) px(c, p, gx, y0 + P * 2, P * 2, d * P, C.grass);
  }
}

function rock(c: SkCanvas, p: SkPaint, x0: number, y0: number, w: number, h: number) {
  'worklet';
  px(c, p, x0, y0, w, h, C.rock);
  // Ladrillos en coordenadas globales (X e Y): techo y muro vecinos encajan sin junta
  const bh = 12, bw = 20;
  for (let gy = Math.floor(y0 / bh) * bh; gy < y0 + h; gy += bh) {
    if (gy >= y0) {
      px(c, p, x0, gy, w, P, C.rockDark); // junta horizontal
      if (gy + P < y0 + h) px(c, p, x0, gy + P, w, P, C.rockLight); // brillo
    }
    const top = Math.max(gy, y0), bottom = Math.min(gy + bh, y0 + h);
    const off = Math.abs(gy / bh) % 2 ? bw / 2 : 0;
    for (let gx = Math.floor(x0 / bw) * bw + off; gx < x0 + w; gx += bw) {
      if (gx > x0) px(c, p, gx, top, P, bottom - top, C.rockDark);
    }
  }
}

function spikes(c: SkCanvas, p: SkPaint, x0: number, y0: number, w: number, h: number, down = false) {
  'worklet';
  const n = Math.max(1, Math.round(w / 10)), tw = w / n;
  for (let i = 0; i < n; i++) {
    const bx = snap(x0 + i * tw);
    // Cada pincho: filas cada vez más estrechas hacia la punta
    for (let row = 0; row * P < h; row++) {
      const t = row * P / h; // 0 base -> 1 punta
      const half = snap((tw / 2) * (1 - t));
      if (half <= 0) continue;
      const y = down ? y0 + row * P : y0 + h - (row + 1) * P;
      const mid = bx + snap(tw / 2);
      px(c, p, mid - half, y, half * 2, P, C.metal);
      px(c, p, mid, y, half, P, C.metalShade);
    }
  }
}

function door(c: SkCanvas, p: SkPaint, x0: number, y0: number, w: number, h: number, frame: number) {
  'worklet';
  const x = snap(x0), y = snap(y0);
  // Marco con arco
  px(c, p, x + 6, y - 4, w - 12, P * 2, C.rockDark);
  px(c, p, x + 2, y - 2, w - 4, P * 2, C.rockDark);
  px(c, p, x - 2, y + 2, w + 4, h - 2, C.rockDark);
  // Madera
  px(c, p, x + 8, y - 2, w - 16, P, C.wood);
  px(c, p, x + 4, y, w - 8, P * 2, C.wood);
  px(c, p, x + 2, y + 4, w - 4, h - 4, C.wood);
  for (let lx = x + 8; lx < x + w - 2; lx += 8) px(c, p, lx, y + 4, P, h - 4, C.woodDark);
  px(c, p, x + w - 8, snap(y + h * 0.55), P * 2, P * 2, C.gold);
  if (frame < 0) return; // puerta falsa tras morir: sin destellos (la pista)
  // Destellos que parpadean
  if (frame % 60 < 30) {
    px(c, p, x - 8, y + 6, P, P, C.gold);
    px(c, p, x + w + 6, y + 14, P, P, C.gold);
  } else {
    px(c, p, x - 6, y + 18, P, P, C.gold);
    px(c, p, x + w + 4, y + 2, P, P, C.gold);
  }
}

const PARTICLE = [C.ink, C.scarf, C.cream, C.rockLight];

export function drawGround(c: SkCanvas, x: number, y: number, w: number, h: number) {
  'worklet';
  const p = Skia.Paint();
  p.setAntiAlias(false);
  earth(c, p, x, y, w, h);
}

// ext: cuánto se alargan visualmente los bloques que tocan el borde (rellena los lados de la pantalla)
export function drawWorld(c: SkCanvas, s: State, ext: number, lift: number) {
  'worklet';
  const p = Skia.Paint();
  p.setAntiAlias(false);
  if (s.shakeT > 0) c.translate(snap((Math.random() - 0.5) * s.shakeT * 30), snap((Math.random() - 0.5) * s.shakeT * 30));
  // gira sobre el centro de lo que se ve (con la vista subida, ese centro está más abajo)
  const cy = H / 2 + lift / 2;
  c.translate(W / 2, cy);
  c.rotate(s.rotNow, 0, 0);
  c.translate(-W / 2, -cy);

  // Tinte cuando algo raro pasa (controles invertidos / gravedad al revés)
  if (s.invert > 0) px(c, p, -ext, -ext, W + ext * 2, H + ext * 2, '#5b2a86', 0.35);
  else if (s.grav < 0) px(c, p, -ext, -ext, W + ext * 2, H + ext * 2, '#2a86a0', 0.3);

  // Cámara vertical (0 en los niveles de una pantalla)
  const LH = LEVELS[s.level].height ?? H;
  c.translate(0, -snap(s.camY));

  door(c, p, s.door.x, s.door.y, s.door.w, s.door.h, s.frame);

  for (const hz of s.hazards) {
    const { w, h, down } = hz;
    // Puerta falsa: idéntica a la buena hasta la primera muerte; luego, sin destellos (la pista)
    if (hz.fake) { door(c, p, hz.x, hz.y, w, h, HINTS && s.deaths > 0 ? -1 : s.frame); continue; }
    c.save();
    c.translate(snap(hz.x), snap(hz.y)); // se graba en (0,0) y se coloca: vale igual quieto que en movimiento
    if (hz.block) { // techo aplastante: roca con pinchos abajo
      cached(c, 'crusher:' + w + ':' + h, (cc, pp) => { rock(cc, pp, 0, 0, w, h - 12); spikes(cc, pp, 0, h - 12, w, 12, true); });
    } else {
      cached(c, 'spikes:' + w + ':' + h + ':' + !!down, (cc, pp) => spikes(cc, pp, 0, 0, w, h, !!down));
    }
    c.restore();
    // los fosos con pinchos tienen fondo de tierra
    if (!hz.block && hz.y + hz.h >= LH) { const x = hz.x; cached(c, 'pit:' + x + ':' + w + ':' + ext, (cc, pp) => earth(cc, pp, x, H, w, ext)); }
  }

  // Todos los bloques se ven igual: nada delata cuál cae, cuál se rompe o cuál empuja
  const defs = LEVELS[s.level].solids;
  for (let i = 0; i < s.solids.length; i++) {
    const b = s.solids[i];
    if (b.hidden) { // invisible; tras la primera muerte, cada poco deja ver un brillo leve
      if (HINTS && s.deaths > 0 && s.frame % 100 < 5) px(c, p, snap(b.x), snap(b.y), b.w, b.h, C.cream, 0.18);
      continue;
    }
    // Se graba en su posición original y, si cae o se desliza, se desplaza: no se redibuja
    const y0 = defs[i].y, dy = snap(b.y - y0), dx = snap(b.x - defs[i].x);
    let x = snap(defs[i].x), w = b.w;
    if (x <= 0) { x -= ext; w += ext; }
    if (b.x + b.w >= W) w += ext;
    const vertical = b.h > b.w || y0 < 60 || b.id === 'top'; // muros y techos son de roca
    const h = vertical ? b.h : b.h + (y0 + b.h >= LH ? ext : 0);
    c.save();
    c.translate(dx, dy);
    cached(c, (vertical ? 'rock:' : 'earth:') + x + ':' + y0 + ':' + w + ':' + h, (cc, pp) => (vertical ? rock : earth)(cc, pp, x, y0, w, h));
    c.restore();
    if (b.push) { // cinta: banda gris con marcas que se mueven en la dirección del empuje
      px(c, p, x, snap(b.y), w, P * 3, '#8a8796');
      px(c, p, x, snap(b.y) + P * 3, w, P, '#4b4858');
      // las rayas van a la velocidad real de la cinta: un cambio de sentido o de fuerza se ve al momento
      const step = P * 8, off = ((snap(s.frame * b.push / 60) % step) + step) % step;
      for (let mx = x + off - step; mx < x + w; mx += step) {
        const l = Math.max(x, mx), r = Math.min(x + w, mx + P * 3);
        if (r > l) px(c, p, l, snap(b.y) + P, r - l, P, '#c9c6d4');
      }
    }
  }

  // Fantasma del intento anterior
  const gi = s.frame * 2;
  if (gi < s.ghost.length) drawHero(c, p, s.ghost[gi], s.ghost[gi + 1], 'idle', 1, 1, 0.25);

  for (const q of s.parts) {
    const size = q.life > 0.4 ? P * 2 : P;
    px(c, p, snap(q.x), snap(q.y), size, size, PARTICLE[q.c], Math.min(1, q.life * 2));
  }

  if (!(s.deadT > 0 && s.deadT < 0.55)) drawHero(c, p, s.x, s.y, heroFrame(s), s.facing, s.grav, 1);
}
