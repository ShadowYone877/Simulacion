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
  | 'muro';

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
    hint: 'Cruce peatonal: semáforo a 70 cm — la voz anuncia la distancia, cada cambio de luz y las franjas del cruce.',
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
        color: '#4a5764',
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
        label: 'Pasajero en espera',
        position: [-42, -760],
        size: [42, 170, 30],
        sensor: 'both',
        vision: 'persona',
        color: '#8a6fa8',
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
        color: '#8b8f93',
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
};
