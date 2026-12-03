// Genera los iconos de la app en pixel art, sin dependencias: node scripts/make-icons.mjs
// La puerta maligna se dibuja como texto (cada letra es un color) y se escala a PNG.
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const PAL = {
  R: '#332e40', // marco de roca
  W: '#c0763a', // madera
  w: '#8e4f24', // vetas de madera
  M: '#1b1725', // boca y cejas
  T: '#fff4e0', // dientes
  E: '#ffd34e', // ojos brillantes
  e: '#ff3b3b', // pupilas
  H: '#e63946', // cuernos
  h: '#9b1d2a', // sombra de cuernos
  G: '#ffd34e', // pomo
};

// 16 x 24
const DOOR = [
  'H..............H',
  'Hh............hH',
  '.Hh..RRRRRR..hH.',
  '..hRRRWWWWRRRh..',
  '..RRWWWWWWWWRR..',
  '.RRWWWWWWWWWWRR.',
  '.RWWWwWWWWwWWWR.',
  'RRWWWwWWWWwWWWRR',
  'RWMWWwWWWWwWWMWR',
  'RWWMMwWWWWwMMWWR',
  'RWWEEwWWWWwEEWWR',
  'RWWEeWWWWWWeEWWR',
  'RWWWWwWWWWwWWWWR',
  'RWWWWwWWWWwWWWWR',
  'RWMMMMMMMMMMMMWR',
  'RWMTMTMTMTMTMMWR',
  'RWMMMMMMMMMMMMWR',
  'RWMMTMTMTMTMTMWR',
  'RWWMMMMMMMMMMWWR',
  'RWWWWwWWWWwWGWWR',
  'RWWWWwWWWWwWWWWR',
  'RWWWWwWWWWwWWWWR',
  'RWWWWwWWWWwWWWWR',
  'RRRRRRRRRRRRRRRR',
];

const SKY = ['#2b2152', '#4a2c6b', '#7a3b7a', '#b5507a', '#e4766b', '#f6a15c', '#ffc96b'];
const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), 255];

// Lienzo en píxeles grandes: grid x grid celdas
function canvas(grid) {
  const px = Array.from({ length: grid * grid }, () => [0, 0, 0, 0]);
  return {
    grid,
    set(x, y, c) { if (x >= 0 && y >= 0 && x < grid && y < grid) px[y * grid + x] = typeof c === 'string' ? hex(c) : c; },
    get: (x, y) => px[y * grid + x],
  };
}

// Escena: cielo por franjas con tramado, montañas y suelo con césped (rejilla de 32)
function scene(cv) {
  const g = cv.grid, groundY = Math.round(g * 0.875);
  for (let y = 0; y < g; y++) {
    const band = Math.min(SKY.length - 1, Math.floor((y / groundY) * SKY.length));
    for (let x = 0; x < g; x++) {
      const next = SKY[Math.min(SKY.length - 1, band + 1)];
      const edge = Math.floor(((y + 1) / groundY) * SKY.length) !== band; // última fila de la franja
      cv.set(x, y, edge && (x + y) % 2 ? next : SKY[band]);
    }
  }
  for (let x = 0; x < g; x++) {
    const far = Math.round(g * 0.3 + Math.sin(x * 0.45) * 2 + Math.sin(x * 0.9) * 1);
    for (let y = groundY - far; y < groundY; y++) cv.set(x, y, '#6a3f73');
    const near = Math.round(g * 0.16 + Math.sin(x * 0.6 + 1) * 2);
    for (let y = groundY - near; y < groundY; y++) cv.set(x, y, '#46305e');
  }
  for (let y = groundY; y < g; y++) for (let x = 0; x < g; x++) cv.set(x, y, '#6b4a3a');
  for (let x = 0; x < g; x++) {
    cv.set(x, groundY, '#8fdc5a');
    if ((x * 7) % 3) cv.set(x, groundY + 1, '#4fa33a');
    if ((x * 13 + 5) % 7 === 0) cv.set(x, groundY + 2, '#4e3328');
  }
}

function door(cv, ox, oy) {
  DOOR.forEach((row, y) => [...row].forEach((ch, x) => { if (PAL[ch]) cv.set(ox + x, oy + y, PAL[ch]); }));
}

// Escala el lienzo a size x size (con margen opcional) y lo guarda como PNG
function png(file, cv, size, { opaque = false, mono = false } = {}) {
  const cell = size / cv.grid;
  const bpp = opaque ? 3 : 4; // los opacos van en RGB sin canal alfa (Apple rechaza iconos con alfa)
  const raw = Buffer.alloc((size * bpp + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * bpp + 1)] = 0; // sin filtro
    for (let x = 0; x < size; x++) {
      let [r, g, b, a] = cv.get(Math.floor(x / cell), Math.floor(y / cell));
      if (mono) [r, g, b] = [255, 255, 255];
      raw.set(opaque ? [r, g, b] : [r, g, b, a], y * (size * bpp + 1) + 1 + x * bpp);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6; // 8 bits, RGB o RGBA
  writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]));
  console.log('✓', file);
}

const out = new URL('../assets/', import.meta.url).pathname;

// iOS / icono general: escena completa, opaco (iOS redondea las esquinas)
const icon = canvas(32);
scene(icon);
door(icon, 8, 4);
png(out + 'icon.png', icon, 1024, { opaque: true });
png(out + 'favicon.png', icon, 64, { opaque: true });

// Android adaptativo: fondo (escena) + primer plano (puerta dentro de la zona segura del 66 %)
const bg = canvas(32);
scene(bg);
png(out + 'android-icon-background.png', bg, 512, { opaque: true });
const fg = canvas(40); // más celdas = la puerta ocupa menos y queda dentro de la zona segura
door(fg, 12, 8);
png(out + 'android-icon-foreground.png', fg, 520);
png(out + 'android-icon-monochrome.png', fg, 520, { mono: true });

// Pantalla de carga: solo la puerta
const splash = canvas(24);
door(splash, 4, 0);
png(out + 'splash-icon.png', splash, 960);
