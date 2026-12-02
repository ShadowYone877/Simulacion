import type { ScenarioId, VisionLabel } from './types';

/**
 * Geometría del entorno (1 unidad = 1 cm) compartida por la escena 3D,
 * el trazado de rayos y los presets de escenario.
 */

type ObjectKind = 'caja' | 'cono' | 'banco' | 'persona' | 'puerta' | 'escaleras' | 'planta';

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
}

interface Scenario {
  id: ScenarioId;
  name: string;
  hint: string;
  /** Posición inicial del jugador [x, z] y rumbo en grados. */
  player: [number, number];
  batteryPct: number;
  usCm: number;
  lidarCm: number;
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

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  inicial: {
    id: 'inicial',
    name: 'Estado inicial',
    hint: 'Batería > 3.80 V y LiDAR despejado: sin alertas.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 300,
    lidarCm: 250,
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
    name: 'A · Preventivo',
    hint: 'Obstáculo a 70 cm: solo háptico intermitente, sin buzzer.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 70,
    lidarCm: 70,
    objects: [
      {
        id: 'caja-a',
        kind: 'caja',
        label: 'Caja a 70 cm',
        position: [0, -100],
        size: [70, 160, 60],
        sensor: 'both',
        color: '#7a5c3e',
      },
    ],
  },
  B: {
    id: 'B',
    name: 'B · Crítico',
    hint: 'Obstáculo bajo a 30 cm: lo detecta el LiDAR, no el ultrasonido.',
    player: [0, 0],
    batteryPct: 92,
    usCm: 400,
    lidarCm: 30,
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
    ],
  },
  C: {
    id: 'C',
    name: 'C · Edge AI',
    hint: 'Persona a 2.5 m: clasificación semántica con tono de 1300 Hz.',
    player: [0, 0],
    batteryPct: 88,
    usCm: 250,
    lidarCm: 250,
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
    ],
  },
  D: {
    id: 'D',
    name: 'D · Energía',
    hint: 'Batería por debajo de 3.30 V: advertencia y autonomía restante.',
    player: [0, 0],
    batteryPct: 15,
    usCm: 300,
    lidarCm: 250,
    objects: [],
  },
};

/** Altura de los muros del pasillo (el resto de la geometría vive en la escena). */
export const HALL = {
  wallHeight: 300,
};
