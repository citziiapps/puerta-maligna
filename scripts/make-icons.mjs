// Genera los iconos de la app en pixel art, sin dependencias: node scripts/make-icons.mjs
// La puerta maligna se dibuja como texto (cada letra es un color) y se escala a PNG.
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

// Estilo minimalista: fondo liso, el hueco oscuro de la puerta y dos ojos que miran desde dentro.
const BG = '#2b2152'; // mismo morado que la pantalla de carga
const PAL = {
  H: '#e63946', // cuernos
  F: '#f6a15c', // marco
  D: '#1b1725', // oscuridad de la puerta
  E: '#ffd34e', // ojos
};

// 12 x 14
const DOOR = [
  '.H........H.',
  '.HH......HH.',
  '..HHFFFFHH..',
  '..FFDDDDFF..',
  '.FFDDDDDDFF.',
  '.FDDDDDDDDF.',
  '.FDDDDDDDDF.',
  '.FDEDDDDEDF.',
  '.FDEEDDEEDF.',
  '.FDDDDDDDDF.',
  '.FDDDDDDDDF.',
  '.FDDDDDDDDF.',
  '.FDDDDDDDDF.',
  'FFFFFFFFFFFF',
];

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

function fill(cv, c) {
  for (let y = 0; y < cv.grid; y++) for (let x = 0; x < cv.grid; x++) cv.set(x, y, c);
}

// skip: letras que no se pintan (el monocromo deja la oscuridad transparente)
function door(cv, ox, oy, skip = '') {
  DOOR.forEach((row, y) => [...row].forEach((ch, x) => { if (PAL[ch] && !skip.includes(ch)) cv.set(ox + x, oy + y, PAL[ch]); }));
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

// iOS / icono general: opaco (iOS redondea las esquinas)
const icon = canvas(20);
fill(icon, BG);
door(icon, 4, 3);
png(out + 'icon.png', icon, 1024, { opaque: true });
png(out + 'favicon.png', icon, 64, { opaque: true });

// Android adaptativo: fondo liso + puerta dentro de la zona segura del 66 %
const bg = canvas(1);
fill(bg, BG);
png(out + 'android-icon-background.png', bg, 512, { opaque: true });
const fg = canvas(24);
door(fg, 6, 5);
png(out + 'android-icon-foreground.png', fg, 528);
const mono = canvas(24);
door(mono, 6, 5, 'D');
png(out + 'android-icon-monochrome.png', mono, 528, { mono: true });

// Pantalla de carga: solo la puerta
const splash = canvas(14);
door(splash, 1, 0);
png(out + 'splash-icon.png', splash, 952);
