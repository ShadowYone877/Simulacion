import type { AlertLevel, FloorState, SignalColor, VisionLabel } from './types';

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

/**
 * ToF de suelo: va en el puente de los lentes (misma altura que el ultrasonido)
 * apuntando 45° hacia abajo. En suelo plano su rayo toca el piso unos 150 cm
 * por delante y mide ~212 cm. Si mide MÁS hay un hueco (bache, hoyo, bajada
 * de banqueta); si mide MENOS hay un bulto (piedra, bordillo) que el LiDAR a
 * 22 cm de altura no alcanza a ver.
 */
export const FLOOR_TILT_RAD = Math.PI / 4;
export const FLOOR_MAX_CM = 320;
/** Margen sobre el rayo (cm). 10 cm de rayo equivalen a ~7 cm de altura. */
export const FLOOR_TOLERANCE_CM = 10;

/** Altura de montaje de cada sensor sobre el suelo (cm). */
export const US_MOUNT_CM = 150;
export const LIDAR_MOUNT_CM = 22;

/** Lectura esperada del ToF de suelo sobre piso plano (~212 cm). */
export const FLOOR_EXPECTED_CM = US_MOUNT_CM / Math.sin(FLOOR_TILT_RAD);

/** Clasifica la lectura del ToF de suelo y estima la altura del desnivel. */
export function classifyFloor(rayCm: number): { state: FloorState; deltaCm: number } {
  const deltaCm = Math.round((FLOOR_EXPECTED_CM - rayCm) * Math.sin(FLOOR_TILT_RAD));
  if (rayCm > FLOOR_EXPECTED_CM + FLOOR_TOLERANCE_CM) return { state: 'desnivel', deltaCm };
  if (rayCm < FLOOR_EXPECTED_CM - FLOOR_TOLERANCE_CM) return { state: 'bajo', deltaCm };
  return { state: 'plano', deltaCm: 0 };
}

/** Distancia horizontal hasta donde el rayo de suelo toca el piso (cm). */
export const FLOOR_AHEAD_CM = Math.round(FLOOR_EXPECTED_CM * Math.cos(FLOOR_TILT_RAD));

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
export const HAPTIC_PERIOD_MS: Record<'idle' | 'preventivo' | 'critico' | 'vision' | 'suelo', number> = {
  idle: 0,
  suelo: 200,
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

/** Tiempo hasta el impacto (s) por debajo del cual la alerta es crítica. */
export const CRITICAL_TTC_S = 1.0;
/** Tiempo hasta el impacto (s) por debajo del cual la alerta es preventiva. */
export const PREVENTIVE_TTC_S = 2.5;
/** Velocidad mínima (cm/s) para considerar que el usuario camina. */
export const WALKING_MIN_CM_S = 15;
/**
 * Histéresis: para SALIR de una banda hace falta un 20 % más de margen que
 * para entrar. Evita que el nivel oscile en el borde (39 ↔ 41 cm) y que la
 * voz repita el aviso en cada tick.
 */
const HYSTERESIS = 1.2;
/**
 * El TTC sólo adelanta la alerta dentro de estas distancias: así correr hacia
 * una pared a 4 m no dispara la alarma, y la lectura de "sin eco" (alcance
 * máximo del sensor) nunca cuenta como obstáculo.
 */
const TTC_CRITICAL_MAX_CM = 150;
const TTC_PREVENTIVE_MAX_CM = 240;

/** Tiempo hasta el impacto (s); `Infinity` si el usuario no avanza. */
export function timeToContact(distanceCm: number, approachCmS: number): number {
  return approachCmS > WALKING_MIN_CM_S ? distanceCm / approachCmS : Infinity;
}

/**
 * Nivel de alerta por distancia Y por tiempo hasta el impacto. A paso normal
 * (~120 cm/s) 40 cm son sólo 0.3 s: el TTC adelanta la alerta según la
 * velocidad, y la distancia fija sigue cubriendo al usuario detenido.
 */
export function levelFromDistance(distanceCm: number, approachCmS = 0, prev: AlertLevel = 'idle'): AlertLevel {
  const ttc = timeToContact(distanceCm, approachCmS);
  const hc = prev === 'critico' ? HYSTERESIS : 1;
  const hp = prev !== 'idle' ? HYSTERESIS : 1;
  if (distanceCm < CRITICAL_CM * hc || (ttc < CRITICAL_TTC_S * hc && distanceCm < TTC_CRITICAL_MAX_CM)) return 'critico';
  if (distanceCm <= PREVENTIVE_CM * hp || (ttc < PREVENTIVE_TTC_S * hp && distanceCm < TTC_PREVENTIVE_MAX_CM)) return 'preventivo';
  return 'idle';
}

export function thresholdLabel(level: AlertLevel, ttcS = Infinity): string {
  const ttc = Number.isFinite(ttcS) && ttcS < 10 ? ` · impacto en ${ttcS.toFixed(1)} s` : '';
  if (level === 'critico') return `crítico${ttc}`;
  if (level === 'preventivo') return `preventivo${ttc}`;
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
  ttcS: number;
  level: AlertLevel;
}

/**
 * Fusión sensorial: prioriza el obstáculo más cercano entre el ultrasonido
 * frontal (alcance largo) y el LiDAR de corto alcance. En caso de empate se
 * conserva el ultrasonido, que es la fuente declarada del firmware.
 * `approachCmS` es la velocidad de avance hacia el frente y `prev` el nivel
 * anterior (histéresis).
 */
export function fuseDistance(usCm: number, lidarCm: number, approachCmS = 0, prev: AlertLevel = 'idle'): FusionResult {
  const us = clamp(usCm, US_MIN_CM, US_MAX_CM);
  const lidar = clamp(lidarCm, LIDAR_MIN_CM, LIDAR_MAX_CM);
  const source = us <= lidar ? 'Ultrasonido' : 'LiDAR';
  const distanceCm = Math.min(us, lidar);
  const ttcS = timeToContact(distanceCm, approachCmS);
  return { usCm: us, lidarCm: lidar, distanceCm, source, ttcS, level: levelFromDistance(distanceCm, approachCmS, prev) };
}

/** Mensaje de voz opcional (Web Speech API) para cada etiqueta. */
export const VISION_SPEECH: Record<VisionLabel, string> = {
  objeto: 'Obstáculo',
  persona: 'Persona',
  puerta: 'Puerta',
  escaleras: 'Escaleras',
  semaforo: 'Semáforo',
  cruce: 'Cruce peatonal',
};

/** Aviso hablado de cada estado del semáforo. */
export const SIGNAL_SPEECH: Record<SignalColor, string> = {
  // Nunca "puedes avanzar": el lente no sabe si los autos se detuvieron.
  verde: 'Verde, recién cambió',
  ambar: 'Ámbar, espera',
  rojo: 'Rojo, espera',
};

/** Cola de la traza `[SEMAFORO]` de cada estado. */
export const SIGNAL_LOG: Record<SignalColor, string> = {
  verde: 'verde observado desde su inicio',
  ambar: 'precaucion',
  rojo: 'espera',
};

/**
 * Etiquetas que sólo se anuncian (semáforo, cruce). No ocupan el canal
 * háptico/sonoro, reservado a la clasificación de obstáculos del manual.
 */
export const ANNOUNCE_ONLY: ReadonlySet<VisionLabel> = new Set<VisionLabel>(['semaforo', 'cruce']);

/**
 * Prioridad de la locución: un aviso de mayor prioridad interrumpe al que se
 * está diciendo; uno de menor prioridad nunca desplaza a otro más importante.
 */
export const SPEECH_PRIORITY = {
  bateria: 1,
  vision: 2,
  semaforo: 3,
  desnivel: 4,
  trafico: 4,
  peligro: 5,
  cabeza: 5,
} as const;

export type SpeechKind = keyof typeof SPEECH_PRIORITY;

/** Nivel de detalle de la voz elegido por el usuario. */
export type Verbosity = 'silencioso' | 'normal' | 'detallado';

/** ¿Se locuta este tipo de aviso con el nivel de detalle elegido? */
export function speechAllowed(kind: SpeechKind, verbosity: Verbosity): boolean {
  if (verbosity === 'silencioso') return kind === 'peligro' || kind === 'cabeza' || kind === 'desnivel' || kind === 'trafico' || kind === 'bateria';
  return true;
}

/** Distancia hablada corta: "80 centímetros", "2 metros". */
export function spokenDistance(cm: number): string {
  if (cm < 100) return `${Math.max(10, Math.round(cm / 10) * 10)} centímetros`;
  const m = Math.round(cm / 100);
  return `${m} ${m === 1 ? 'metro' : 'metros'}`;
}
