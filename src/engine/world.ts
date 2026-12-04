import type { ScenarioId, VisionLabel } from './types';

/**
 * Geometría del entorno (1 unidad = 1 cm) compartida por la escena 3D,
 * el trazado de rayos y los presets de escenario.
 */

type ObjectKind =
  | 'caja'
  | 'cono'
  | 'banco'
  | 'persona'
  | 'puerta'
  | 'escaleras'
  | 'planta'
  | 'semaforo'
  | 'marquesina'
  | 'senal'
  | 'mostrador'
  | 'estante'
  | 'fuente'
  | 'muro'
  | 'bache'
  | 'hoyo'
  | 'roca'
  | 'desnivel'
  | 'vehiculo'
  | 'rama'
  | 'toldo'
  | 'letrero';

export interface WorldObject {
  id: string;
  kind: ObjectKind;
  label: string;
  /** Centro en planta [x, z] (cm). Los objetos apoyan sobre el suelo (y = 0). */
  position: [number, number];
  /** Dimensiones [ancho, alto, fondo] en cm. */
  size: [number, number, number];
  /** Banda de sensores que puede verlo. */
  sensor: 'us' | 'lidar' | 'both';
  vision?: VisionLabel;
  color?: string;
  /** `false` para decorado que no bloquea el paso (franjas, bordillos, guías). */
  solid?: boolean;
  /**
   * Altura del suelo dentro de la huella (cm): negativa para huecos (bache,
   * hoyo, bajada de banqueta) y positiva para bultos (piedra, bordillo). Sólo
   * la lee el ToF de suelo; los rayos horizontales no la ven.
   */
  floor?: number;
  /**
   * Altura del borde inferior (cm) para objetos colgantes: ramas, toldos,
   * letreros. Los rayos horizontales a 150 cm y a 22 cm pasan por debajo y el
   * bastón tampoco los toca: sólo los ve el haz del ultrasonido inclinado hacia arriba.
   */
  elevation?: number;
  /** Trayectoria de un agente móvil (peatón o auto). `position` es el punto inicial. */
  path?: AgentPath;
}

export interface AgentPath {
  /** Puntos [x, z] en cm; el primero debería coincidir con `position`. */
  points: [number, number][];
  /** Velocidad (cm/s). */
  speed: number;
  /** `pingpong`: va y vuelve. `loop`: al llegar al final reaparece en el inicio. */
  mode?: 'pingpong' | 'loop';
  /** Pausa en cada extremo (s). */
  pauseS?: number;
}

export interface AgentPose {
  x: number;
  z: number;
  /** Rumbo de la marcha (rad, mismo convenio que el jugador: 0 = −Z). */
  heading: number;
  /** ¿Está caminando o detenido? */
  moving: boolean;
}

/** Pose de un agente tras `t` segundos de su propio reloj (que se detiene si cede el paso). */
export function agentPose(def: WorldObject, t: number): AgentPose {
  const path = def.path;
  if (!path || path.points.length < 2) return { x: def.position[0], z: def.position[1], heading: 0, moving: false };
  const pts = path.points;
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = lens.reduce((a, b) => a + b, 0);
  const travel = total / path.speed;
  const pause = path.pauseS ?? 0;
  const mode = path.mode ?? 'pingpong';
  const period = mode === 'pingpong' ? 2 * (travel + pause) : travel + pause;
  const u = ((t % period) + period) % period;

  let s: number;
  let dir = 1;
  let moving = true;
  if (u < travel) s = u * path.speed;
  else if (u < travel + pause) {
    s = total;
    moving = false;
  } else if (mode === 'pingpong' && u < 2 * travel + pause) {
    s = total - (u - travel - pause) * path.speed;
    dir = -1;
  } else {
    s = 0;
    moving = false;
  }

  let acc = 0;
  for (let i = 0; i < lens.length; i += 1) {
    if (s <= acc + lens[i] || i === lens.length - 1) {
      const k = lens[i] > 0 ? Math.min(1, (s - acc) / lens[i]) : 0;
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = (bx - ax) * dir;
      const dz = (bz - az) * dir;
      return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, heading: Math.atan2(-dx, -dz), moving };
    }
    acc += lens[i];
  }
  return { x: pts[0][0], z: pts[0][1], heading: 0, moving: false };
}

/** Huecos y piedras usan huella elíptica; bordillos y bajadas, rectangular. */
const ELLIPTIC: ReadonlySet<ObjectKind> = new Set<ObjectKind>(['bache', 'hoyo', 'roca']);

/** Altura del suelo en (x, z): 0 salvo dentro de un objeto con `floor`. */
export function groundHeightAt(objects: WorldObject[], x: number, z: number): number {
  let height = 0;
  for (const obj of objects) {
    if (obj.floor === undefined) continue;
    const dx = (x - obj.position[0]) / (obj.size[0] / 2);
    const dz = (z - obj.position[1]) / (obj.size[2] / 2);
    const inside = ELLIPTIC.has(obj.kind) ? dx * dx + dz * dz <= 1 : Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
    if (inside && Math.abs(obj.floor) > Math.abs(height)) height = obj.floor;
  }
  return height;
}

/** Paleta y lumínica de cada escenario. */
export interface Ambience {
  floor: string;
  wall: string;
  /** Emisivo sutil: evita que muros y suelo queden negros sin luz directa. */
  glow: string;
  /** Color de luminarias, guía en el muro y luz de barrido. */
  accent: string;
  ambient: number;
  bg: string;
}

interface Scenario {
  id: ScenarioId;
  name: string;
  hint: string;
  /** Posición inicial del jugador [x, z] (el rumbo siempre es -Z). */
  player: [number, number];
  batteryPct: number;
  usCm: number;
  lidarCm: number;
  ambience: Ambience;
  /** Decorado fijo del pasillo; las escenas temáticas traen el suyo. */
  useBase?: boolean;
  objects: WorldObject[];
}

const DOOR: (id: string, x: number, z: number, side: 'izq' | 'der') => WorldObject = (id, x, z, side) => ({
  id,
  kind: 'puerta',
  label: `Puerta ${side}`,
  position: [x, z],
  size: [8, 210, 100],
  sensor: 'both',
  vision: 'puerta',
  color: '#6b5236',
});

/** Escenografía permanente del pasillo (fuera del eje central de medición). */
export const BASE_OBJECTS: WorldObject[] = [
  DOOR('puerta-1', -146, -420, 'izq'),
  DOOR('puerta-2', 146, -700, 'der'),
  DOOR('puerta-3', -146, -1180, 'izq'),
  DOOR('puerta-4', 146, -1720, 'der'),
  {
    id: 'escaleras-1',
    kind: 'escaleras',
    label: 'Escaleras',
    position: [70, -1280],
    size: [160, 150, 160],
    sensor: 'both',
    vision: 'escaleras',
    color: '#3b4a58',
  },
  {
    id: 'persona-base-1',
    kind: 'persona',
    label: 'Persona',
    position: [-72, -900],
    size: [42, 172, 30],
    sensor: 'both',
    vision: 'persona',
    color: '#4f8ea8',
    // Camina por el pasillo hacia el usuario y regresa.
    path: { points: [[-72, -900], [-30, -420], [-30, -160]], speed: 85, pauseS: 2 },
  },
  {
    id: 'letrero-base',
    kind: 'letrero',
    label: 'Letrero colgante',
    position: [20, -1000],
    size: [120, 34, 6],
    elevation: 160,
    sensor: 'us',
    color: '#2b6f8a',
  },
  {
    id: 'persona-base-2',
    kind: 'persona',
    label: 'Persona',
    position: [96, -1600],
    size: [42, 168, 30],
    sensor: 'both',
    vision: 'persona',
    color: '#8a6fa8',
  },
  {
    id: 'planta-1',
    kind: 'planta',
    label: 'Maceta',
    position: [122, -520],
    size: [54, 120, 54],
    sensor: 'both',
    color: '#2f6b4f',
  },
  {
    id: 'caja-lateral',
    kind: 'caja',
    label: 'Caja lateral',
    position: [-112, -260],
    size: [60, 80, 60],
    sensor: 'both',
    color: '#5a4a3a',
  },
];

/** Altura de los muros del pasillo (el resto de la geometría vive en la escena). */
export const HALL = {
  wallHeight: 300,
};

/**
 * Pared que cierra el pasillo. Es un objeto del mundo como cualquier otro:
 * bloquea el paso y los dos sensores la miden, así que caminar de frente
 * produce la alerta de distancia en vez de terminar en un vacío.
 */
export const FRONT_WALL: WorldObject = {
  id: 'pared-frente',
  kind: 'muro',
  label: 'Pared al frente',
  position: [0, -2600],
  size: [340, HALL.wallHeight, 30],
  sensor: 'both',
  color: '#2a3742',
};

/** Franjas del paso de cebra: van pintadas en el suelo, no bloquean. */
const CROSSWALK: WorldObject[] = Array.from({ length: 7 }, (_, i) => ({
  id: `franja-${i}`,
  kind: 'caja',
  label: 'Paso peatonal',
  position: [0, -430 - i * 95] as [number, number],
  size: [300, 3, 48] as [number, number, number],
  sensor: 'both',
  vision: 'cruce',
  solid: false,
  color: '#c6d3dc',
}));

/** Guía podotáctil de la banqueta: referencia para el bastón. */
const TACTILE: WorldObject[] = Array.from({ length: 9 }, (_, i) => ({
  id: `guia-${i}`,
  kind: 'caja',
  label: 'Guía táctil',
  position: [-58, -180 - i * 150] as [number, number],
  size: [40, 3, 150] as [number, number, number],
  sensor: 'both',
  solid: false,
  color: '#c9a227',
}));

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  inicial: {
    id: 'inicial',
    name: 'Estado inicial',
    hint: 'Batería > 3.80 V y LiDAR despejado: sin alertas.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 300,
    lidarCm: 250,
    useBase: true,
    ambience: {
      floor: '#0d151c',
      wall: '#26343f',
      glow: '#16232c',
      accent: '#cfe9ff',
      ambient: 0.62,
      bg: '#070b11',
    },
    objects: [
      {
        id: 'obstaculo-inicial',
        kind: 'cono',
        label: 'Cono de tráfico',
        position: [0, -302],
        size: [44, 70, 44],
        sensor: 'both',
        color: '#e07b39',
      },
    ],
  },
  A: {
    id: 'A',
    name: 'A · Semáforo',
    hint: 'Cruce peatonal: el lente distingue un verde recién encendido de uno ya avanzado, avisa del verde por terminar y, en ciclos alternos, de un auto detenido sobre la cebra.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 70,
    lidarCm: 70,
    ambience: {
      floor: '#101519',
      wall: '#2c343c',
      glow: '#171e24',
      accent: '#ffd8a3',
      ambient: 0.62,
      bg: '#070a0e',
    },
    objects: [
      {
        id: 'semaforo-a',
        kind: 'semaforo',
        label: 'Semáforo peatonal',
        position: [0, -82],
        size: [24, 300, 24],
        sensor: 'both',
        vision: 'semaforo',
        color: '#3f4d59',
      },
      {
        id: 'senal-a',
        kind: 'senal',
        label: 'Señal de cruce',
        position: [-104, -186],
        size: [12, 280, 12],
        sensor: 'both',
        color: '#2f7fa8',
      },
      {
        id: 'semaforo-a2',
        kind: 'semaforo',
        label: 'Semáforo opuesto',
        position: [104, -980],
        size: [24, 300, 24],
        sensor: 'both',
        vision: 'semaforo',
        color: '#3f4d59',
      },
      {
        id: 'persona-a1',
        kind: 'persona',
        label: 'Peatón en espera',
        position: [-66, -300],
        size: [42, 170, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#4f8ea8',
      },
      {
        id: 'persona-a2',
        kind: 'persona',
        label: 'Peatón en espera',
        position: [96, -330],
        size: [42, 166, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#8a6fa8',
      },
      {
        id: 'auto-a1',
        kind: 'caja',
        label: 'Auto detenido',
        position: [74, -1180],
        size: [150, 140, 420],
        sensor: 'both',
        vision: 'objeto',
        color: '#33465a',
      },
      {
        id: 'bordillo-a',
        kind: 'caja',
        label: 'Bordillo',
        position: [0, -384],
        size: [316, 16, 34],
        sensor: 'both',
        solid: false,
        floor: 16,
        color: '#4a5764',
      },
      {
        // Se pasa el alto en ciclos alternos y queda sobre la cebra con el
        // peatón en verde (ver engine/signal.ts). `position` es donde se detiene.
        id: 'auto-cebra',
        kind: 'vehiculo',
        label: 'Auto sobre el cruce',
        position: [40, -560],
        size: [400, 140, 170],
        sensor: 'both',
        color: '#8a2f2f',
      },
      ...CROSSWALK,
    ],
  },
  B: {
    id: 'B',
    name: 'B · Centro comercial',
    hint: 'Centro comercial: banco bajo a 30 cm — lo detecta el LiDAR, no el ultrasonido.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 400,
    lidarCm: 30,
    ambience: {
      floor: '#1e1913',
      wall: '#3a322a',
      glow: '#241d16',
      accent: '#ffe6bf',
      ambient: 0.95,
      bg: '#0d0b09',
    },
    objects: [
      {
        id: 'banco-b',
        kind: 'banco',
        label: 'Banco bajo a 30 cm',
        position: [0, -50],
        size: [100, 35, 40],
        sensor: 'lidar',
        color: '#6d5a45',
      },
      {
        id: 'estante-b',
        kind: 'estante',
        label: 'Estantería de tienda',
        position: [-122, -250],
        size: [56, 152, 220],
        sensor: 'both',
        color: '#4a5b68',
      },
      {
        id: 'mostrador-b',
        kind: 'mostrador',
        label: 'Mostrador',
        position: [116, -210],
        size: [70, 104, 190],
        sensor: 'both',
        color: '#6b5a45',
      },
      {
        id: 'fuente-b',
        kind: 'fuente',
        label: 'Fuente central',
        position: [-56, -780],
        size: [150, 54, 150],
        sensor: 'both',
        vision: 'objeto',
        color: '#57656f',
      },
      {
        id: 'planta-b1',
        kind: 'planta',
        label: 'Maceta decorativa',
        position: [-124, -520],
        size: [54, 120, 54],
        sensor: 'both',
        color: '#2f6b4f',
      },
      {
        id: 'persona-b1',
        kind: 'persona',
        label: 'Cliente',
        position: [-44, -640],
        size: [42, 170, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#4f8ea8',
        path: { points: [[-44, -640], [10, -330], [10, -150]], speed: 75, pauseS: 2.5 },
      },
      {
        id: 'toldo-b',
        kind: 'toldo',
        label: 'Toldo de tienda',
        position: [-70, -560],
        size: [180, 14, 90],
        elevation: 166,
        sensor: 'us',
        color: '#b8613f',
      },
      {
        id: 'persona-b2',
        kind: 'persona',
        label: 'Cliente',
        position: [72, -900],
        size: [42, 166, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#8a6fa8',
        path: { points: [[72, -900], [-60, -900]], speed: 60, pauseS: 3 },
      },
      DOOR('tienda-b1', -146, -400, 'izq'),
      DOOR('tienda-b3', -146, -1080, 'izq'),
      {
        id: 'escaleras-b',
        kind: 'escaleras',
        label: 'Escaleras mecánicas',
        position: [0, -1300],
        size: [180, 150, 180],
        sensor: 'both',
        vision: 'escaleras',
        color: '#3b4a58',
      },
    ],
  },
  C: {
    id: 'C',
    name: 'C · Parada de autobús',
    hint: 'Parada de autobús: persona a 2.5 m — clasificación semántica con tono de 1300 Hz.',
    player: [0, 0],
    batteryPct: 88,
    usCm: 250,
    lidarCm: 250,
    ambience: {
      floor: '#131c24',
      wall: '#2b3b47',
      glow: '#1a2730',
      accent: '#bfe6ff',
      ambient: 0.66,
      bg: '#080d12',
    },
    objects: [
      {
        id: 'persona-c',
        kind: 'persona',
        label: 'Persona a 2.5 m',
        position: [0, -266],
        size: [44, 172, 32],
        sensor: 'both',
        vision: 'persona',
        color: '#4f8ea8',
      },
      {
        id: 'senal-c',
        kind: 'senal',
        label: 'Poste de parada',
        position: [74, -396],
        size: [12, 300, 12],
        sensor: 'both',
        color: '#1f6f9c',
      },
      {
        id: 'marquesina-c',
        kind: 'marquesina',
        label: 'Marquesina',
        position: [-98, -640],
        size: [96, 240, 460],
        sensor: 'both',
        vision: 'objeto',
        color: '#3d4c57',
      },
      {
        id: 'persona-c2',
        kind: 'persona',
        label: 'Pasajero que llega',
        position: [-42, -760],
        size: [42, 170, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#8a6fa8',
        path: { points: [[-42, -760], [20, -480], [20, -330]], speed: 95, pauseS: 3 },
      },
      {
        id: 'banco-c',
        kind: 'banco',
        label: 'Banco de espera',
        position: [-108, -1040],
        size: [92, 45, 42],
        sensor: 'both',
        color: '#6d5a45',
      },
      {
        id: 'planta-c',
        kind: 'planta',
        label: 'Maceta',
        position: [-128, -300],
        size: [54, 120, 54],
        sensor: 'both',
        color: '#2f6b4f',
      },
      {
        id: 'bus-c',
        kind: 'caja',
        label: 'Autobús detenido',
        position: [110, -1320],
        size: [76, 300, 640],
        sensor: 'both',
        vision: 'objeto',
        color: '#2f5d7a',
      },
      {
        id: 'bordillo-c',
        kind: 'caja',
        label: 'Bordillo de la calzada',
        position: [136, -1100],
        size: [26, 16, 1800],
        sensor: 'both',
        solid: false,
        floor: 16,
        color: '#8b8f93',
      },
      {
        id: 'bache-c',
        kind: 'bache',
        label: 'Bache',
        position: [-20, -470],
        size: [80, 10, 64],
        sensor: 'both',
        solid: false,
        floor: -10,
        color: '#0b0d0f',
      },
      ...TACTILE,
    ],
  },
  D: {
    id: 'D',
    name: 'D · Energía',
    hint: 'Batería al 15 % de carga: aviso por porcentaje restante y autonomía estimada.',
    player: [0, 0],
    batteryPct: 15,
    usCm: 300,
    lidarCm: 250,
    useBase: true,
    ambience: {
      floor: '#0d151c',
      wall: '#26343f',
      glow: '#16232c',
      accent: '#cfe9ff',
      ambient: 0.62,
      bg: '#070b11',
    },
    objects: [],
  },
  E: {
    id: 'E',
    name: 'E · Calle',
    hint: 'Calle: piedra, bache, alcantarilla y bajada de banqueta (ToF de suelo), una rama a la altura de la cabeza, un peatón que viene de frente y autos que pasan.',
    player: [0, 0],
    batteryPct: 90,
    usCm: 400,
    lidarCm: 250,
    ambience: {
      floor: '#15191d',
      wall: '#2e3740',
      glow: '#1b2127',
      accent: '#ffe2b8',
      ambient: 0.7,
      bg: '#080a0d',
    },
    objects: [
      {
        id: 'roca-e',
        kind: 'roca',
        label: 'Piedra de 14 cm',
        position: [-8, -300],
        size: [30, 14, 26],
        sensor: 'both',
        floor: 14,
        color: '#7a7468',
      },
      {
        id: 'persona-e',
        kind: 'persona',
        label: 'Peatón de frente',
        position: [40, -1050],
        size: [42, 170, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#4f8ea8',
        // Viene de frente por la banqueta: pone a prueba el tiempo de impacto por acercamiento.
        path: { points: [[40, -1050], [40, -140]], speed: 115, pauseS: 2 },
      },
      {
        id: 'rama-e',
        kind: 'rama',
        label: 'Rama baja',
        position: [-50, -760],
        size: [150, 40, 50],
        elevation: 158,
        sensor: 'us',
        color: '#5a4630',
      },
      {
        id: 'auto-calle-e',
        kind: 'vehiculo',
        label: 'Auto en circulación',
        position: [520, -1470],
        size: [400, 140, 170],
        sensor: 'both',
        color: '#2f5d7a',
        path: { points: [[520, -1470], [-520, -1470]], speed: 420, mode: 'loop', pauseS: 5 },
      },
      {
        id: 'bache-e',
        kind: 'bache',
        label: 'Bache de 10 cm',
        position: [24, -600],
        size: [96, 10, 72],
        sensor: 'both',
        solid: false,
        floor: -10,
        color: '#0b0d0f',
      },
      {
        id: 'hoyo-e',
        kind: 'hoyo',
        label: 'Alcantarilla abierta',
        position: [-36, -900],
        size: [64, 60, 64],
        sensor: 'both',
        floor: -60,
        color: '#030405',
      },
      {
        id: 'planta-e',
        kind: 'planta',
        label: 'Maceta',
        position: [-126, -560],
        size: [54, 120, 54],
        sensor: 'both',
        color: '#2f6b4f',
      },
      {
        id: 'bajada-e',
        kind: 'desnivel',
        label: 'Bajada de banqueta',
        position: [0, -1430],
        size: [300, 16, 560],
        sensor: 'both',
        solid: false,
        floor: -16,
        color: '#101316',
      },
      {
        id: 'auto-e',
        kind: 'caja',
        label: 'Auto estacionado',
        position: [96, -1500],
        size: [120, 140, 400],
        sensor: 'both',
        vision: 'objeto',
        color: '#5a3b3b',
      },
    ],
  },
};
