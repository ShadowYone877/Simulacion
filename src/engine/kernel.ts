import {
  ANNOUNCE_ONLY,
  HAPTIC_PERIOD_MS,
  LIDAR_MAX_CM,
  LIDAR_MIN_CM,
  LOW_BATTERY_V,
  QUEUE_CAPACITY,
  SAMPLE_PERIOD_MS,
  SIGNAL_LOG,
  SIGNAL_SPEECH,
  SPEECH_PRIORITY,
  US_MAX_CM,
  WALKING_MIN_CM_S,
  US_MIN_CM,
  VISION_SPEECH,
  VISION_TONE_HZ,
  autonomyHours,
  autonomyLabel,
  clamp,
  currentForState,
  fuseDistance,
  speechAllowed,
  spokenDistance,
  thresholdLabel,
  type SpeechKind,
  type Verbosity,
  voltageFromPct,
} from './fusion';
import { live, pendingVision, type AudioRequest, type VisionEvent } from './live';
import type { AlertLevel, SensorSource, SignalColor, Telemetry, VisionLabel } from './types';
import type { LogLine } from './types';

interface KernelInput {
  mode: 'world' | 'manual';
  manualUsCm: number;
  manualLidarCm: number;
  batteryPct: number;
  verbosity: Verbosity;
}

/** Aviso hablado con su prioridad (ver SPEECH_PRIORITY). */
export interface SpeechRequest {
  text: string;
  priority: number;
}

interface KernelResult {
  telemetry: Telemetry;
  logs: LogLine[];
  audio: AudioRequest | null;
  speech: SpeechRequest | null;
}

/** Tras este tiempo sin avanzar, el usuario se considera detenido. */
const STILL_AFTER_MS = 1200;

/** Cola FIFO acotada, análoga a xQueueCreate(QUEUE_CAPACITY, ...). */
class IpcQueue<T> {
  private items: T[] = [];

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.items.length;
  }

  enqueue(packet: T): void {
    // Sin bloqueo: si la cola está llena se descarta el paquete más viejo.
    if (this.items.length >= this.capacity) this.items.shift();
    this.items.push(packet);
  }

  /** El consumidor drena la cola y procesa el paquete más reciente (coalescencia). */
  drain(): T | undefined {
    const newest = this.items[this.items.length - 1];
    this.items.length = 0;
    return newest;
  }
}

interface Packet {
  usCm: number;
  lidarCm: number;
  batteryPct: number;
}

/**
 * Voz del semáforo: distancia en metros (si se midió) y, sólo si hay una luz
 * publicada por la escena, el estado actual. Sin semáforo delante no se
 * anuncia ningún color.
 */
function visionSpeech(label: VisionLabel, distanceCm?: number): string {
  if (label !== 'semaforo') return VISION_SPEECH[label];
  const meters = distanceCm === undefined ? 0 : Math.max(1, Math.round(distanceCm / 100));
  const where = meters > 0 ? `Semáforo en ${meters} ${meters === 1 ? 'metro' : 'metros'}` : 'Semáforo al frente';
  const color = live.signalColor;
  return color ? `${where}. ${SIGNAL_SPEECH[color]}` : where;
}

/**
 * Firmware simulado: dos "núcleos" cooperando sobre una cola IPC y un mutex.
 *
 * Núcleo 0 -> muestreo determinista cada 60 ms (HUECO: percepción)
 * Cola IPC -> transferencia sin bloqueo
 * Núcleo 1 -> fusión + Edge AI + alertas, protegido por mutex
 *
 * `run()` es determinista respecto a sus entradas; el tiempo medido de
 * captura->alerta se devuelve en la telemetría.
 */
export class MetaVisionKernel {
  private readonly queue = new IpcQueue<Packet>(QUEUE_CAPACITY);
  private started = false;
  private samples = 0;

  private lastLevel: AlertLevel = 'idle';
  private lastSource: SensorSource = '—';
  private lastAlertLogAt = 0;
  private lastEnergyLogAt = 0;
  private lastCriticalToneAt = 0;
  private lowBattery = false;
  /** Hasta cuándo siguen siendo útiles los cambios de luz del semáforo visto. */
  private signalUntil = 0;
  private lastSignalColor: SignalColor | null = null;
  private readonly announcedAt = new Map<VisionLabel, number>();

  private vision: VisionLabel | null = null;
  private visionUntil = 0;
  private hapticMode: 'idle' | 'preventivo' | 'critico' | 'vision' = 'idle';
  private phaseStart = 0;

  /* Movimiento del usuario (sólo en el escenario 3D). */
  private lastPos: { x: number; z: number; at: number } | null = null;
  private approachCmS = 0;
  private movingAt = 0;

  run(input: KernelInput, now: number = performance.now()): KernelResult {
    const t0 = performance.now();
    const logs: LogLine[] = [];
    let audio: AudioRequest | null = null;
    let speech: SpeechRequest | null = null;
    /** Se queda el aviso de mayor prioridad del tick, filtrado por el nivel de detalle. */
    const say = (kind: SpeechKind, text: string): void => {
      const priority = SPEECH_PRIORITY[kind];
      if (!speechAllowed(kind, input.verbosity)) return;
      if (!speech || priority > speech.priority) speech = { text, priority };
    };

    if (!this.started) {
      this.started = true;
      logs.push({
        level: 'sistema',
        text: '[SISTEMA] FreeRTOS · Core 0 percepción / Core 1 fusión · xQueueCreate(8) · xSemaphoreCreateMutex · T = 60 ms',
      });
    }

    /* ---------------- Núcleo 0 · Percepción multimodal ---------------- */
    // Los sensores usan el escenario 3D sólo si la escena está publicando
    // lecturas frescas; si la vista de hardware está sola, caen al modo manual.
    const worldFresh = now - live.worldUpdatedAt < 250;
    const useWorld = input.mode === 'world' && worldFresh;
    const usRaw = useWorld ? live.worldUsCm : input.manualUsCm;
    const lidarRaw = useWorld ? live.worldLidarCm : input.manualLidarCm;

    const packet: Packet = {
      usCm: clamp(usRaw, US_MIN_CM, US_MAX_CM),
      lidarCm: clamp(lidarRaw, LIDAR_MIN_CM, LIDAR_MAX_CM),
      batteryPct: clamp(input.batteryPct, 0, 100),
    };

    this.queue.enqueue(packet);
    live.usCm = packet.usCm;
    live.lidarCm = packet.lidarCm;
    live.batteryPct = packet.batteryPct;

    /* ---------------- Cola IPC + Mutex + Núcleo 1 ---------------- */
    const sample = this.queue.drain() ?? packet;

    /* Velocidad de avance hacia el frente: alimenta el tiempo hasta el impacto. */
    if (useWorld) {
      const p = live.player;
      if (this.lastPos) {
        const dt = (now - this.lastPos.at) / 1000;
        if (dt > 0) {
          const fx = -Math.sin(p.heading);
          const fz = -Math.cos(p.heading);
          const v = ((p.x - this.lastPos.x) * fx + (p.z - this.lastPos.z) * fz) / dt;
          // Un salto (cambio de escenario) no es velocidad real.
          const vSafe = Math.abs(v) > 600 ? 0 : Math.max(0, v);
          this.approachCmS += (vSafe - this.approachCmS) * 0.45;
        }
      }
      this.lastPos = { x: p.x, z: p.z, at: now };
      if (this.approachCmS > WALKING_MIN_CM_S) this.movingAt = now;
    } else {
      this.lastPos = null;
      this.approachCmS = 0;
    }
    /* Detenido frente a algo: tras el primer aviso no se repite el sonido. */
    const still = useWorld && now - this.movingAt > STILL_AFTER_MS;

    const fused = fuseDistance(sample.usCm, sample.lidarCm, this.approachCmS, this.lastLevel);
    const level = fused.level;

    /* ---------------- Edge AI · clasificación semántica ---------------- */
    let event: VisionEvent | null = null;
    while (pendingVision.length > 0) event = pendingVision.shift() ?? null;

    if (event) {
      const label = event.label;
      // Semáforo y cruce son avisos informativos: el canal háptico/sonoro
      // queda reservado a la clasificación de obstáculos del manual.
      const announceOnly = ANNOUNCE_ONLY.has(label);
      const repeatMs = now - (this.announcedAt.get(label) ?? 0);
      if (!announceOnly || repeatMs > 12000 || event.manual) {
        this.announcedAt.set(label, now);
        logs.push({
          level: 'vision',
          text: `Edge AI detecto: ${label}${label === 'objeto' ? ' (obstaculo general)' : ''}`,
        });
        if (announceOnly) {
          say('semaforo', visionSpeech(label, event.distanceCm));
          if (label === 'semaforo') {
            this.signalUntil = now + 12000;
            this.lastSignalColor = live.signalColor;
          }
        } else {
          this.vision = label;
          this.visionUntil = now + 1400;
          audio = { kind: 'vision', label, pan: live.obstacleSide };
          const detail =
            input.verbosity === 'detallado' && event.distanceCm !== undefined ? `, ${spokenDistance(event.distanceCm)}` : '';
          say('vision', `${VISION_SPEECH[label]}${detail}`);
        }
      }
    }

    /* ---------------- Semáforo · cambios de luz (Edge AI visual) ---------------- */
    const signal = live.signalColor;
    if (signal && now < this.signalUntil && signal !== this.lastSignalColor) {
      this.lastSignalColor = signal;
      logs.push({ level: 'vision', text: `[SEMAFORO] Luz ${signal} · ${SIGNAL_LOG[signal]}` });
      say('semaforo', SIGNAL_SPEECH[signal]);
    }

    const visionActive = this.vision !== null && now < this.visionUntil;
    if (!visionActive) this.vision = null;

    /* ---------------- Política de alertas en dos canales ---------------- */
    const mode: typeof this.hapticMode = visionActive
      ? 'vision'
      : level === 'critico'
        ? 'critico'
        : level === 'preventivo'
          ? 'preventivo'
          : 'idle';

    if (mode !== this.hapticMode) {
      this.hapticMode = mode;
      this.phaseStart = now;
    }

    const period = HAPTIC_PERIOD_MS[mode];
    const hapticOn = mode !== 'idle' && period > 0 && Math.floor((now - this.phaseStart) / period) % 2 === 0;
    const buzzerOn = (level === 'critico' && !(still && this.lastLevel === 'critico')) || visionActive;

    /* ---------------- Gestión de energía ---------------- */
    const voltage = voltageFromPct(sample.batteryPct);
    const currentMa = currentForState(buzzerOn ? 'full' : mode === 'idle' ? 'idle' : 'haptic');
    const autonomyH = autonomyHours(sample.batteryPct, currentMa);
    const low = voltage < LOW_BATTERY_V;

    /* El aviso al usuario habla de carga restante: el voltaje se queda en la
       telemetría, pero la alerta y la voz usan el porcentaje. */
    const pct = Math.round(sample.batteryPct);

    if (low && (!this.lowBattery || now - this.lastEnergyLogAt > 20000)) {
      logs.push({
        level: 'energia',
        text: `[ENERGIA] Bateria baja — ${pct} % restante · autonomia ${autonomyLabel(autonomyH)}`,
      });
      this.lastEnergyLogAt = now;
      if (!this.lowBattery) {
        audio = audio ?? { kind: 'lowbattery' };
        say('bateria', `Batería baja, ${pct} por ciento`);
      }
    }
    this.lowBattery = low;

    /* ---------------- Trazas de consola (una alerta por banda) ---------------- */
    const distance = Math.round(fused.distanceCm);
    if (level !== 'idle') {
      const changed = level !== this.lastLevel || fused.source !== this.lastSource;
      const repeatMs = level === 'critico' ? 1000 : 1600;
      if (changed || now - this.lastAlertLogAt > repeatMs) {
        logs.push({
          level,
          text:
            level === 'critico'
              ? `[CRITICO] ${distance} cm (${fused.source})`
              : `[PREVENTIVO SOLO HAPTICA] ${distance} cm (${fused.source})`,
        });
        this.lastAlertLogAt = now;
      }
    }

    /* Voz de peligro: una palabra, sólo al ENTRAR en la banda crítica. La
       histéresis evita repetirla al oscilar en el borde, y el cambio de
       sensor (Ultrasonido ↔ LiDAR) ya no cuenta como aviso nuevo. */
    const enteredCritical = level === 'critico' && this.lastLevel !== 'critico';
    if (enteredCritical) {
      const side = live.obstacleSide;
      say('peligro', useWorld && Math.abs(side) > 0.5 ? `Alto, ${side > 0 ? 'derecha' : 'izquierda'}` : 'Alto');
    }

    /* Tono crítico tipo sensor de estacionamiento: se repite más rápido al
       acercarse. Si el usuario está detenido sólo suena al entrar en la banda. */
    const toneEveryMs = clamp(fused.distanceCm * 7, 160, 520);
    if (level === 'critico' && (enteredCritical || (!still && now - this.lastCriticalToneAt > toneEveryMs))) {
      if (!audio || audio.kind !== 'vision') {
        audio = {
          kind: 'critical',
          pan: useWorld ? live.obstacleSide : 0,
          closeness: 1 - clamp(fused.distanceCm / 150, 0, 1),
        };
      }
      this.lastCriticalToneAt = now;
    }

    this.lastLevel = level;
    this.lastSource = fused.source;
    this.samples += 1;

    /* ---------------- Publicación en memoria compartida ---------------- */
    const processingMs = Math.max(0.004, Number((performance.now() - t0).toFixed(3)));

    live.level = level;
    live.distanceCm = fused.distanceCm;
    live.activePins.us = level !== 'idle' && fused.distanceCm <= fused.usCm + 0.5;
    live.activePins.lidar = level !== 'idle' && fused.distanceCm < fused.usCm;
    live.activePins.battery = low;
    live.activePins.led = hapticOn || buzzerOn;
    live.activePins.buzzer = buzzerOn;
    live.voltage = voltage;
    live.hapticOn = hapticOn;
    live.buzzerOn = buzzerOn;

    const telemetry: Telemetry = {
      level,
      distanceCm: distance,
      source: level === 'idle' ? '—' : fused.source,
      usCm: Math.round(fused.usCm),
      lidarCm: Math.round(fused.lidarCm),
      threshold: thresholdLabel(level, fused.ttcS),
      voltage,
      batteryPct: sample.batteryPct,
      currentMa,
      autonomyH,
      latencyMs: processingMs,
      queueDepth: this.queue.size,
      vision: visionActive ? this.vision : null,
      visionTone: visionActive && this.vision ? VISION_TONE_HZ[this.vision] : null,
      hapticOn,
      hapticPeriodMs: period,
      buzzerOn,
      samples: this.samples,
      samplePeriodMs: SAMPLE_PERIOD_MS,
    };

    return { telemetry, logs, audio, speech };
  }
}
