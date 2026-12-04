// Reproducción de los sonidos de synth.ts con la Web Audio API nativa.
import { Platform } from 'react-native';
import type { AudioBuffer, AudioContext } from 'react-native-audio-api';
import { SOUNDS, render, type SoundName } from './synth';

let ctx: AudioContext | null = null;
let broken = false;
const cache: Partial<Record<SoundName, AudioBuffer>> = {};
export const sound = { muted: false };

export function play(name: SoundName) {
  if (sound.muted || broken) return;
  try {
    // Se carga al primer sonido: si el módulo nativo falta (Expo Go, build vieja) el juego sigue mudo
    if (!ctx) {
      // En web, el AudioContext del navegador tiene la misma API
      const Ctx: typeof import('react-native-audio-api').AudioContext = Platform.OS === 'web'
        ? (globalThis as any).AudioContext
        : require('react-native-audio-api').AudioContext; // eslint-disable-line @typescript-eslint/no-require-imports
      ctx = new Ctx();
    }
    let buf = cache[name];
    if (!buf) {
      const data = render(SOUNDS[name], ctx.sampleRate);
      buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
      cache[name] = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start();
  } catch (e) {
    broken = true; // ponytail: no reintenta; reinicia la app tras instalar la build nueva
    console.warn('Sin sonido:', e);
  }
}
