/**
 * Tipos compartidos entre el kernel (lógica pura), el store y la capa 3D.
 */

export type AlertLevel = 'idle' | 'preventivo' | 'critico';

export type SensorSource = 'Ultrasonido' | 'LiDAR' | '—';

export type VisionLabel = 'objeto' | 'persona' | 'puerta' | 'escaleras' | 'semaforo' | 'cruce';

/** Estado de la luz del semáforo peatonal publicado por la escena 3D. */
export type SignalColor = 'rojo' | 'ambar' | 'verde';

export type ScenarioId = 'inicial' | 'A' | 'B' | 'C' | 'D';

export type LogLevel = 'sistema' | 'preventivo' | 'critico' | 'vision' | 'energia';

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
  latencyMs: number;
  queueDepth: number;
  vision: VisionLabel | null;
  visionTone: number | null;
  hapticOn: boolean;
  hapticPeriodMs: number;
  buzzerOn: boolean;
  samples: number;
  samplePeriodMs: number;
}
