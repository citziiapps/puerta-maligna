// Motor del juego: funciones puras marcadas 'worklet' para correr en el hilo de UI.
// Mundo virtual de 800x400; App.tsx lo escala a la pantalla.

export const W = 800;
export const H = 400;
const FLOOR = 340;
const PW = 20, PH = 28; // tamaño del jugador
const SPEED = 220, JUMP = 520, GRAVITY = 1500;
const COYOTE = 0.1, BUFFER = 0.12, DEATH_PAUSE = 0.7;

type Rect = { x: number; y: number; w: number; h: number };
// hidden: invisible hasta que lo tocas · push: cinta transportadora · breakable: se rompe agitando el móvil
type Solid = Rect & { id: string; falling?: boolean; hidden?: boolean; push?: number; breakable?: boolean; toX?: number; toY?: number; speed?: number }; // toX/toY: se desliza hasta ahí
// vy: cae (techo aplastante) · block: se dibuja como bloque en vez de pinchos
// fake: puerta falsa (se dibuja como puerta, sin destellos, y mata)
type Hazard = Rect & { vy?: number; block?: boolean; toX?: number; down?: boolean; fake?: boolean }; // toX: se desliza hasta esa x · down: cuelgan del techo
// jumpFrom: se dispara al saltar con el centro del jugador pasada esa x · landPast: al estar en el suelo pasada esa x
// backPast: con el nivel ya girado, al volver hacia la izquierda por debajo de esa x
// zone: el centro del jugador entra en ese rectángulo (en niveles verticales, para saber en qué piso estás); ground: solo pisándolo
type Trigger = { x: number } | { nearDoor: number } | { jumpFrom: number } | { landPast: number } | { backPast: number } | { zone: Rect; ground?: boolean } | { broken: true }; // broken: al romper el muro agitando
type Trap = { trigger: Trigger } & (
  | { action: 'dropFloor'; target: string }
  | { action: 'spawnSpikes'; at: Hazard }
  | { action: 'moveDoor'; dx: number }
  | { action: 'invertControls'; secs: number }
  | { action: 'flipGravity'; secs: number }
  | { action: 'swapButtons' }
  | { action: 'tilt'; secs: number }
  | { action: 'rotate'; deg: number }
  | { action: 'notify'; text: string } // notificación falsa
  | { action: 'moveSpikes'; index: number; dx: number } // los pinchos se apartan... hacia donde caes
  | { action: 'moveFloor'; target: string; dx?: number; dy?: number; speed?: number } // un trozo de suelo se desliza (el hueco cambia de sitio; con dy, ascensor)
  | { action: 'pushFloor'; target: string; push: number } // la cinta cambia de sentido (o un suelo normal se vuelve cinta)
  | { action: 'dropSpikes'; index: number } // los pinchos que cuelgan del techo caen
);
// height: niveles verticales más altos que la pantalla (la cámara sigue al jugador) · spawn: posición inicial
type Level = { name: string; door: Rect; solids: Solid[]; hazards?: Hazard[]; traps: Trap[]; height?: number; spawn?: [number, number] };
// Cuánto se sube la vista (solo dibujo) para que el suelo no quede bajo los controles
export const LIFT = 60;
const SPAWN: [number, number] = [40, 300]; // todos los niveles empiezan igual

const floor = (id: string, x: number, w: number, extra?: Partial<Solid>): Solid => ({ id, x, y: FLOOR, w, h: 60, ...extra });
const ceiling: Solid = { id: 'top', x: 0, y: 0, w: W, h: 40 };
// techo bajo (base en 120): con la vista subida sigue visible bajo el marcador
const lowCeiling = (): Solid => ({ id: 'top', x: 0, y: -60, w: W, h: 180 });
const door = (x: number): Rect => ({ x, y: FLOOR - 40, w: 28, h: 40 });
const spikes = (x: number, w: number, y = FLOOR - 15): Rect => ({ x, y, w, h: 15 });
const pit = (x: number, w: number): Rect => ({ x, y: H - 15, w, h: 15 });
// Roca que cae sobre la zona x..x+100 cuando ya tienes 15 px dentro (centro en x+5). Tarda 0,35 s en llegar a la cabeza:
// cruzar la zona hacia delante (105 px) tarda 0,48 s, así que corriendo, saltando, a pasitos o parado te aplasta.
// Retroceder esos 15 px tarda 0,07 s: la única salida es dispararla y volver atrás.
const rock = (x: number): Trap => ({ trigger: { x: x + 5 }, action: 'spawnSpikes', at: { x, y: -80, w: 100, h: 80, vy: 900, block: true } });
// Niveles verticales: pisos de 20 de grosor, separados 130 (se sube con escalones de 65; el techo deja saltos casi completos)
const tier = (id: string, x: number, y: number, w: number, extra?: Partial<Solid>): Solid => ({ id, x, y, w, h: 20, ...extra });
const stepUp = (id: string, x: number, y: number, w = 140): Solid => ({ id, x, y: y - 65, w, h: 65 });
const doorAt = (x: number, y: number): Rect => ({ x, y: y - 40, w: 28, h: 40 });
const fakeDoor = (x: number, y: number): Hazard => ({ ...doorAt(x, y), fake: true });
const hang = (x: number, y: number, w = 30): Hazard => ({ x, y, w, h: 15, down: true }); // pinchos colgando bajo un techo en y
// Cámara: el jugador queda a esta altura de la vista
const CAM = 270;
const camFor = (L: Level, y: number) => {
  'worklet';
  return Math.max(0, Math.min((L.height ?? H) - H, y - CAM));
};

export const LEVELS: Level[] = [
  {
    name: 'Confía en el suelo', door: door(720),
    // El trozo que cae mide 100: con un salto normal desde el borde se cruza (salto máximo: 150)
    // Hueco a medio camino entre el inicio (40) y donde estaba (400): pilla antes de lo esperado
    solids: [floor('a', 0, 220), floor('b', 220, 100), floor('c', 320, 480)],
    traps: [{ trigger: { x: 230 }, action: 'dropFloor', target: 'b' }],
  },
  {
    name: 'Dos veces', door: door(720),
    // Ya sabes que el suelo cae... ahora caen dos trozos
    // El primero casi al salir; el segundo pegado a la puerta, cuando ya te confías
    solids: [floor('a', 0, 120), floor('b', 120, 80), floor('c', 200, 420), floor('d', 620, 80), floor('e', 700, 100)],
    traps: [
      { trigger: { x: 130 }, action: 'dropFloor', target: 'b' },
      { trigger: { x: 630 }, action: 'dropFloor', target: 'd' },
    ],
  },
  {
    name: 'Tres veces', door: door(740),
    // Tres trozos: uno cae bajo tus pies, otro antes de que llegues y el último justo al aterrizar
    // Los tres seguidos en el centro, con islas de 60 entre ellos: sin tiempo para pensar
    solids: [floor('a', 0, 220), floor('b', 220, 80), floor('c', 300, 60), floor('d', 360, 80), floor('e', 440, 60), floor('f', 500, 80), floor('g', 580, 220)],
    traps: [
      { trigger: { x: 230 }, action: 'dropFloor', target: 'b' },
      { trigger: { x: 310 }, action: 'dropFloor', target: 'd' },
      { trigger: { x: 510 }, action: 'dropFloor', target: 'f' },
    ],
  },
  {
    name: 'Puerta tímida', door: door(560),
    solids: [floor('a', 0, 800)],
    traps: [
      // Salen 60 px por delante (0,27 s): da tiempo a reaccionar, no es pura memoria
      { trigger: { x: 270 }, action: 'spawnSpikes', at: spikes(340, 40) },
      // La puerta huye cuando ya la tocas y salen pinchos bajo tus pies: andando, mueres seguro.
      // nearDoor 30: salta con el jugador en 534-554, justo antes de tocar la puerta (560); los pinchos
      // (540-570) lo pillan aunque vaya despacio. Única salida: llegar saltando.
      // Va antes de moveDoor: si la puerta se mueve primero, ya no estás "cerca" y no saltaría.
      { trigger: { nearDoor: 30 }, action: 'spawnSpikes', at: spikes(540, 30) },
      { trigger: { nearDoor: 30 }, action: 'moveDoor', dx: 190 },
    ],
  },
  {
    name: 'Más pinchos', door: door(740),
    // Los pinchos salen de la nada, tres veces seguidas
    solids: [floor('a', 0, 800)],
    traps: [
      // Pegado al inicio: el jugador ocupa 40-60; en cuanto avanza (x>42) salen en 62 y los toca ya.
      // Única salida: salir saltando desde el primer momento.
      { trigger: { x: 52 }, action: 'spawnSpikes', at: spikes(62, 30) },
      { trigger: { x: 400 }, action: 'spawnSpikes', at: spikes(460, 30) },
      // Tan cerca del 2.º que, si lo saltas con un salto largo, sale justo donde aterrizas
      { trigger: { x: 520 }, action: 'spawnSpikes', at: spikes(580, 30) },
    ],
  },
  {
    name: 'Pinchos traviesos', door: door(740),
    // Saltas los pinchos que ves... y salen otros donde ibas a caer. Mejor saltitos cortos.
    // Los 4 apiñados antes de la puerta, con huecos de 55 (el jugador mide 20): hay que frenar en el aire.
    solids: [floor('a', 0, 800)],
    hazards: [spikes(360, 30), spikes(530, 30)],
    traps: [
      { trigger: { x: 390 }, action: 'spawnSpikes', at: spikes(445, 30) },
      // Pegado a la puerta (740); sale cuando ya casi llegas (~25 px): andando lo pisas, hay que llegar saltando
      { trigger: { x: 670 }, action: 'spawnSpikes', at: spikes(705, 30) },
    ],
  },
  {
    name: 'Puerta muy tímida', door: door(380),
    // La puerta huye dos veces, y la segunda deja pinchos en su sitio
    solids: [floor('a', 0, 800)],
    traps: [
      { trigger: { x: 330 }, action: 'moveDoor', dx: 200 },
      // 2.ª huida cuando ya la tocas (puerta en 580; el jugador la tocaría en x>560): salta con el
      // jugador en 555-575 y los pinchos (560-590) lo pillan aunque vaya despacio. Hay que llegar saltando.
      { trigger: { x: 565 }, action: 'moveDoor', dx: 160 },
      { trigger: { x: 565 }, action: 'spawnSpikes', at: spikes(560, 30) },
      // Y otros pegados a la puerta final (740), cuando ya casi llegas: otra vez hay que llegar saltando
      { trigger: { x: 670 }, action: 'spawnSpikes', at: spikes(705, 30) },
    ],
  },
  {
    name: 'Puerta falsa', door: doorAt(650, 200),
    // Dos alturas: abajo, la puerta de siempre (740)... falsa, sin destellos, y mata.
    // La de verdad está arriba, en la plataforma alta. Se sube por 'p1' (70 de altura cada salto).
    solids: [floor('a', 0, 800), { id: 'p1', x: 340, y: 270, w: 120, h: 20 }, { id: 'p2', x: 560, y: 200, w: 140, h: 20 }],
    hazards: [fakeDoor(740, FLOOR)],
    traps: [
      // Subiendo a p1, salen pinchos en el suelo bajo el salto a p2: si te quedas corto, caes encima
      { trigger: { zone: { x: 340, y: 200, w: 120, h: 80 } }, action: 'spawnSpikes', at: spikes(470, 80) },
    ],
  },
  {
    name: 'Espejo', door: door(740),
    // Al invertirse, cae el suelo justo detrás (200-248; el jugador está en 240-260):
    // si sigues pulsando "derecha", retrocedes y caes
    solids: [floor('a', 0, 200), floor('h', 200, 48), floor('a2', 248, 52), floor('b', 380, 160), floor('c', 620, 180)],
    hazards: [pit(300, 80), pit(540, 80)],
    traps: [
      { trigger: { x: 250 }, action: 'invertControls', secs: Infinity },
      { trigger: { x: 250 }, action: 'dropFloor', target: 'h' },
      { trigger: { x: 600 }, action: 'spawnSpikes', at: spikes(660, 30) },
    ],
  },
  {
    name: 'Espejo roto', door: door(740),
    // Se invierten... y nada más aterrizar del primer salto, vuelven a la normalidad
    // El 2.º hueco se mueve: al saltarlo desde el borde, el trozo 'c1' tapa el hueco (560-640)
    // y se abre otro en 640-720, justo donde cae un salto completo. Solución: saltito sobre c1 y luego saltar.
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c1', 640, 80), floor('c', 720, 80)],
    hazards: [pit(300, 80), pit(560, 160)],
    traps: [
      { trigger: { x: 200 }, action: 'invertControls', secs: Infinity },
      { trigger: { landPast: 380 }, action: 'invertControls', secs: 0 },
      { trigger: { jumpFrom: 500 }, action: 'moveFloor', target: 'c1', dx: -80 },
    ],
  },
  {
    name: 'Mira arriba', door: door(740),
    // Bloque invisible sobre el foso: su base (276) queda a 36 de la cabeza, así que cualquier salto choca
    // y caes al foso. Su parte de arriba (262) se alcanza con un salto completo (sube 86, hacen falta 78).
    // Centrado sobre el foso, sobresale 60 por cada lado (460-660): no se puede rodear saltando, hay que subirse encima.
    solids: [floor('a', 0, 520), floor('b', 600, 200), { id: 'h', x: 460, y: 262, w: 200, h: 14, hidden: true }],
    hazards: [pit(520, 80)],
    // La roca cae cuando ya estás debajo (zona 310-410), en el suelo o saltando: seguir adelante o
    // quedarte quieto te aplasta. Ver "rock" más arriba: la única salida es retroceder.
    traps: [rock(310)],
  },
  {
    name: 'Lluvia de rocas', door: door(740),
    // Tres rocas como en "Mira arriba": caen cuando ya estás debajo. Hay que retroceder ante cada una.
    solids: [floor('a', 0, 800)],
    traps: [
      rock(180), rock(400), rock(620),
    ],
  },
  {
    name: 'Al revés', door: door(764),
    // Techo más bajo (base en 120) para que con la vista subida no quede tapado por el marcador
    solids: [floor('a', 0, 800), lowCeiling()],
    hazards: [spikes(300, 220), { x: 420, y: 120, w: 30, h: 15, down: true }], // pinchos colgando del techo
    traps: [
      { trigger: { x: 120 }, action: 'notify', text: '🔋 Batería baja: 2%' },
      { trigger: { x: 250 }, action: 'flipGravity', secs: 1.8 },
    ],
  },
  {
    name: 'Montaña rusa', door: door(764),
    // La gravedad se invierte dos veces. Por el techo se camina en x~253-363 y luego ~641-780 (la 2.ª dura 1,5 s para que el hueco mate):
    // en la 1.ª salen pinchos colgando ahí; en la 2.ª se cae un trozo de techo y queda un hueco al vacío.
    solids: [floor('a', 0, 800), { ...lowCeiling(), w: 680 }, { ...lowCeiling(), id: 'top2', x: 680, w: 90 }, { ...lowCeiling(), id: 'top3', x: 770, w: 30 }],
    // Entre las dos inversiones hay suelo de sobra: aterrizas y caminas antes de volver a subir
    hazards: [spikes(220, 140), spikes(620, 90)],
    traps: [
      { trigger: { x: 150 }, action: 'flipGravity', secs: 1 },
      { trigger: { x: 150 }, action: 'spawnSpikes', at: { x: 300, y: 120, w: 30, h: 15, down: true } },
      { trigger: { x: 540 }, action: 'flipGravity', secs: 1.5 },
      { trigger: { x: 540 }, action: 'dropFloor', target: 'top2' },
    ],
  },
  {
    name: 'Mando loco', door: door(740),
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c', 640, 160)],
    hazards: [pit(300, 80), pit(560, 80)],
    traps: [{ trigger: { x: 150 }, action: 'swapButtons' }],
  },
  {
    name: 'Mando más loco', door: door(740),
    // Los botones cambian de lado... y luego además se invierten
    solids: [floor('a', 0, 300), floor('b', 380, 180), floor('c', 640, 160)],
    hazards: [pit(300, 80), pit(560, 80)],
    traps: [
      { trigger: { x: 120 }, action: 'swapButtons' },
      // Al aterrizar en el tramo 'b' (desde su inicio, no a mitad); en el aire no salta, para no tirarte al foso
      { trigger: { landPast: 380 }, action: 'invertControls', secs: Infinity },
      // a medio camino entre el 2.º hueco (acaba en 640) y la puerta (740); salen al pasar el hueco
      { trigger: { x: 640 }, action: 'spawnSpikes', at: spikes(675, 30) },
    ],
  },
  {
    name: 'Cinta', door: door(760),
    // Los pinchos se ven desde el principio; al saltar cerca se deslizan hacia donde ibas a caer.
    // Solución: un saltito corto para que se aparten y luego otro saltito sobre ellos.
    solids: [floor('a', 0, 300), floor('b', 300, 220, { push: -300 }), floor('c', 520, 280)],
    hazards: [spikes(600, 30)],
    traps: [{ trigger: { jumpFrom: 530 }, action: 'moveSpikes', index: 0, dx: 110 }],
  },
  {
    name: 'Cinta traicionera', door: door(740),
    // Esta cinta empuja hacia delante... directo al foso
    solids: [floor('a', 0, 200), floor('b', 200, 300, { push: 260 }), floor('c', 580, 220)],
    // Pinchos entre el foso y la puerta salvo un hueco de 50 (640-690): hay que caer ahí y luego saltar a la puerta.
    // Los segundos (690-740) no se ven: salen al aterrizar en el hueco, cuando ya parecía libre hasta la puerta.
    hazards: [pit(500, 80), spikes(580, 60)],
    traps: [{ trigger: { landPast: 640 }, action: 'spawnSpikes', at: spikes(690, 50) }],
  },
  {
    name: 'Cinta al revés', door: door(740),
    // La cinta te frena (empuja hacia atrás)... y a mitad cambia de sentido y te lanza a los pinchos.
    // Soltar no basta para frenar: hay que pulsar atrás, o saltarlos.
    solids: [floor('a', 0, 200), floor('b', 200, 300, { push: -120 }), floor('c', 500, 300)],
    hazards: [spikes(560, 30)],
    traps: [
      { trigger: { x: 330 }, action: 'pushFloor', target: 'b', push: 300 },
      // Y la del final de la cinta, ya en tierra firme, se vuelve cinta hacia atrás justo antes de la puerta
      { trigger: { landPast: 620 }, action: 'pushFloor', target: 'c', push: -160 },
    ],
  },
  {
    name: 'Muro', door: door(740),
    solids: [floor('a', 0, 800), ceiling, { id: 'w', x: 400, y: 40, w: 30, h: 300, breakable: true }],
    traps: [
      { trigger: { x: 330 }, action: 'notify', text: '📳 Agita el móvil' },
      { trigger: { x: 560 }, action: 'spawnSpikes', at: spikes(610, 30) },
    ],
  },
  {
    name: 'Escalera', height: 810, spawn: [40, 722], door: doorAt(740, 230),
    // Nivel vertical: 4 pisos en zigzag, se sube por escalones en los extremos. La cámara te sigue.
    solids: [
      { id: 'g', x: 0, y: 750, w: 300, h: 60 }, { id: 'gd', x: 300, y: 750, w: 80, h: 60 }, { id: 'g2', x: 380, y: 750, w: 420, h: 60 },
      stepUp('s0', 660, 750),
      tier('t1', 0, 620, 640), stepUp('s1', 0, 620),
      tier('t2', 160, 490, 640), stepUp('s2', 660, 490),
      tier('t3a', 0, 360, 400), tier('t3d', 400, 360, 80), tier('t3b', 480, 360, 160), stepUp('s3', 0, 360),
      tier('t4', 160, 230, 640),
      // Piso 4: muro que solo se rompe agitando (alto: no se puede saltar)
      { id: 'w', x: 500, y: -100, w: 30, h: 330, breakable: true },
    ],
    // [0] estalactita bajo el piso 3
    hazards: [hang(580, 380)],
    traps: [
      // Suelo: un trozo cae cuando estás a 60 px y te tira fuera del nivel (hay que saltar el hueco)
      { trigger: { zone: { x: 240, y: 640, w: 100, h: 110 } }, action: 'dropFloor', target: 'gd' },
      // Piso 1, hacia la izquierda: salen pinchos 60 px por delante
      { trigger: { zone: { x: 0, y: 510, w: 400, h: 110 } }, action: 'spawnSpikes', at: spikes(300, 30, 605) },
      // Piso 2: la estalactita cae cuando estás a 60 px. Corriendo te pilla; frenando, pasa de largo
      { trigger: { zone: { x: 510, y: 380, w: 200, h: 110 } }, action: 'dropSpikes', index: 0 },
      // Piso 3, de vuelta a la izquierda: el suelo se abre y salen pinchos justo debajo, en el piso 2
      // (330-480: bajo el hueco 400-480 y hasta donde aterrizas si caes andando, que sigues avanzando)
      { trigger: { zone: { x: 0, y: 250, w: 550, h: 110 } }, action: 'dropFloor', target: 't3d' },
      { trigger: { zone: { x: 0, y: 250, w: 550, h: 110 } }, action: 'spawnSpikes', at: spikes(330, 150, 475) },
      // Piso 4: al romper el muro salen pinchos pegados a él. Si agitas pegado al muro, mueres:
      // hay que retroceder, agitar y luego saltar los pinchos
      { trigger: { zone: { x: 400, y: 130, w: 100, h: 100 } }, action: 'notify', text: '📳 Agita el móvil' },
      { trigger: { broken: true }, action: 'spawnSpikes', at: spikes(465, 35, 215) },
    ],
  },
  {
    name: 'Ascensor', height: 810, spawn: [40, 722], door: doorAt(740, 230),
    // Vertical con ascensores: el primero te sube al piso 1 y se para. El segundo no se para:
    // sigue hacia los pinchos del techo. Hay que bajarse al piso 2 en marcha (saltar ahí también te clava).
    solids: [
      { id: 'g', x: 0, y: 750, w: 800, h: 60 },
      tier('t1', 160, 620, 460), { id: 'l1', x: 620, y: 730, w: 100, h: 20 },
      // 2.º ascensor, a ras del piso 1 (se entra andando). El pilar bajo el borde del piso 2 evita meterse
      // bajo el saliente: subiendo empujado a la derecha, te apoyas en él y pasas al piso 2 en cuanto lo superas
      { id: 'l2', x: 0, y: 620, w: 160, h: 20 }, { id: 'p', x: 160, y: 490, w: 12, h: 98 },
      // piso 2 en tres tramos: el del medio (t2b) se vuelve cinta
      tier('t2a', 160, 490, 140), tier('t2b', 300, 490, 260), tier('t2c', 560, 490, 240), stepUp('s2', 660, 490),
      tier('t3', 0, 360, 640), stepUp('s3', 0, 360),
      tier('t4', 160, 230, 640),
    ],
    // [0] pinchos colgando sobre el 2.º ascensor (la pista) · [1] puerta falsa antes de la de verdad
    // [2] estalactita en el suelo de inicio
    hazards: [hang(0, 380, 160), fakeDoor(300, 230), hang(400, 640)],
    traps: [
      // Suelo: la estalactita cae cuando estás a 60 px (frena y déjala pasar)
      { trigger: { zone: { x: 330, y: 640, w: 200, h: 110 } }, action: 'dropSpikes', index: 2 },
      { trigger: { ground: true, zone: { x: 620, y: 690, w: 100, h: 50 } }, action: 'moveFloor', target: 'l1', dy: -110, speed: 120 },
      // 2.º ascensor, rapidísimo: solo se salva quien sube empujando a la derecha (contra el pilar) y pasa al piso 2 en cuanto lo supera
      { trigger: { ground: true, zone: { x: 0, y: 560, w: 130, h: 60 } }, action: 'moveFloor', target: 'l2', dy: -210, speed: 600 },
      // Piso 2: el tramo del medio se vuelve cinta y, a la vez, salen pinchos pegados a su final (no se ven antes).
      // La cinta te lanza contra ellos: solo se pasan saltando
      { trigger: { zone: { x: 330, y: 380, w: 230, h: 110 } }, action: 'pushFloor', target: 't2b', push: 300 },
      { trigger: { zone: { x: 330, y: 380, w: 230, h: 110 } }, action: 'spawnSpikes', at: spikes(560, 30, 475) },
      // Piso 3: al llegar se invierten los controles para la subida final (y arriba sigue la puerta falsa)
      { trigger: { ground: true, zone: { x: 0, y: 260, w: 600, h: 110 } }, action: 'invertControls', secs: Infinity },
    ],
  },
  {
    name: 'Desconfía', door: door(740),
    // Tras girar, la puerta huye al otro extremo (x 20) y la vuelta está llena de trampas:
    // pinchos fijos en 560 (ya saltados a la ida), el suelo 'b' cae bajo tus pies y salen pinchos en 170.
    // Al inicio: los controles se invierten para el resto del nivel (ida y vuelta) y enseguida cae una roca
    // que solo se esquiva retrocediendo (o sea, pulsando hacia delante).
    solids: [floor('a', 0, 300), floor('b', 300, 100), floor('c', 400, 400)],
    hazards: [spikes(560, 30)],
    traps: [
      { trigger: { x: 60 }, action: 'invertControls', secs: Infinity },
      rock(160),
      { trigger: { x: 450 }, action: 'rotate', deg: 180 },
      { trigger: { nearDoor: 50 }, action: 'moveDoor', dx: -720 },
      // a la vuelta: si pisas 'b' andando se cae contigo (hay que saltarlo desde 'c')
      { trigger: { backPast: 390 }, action: 'dropFloor', target: 'b' },
      // y pinchos que salen justo delante cuando ya ves la puerta
      { trigger: { backPast: 230 }, action: 'spawnSpikes', at: spikes(170, 30) },
    ],
  },
];

export type Input = { left: boolean; right: boolean; jump: boolean; tilt: number; shake: boolean };

export function makeState(level: number) {
  'worklet';
  const L = LEVELS[level];
  const [x0, y0] = L.spawn ?? SPAWN;
  return {
    level, deaths: 0, won: false, camY: camFor(L, y0),
    x: x0, y: y0, vy: 0, grav: 1, gravT: 0, push: 0,
    coyote: 0, buffer: 0, prevJump: false,
    invert: 0, tiltT: 0, swap: false, rot: 0, rotNow: 0, deadT: 0,
    door: { ...L.door },
    solids: L.solids.map((s) => ({ ...s })),
    hazards: (L.hazards ?? []).map((h) => ({ ...h })) as Hazard[],
    fired: L.traps.map(() => false),
    frame: 0, trail: [] as number[], ghost: [] as number[],
    trapsFired: 0, notify: '', notifyN: 0,
    // Animación y efectos
    facing: 1, walk: 0, moving: false, squash: 0, air: false, shakeT: 0, time: 0,
    parts: [] as Particle[],
    // Contadores de eventos: la app los vigila para lanzar sonidos y vibración
    jumps: 0, lands: 0, breaks: 0, flips: 0,
  };
}
export type State = ReturnType<typeof makeState>;
// c: 0 jugador, 1 sangre, 2 polvo, 3 escombro
export type Particle = { x: number; y: number; vx: number; vy: number; life: number; c: number };

function burst(s: State, x: number, y: number, n: number, speed: number, c: number) {
  'worklet';
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.4 + Math.random() * 0.6);
    s.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.3, life: 0.5 + Math.random() * 0.4, c });
  }
}

function hit(ax: number, ay: number, aw: number, ah: number, b: Rect) {
  'worklet';
  return ax < b.x + b.w && ax + aw > b.x && ay < b.y + b.h && ay + ah > b.y;
}

// El bloque invisible aparece soltando polvo: en el reintento ya sabes que ahí hay algo
function reveal(s: State, b: Solid) {
  'worklet';
  if (!b.hidden) return;
  b.hidden = false;
  burst(s, b.x + b.w / 2, b.y + b.h, 14, 160, 2);
}

// Reintenta el nivel conservando lo que sobrevive a la muerte
function retry(s: State) {
  'worklet';
  const keep = {
    deaths: s.deaths, trapsFired: s.trapsFired, notify: s.notify, notifyN: s.notifyN, rotNow: s.rotNow,
    jumps: s.jumps, lands: s.lands, breaks: s.breaks, flips: s.flips, time: s.time, parts: s.parts,
    ghost: s.trail,
  };
  Object.assign(s, makeState(s.level), keep);
}

// Avanza el juego dt segundos. Muta s (más barato que copiar cada frame).
export function step(s: State, inp: Input, dt: number) {
  'worklet';
  dt = Math.min(dt, 1 / 30); // ponytail: evita atravesar paredes si un frame tarda mucho
  // Efectos que siguen vivos aunque estés muerto o hayas ganado
  s.rotNow += (s.rot - s.rotNow) * Math.min(1, dt * 4);
  s.squash *= Math.max(0, 1 - dt * 10);
  s.shakeT = Math.max(0, s.shakeT - dt);
  for (const p of s.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 900 * dt; p.life -= dt; }
  if (s.parts.length) s.parts = s.parts.filter((p) => p.life > 0);
  if (s.won) return;

  if (s.deadT > 0) { // pausa breve al morir
    s.deadT -= dt;
    if (s.deadT <= 0) { s.deaths++; retry(s); }
    return;
  }
  s.frame++;
  s.time += dt;
  if (s.trail.length < 7200) s.trail.push(s.x, s.y); // ponytail: fantasma de 60 s como máximo

  // Input: inversión, inclinación del móvil y gravedad
  let dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (s.invert > 0) { dir = -dir; s.invert -= dt; }
  if (s.tiltT > 0) { dir = Math.max(-1, Math.min(1, inp.tilt * 1.5)); s.tiltT -= dt; }
  if (s.gravT > 0) { s.gravT -= dt; if (s.gravT <= 0) s.grav = 1; }
  const g = s.grav;
  if (dir) s.facing = dir > 0 ? 1 : -1;

  s.buffer = inp.jump && !s.prevJump ? BUFFER : s.buffer - dt;
  s.prevJump = inp.jump;
  s.coyote -= dt;
  if (s.buffer > 0 && s.coyote > 0) {
    s.vy = -JUMP * g; s.buffer = 0; s.coyote = 0;
    s.jumps++; s.squash = -0.35; s.air = true;
    burst(s, s.x + PW / 2, g > 0 ? s.y + PH : s.y, 5, 80, 2);
  }
  // Salto variable: soltar el botón corta la subida
  s.vy += GRAVITY * g * (s.vy * g < 0 && !inp.jump ? 2.5 : 1) * dt;

  if (inp.shake) for (const b of s.solids) {
    if (!b.breakable || b.falling) continue;
    b.falling = true; s.breaks++; s.shakeT = 0.4;
    burst(s, b.x + b.w / 2, b.y + b.h / 2, 24, 260, 3);
  }

  // Eje X (la cinta solo empuja si estás encima)
  const dx = (dir * SPEED + s.push) * dt;
  s.x += dx;
  for (const b of s.solids) {
    // Si ya te solapaba antes de moverte, es un bloque que se mueve (ascensor): lo resuelve el eje Y, no te expulsa de lado
    if (b.falling || !hit(s.x, s.y, PW, PH, b) || hit(s.x - dx, s.y, PW, PH, b)) continue;
    s.x = dx > 0 ? b.x - PW : b.x + b.w;
    reveal(s, b);
  }
  s.x = Math.max(0, Math.min(W - PW, s.x));

  // Eje Y
  const fallSpeed = Math.abs(s.vy);
  s.y += s.vy * dt;
  s.push = 0;
  let grounded = false;
  for (const b of s.solids) {
    if (b.falling || !hit(s.x, s.y, PW, PH, b)) continue;
    const landing = s.vy * g > 0;
    if (landing) { s.coyote = COYOTE; s.push = b.push ?? 0; grounded = true; }
    s.y = (s.vy > 0) ? b.y - PH : b.y + b.h;
    s.vy = 0;
    reveal(s, b); // el bloque invisible se revela al chocar
  }

  if (grounded && s.air) {
    s.air = false;
    if (fallSpeed > 250) { s.lands++; s.squash = Math.min(0.4, fallSpeed / 1500); burst(s, s.x + PW / 2, g > 0 ? s.y + PH : s.y, 4, 60, 2); }
  }
  if (!grounded) s.air = true;
  s.moving = grounded && dir !== 0;
  if (s.moving) s.walk += Math.abs(dx) * 0.12; // fase de la animación de caminar

  // Trampas
  const traps = LEVELS[s.level].traps;
  for (let i = 0; i < traps.length; i++) {
    if (s.fired[i]) continue;
    const t = traps[i];
    const tr = t.trigger;
    const cx = s.x + PW / 2;
    const on = 'x' in tr ? cx > tr.x
      : 'jumpFrom' in tr ? cx > tr.jumpFrom && s.air && s.vy * s.grav < 0
      : 'landPast' in tr ? cx > tr.landPast && !s.air
      : 'backPast' in tr ? s.rot !== 0 && cx < tr.backPast
      : 'broken' in tr ? s.solids.some((b) => b.breakable && b.falling)
      : 'zone' in tr ? (!tr.ground || !s.air) && cx > tr.zone.x && cx < tr.zone.x + tr.zone.w && s.y + PH / 2 > tr.zone.y && s.y + PH / 2 < tr.zone.y + tr.zone.h
      : Math.abs(cx - (s.door.x + s.door.w / 2)) < tr.nearDoor;
    if (!on) continue;
    s.fired[i] = true;
    s.trapsFired++;
    switch (t.action) {
      case 'dropFloor': for (const b of s.solids) if (b.id === t.target) b.falling = true; break;
      case 'spawnSpikes': s.hazards.push({ ...t.at }); break;
      case 'moveDoor': s.door.x += t.dx; break;
      case 'invertControls': s.invert = t.secs; break;
      case 'flipGravity': s.grav = -1; s.gravT = t.secs; s.flips++; break;
      case 'swapButtons': s.swap = true; break;
      case 'tilt': s.tiltT = t.secs; break;
      case 'rotate': s.rot = t.deg; break;
      case 'notify': s.notify = t.text; s.notifyN++; break;
      case 'moveSpikes': { const h = s.hazards[t.index]; if (h) h.toX = h.x + t.dx; break; }
      case 'moveFloor': for (const b of s.solids) if (b.id === t.target) { if (t.dx) b.toX = b.x + t.dx; if (t.dy) b.toY = b.y + t.dy; b.speed = t.speed; } break;
      case 'pushFloor': for (const b of s.solids) if (b.id === t.target) b.push = t.push; break;
      case 'dropSpikes': { const h = s.hazards[t.index]; if (h) h.vy = 250; break; } // lenta: corriendo te pilla, frenando la ves pasar
    }
  }
  for (const b of s.solids) {
    if (b.falling) b.y += 700 * dt;
    const v = (b.speed ?? 300) * dt;
    if (b.toX !== undefined) b.x = b.x < b.toX ? Math.min(b.toX, b.x + v) : Math.max(b.toX, b.x - v);
    if (b.toY !== undefined) b.y = b.y < b.toY ? Math.min(b.toY, b.y + v) : Math.max(b.toY, b.y - v);
  }
  for (const h of s.hazards) {
    if (h.vy) h.y += h.vy * dt;
    if (h.toX !== undefined) h.x = h.x < h.toX ? Math.min(h.toX, h.x + 300 * dt) : Math.max(h.toX, h.x - 300 * dt);
  }

  // Muerte / victoria
  // Cámara vertical (en niveles normales se queda en 0)
  const L = LEVELS[s.level], LH = L.height ?? H;
  s.camY += (camFor(L, s.y) - s.camY) * Math.min(1, dt * 5);

  // LH + 100: muere tras salir por abajo del nivel, también con la vista subida (LIFT)
  const dead = s.y > LH + 100 || s.y < -PH - 40 || s.hazards.some((k) => hit(s.x, s.y, PW, PH, k));
  if (dead) {
    s.deadT = DEATH_PAUSE; s.shakeT = 0.35;
    burst(s, s.x + PW / 2, Math.max(0, Math.min(LH, s.y + PH / 2)), 18, 320, 1);
    burst(s, s.x + PW / 2, Math.max(0, Math.min(LH, s.y + PH / 2)), 8, 220, 0);
  } else if (hit(s.x, s.y, PW, PH, s.door)) {
    s.won = true; // nivel superado: la app vuelve al mapa
    burst(s, s.door.x + s.door.w / 2, s.door.y + s.door.h / 2, 20, 200, 2);
  }
}

