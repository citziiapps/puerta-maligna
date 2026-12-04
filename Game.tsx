import { useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Canvas, Picture, createPicture } from '@shopify/react-native-skia';
import { useAnimatedReaction, useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Accelerometer } from 'expo-sensors';
import { H, Input, LEVELS, LIFT, W, makeState, step } from './engine';
import { C, drawWorld } from './art';
import { FONT, FONT_BOLD } from './ui';
import { play } from './sfx';
import type { SoundName } from './synth';

const TAUNTS = ['¿En serio?', 'Eso dolió', 'Casi… no', 'El suelo te odia', 'Prueba a no morir', 'Otra vez no', 'Lo viste venir', '¡Sorpresa!', 'No te fíes'];
// ponytail: calibra estos dos si inclinar o agitar no responde bien en tu móvil
const WEB = Platform.OS === 'web';
const TILT_SIGN = 1; // -1 si inclinar va al revés
const SHAKE_G = 2.2; // fuerza (en g) para contar como "agitar"

export const stars = (deaths: number) => (deaths === 0 ? 3 : deaths <= 3 ? 2 : 1);
export const fmt = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs) % 60).padStart(2, '0')}.${Math.floor(secs * 10) % 10}`;

type Hud = { deaths: number; invert: boolean; swap: boolean; tilt: boolean; won: boolean; time: number };
// Contadores de eventos que vigilamos: [saltos, aterrizajes, muriendo, trampas, notificaciones, roturas, giros de gravedad, ganado]
type Events = readonly [number, number, boolean, number, number, number, number, boolean];

type Run = { deaths: number; time: number };
// carry: muertes y tiempo de intentos anteriores sin terminar (salir al mapa no los borra)
// onAttempt: avisa de cada muerte y al salir, para guardar el intento en curso
type Props = { level: number; carry?: Run; onExit: () => void; onAttempt: (r: Run) => void; onComplete: (r: Run) => void };

export default function Game({ level, carry, onExit, onAttempt, onComplete }: Props) {
  const { width, height } = useWindowDimensions();
  const k = Math.min(width / W, height / H);
  const state = useSharedValue({ ...makeState(level), deaths: carry?.deaths ?? 0, time: carry?.time ?? 0 });
  const input = useSharedValue<Input>({ left: false, right: false, jump: false, tilt: 0, shake: false });
  // Fuente de verdad del input en JS. Solo se ESCRIBE en el shared value, nunca se lee de vuelta:
  // leerlo desde JS puede dar un valor viejo y "resucitar" un botón ya soltado.
  const inputRef = useRef<Input>({ left: false, right: false, jump: false, tilt: 0, shake: false });
  const [hud, setHud] = useState<Hud>({ deaths: carry?.deaths ?? 0, invert: false, swap: false, tilt: false, won: false, time: 0 });
  const [pressed, setPressed] = useState({ left: false, right: false, jump: false });
  const [taunt, setTaunt] = useState('');
  const [banner, setBanner] = useState('');

  // Bucle del juego en el hilo de UI
  useFrameCallback((f) => {
    const dt = (f.timeSincePreviousFrame ?? 16) / 1000;
    state.modify((s) => { step(s, input.value, dt); return s; });
  });

  // HUD: solo se re-renderiza cuando cambia algo visible
  useAnimatedReaction(
    () => {
      const s = state.value;
      return [s.deaths, s.invert > 0, s.swap, s.tiltT > 0, s.won, s.won ? s.time : 0] as const;
    },
    (cur, last) => {
      if (last && cur.join() === last.join()) return;
      const [deaths, invert, swap, tilt, won, time] = cur;
      scheduleOnRN(setHud, { deaths, invert, swap, tilt, won, time });
    },
  );

  // Eventos -> sonido, vibración y textos. Sin re-render salvo burla/notificación.
  const onEvents = (cur: Events, last: Events, notify: string) => {
    const sfx: SoundName[] = [];
    if (cur[0] > last[0]) sfx.push('jump');
    if (cur[1] > last[1]) sfx.push('land');
    if (cur[2] && !last[2]) {
      sfx.push('death', 'splat');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setTaunt(TAUNTS[Math.floor(Math.random() * TAUNTS.length)]);
      setTimeout(() => setTaunt(''), 1300);
    }
    if (cur[4] > last[4]) {
      sfx.push('notify');
      setBanner(WEB ? notify.replace('📳 Agita el móvil', '⌨️ Pulsa S para agitar') : notify);
      setTimeout(() => setBanner(''), 2500);
    } else if (cur[3] > last[3]) {
      sfx.push('trap');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    if (cur[5] > last[5]) { sfx.push('break'); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy); }
    if (cur[6] > last[6]) sfx.push('flip');
    if (cur[7] && !last[7]) { sfx.push('win'); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); }
    sfx.forEach(play);
  };
  useAnimatedReaction(
    () => {
      const s = state.value;
      return [s.jumps, s.lands, s.deadT > 0, s.trapsFired, s.notifyN, s.breaks, s.flips, s.won] as const;
    },
    (cur, last) => {
      if (!last || cur.join() === last.join()) return;
      scheduleOnRN(onEvents, cur, last, state.value.notify);
    },
  );

  // Al ganar se guarda el resultado una sola vez
  const reported = useRef(false);
  useEffect(() => {
    if (!hud.won || reported.current) return;
    reported.current = true;
    onComplete({ deaths: hud.deaths, time: hud.time });
  }, [hud, onComplete]);

  // Cada muerte se guarda al momento: cerrar la app tampoco borra el intento
  useEffect(() => {
    if (hud.deaths > (carry?.deaths ?? 0)) onAttempt({ deaths: hud.deaths, time: state.value.time });
  }, [hud.deaths]); // eslint-disable-line react-hooks/exhaustive-deps
  const exit = () => {
    const s = state.value;
    // muriendo (pausa antes del reinicio) también cuenta: si no, salir ahí la borraría
    if (!s.won) onAttempt({ deaths: s.deaths + (s.deadT > 0 ? 1 : 0), time: s.time });
    onExit();
  };

  // Sensores: inclinar mueve (en la trampa "tilt"), agitar rompe muros.
  // Solo se encienden en los niveles que los usan (ahorra batería).
  const L0 = LEVELS[level];
  const needsSensors = L0.solids.some((b) => b.breakable) || L0.traps.some((t) => t.action === 'tilt');
  useEffect(() => {
    if (!needsSensors || WEB) return; // web: el teclado hace de sensores (expo-sensors no tiene addListener ahí)
    Accelerometer.setUpdateInterval(50);
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      // en horizontal, el eje "y" del móvil es el izquierda/derecha de la pantalla
      const cur = inputRef.current;
      cur.tilt = y * TILT_SIGN;
      cur.shake = Math.hypot(x, y, z) > SHAKE_G;
      input.set({ ...cur });
    });
    return () => sub.remove();
  }, [input, needsSensors]);

  // Web: teclado. ← → / A D andar, ↑ / W / espacio saltar, S agitar; ← → también inclinan.
  useEffect(() => {
    if (!WEB) return;
    const keys = new Set<string>();
    const has = (...codes: string[]) => codes.some((c) => keys.has(c));
    const sync = () => {
      const l = has('ArrowLeft', 'KeyA'), r = has('ArrowRight', 'KeyD');
      Object.assign(inputRef.current, {
        left: hud.swap ? r : l, right: hud.swap ? l : r, // con los controles cambiados, igual que en táctil
        jump: has('ArrowUp', 'KeyW', 'Space'), shake: has('KeyS'), tilt: (r ? 1 : 0) - (l ? 1 : 0),
      });
      input.set({ ...inputRef.current });
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault(); // que no haga scroll
      if (e.repeat) return;
      keys.add(e.code); sync();
    };
    const up = (e: KeyboardEvent) => { keys.delete(e.code); sync(); };
    const blur = () => { keys.clear(); sync(); }; // al cambiar de pestaña no se queda una tecla pulsada
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [input, hud.swap]);

  // El mundo se escala para caber entero; el fondo (en App) cubre toda la pantalla
  const lift = LIFT;
  const ox = (width - W * k) / 2, oy = (height - H * k) / 2 - lift * k;
  const ext = Math.max(ox, oy + lift * k) / k + lift + 4; // los bloques del borde se alargan hasta el borde de la pantalla
  const picture = useDerivedValue(() => createPicture((c) => {
    c.translate(ox, oy);
    c.scale(k, k);
    drawWorld(c, state.value, ext, lift);
  }));

  // Multitáctil: cada dedo se recuerda por su id; la zona depende de su X.
  // Con "swap" los botones cambian de lado (espejo).
  // Las zonas salen de dónde están de verdad los botones (que respetan el área segura).
  const ins = useSafeAreaInsets();
  const touches = useRef(new Map<string, { x: number; y: number }>()).current;
  const syncTouches = () => {
    let left = false, right = false, jump = false;
    const side = (hud.swap ? ins.right : ins.left) + PAD;
    const split = side + BTN + GAP / 2; // frontera entre ◀ y ▶
    const dirEnd = side + BTN * 2 + GAP + 40; // fin de ▶ con margen generoso
    for (const t of touches.values()) {
      if (t.y < height * 0.25) continue; // la franja de arriba es para el HUD
      const x = hud.swap ? width - t.x : t.x;
      if (x < split) { if (hud.swap) right = true; else left = true; }
      else if (x < dirEnd) { if (hud.swap) left = true; else right = true; }
      else if (x > width * 0.6) jump = true;
    }
    Object.assign(inputRef.current, { left, right, jump });
    input.set({ ...inputRef.current });
    if (left !== pressed.left || right !== pressed.right || jump !== pressed.jump) setPressed({ left, right, jump });
  };
  const onTouch = (e: GestureResponderEvent) => {
    // Red de seguridad: descarta dedos que ya no están (si se perdió su evento de soltar)
    const active = new Set(e.nativeEvent.touches.map((t) => String(t.identifier)));
    for (const id of touches.keys()) if (!active.has(id)) touches.delete(id);
    for (const t of e.nativeEvent.changedTouches) touches.set(String(t.identifier), { x: t.pageX, y: t.pageY });
    syncTouches();
  };
  const onRelease = (e: GestureResponderEvent) => {
    for (const t of e.nativeEvent.changedTouches) touches.delete(String(t.identifier));
    syncTouches();
  };

  const L = LEVELS[level];
  return (
    <View style={styles.root} onTouchStart={onTouch} onTouchMove={onTouch} onTouchEnd={onRelease} onTouchCancel={onRelease}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>

      <View style={[styles.hud, { top: ins.top + 10, left: ins.left + PAD, right: ins.right + PAD }]}>
        <Pressable style={styles.pill} onPress={() => { play('click'); exit(); }} hitSlop={10}>
          <Text style={styles.pillText}>←</Text>
        </Pressable>
        <View style={styles.pill}><Text style={styles.pillText}>{level + 1}. {L.name}</Text></View>
        <View style={{ flex: 1 }} />
        {hud.invert && <View style={[styles.pill, styles.alert]}><Text style={styles.pillText}>⇄ invertido</Text></View>}
        {hud.tilt && <View style={[styles.pill, styles.alert]}><Text style={styles.pillText}>{WEB ? '⇄ inclina con ← →' : '📱 inclina'}</Text></View>}
        <View style={[styles.pill, styles.fixed, { width: 76 }]}><Text style={styles.pillText}>💀 {hud.deaths}</Text></View>
        <Timer stopped={hud.won} from={carry?.time ?? 0} />
      </View>

      {/* La notificación falsa imita a una de iOS a propósito: por eso no es pixel art */}
      {!!banner && (
        <View style={[styles.banner, { top: ins.top + 60 }]} pointerEvents="none">
          <Text style={styles.bannerApp}>MENSAJES · ahora</Text>
          <Text style={styles.bannerText}>{banner}</Text>
        </View>
      )}
      {!!taunt && <Text style={styles.taunt} pointerEvents="none">{taunt}</Text>}

      <View
        style={[styles.pad, { bottom: ins.bottom + 12, left: ins.left + PAD, right: ins.right + PAD }, hud.swap && { flexDirection: 'row-reverse' }]}
        pointerEvents="none"
      >
        <View style={[styles.btn, pressed.left && styles.btnOn]}><PixelArrow dir="left" /></View>
        <View style={[styles.btn, pressed.right && styles.btnOn]}><PixelArrow dir="right" /></View>
        <View style={{ flex: 1 }} />
        <View style={[styles.btn, styles.jump, pressed.jump && styles.btnOn]}><PixelArrow dir="up" /></View>
      </View>

      {hud.won && (
        <View style={styles.win}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>¡Superado!</Text>
            <Text style={styles.stars}>{'★'.repeat(stars(hud.deaths))}<Text style={{ opacity: 0.25 }}>{'★'.repeat(3 - stars(hud.deaths))}</Text></Text>
            <Text style={styles.cardText}>💀 {hud.deaths}   ⏱ {fmt(hud.time)}</Text>
            <Pressable style={styles.cardBtn} onPress={() => { play('click'); onExit(); }}>
              <Text style={styles.cardBtnText}>Ir al mapa</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

// Componente aparte para que el reloj no re-renderice todo el juego
function Timer({ stopped, from }: { stopped: boolean; from: number }) {
  const [start] = useState(() => Date.now() - from * 1000);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (stopped) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [stopped]);
  // Ancho fijo: la caja no cambia de tamaño aunque los dígitos sean más anchos
  return <View style={[styles.pill, styles.fixed, { width: 112 }]}><Text style={styles.pillText}>⏱ {fmt((now - start) / 1000)}</Text></View>;
}

// Flecha pixel hecha con filas: siempre centrada (los glifos ◀▶▲ no lo están en todas las fuentes)
function PixelArrow({ dir }: { dir: 'left' | 'right' | 'up' }) {
  const u = 3, rows = 6;
  const rotate = dir === 'up' ? '0deg' : dir === 'left' ? '-90deg' : '90deg';
  return (
    <View style={{ alignItems: 'center', transform: [{ rotate }] }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ width: (1 + i * 2) * u, height: u, backgroundColor: 'rgba(255,244,224,0.85)' }} />
      ))}
    </View>
  );
}

const PAD = 12, BTN = 72, GAP = 14;

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  hud: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 8 },
  fixed: { alignItems: 'center', paddingHorizontal: 0 },
  pill: { backgroundColor: C.ink, borderWidth: 3, borderColor: C.cream, paddingHorizontal: 12, paddingVertical: 5, shadowColor: C.ink, shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 3, height: 3 } },
  alert: { backgroundColor: '#b8243a' },
  pillText: { color: C.cream, fontSize: 16, fontFamily: FONT },
  banner: { position: 'absolute', alignSelf: 'center', width: 340, backgroundColor: 'rgba(245,245,247,0.97)', borderRadius: 18, paddingHorizontal: 16, paddingVertical: 10, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12 },
  bannerApp: { color: '#888', fontSize: 11, fontWeight: '700', marginBottom: 2 },
  bannerText: { color: '#111', fontSize: 16, fontWeight: '600' },
  taunt: { position: 'absolute', color: C.cream, fontSize: 40, fontFamily: FONT_BOLD, textShadowColor: C.ink, textShadowRadius: 0, textShadowOffset: { width: 4, height: 4 } },
  pad: { position: 'absolute', flexDirection: 'row', alignItems: 'flex-end', gap: GAP },
  btn: { width: BTN, height: BTN, backgroundColor: 'rgba(27,23,37,0.15)', borderWidth: 3, borderColor: 'rgba(255,244,224,0.4)', alignItems: 'center', justifyContent: 'center' },
  jump: { width: 84, height: 84 },
  btnOn: { backgroundColor: 'rgba(255,244,224,0.35)', transform: [{ translateY: 3 }] },
  win: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(27,23,37,0.6)', alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: C.cream, paddingHorizontal: 40, paddingVertical: 22, alignItems: 'center', gap: 8, borderWidth: 4, borderColor: C.ink, shadowColor: C.ink, shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 6, height: 6 } },
  cardTitle: { color: C.ink, fontSize: 36, fontFamily: FONT_BOLD },
  stars: { color: C.gold, fontSize: 40, letterSpacing: 6, textShadowColor: C.ink, textShadowRadius: 0, textShadowOffset: { width: 2, height: 2 } },
  cardText: { color: C.ink, fontSize: 18, fontFamily: FONT },
  cardBtn: { marginTop: 10, backgroundColor: C.grass, paddingHorizontal: 28, paddingVertical: 10, borderWidth: 4, borderColor: C.ink, shadowColor: C.ink, shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 4, height: 4 } },
  cardBtnText: { color: C.cream, fontSize: 22, fontFamily: FONT_BOLD },
});
