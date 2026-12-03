// Efectos de sonido generados por código (estilo sfxr/ZzFX): no hay archivos de audio.
// Cada sonido es una receta; render() calcula las muestras y play() las reproduce.

type Wave = 'square' | 'sine' | 'saw' | 'tri' | 'noise';
export type Recipe = {
  wave: Wave;
  freq: number; // Hz inicial
  slide?: number; // octavas por segundo (+ sube, - baja)
  dur: number; // segundos
  attack?: number; // segundos
  curve?: number; // forma de la caída: 1 lineal, >1 más seca
  vol?: number;
  notes?: number[]; // arpegio: multiplicadores de freq que se suceden
  step?: number; // segundos por nota del arpegio
  vibrato?: number; // Hz de vibrato
};

export const SOUNDS = {
  jump: { wave: 'square', freq: 260, slide: 2.2, dur: 0.16, curve: 1.5, vol: 0.18 },
  land: { wave: 'noise', freq: 900, slide: -3, dur: 0.07, curve: 2, vol: 0.18 },
  death: { wave: 'saw', freq: 420, slide: -4, dur: 0.45, curve: 1.2, vol: 0.22, vibrato: 18 },
  splat: { wave: 'noise', freq: 2200, slide: -2.5, dur: 0.3, curve: 2.5, vol: 0.3 },
  trap: { wave: 'square', freq: 880, dur: 0.18, vol: 0.12, notes: [1, 0.75], step: 0.06 },
  notify: { wave: 'sine', freq: 1320, dur: 0.35, vol: 0.25, notes: [1, 1.26], step: 0.12 },
  break: { wave: 'noise', freq: 400, slide: -1, dur: 0.5, curve: 1.3, vol: 0.35 },
  flip: { wave: 'tri', freq: 200, slide: 3, dur: 0.35, vol: 0.3 },
  win: { wave: 'square', freq: 523, dur: 0.6, vol: 0.15, notes: [1, 1.26, 1.5, 2], step: 0.1, curve: 0.6 },
  click: { wave: 'sine', freq: 700, slide: 1, dur: 0.06, vol: 0.25 },
} satisfies Record<string, Recipe>;
export type SoundName = keyof typeof SOUNDS;

export function render(r: Recipe, sampleRate: number): Float32Array {
  const n = Math.floor(r.dur * sampleRate);
  const out = new Float32Array(n);
  const attack = r.attack ?? 0.005, curve = r.curve ?? 1, vol = r.vol ?? 0.2;
  let phase = 0, hold = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let f = r.freq * Math.pow(2, (r.slide ?? 0) * t);
    if (r.notes) f *= r.notes[Math.min(r.notes.length - 1, Math.floor(t / (r.step ?? 0.1)))];
    if (r.vibrato) f *= 1 + 0.05 * Math.sin(2 * Math.PI * r.vibrato * t);
    const prev = phase;
    phase = (phase + f / sampleRate) % 1;
    let s: number;
    switch (r.wave) {
      case 'square': s = phase < 0.5 ? 1 : -1; break;
      case 'sine': s = Math.sin(2 * Math.PI * phase); break;
      case 'saw': s = 2 * phase - 1; break;
      case 'tri': s = 1 - 4 * Math.abs(phase - 0.5); break;
      case 'noise': if (phase < prev) hold = Math.random() * 2 - 1; s = hold; break; // ruido con "tono"
    }
    const env = t < attack ? t / attack : Math.pow(1 - (t - attack) / (r.dur - attack), curve);
    out[i] = s * env * vol;
  }
  return out;
}
