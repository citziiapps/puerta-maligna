import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Canvas, DashPathEffect, Path, Picture, Skia, createPicture } from '@shopify/react-native-skia';
import { useDerivedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, PixelifySans_500Medium, PixelifySans_700Bold } from '@expo-google-fonts/pixelify-sans';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import Game, { fmt, stars } from './Game';
import { H, LEVELS, W } from './engine';
import { C, drawBackground, drawGround, drawHero, type HeroFrame } from './art';
import { FONT, FONT_BOLD } from './ui';
import { play, sound } from './sfx';
import { NAME_KEY, fetchRanking, fetchSaved, rankingEnabled, submitScores, type Row, type Saved } from './ranking';

// ponytail: tres pantallas con un useState; Expo Router cuando haya rutas profundas o enlaces
type Screen = { name: 'home' } | { name: 'map' } | { name: 'ranking' } | { name: 'game'; level: number };
// Progreso por nombre de nivel: insertar niveles nuevos no descoloca lo ya superado
type Progress = Record<string, { deaths: number; time: number }>;
const PROGRESS_KEY = 'progress.v2';
const ASKED_KEY = 'name.asked'; // ya se le pidió el nombre y lo saltó: no volver a insistir
const PENDING_KEY = 'pending.v1'; // intentos empezados y sin terminar: salir al mapa no reinicia las muertes
const PAGE = 7; // niveles por página del mapa
const firstPending = (progress: Progress) => LEVELS.findIndex((L) => !progress[L.name]); // -1 = todos

export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}

// Solo en desarrollo: EXPO_PUBLIC_UNLOCK_ALL=1 abre todos los niveles del mapa (sin tocar el progreso guardado)
const UNLOCK_ALL = __DEV__ && process.env.EXPO_PUBLIC_UNLOCK_ALL === '1';

// Solo en desarrollo: EXPO_PUBLIC_START=map o game:3 abre directamente esa pantalla
function startScreen(): Screen {
  const v = __DEV__ ? process.env.EXPO_PUBLIC_START : undefined;
  if (v === 'map') return { name: 'map' };
  if (v?.startsWith('game:')) return { name: 'game', level: Number(v.slice(5)) };
  return { name: 'home' };
}

function Root() {
  const [screen, setScreen] = useState<Screen>(startScreen);
  const [progress, setProgress] = useState<Progress>({});
  const [pending, setPending] = useState<Progress>({});
  const [page, setPage] = useState(0);
  const [muted, setMuted] = useState(false);
  const [fontsLoaded, fontError] = useFonts({ PixelifySans_500Medium, PixelifySans_700Bold });
  // Oculta el splash en cuanto hay algo que mostrar (o si las fuentes fallan)
  useEffect(() => {
    if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    AsyncStorage.multiGet([PROGRESS_KEY, 'muted', 'progress', PENDING_KEY]).then(([[, p], [, m], [, old], [, pend]]) => {
      if (pend) setPending(JSON.parse(pend));
      // ponytail: migra el progreso antiguo (por número, 9 niveles originales); borrar cuando ya no haga falta
      const OLD = ['Confía en el suelo', 'Puerta tímida', 'Espejo', 'Mira arriba', 'Al revés', 'Mando loco', 'Cinta', 'Muro', 'Desconfía'];
      if (!p && old) p = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(old)).map(([i, r]) => [OLD[Number(i)], r])));
      if (p) {
        const saved: Progress = JSON.parse(p);
        setProgress(saved);
        setPage(Math.floor(Math.max(0, firstPending(saved)) / PAGE)); // el mapa abre donde vas
        submitScores(saved); // sincroniza lo que no llegó a subirse (sin red, o anterior al ranking)
      } else if (rankingEnabled) {
        // Sin progreso local (app recién instalada o reinstalada): recupera el guardado en el servidor
        // ponytail: si reinstala sin red y juega antes de tener conexión, ya no se recupera; fusionar siempre al arrancar si pasa
        fetchSaved().then(({ scores, name }) => {
          if (name) AsyncStorage.setItem(NAME_KEY, name); // reinstalación: recupera también el nombre
          if (!Object.keys(scores).length) return;
          setProgress((prev) => {
            const next = { ...scores, ...prev }; // lo jugado mientras cargaba manda
            AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
            setPage(Math.floor(Math.max(0, firstPending(next)) / PAGE));
            return next;
          });
        }, () => {});
      }
      sound.muted = m === '1';
      setMuted(sound.muted);
    });
  }, []);

  const toggleMute = () => {
    sound.muted = !sound.muted;
    setMuted(sound.muted);
    AsyncStorage.setItem('muted', sound.muted ? '1' : '0');
    play('click');
  };

  const savePending = useCallback((level: number, r: { deaths: number; time: number } | null) => {
    setPending((prev) => {
      const { [LEVELS[level].name]: _, ...rest } = prev;
      const next = r ? { ...rest, [LEVELS[level].name]: r } : rest;
      AsyncStorage.setItem(PENDING_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const onComplete = useCallback((level: number, r: { deaths: number; time: number }) => {
    savePending(level, null); // intento terminado: el próximo empieza de cero
    setProgress((prev) => {
      const name = LEVELS[level].name;
      const old = prev[name];
      // Guarda el mejor resultado: menos muertes y, si empata, menos tiempo
      const better = !old || r.deaths < old.deaths || (r.deaths === old.deaths && r.time < old.time);
      const next = better ? { ...prev, [name]: r } : prev;
      AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
      if (better) submitScores(next);
      return next;
    });
  }, [savePending]);

  // JUGAR: si hay ranking y aún no tiene nombre (ni lo saltó antes), lo pide en una ventana
  const [askName, setAskName] = useState(false);
  const onPlay = async () => {
    if (rankingEnabled) {
      const [[, name], [, asked]] = await AsyncStorage.multiGet([NAME_KEY, ASKED_KEY]);
      // sin copia local, puede que ya tenga nombre en el servidor (instalaciones anteriores)
      const remote = name || asked ? null : await fetchSaved().then((p) => p.name, () => null);
      if (remote) AsyncStorage.setItem(NAME_KEY, remote);
      else if (!name && !asked) return setAskName(true);
    }
    setScreen({ name: 'map' });
  };
  const onName = (name: string | null) => {
    setAskName(false);
    if (name) { AsyncStorage.setItem(NAME_KEY, name); submitScores(progress, name); }
    else AsyncStorage.setItem(ASKED_KEY, '1'); // puede ponerlo más tarde en RANKING
    setScreen({ name: 'map' });
  };

  const mapPoints = useMapPoints();
  const justWon = useRef(false); // al salir tras superar el nivel, el mapa abre en la vista del siguiente

  return (
    // Color de respaldo: si el lienzo tarda en pintar, nunca se ve blanco
    <View style={styles.root}>
      <StatusBar hidden />
      {/* Un solo lienzo de fondo para todas las pantallas: nunca se desmonta */}
      <Scenery screen={screen.name} mapPoints={mapPoints.slice(0, Math.min(PAGE, LEVELS.length - page * PAGE))} />
      {(fontsLoaded || fontError) && screen.name === 'home' && <Home progress={progress} muted={muted} onMute={toggleMute} onPlay={onPlay} onRanking={() => setScreen({ name: 'ranking' })} />}
      {askName && <NameModal onDone={onName} />}
      {(fontsLoaded || fontError) && screen.name === 'ranking' && <Ranking progress={progress} onBack={() => setScreen({ name: 'home' })} />}
      {(fontsLoaded || fontError) && screen.name === 'map' && <LevelMap pts={mapPoints} page={page} onPage={setPage} progress={progress} onBack={() => setScreen({ name: 'home' })} onPick={(level) => setScreen({ name: 'game', level })} />}
      {(fontsLoaded || fontError) && screen.name === 'game' && (
        <Game
          key={screen.level}
          level={screen.level}
          carry={pending[LEVELS[screen.level].name]}
          onAttempt={(r) => savePending(screen.level, r)}
          onExit={() => {
            const next = justWon.current ? Math.min(screen.level + 1, LEVELS.length - 1) : screen.level;
            justWon.current = false;
            setPage(Math.floor(next / PAGE)); setScreen({ name: 'map' });
          }}
          onComplete={(r) => { justWon.current = true; onComplete(screen.level, r); }}
        />
      )}
    </View>
  );
}

// Posiciones de los niveles en el mapa: zigzag dentro del área segura
function useMapPoints() {
  const { width, height } = useWindowDimensions();
  const ins = useSafeAreaInsets();
  return useMemo(() => {
    const left = ins.left + 70, right = width - ins.right - 70, n = PAGE;
    return Array.from({ length: PAGE }, (_, i) => ({ x: left + (i * (right - left)) / (n - 1), y: height * 0.56 + (i % 2 ? -1 : 1) * height * 0.16 }));
  }, [width, height, ins.left, ins.right]);
}

function Scenery({ screen, mapPoints }: { screen: Screen['name']; mapPoints: { x: number; y: number }[] }) {
  const { width, height } = useWindowDimensions();
  const kc = Math.max(width / W, height / H);
  const ox = (width - W * kc) / 2, oy = (height - H * kc) / 2;
  const ground = screen === 'home';

  const bg = useMemo(() => createPicture((c) => {
    c.translate(ox, oy);
    c.scale(kc, kc);
    drawBackground(c);
    if (ground) drawGround(c, -10, 300, W + 20, 110);
  }), [ox, oy, kc, ground]);

  // Personaje del home: camina por el suelo de lado a lado y da saltitos
  const t = useSharedValue(0);
  const showHero = useSharedValue(ground);
  useEffect(() => { showHero.value = ground; }, [ground, showHero]);
  useFrameCallback((f) => { t.value = f.timeSinceFirstFrame / 1000; });
  const hero = useDerivedValue(() => {
    const time = t.value, on = showHero.value;
    return createPicture((c) => {
      if (!on) return;
      const S = 4; // tamaño de cada píxel del sprite grande
      const walkX = -250 + Math.sin(time * 0.6) * 100; // pasea a la izquierda del botón JUGAR
      const facing = Math.cos(time * 0.6) >= 0 ? 1 : -1;
      const hop = Math.max(0, Math.sin(time * 2.4)) ** 2 * 30;
      const frames: HeroFrame[] = ['walkA', 'idle', 'walkB', 'idle'];
      const f: HeroFrame = hop > 1 ? 'jump' : time % 4 < 0.12 ? 'blink' : frames[Math.floor(time * 8) % 4];
      const p = Skia.Paint();
      p.setAntiAlias(false);
      c.translate(ox, oy);
      c.scale(kc, kc);
      drawHero(c, p, W / 2 - 20 + walkX, 300 - 14 * S - hop, f, facing, 1, 1, S);
    });
  });

  const path = useMemo(() => {
    const b = Skia.PathBuilder.Make().moveTo(mapPoints[0].x, mapPoints[0].y);
    for (let i = 1; i < mapPoints.length; i++) {
      const a = mapPoints[i - 1], z = mapPoints[i], mx = (a.x + z.x) / 2;
      b.cubicTo(mx, a.y, mx, z.y, z.x, z.y);
    }
    return b.build();
  }, [mapPoints]);

  return (
    <Canvas style={StyleSheet.absoluteFill}>
      <Picture picture={bg} />
      <Picture picture={hero} />
      {screen === 'map' && (
        <Path path={path} style="stroke" strokeWidth={6} strokeCap="butt" color={C.cream}>
          <DashPathEffect intervals={[6, 10]} />
        </Path>
      )}
    </Canvas>
  );
}

function Home({ progress, muted, onMute, onPlay, onRanking }: { progress: Progress; muted: boolean; onMute: () => void; onPlay: () => void; onRanking: () => void }) {
  const ins = useSafeAreaInsets();
  const done = Object.keys(progress).length;
  const totalStars = Object.values(progress).reduce((n, r) => n + stars(r.deaths), 0);
  return (
    <View style={[styles.full, { paddingTop: ins.top + 14, paddingBottom: ins.bottom + 14 }]}>
      <Text style={styles.title}>PUERTA MALIGNA</Text>
      <Text style={styles.subtitle}>el nivel miente · tú mueres · repites</Text>
      <View style={{ flex: 1 }} />
      <Pressable style={({ pressed }) => [styles.playBtn, pressed && styles.pressed]} onPress={() => { play('click'); onPlay(); }}>
        <Text style={styles.playText}>JUGAR</Text>
      </Pressable>
      <View style={styles.statsBox}>
        <Text style={styles.stats}>{done}/{LEVELS.length} niveles   ★ {totalStars}/{LEVELS.length * 3}</Text>
      </View>
      <Pressable style={({ pressed }) => [styles.corner, { top: ins.top + 14, right: ins.right + 14 }, pressed && styles.pressed]} onPress={onMute} hitSlop={10}>
        <Text style={styles.cornerText}>{muted ? 'SIN SONIDO' : 'SONIDO'}</Text>
      </Pressable>
      {rankingEnabled && (
        <Pressable style={({ pressed }) => [styles.corner, { top: ins.top + 14, left: ins.left + 14 }, pressed && styles.pressed]} onPress={() => { play('click'); onRanking(); }} hitSlop={10}>
          <Text style={styles.cornerText}>RANKING</Text>
        </Pressable>
      )}
    </View>
  );
}

// Ventana para pedir el nombre del ranking la primera vez que se pulsa JUGAR
function NameModal({ onDone }: { onDone: (name: string | null) => void }) {
  const [draft, setDraft] = useState('');
  const name = draft.trim().slice(0, 16);
  const ok = () => { if (!name) return; play('click'); onDone(name); };
  return (
    <Modal transparent animationType="fade" supportedOrientations={['landscape']} onRequestClose={() => onDone(null)}>
      <View style={styles.modalBack}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>¿CÓMO TE LLAMAS?</Text>
          <Text style={styles.modalText}>Tu nombre saldrá en el ranking</Text>
          <TextInput
            style={[styles.nameInput, { width: 260, marginTop: 12 }]} value={draft} onChangeText={setDraft} onSubmitEditing={ok}
            placeholder="Tu nombre" placeholderTextColor={C.rockLight} maxLength={16} autoCorrect={false} autoFocus returnKeyType="done"
          />
          <View style={styles.modalRow}>
            <Pressable style={({ pressed }) => [styles.modalBtn, { backgroundColor: C.rock }, pressed && styles.pressed]} onPress={() => { play('click'); onDone(null); }}>
              <Text style={styles.modalBtnText}>AHORA NO</Text>
            </Pressable>
            <Pressable disabled={!name} style={({ pressed }) => [styles.modalBtn, !name && styles.dim, pressed && styles.pressed]} onPress={ok}>
              <Text style={styles.modalBtnText}>JUGAR</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// Ranking general: top 50 y tu nombre (sin nombre no se publica nada)
function Ranking({ progress, onBack }: { progress: Progress; onBack: () => void }) {
  const ins = useSafeAreaInsets();
  const [me, setMe] = useState<Saved>();
  const [draft, setDraft] = useState('');
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState(false);
  const fetchRows = useCallback(() => fetchRanking().then(setRows, () => setError(true)), []);
  const load = () => { setError(false); fetchRows(); };
  useEffect(() => { fetchSaved().then((p) => { setMe(p); setDraft(p.name ?? ''); }, () => {}); fetchRows(); }, [fetchRows]);

  const save = async () => {
    const name = draft.trim().slice(0, 16);
    if (!me || !name || name === me.name) return;
    play('click');
    setMe({ ...me, name });
    AsyncStorage.setItem(NAME_KEY, name);
    await submitScores(progress, name);
    load();
  };

  return (
    <View style={[styles.full, { paddingTop: ins.top + 12, paddingBottom: ins.bottom + 8, paddingLeft: ins.left + 14, paddingRight: ins.right + 14 }]}>
      <View style={[styles.mapHeader, { top: ins.top + 12, left: ins.left + 14 }]}>
        <Pressable style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]} onPress={() => { play('click'); onBack(); }} hitSlop={10}>
          <Text style={styles.backText}>{'<'}</Text>
        </Pressable>
        <Text style={styles.mapTitle}>RANKING</Text>
      </View>
      <View style={styles.nameRow}>
        <TextInput
          style={styles.nameInput} value={draft} onChangeText={setDraft} onSubmitEditing={save} onBlur={save}
          placeholder="Tu nombre" placeholderTextColor={C.rockLight} maxLength={16} autoCorrect={false} returnKeyType="done"
        />
        {!me?.name && <Text style={styles.hint}>pon un nombre para aparecer</Text>}
      </View>
      <View style={styles.board}>
        {error ? (
          <Pressable onPress={load}><Text style={styles.rowText}>Sin conexión. Toca para reintentar</Text></Pressable>
        ) : !rows ? (
          <ActivityIndicator color={cream} />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(r) => r.id}
            ListEmptyComponent={<Text style={styles.rowText}>Nadie todavía. ¡Sé el primero!</Text>}
            renderItem={({ item, index }) => (
              <View style={[styles.row, item.id === me?.id && styles.rowMe]}>
                <Text style={[styles.rowText, { width: 36 }]}>{index + 1}</Text>
                <Text style={[styles.rowText, { flex: 1 }]} numberOfLines={1}>{item.name}</Text>
                <Text style={[styles.rowText, { color: C.gold, width: 70 }]}>★ {item.stars}</Text>
                <Text style={[styles.rowText, { width: 60 }]}>{item.levels}/{LEVELS.length}</Text>
                <Text style={[styles.rowText, { width: 70 }]}>💀 {item.deaths}</Text>
                <Text style={[styles.rowText, { width: 80, textAlign: 'right' }]}>{fmt(item.time)}</Text>
              </View>
            )}
          />
        )}
      </View>
    </View>
  );
}

function LevelMap({ pts, page, onPage, progress, onBack, onPick }: {
  pts: { x: number; y: number }[]; page: number; onPage: (p: number) => void; progress: Progress; onBack: () => void; onPick: (level: number) => void;
}) {
  const ins = useSafeAreaInsets();
  const next = firstPending(progress);
  // Abierto todo hasta uno después del nivel más avanzado superado (aunque haya huecos sin superar antes)
  const furthest = LEVELS.reduce((m, L, i) => (progress[L.name] ? i : m), -1);
  const pages = Math.ceil(LEVELS.length / PAGE);
  const turn = (d: number) => { play('click'); onPage(page + d); };
  return (
    <View style={styles.full}>
      <View style={[styles.mapHeader, { top: ins.top + 12, left: ins.left + 14 }]}>
        <Pressable style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]} onPress={() => { play('click'); onBack(); }} hitSlop={10}>
          <Text style={styles.backText}>{'<'}</Text>
        </Pressable>
        <Text style={styles.mapTitle}>MAPA</Text>
      </View>
      <View style={[styles.mapHeader, { top: ins.top + 12, right: ins.right + 14 }]}>
        <Pressable disabled={page === 0} style={({ pressed }) => [styles.backBtn, page === 0 && styles.dim, pressed && styles.pressed]} onPress={() => turn(-1)} hitSlop={10}>
          <Text style={styles.backText}>{'<'}</Text>
        </Pressable>
        <Text style={styles.pageText}>{page + 1}/{pages}</Text>
        <Pressable disabled={page === pages - 1} style={({ pressed }) => [styles.backBtn, page === pages - 1 && styles.dim, pressed && styles.pressed]} onPress={() => turn(1)} hitSlop={10}>
          <Text style={styles.backText}>{'>'}</Text>
        </Pressable>
      </View>
      {LEVELS.slice(page * PAGE, page * PAGE + PAGE).map((L, j) => {
        const i = page * PAGE + j;
        const r = progress[L.name];
        const open = UNLOCK_ALL || i <= furthest + 1;
        const current = i === next;
        return (
          <Pressable
            key={i}
            disabled={!open}
            onPress={() => { play('click'); onPick(i); }}
            style={({ pressed }) => [styles.node, { left: pts[j].x - 80, top: pts[j].y - 32 }, pressed && styles.pressed]}
          >
            <View style={[styles.nodeBox, r ? styles.nodeDone : current ? styles.nodeCurrent : !open && styles.nodeLocked]}>
              <Text style={[styles.nodeNum, !open && { color: C.rockLight }]}>{open ? i + 1 : '?'}</Text>
            </View>
            {r && <Text style={styles.nodeStars}>{'★'.repeat(stars(r.deaths))}<Text style={{ color: C.rockDark }}>{'★'.repeat(3 - stars(r.deaths))}</Text></Text>}
            {open && <Text style={styles.nodeName} numberOfLines={1}>{L.name}</Text>}
            {r && <Text style={styles.nodeInfo}>x{r.deaths}  {fmt(r.time)}</Text>}
          </Pressable>
        );
      })}
      {next === -1 && <Text style={[styles.allDone, { bottom: ins.bottom + 16 }]}>¡Has superado todos los niveles!</Text>}
    </View>
  );
}

const ink = C.ink, cream = C.cream;
const hardShadow = (d: number) => ({ shadowColor: ink, shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: d, height: d } });
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.sky[2] },
  full: { ...StyleSheet.absoluteFill, alignItems: 'center' },
  pressed: { transform: [{ translateY: 3 }] },
  title: { color: C.gold, fontSize: 52, fontFamily: FONT_BOLD, letterSpacing: 2, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 5, height: 5 } },
  subtitle: { color: cream, fontSize: 18, fontFamily: FONT, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 2, height: 2 } },
  playBtn: { backgroundColor: C.grass, paddingHorizontal: 54, paddingVertical: 8, borderWidth: 4, borderColor: ink, ...hardShadow(6) },
  playText: { color: cream, fontSize: 36, fontFamily: FONT_BOLD, letterSpacing: 3, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 3, height: 3 } },
  statsBox: { marginTop: 14, backgroundColor: ink, paddingHorizontal: 12, paddingVertical: 3 },
  stats: { color: cream, fontSize: 16, fontFamily: FONT },
  corner: { position: 'absolute', backgroundColor: ink, borderWidth: 3, borderColor: cream, paddingHorizontal: 12, paddingVertical: 6, ...hardShadow(3) },
  cornerText: { color: cream, fontSize: 14, fontFamily: FONT },
  mapHeader: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 14 },
  backBtn: { backgroundColor: ink, borderWidth: 3, borderColor: cream, width: 46, height: 46, alignItems: 'center', justifyContent: 'center', ...hardShadow(3) },
  backText: { color: cream, fontSize: 26, fontFamily: FONT_BOLD },
  mapTitle: { color: C.gold, fontSize: 36, fontFamily: FONT_BOLD, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 3, height: 3 } },
  node: { position: 'absolute', width: 160, alignItems: 'center' },
  nodeBox: { width: 64, height: 64, backgroundColor: cream, borderWidth: 4, borderColor: ink, alignItems: 'center', justifyContent: 'center', ...hardShadow(4) },
  nodeDone: { backgroundColor: C.grassLight },
  nodeCurrent: { backgroundColor: C.gold, transform: [{ scale: 1.15 }] },
  nodeLocked: { backgroundColor: C.rock },
  nodeNum: { color: ink, fontSize: 30, fontFamily: FONT_BOLD },
  nodeStars: { color: C.gold, fontSize: 15, marginTop: 6, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 1, height: 1 } },
  nodeName: { marginTop: 4, color: cream, fontSize: 13, fontFamily: FONT, backgroundColor: ink, paddingHorizontal: 4 },
  nodeInfo: { color: cream, fontSize: 12, fontFamily: FONT, backgroundColor: ink, paddingHorizontal: 4 },
  dim: { opacity: 0.35 },
  pageText: { color: cream, fontSize: 22, fontFamily: FONT_BOLD, textShadowColor: ink, textShadowRadius: 0, textShadowOffset: { width: 2, height: 2 } },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, marginLeft: 260, alignSelf: 'flex-start' },
  nameInput: { backgroundColor: cream, borderWidth: 3, borderColor: ink, color: ink, fontFamily: FONT_BOLD, fontSize: 18, width: 200, paddingHorizontal: 8, paddingVertical: 4 },
  hint: { color: cream, fontSize: 14, fontFamily: FONT, backgroundColor: ink, paddingHorizontal: 4 },
  board: { flex: 1, alignSelf: 'stretch', marginTop: 14, backgroundColor: ink, borderWidth: 3, borderColor: cream, padding: 8, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingHorizontal: 6 },
  rowMe: { backgroundColor: C.grass },
  rowText: { color: cream, fontSize: 16, fontFamily: FONT },
  modalBack: { flex: 1, backgroundColor: 'rgba(27,23,37,0.7)', alignItems: 'center', justifyContent: 'center' },
  modalCard: { backgroundColor: ink, borderWidth: 4, borderColor: cream, paddingHorizontal: 28, paddingVertical: 18, alignItems: 'center', ...hardShadow(6) },
  modalTitle: { color: C.gold, fontSize: 28, fontFamily: FONT_BOLD, textShadowColor: '#000', textShadowRadius: 0, textShadowOffset: { width: 2, height: 2 } },
  modalText: { color: cream, fontSize: 15, fontFamily: FONT, marginTop: 4 },
  modalRow: { flexDirection: 'row', gap: 14, marginTop: 16 },
  modalBtn: { backgroundColor: C.grass, borderWidth: 3, borderColor: cream, paddingHorizontal: 18, paddingVertical: 6, ...hardShadow(3) },
  modalBtnText: { color: cream, fontSize: 18, fontFamily: FONT_BOLD },
  allDone: { position: 'absolute', color: cream, fontSize: 20, fontFamily: FONT_BOLD, backgroundColor: ink, paddingHorizontal: 10 },
});
