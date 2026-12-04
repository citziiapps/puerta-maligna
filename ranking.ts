// Ranking global en Supabase (ver supabase/ranking.sql). Sin URL/clave configuradas, todo esto no hace nada.
import AsyncStorage from '@react-native-async-storage/async-storage';

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;
export const rankingEnabled = !!(URL && KEY);
const headers = { apikey: KEY ?? '', Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

export type Row = { id: string; name: string; levels: number; stars: number; deaths: number; time: number };
type Scores = Record<string, { deaths: number; time: number }>;

// ponytail: Math.random basta para un id anónimo; no es secreto, solo único
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 3) | 8).toString(16);
});

export async function getPlayer() {
  const [[, id], [, name]] = await AsyncStorage.multiGet(['player.id', 'player.name']);
  if (id) return { id, name: name ?? '' };
  const fresh = uuid();
  await AsyncStorage.setItem('player.id', fresh);
  return { id: fresh, name: '' };
}

export const setPlayerName = (name: string) => AsyncStorage.setItem('player.name', name);

// Sube todo el progreso; el servidor se queda con lo mejor. Sin nombre no se publica nada.
// ponytail: si no hay red se pierde, pero la siguiente subida lleva todo el progreso y lo recupera
export async function submitScores(scores: Scores) {
  if (!rankingEnabled) return;
  const { id, name } = await getPlayer();
  if (!name || !Object.keys(scores).length) return;
  await fetch(`${URL}/rest/v1/rpc/submit_scores`, {
    method: 'POST', headers, body: JSON.stringify({ p_id: id, p_name: name, p_scores: scores }),
  }).catch(() => {});
}

export async function fetchRanking(limit = 50): Promise<Row[]> {
  const res = await fetch(`${URL}/rest/v1/ranking?select=*&limit=${limit}`, { headers });
  if (!res.ok) throw new Error(`ranking ${res.status}`);
  return res.json();
}
