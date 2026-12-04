/**
 * Tipos compartidos entre el kernel (lógica pura), el store y la capa 3D.
 */

export type AlertLevel = 'idle' | 'preventivo' | 'critico';

export type SensorSource = 'Ultrasonido' | 'LiDAR' | '—';

export type VisionLabel = 'objeto' | 'persona' | 'puerta' | 'escaleras' | 'semaforo' | 'cruce';

/** Estado de la luz del semáforo peatonal publicado por la escena 3D. */
export type SignalColor = 'rojo' | 'ambar' | 'verde';

export type ScenarioId = 'inicial' | 'A' | 'B' | 'C' | 'D' | 'E';

/** Lectura del ToF de suelo: plano, hueco (bache, hoyo, bajada) o bulto (piedra, bordillo). */
export type FloorState = 'plano' | 'desnivel' | 'bajo';

export type LogLevel = 'sistema' | 'preventivo' | 'critico' | 'vision' | 'energia' | 'suelo';

export interface LogLine {
  level: LogLevel;
  text: string;
}

export interface LogEntry extends LogLine {
  id: number;
  time: string;
}

export interface Telemetry {
  level: AlertLevel;
  distanceCm: number;
  source: SensorSource;
  usCm: number;
  lidarCm: number;
  threshold: string;
  voltage: number;
  batteryPct: number;
  currentMa: number;
  autonomyH: number;
  /** Latencia estimada captura → alerta en el hardware (ms). */
  latencyMs: number;
  /** Desglose de esa latencia (ms). */
  latency: { samplingMs: number; acquisitionMs: number; filterMs: number; processingMs: number; actuatorMs: number };
  /** Última lectura cruda (con ruido, antes del filtro de mediana). */
  usRawCm: number;
  lidarRawCm: number;
  queueDepth: number;
  vision: VisionLabel | null;
  visionTone: number | null;
  hapticOn: boolean;
  hapticPeriodMs: number;
  buzzerOn: boolean;
  samples: number;
  samplePeriodMs: number;
  /** Distancia medida por el ToF de suelo (cm, a lo largo del rayo inclinado). */
  floorCm: number;
  floorState: FloorState;
  /** Altura estimada del desnivel (cm): negativa = hueco, positiva = bulto. */
  floorDeltaCm: number;
  /** El obstáculo más cercano está a la altura de la cabeza (sólo lo ve el haz alto). */
  headObstacle: boolean;
  /** Velocidad de acercamiento medida por los sensores (cm/s): incluye lo que viene hacia ti. */
  closingCmS: number;
  /** Lado del obstáculo más cercano (-1 izquierda … 1 derecha). */
  side: number;
}
