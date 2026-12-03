import type { AlertLevel, SignalColor, VisionLabel } from './types';

/* ------------------------------------------------------------------ */
/* Parámetros del protocolo experimental (documentados en el manual)   */
/* ------------------------------------------------------------------ */

/** Periodo determinista de la tarea de percepción (Núcleo 0). */
export const SAMPLE_PERIOD_MS = 60;

/** Umbral de peligro crítico. */
export const CRITICAL_CM = 40;
/** Límite superior de la banda preventiva (solo háptico). */
export const PREVENTIVE_CM = 100;

export const US_MIN_CM = 2;
export const US_MAX_CM = 400;

export const LIDAR_MIN_CM = 20;
export const LIDAR_MAX_CM = 250;

/** Altura de montaje de cada sensor sobre el suelo (cm). */
export const US_MOUNT_CM = 150;
export const LIDAR_MOUNT_CM = 22;

/* Energía: celda LiPo 3.7 V / 1000 mAh, referencia máxima 4.20 V. */
const CELL_CAPACITY_MAH = 1000;
const BATTERY_MIN_V = 3.0;
const BATTERY_MAX_V = 4.2;
export const LOW_BATTERY_V = 3.3;

/** Corriente instantánea estimada por modo de alerta. */
const CURRENT_IDLE_MA = 85;
const CURRENT_HAPTIC_MA = 105;
const CURRENT_FULL_MA = 145;

/** Profundidad de la cola IPC (xQueueCreate). */
export const QUEUE_CAPACITY = 8;

/** Periodos de parpadeo del actuador háptico (ms). */
export const HAPTIC_PERIOD_MS: Record<'idle' | 'preventivo' | 'critico' | 'vision', number> = {
  idle: 0,
  preventivo: 320,
  critico: 90,
  vision: 120,
};

/**
 * Tonos diferenciados de clasificación Edge AI.
 * El semáforo y el cruce son avisos informativos: reutilizan los tonos ya
 * documentados en lugar de introducir frecuencias nuevas.
 */
export const VISION_TONE_HZ: Record<VisionLabel, number> = {
  objeto: 950,
  persona: 1300,
  puerta: 1300,
  escaleras: 1750,
  semaforo: 950,
  cruce: 1750,
};

/* ------------------------------------------------------------------ */
/* Helpers puros                                                       */
/* ------------------------------------------------------------------ */

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function voltageFromPct(pct: number): number {
  return BATTERY_MIN_V + (clamp(pct, 0, 100) / 100) * (BATTERY_MAX_V - BATTERY_MIN_V);
}

export function autonomyHours(pct: number, currentMa: number): number {
  return ((clamp(pct, 0, 100) / 100) * CELL_CAPACITY_MAH) / Math.max(currentMa, 1);
}

export function autonomyLabel(hours: number): string {
  const totalMinutes = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

function levelFromDistance(distanceCm: number): AlertLevel {
  if (distanceCm < CRITICAL_CM) return 'critico';
  if (distanceCm <= PREVENTIVE_CM) return 'preventivo';
  return 'idle';
}

export function thresholdLabel(level: AlertLevel): string {
  if (level === 'critico') return '< 40 cm · crítico';
  if (level === 'preventivo') return '40–100 cm · preventivo';
  return '> 100 cm · libre';
}

export function currentForState(state: 'idle' | 'haptic' | 'full'): number {
  if (state === 'full') return CURRENT_FULL_MA;
  if (state === 'haptic') return CURRENT_HAPTIC_MA;
  return CURRENT_IDLE_MA;
}

interface FusionResult {
  usCm: number;
  lidarCm: number;
  distanceCm: number;
  source: 'Ultrasonido' | 'LiDAR';
  level: AlertLevel;
}

/**
 * Fusión sensorial: prioriza el obstáculo más cercano entre el ultrasonido
 * frontal (alcance largo) y el LiDAR de corto alcance. En caso de empate se
 * conserva el ultrasonido, que es la fuente declarada del firmware.
 */
export function fuseDistance(usCm: number, lidarCm: number): FusionResult {
  const us = clamp(usCm, US_MIN_CM, US_MAX_CM);
  const lidar = clamp(lidarCm, LIDAR_MIN_CM, LIDAR_MAX_CM);
  const source = us <= lidar ? 'Ultrasonido' : 'LiDAR';
  const distanceCm = Math.min(us, lidar);
  return { usCm: us, lidarCm: lidar, distanceCm, source, level: levelFromDistance(distanceCm) };
}

/** Mensaje de voz opcional (Web Speech API) para cada etiqueta. */
export const VISION_SPEECH: Record<VisionLabel, string> = {
  objeto: 'Obstáculo al frente',
  persona: 'Persona al frente',
  puerta: 'Puerta al frente',
  escaleras: 'Precaución, escaleras al frente',
  semaforo: 'Semáforo al frente',
  cruce: 'Cruce peatonal al frente, precaución',
};

/** Aviso hablado de cada estado del semáforo. */
export const SIGNAL_SPEECH: Record<SignalColor, string> = {
  verde: 'Luz en verde, puedes avanzar',
  ambar: 'Amarillo, precaución',
  rojo: 'Luz en rojo, detente',
};

/** Cola de la traza `[SEMAFORO]` de cada estado. */
export const SIGNAL_LOG: Record<SignalColor, string> = {
  verde: 'puedes avanzar',
  ambar: 'precaucion',
  rojo: 'detente',
};

/**
 * Etiquetas que sólo se anuncian (semáforo, cruce). No ocupan el canal
 * háptico/sonoro, reservado a la clasificación de obstáculos del manual.
 */
export const ANNOUNCE_ONLY: ReadonlySet<VisionLabel> = new Set<VisionLabel>(['semaforo', 'cruce']);
