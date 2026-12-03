// Escena del hero: el personaje intenta llegar a la puerta y el nivel le engaña.
// Mismos sprites y paleta que el juego, dibujados en un canvas de 320x180 píxeles.

const C = {
  ink: '#1b1725', cream: '#fff4e0', scarf: '#ff6b35', scarfDark: '#c2410c',
  grassLight: '#8fdc5a', grass: '#4fa33a', dirt: '#6b4a3a', dirtDark: '#4e3328', dirtLight: '#8a6248',
  wood: '#c0763a', woodDark: '#8e4f24', rockDark: '#332e40', gold: '#ffd34e',
  metal: '#dcd8ea', metalShade: '#8d88a3', far: '#6a3f73', near: '#46305e', sun: '#ffe08a',
  sky: ['#2b2152', '#4a2c6b', '#7a3b7a', '#b5507a', '#e4766b', '#f6a15c', '#ffc96b'],
};

const BODY = ['...KKKKK..', '..KKKKKKK.', '.KKKKKKKKK', '.KKKKKWKKW', '.KKKKKWKKW', '.KKKKKKKKK', 'SSSSSSSSSS', 'SsKKKKKKKK', '.sKKKKKKKK', '.KKKKKKKKK', '..KKKKKKK.'];
const DEAD = ['...KKKKK..', '..KKKKKKK.', '.KKKWKWWKW', '.KKKKWKKWK', '.KKKWKWWKW', '.KKKKKKKKK', 'SSSSSSSSSS', 'SsKKKKKKKK', '.sKKKKKKKK', '.KKKKKKKKK', '..KKKKKKK.'];
const LEGS = {
  idle: ['..KK..KK..', '..KK..KK..', '.KKK.KKK..'],
  walkA: ['..KK..KK..', '.KK....KK.', '.K......K.'],
  walkB: ['...KKKK...', '...KK.KK..', '..KK...KK.'],
  jump: ['..KKKKKK..', '..K....K..', '..........'],
};
const PAL: Record<string, string> = { K: C.ink, W: C.cream, S: C.scarf, s: C.scarfDark };

const PW = 320, PH = 180, GROUND = 150;
const hash = (a: number, b: number) => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

// Guion de un intento: cada intento el personaje cae en una trampa distinta
type Attempt = { trap: 'floor' | 'spikes' | 'door' };
const SCRIPT: Attempt[] = [{ trap: 'floor' }, { trap: 'spikes' }, { trap: 'door' }];

export function startScene(canvas: HTMLCanvasElement, counter: HTMLElement | null) {
  const ctx = canvas.getContext('2d')!;
  canvas.width = PW;
  canvas.height = PH;
  ctx.imageSmoothingEnabled = false;
  const r = (x: number, y: number, w: number, h: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };

  // Fondo estático: se pinta una vez en otro canvas
  const bg = document.createElement('canvas');
  bg.width = PW; bg.height = PH;
  const b = bg.getContext('2d')!;
  const br = (x: number, y: number, w: number, h: number, c: string) => { b.fillStyle = c; b.fillRect(x, y, w, h); };
  const band = PH / C.sky.length;
  C.sky.forEach((c, i) => br(0, Math.floor(i * band), PW, Math.ceil(band) + 1, c));
  for (let i = 1; i < C.sky.length; i++) {
    const y = Math.round(i * band);
    for (let x = 0; x < PW; x += 2) { br(x, y - 1, 1, 1, C.sky[i]); br(x + 1, y, 1, 1, C.sky[i - 1]); }
  }
  for (let dy = -13; dy <= 13; dy++) { const half = Math.round(Math.sqrt(169 - dy * dy)); br(240 - half, 62 + dy, half * 2, 1, C.sun); }
  for (let x = 0; x < PW; x++) {
    const far = 34 + Math.sin(x * 0.024) * 14 + Math.sin(x * 0.062) * 6;
    br(x, Math.round(GROUND - far), 1, Math.ceil(far), C.far);
    const near = 18 + Math.sin(x * 0.04 + 1) * 8 + Math.sin(x * 0.1) * 3;
    br(x, Math.round(GROUND - near), 1, Math.ceil(near), C.near);
  }

  const ground = (x0: number, w: number, dy: number) => {
    r(x0, GROUND + dy, w, PH - GROUND, C.dirt);
    for (let gx = Math.floor(x0 / 6) * 6; gx < x0 + w; gx += 6) for (let gy = 5; gy < PH - GROUND; gy += 5) {
      const h = hash(gx, gy);
      if (h % 3 || gx < x0 || gx + 2 > x0 + w) continue;
      r(gx + (h % 3), GROUND + dy + gy, 2, 1, h & 64 ? C.dirtDark : C.dirtLight);
    }
    r(x0, GROUND + dy, w, 2, C.grass);
    r(x0, GROUND + dy, w, 1, C.grassLight);
  };
  const hero = (x: number, y: number, legs: keyof typeof LEGS, dead: boolean, facing = 1) => {
    [...(dead ? DEAD : BODY), ...LEGS[legs]].forEach((row, ry) => [...row].forEach((ch, rx) => {
      if (PAL[ch]) r(x + (facing > 0 ? rx : 9 - rx), y + ry, 1, 1, PAL[ch]);
    }));
  };
  const door = (x: number) => {
    const y = GROUND - 20;
    r(x + 3, y - 2, 8, 1, C.rockDark); r(x + 1, y - 1, 12, 1, C.rockDark); r(x - 1, y, 16, 20, C.rockDark);
    r(x + 4, y - 1, 6, 1, C.wood); r(x + 2, y, 10, 2, C.wood); r(x + 1, y + 2, 12, 18, C.wood);
    for (let lx = x + 4; lx < x + 12; lx += 4) r(lx, y + 2, 1, 18, C.woodDark);
    r(x + 10, y + 11, 2, 2, C.gold);
  };
  const spikes = (x: number, n: number, rise: number) => {
    for (let i = 0; i < n; i++) for (let row = 0; row < 7; row++) {
      const half = Math.round(2.5 * (1 - row / 7));
      if (half <= 0) continue;
      const mid = x + i * 5 + 2;
      r(mid - half, GROUND - 1 - row + (7 - rise), half * 2, 1, C.metal);
      r(mid, GROUND - 1 - row + (7 - rise), half, 1, C.metalShade);
    }
  };

  // Estado del intento actual
  let attempt = 0, t = 0, deaths = 0;
  let parts: { x: number; y: number; vx: number; vy: number; life: number; c: string }[] = [];
  const burst = (x: number, y: number) => {
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2, v = 30 + Math.random() * 60;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0.5 + Math.random() * 0.5, c: i % 3 ? C.scarf : C.ink });
    }
  };

  // Un intento dura ~5 s: camina, la trampa salta, muere, pausa y vuelve a empezar
  const frame = (dt: number) => {
    t += dt;
    const trap = SCRIPT[attempt % SCRIPT.length].trap;
    const SPEED = 42;
    let x = 24 + t * SPEED, y = GROUND - 14, dead = false, jump = false;
    let doorX = 262, floorDrop = 0, spikeRise = 0;
    const deathAt = trap === 'floor' ? 150 : trap === 'spikes' ? 196 : 300;

    if (trap === 'floor' && x > 140) { // el trozo de suelo cae bajo sus pies
      floorDrop = Math.min(60, (x - 140) * 3);
      if (x > 146) { y += Math.min(60, (x - 146) * 4); }
    }
    if (trap === 'spikes') { // salta un hueco... y salen pinchos donde aterriza
      if (x > 150 && x < 186) { jump = true; y -= Math.sin(((x - 150) / 36) * Math.PI) * 16; }
      if (x > 170) spikeRise = Math.min(7, (x - 170) * 0.8);
    }
    if (trap === 'door') { // la puerta se aparta y, al seguirla, se cae fuera
      if (x > 228) doorX = Math.min(330, 262 + (x - 228) * 1.6);
      if (x > 292) { y += (x - 292) * 4; }
    }
    if (x >= deathAt || y > PH) {
      x = Math.min(x, deathAt); dead = true;
      if (!parts.length && t < 99) { burst(x + 5, Math.min(y + 7, PH - 4)); deaths++; if (counter) counter.textContent = String(deaths); t = 99; }
    }

    ctx.drawImage(bg, 0, 0);
    // suelo (el trozo trampa entre 146 y 176 en el primer intento)
    if (trap === 'floor') { ground(0, 146, 0); ground(146, 30, floorDrop); ground(176, PW - 176, 0); }
    else ground(0, PW, 0);
    door(doorX);
    if (trap === 'spikes') spikes(186, 4, spikeRise);
    for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 160 * dt; p.life -= dt; r(p.x, p.y, p.life > 0.4 ? 2 : 1, p.life > 0.4 ? 2 : 1, p.c); }
    parts = parts.filter((p) => p.life > 0);
    if (!dead || parts.length > 12) {
      const step = Math.floor(t * 8) % 4;
      hero(x, y, jump ? 'jump' : (['walkA', 'idle', 'walkB', 'idle'] as const)[step], dead);
    }
    // tras morir, una pausa y siguiente intento
    if (t > 99 && !parts.length) { t = 0; attempt++; }
    if (t > 99) t += dt;
  };

  // Sin animación si el sistema pide reducir movimiento: un fotograma fijo
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { t = 2.2; frame(0); return; }
  let last = performance.now();
  const loop = (now: number) => {
    frame(Math.min(0.05, (now - last) / 1000));
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
