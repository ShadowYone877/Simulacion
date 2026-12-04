import { LIDAR_MAX_CM, LIDAR_MIN_CM, SAMPLE_PERIOD_MS, US_MAX_CM, US_MIN_CM, clamp } from './fusion';

/**
 * Modelo de sensores reales: ruido, lecturas perdidas y ecos falsos, más el
 * filtro de mediana que los limpia y la latencia que ese filtro añade.
 *
 * Valores de referencia (hojas de datos):
 *  - HC-SR04: resolución ~0.3 cm, error ~1 % de la distancia; con superficies
 *    inclinadas o blandas el eco se pierde (lee el máximo) o rebota (eco corto).
 *  - VL53L1X (LiDAR / ToF de suelo): σ ~1 cm + 0.5 %; fallos más raros.
 */

/** PRNG determinista (mulberry32): la misma semilla da la misma corrida. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface NoiseModel {
  sigmaCm: number;
  sigmaPct: number;
  /** Probabilidad de perder el eco (lee el alcance máximo). */
  dropout: number;
  /** Probabilidad de un eco falso más corto (rebote, multitrayecto). */
  spurious: number;
  min: number;
  max: number;
}

export const US_NOISE: NoiseModel = { sigmaCm: 0.3, sigmaPct: 0.01, dropout: 0.04, spurious: 0.015, min: US_MIN_CM, max: US_MAX_CM };
export const LIDAR_NOISE: NoiseModel = { sigmaCm: 1, sigmaPct: 0.005, dropout: 0.015, spurious: 0.005, min: LIDAR_MIN_CM, max: LIDAR_MAX_CM };
export const FLOOR_NOISE: NoiseModel = { sigmaCm: 1, sigmaPct: 0.005, dropout: 0.015, spurious: 0.005, min: 30, max: 320 };

export class SensorNoise {
  private readonly rand: () => number;

  constructor(seed = 20261203) {
    this.rand = mulberry32(seed);
  }

  /** Gaussiana estándar (Box–Muller). */
  private gauss(): number {
    const u = Math.max(1e-9, this.rand());
    const v = this.rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  apply(trueCm: number, model: NoiseModel): number {
    const r = this.rand();
    if (r < model.dropout) return model.max;
    if (r < model.dropout + model.spurious) return clamp(trueCm * (0.25 + 0.5 * this.rand()), model.min, model.max);
    const sigma = model.sigmaCm + model.sigmaPct * trueCm;
    return clamp(trueCm + this.gauss() * sigma, model.min, model.max);
  }
}

/**
 * Filtro de mediana de ventana N: descarta picos aislados (eco perdido o
 * falso) sin promediar el error. A cambio retrasa la señal (N − 1) / 2 muestras.
 */
export class MedianFilter {
  private readonly window: number[] = [];

  constructor(readonly size: number) {}

  push(value: number): number {
    this.window.push(value);
    if (this.window.length > this.size) this.window.shift();
    const sorted = [...this.window].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  reset(): void {
    this.window.length = 0;
  }

  /** Retraso que introduce el filtro (ms). */
  get delayMs(): number {
    return ((this.size - 1) / 2) * SAMPLE_PERIOD_MS;
  }
}

/** Desglose de la latencia captura → alerta en el hardware (ms). */
export interface LatencyBudget {
  totalMs: number;
  samplingMs: number;
  acquisitionMs: number;
  filterMs: number;
  processingMs: number;
  actuatorMs: number;
}

/** Presupuesto de medición del VL53L1X en modo corto (ms). */
const LIDAR_TIMING_MS = 20;
/** Arranque de un motor de vibración ERM hasta que se nota (ms). */
const HAPTIC_SPINUP_MS = 40;
/** Respuesta de un buzzer piezo (ms). */
const BUZZER_MS = 2;

/**
 * Latencia estimada de extremo a extremo para la fuente que dio la alerta:
 *  - espera media hasta el siguiente muestreo (T / 2),
 *  - adquisición: tiempo de vuelo del eco ultrasónico o presupuesto del LiDAR,
 *  - retraso del filtro de mediana,
 *  - procesamiento (medido en este simulador; en el ESP32 es del mismo orden),
 *  - actuador: buzzer casi inmediato, motor háptico ~40 ms.
 */
export function estimateLatency(opts: {
  source: 'Ultrasonido' | 'LiDAR';
  distanceCm: number;
  filterMs: number;
  processingMs: number;
  buzzer: boolean;
}): LatencyBudget {
  const samplingMs = SAMPLE_PERIOD_MS / 2;
  // Ida y vuelta a 343 m/s: 0.0583 ms por cm.
  const acquisitionMs = opts.source === 'Ultrasonido' ? opts.distanceCm * 0.0583 : LIDAR_TIMING_MS;
  const actuatorMs = opts.buzzer ? BUZZER_MS : HAPTIC_SPINUP_MS;
  const totalMs = samplingMs + acquisitionMs + opts.filterMs + opts.processingMs + actuatorMs;
  return { totalMs, samplingMs, acquisitionMs, filterMs: opts.filterMs, processingMs: opts.processingMs, actuatorMs };
}
