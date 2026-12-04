import type { ScenarioId, VisionLabel } from '../engine/types';
import type { UserView, ViewMode } from '../store/useSimStore';

/**
 * Guion del modo presentación: una secuencia de escenas que recorre todos los
 * escenarios sin tocar los controles. Cada escena carga su escenario y ejecuta
 * acciones en instantes fijos (ms desde el inicio de la escena).
 *
 * Coordenadas en cm sobre la planta: el usuario arranca en (0, 0) mirando
 * hacia -z; los puntos de `walk` esquivan los obstáculos de cada escenario.
 */

export type DemoAction =
  | { type: 'walk'; points: [number, number][] }
  | { type: 'face'; heading: number }
  | { type: 'vision'; label: VisionLabel }
  | { type: 'battery'; pct: number }
  | { type: 'view'; view: ViewMode }
  | { type: 'userView'; view: UserView }
  | { type: 'caption'; text: string };

export interface DemoScene {
  scenario: ScenarioId;
  title: string;
  /** Subtítulo inicial; las acciones `caption` lo van sustituyendo. */
  caption: string;
  durationMs: number;
  view?: ViewMode;
  userView?: UserView;
  actions: { at: number; action: DemoAction }[];
}

export const DEMO_SCRIPT: DemoScene[] = [
  {
    scenario: 'inicial',
    title: 'Lentes MetaVision',
    caption: 'Ultrasonido, LiDAR, ToF de suelo y cámara Edge AI fusionados en un ESP32 con FreeRTOS.',
    durationMs: 16000,
    view: 'split',
    actions: [
      { at: 4500, action: { type: 'caption', text: 'El usuario camina: los rayos miden la distancia al cono 16 veces por segundo.' } },
      { at: 4500, action: { type: 'walk', points: [[0, -235]] } },
      { at: 8500, action: { type: 'caption', text: 'Al acercarse, la alerta pasa de preventiva a crítica: vibración más rápida y tono más agudo.' } },
      { at: 12000, action: { type: 'caption', text: 'Rodea el obstáculo y la alerta se apaga sola.' } },
      { at: 12000, action: { type: 'walk', points: [[75, -260], [75, -480]] } },
    ],
  },
  {
    scenario: 'A',
    title: 'A · Semáforo y cruce peatonal',
    caption: 'La cámara reconoce el semáforo y anuncia por voz el color de la luz.',
    durationMs: 24000,
    view: 'world',
    actions: [
      { at: 3000, action: { type: 'vision', label: 'semaforo' } },
      { at: 6500, action: { type: 'caption', text: 'Se acerca al bordillo esquivando a los peatones que esperan.' } },
      { at: 6500, action: { type: 'walk', points: [[-48, -40], [-22, -160], [-15, -350]] } },
      { at: 12500, action: { type: 'caption', text: 'Sobre el bordillo: la cámara identifica el paso de cebra y comprueba si un auto lo invade.' } },
      { at: 13000, action: { type: 'vision', label: 'cruce' } },
      { at: 17500, action: { type: 'caption', text: 'Cruza: si un vehículo ocupa la cebra, el lente lo avisa antes de que el usuario llegue.' } },
      { at: 17500, action: { type: 'walk', points: [[-15, -620]] } },
    ],
  },
  {
    scenario: 'B',
    title: 'B · Centro comercial',
    caption: 'Un banco de 35 cm: el ultrasonido (a 150 cm de altura) no lo ve, el LiDAR bajo sí.',
    durationMs: 22000,
    view: 'world',
    actions: [
      { at: 6000, action: { type: 'caption', text: 'Lo rodea y avanza por el pasillo entre estantes y mostradores.' } },
      { at: 6000, action: { type: 'walk', points: [[-76, -20], [-76, -120], [-30, -220], [-30, -470]] } },
      { at: 14500, action: { type: 'caption', text: 'Un toldo a la altura de la cabeza: el bastón pasa por debajo, el haz inclinado del ultrasonido lo detecta.' } },
    ],
  },
  {
    scenario: 'C',
    title: 'C · Parada de autobús',
    caption: 'Una persona espera delante: la Edge AI la clasifica y suena un tono propio de 1300 Hz.',
    durationMs: 20000,
    view: 'world',
    actions: [
      { at: 1500, action: { type: 'walk', points: [[0, -200]] } },
      { at: 4500, action: { type: 'vision', label: 'persona' } },
      { at: 9000, action: { type: 'caption', text: 'La rodea por la derecha; otro pasajero se acerca y el lente mide su velocidad de aproximación.' } },
      { at: 9000, action: { type: 'walk', points: [[45, -220], [45, -340]] } },
    ],
  },
  {
    scenario: 'D',
    title: 'D · Gestión de energía',
    caption: 'Batería al 15 %: el sistema avisa del porcentaje restante y estima la autonomía.',
    durationMs: 18000,
    view: 'split',
    actions: [
      { at: 2000, action: { type: 'walk', points: [[0, -380]] } },
      { at: 7000, action: { type: 'caption', text: 'La carga sigue bajando: el aviso se repite y se prioriza frente a la información secundaria.' } },
      { at: 7000, action: { type: 'battery', pct: 9 } },
      { at: 12000, action: { type: 'battery', pct: 4 } },
    ],
  },
  {
    scenario: 'E',
    title: 'E · Calle',
    caption: 'Una piedra en el suelo: el ToF inclinado detecta el bulto antes de pisarlo.',
    durationMs: 34000,
    view: 'world',
    actions: [
      { at: 1000, action: { type: 'walk', points: [[0, -250]] } },
      { at: 5000, action: { type: 'caption', text: 'Un peatón viene de frente: el lente mide la velocidad de acercamiento y avisa antes.' } },
      { at: 10000, action: { type: 'caption', text: 'Se aparta, deja pasar al peatón y sigue: un bache a la izquierda.' } },
      { at: 10000, action: { type: 'walk', points: [[95, -250], [95, -540], [30, -640], [30, -690]] } },
      { at: 19000, action: { type: 'caption', text: 'Una rama a la altura de la cabeza: aviso específico para cabeza.' } },
      { at: 24000, action: { type: 'caption', text: 'Al final de la banqueta, una bajada: el ToF de suelo mide el desnivel antes de la calle.' } },
      { at: 24000, action: { type: 'walk', points: [[95, -720], [95, -1240]] } },
    ],
  },
  {
    scenario: 'inicial',
    title: 'Así lo vive el usuario',
    caption: 'Pantalla en negro: sólo sonido estéreo, voz y vibración guían el camino.',
    durationMs: 16000,
    view: 'world',
    userView: 'ciega',
    actions: [
      { at: 2500, action: { type: 'walk', points: [[0, -235]] } },
      { at: 9000, action: { type: 'walk', points: [[75, -260], [75, -480]] } },
      { at: 9000, action: { type: 'caption', text: 'El sonido viene del lado del obstáculo: el usuario sabe hacia dónde esquivar.' } },
    ],
  },
  {
    scenario: 'inicial',
    title: 'Lentes MetaVision',
    caption: 'Ayuda complementaria al bastón blanco: alertas sólo cuando importan, para no saturar el oído.',
    durationMs: 9000,
    view: 'split',
    userView: 'off',
    actions: [],
  },
];
