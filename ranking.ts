// Ranking global y copia del progreso en Supabase (ver supabase/ranking.sql). Sin URL/clave configuradas, no hace nada.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;
export const rankingEnabled = !!(URL && KEY);
const headers = { apikey: KEY ?? '', Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

export type Row = { id: string; name: string; levels: number; stars: number; deaths: number; time: number };
export type Scores = Record<string, { deaths: number; time: number }>;
export type Saved = { id: string; name: string | null; scores: Scores };
export const NAME_KEY = 'player.name'; // copia local del nombre (el bueno está en el servidor)

// ponytail: Math.random basta; el secreto solo tiene que ser único e imposible de adivinar a mano
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 3) | 8).toString(16);
});

// Secreto del jugador que sobrevive a reinstalar: Android → ANDROID_ID (cambia solo con reset de fábrica),
// iOS → uuid en el Keychain (hoy sobrevive a desinstalar; Apple no lo garantiza), web → AsyncStorage.
// El servidor solo guarda su hash.
let secret: Promise<string> | undefined;
function getSecret() {
  return (secret ??= (async () => {
    if (Platform.OS === 'android') return `a:${Application.getAndroidId()}`;
    const get = Platform.OS === 'ios' ? SecureStore.getItemAsync : AsyncStorage.getItem;
    const set = Platform.OS === 'ios' ? SecureStore.setItemAsync : AsyncStorage.setItem;
    let s = await get('player.secret');
    if (!s) await set('player.secret', (s = uuid()));
    return s;
  })());
}

const rpc = async <T>(fn: string, body: object): Promise<T> => {
  const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify({ p_secret: await getSecret(), ...body }) });
  if (!res.ok) throw new Error(`${fn} ${res.status}`);
  return res.json();
};

// Sube todo el progreso; el servidor se queda con lo mejor. Sin name, manda el guardado en el móvil
// (así un nombre puesto sin conexión acaba llegando).
// ponytail: si no hay red se pierde, pero la siguiente subida lleva todo el progreso y lo recupera
export async function submitScores(scores: Scores, name?: string) {
  if (!rankingEnabled) return;
  name ??= (await AsyncStorage.getItem(NAME_KEY)) ?? undefined;
  if (!name && !Object.keys(scores).length) return;
  await rpc('submit_scores', { p_name: name ?? null, p_scores: scores }).catch(() => {});
}

// Id público, nombre y progreso guardados en el servidor para este dispositivo
export const fetchSaved = () => rpc<Saved>('get_progress', {});

export async function fetchRanking(limit = 50): Promise<Row[]> {
  const res = await fetch(`${URL}/rest/v1/ranking?select=*&limit=${limit}`, { headers });
  if (!res.ok) throw new Error(`ranking ${res.status}`);
  return res.json();
}
