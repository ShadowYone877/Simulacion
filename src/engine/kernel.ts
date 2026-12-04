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
  FLOOR_EXPECTED_CM,
  autonomyLabel,
  clamp,
  classifyFloor,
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
import { FLOOR_NOISE, LIDAR_NOISE, MedianFilter, SensorNoise, US_NOISE, estimateLatency } from './sensors';
import type { AlertLevel, FloorState, SensorSource, SignalColor, Telemetry, VisionLabel } from './types';
import type { LogLine } from './types';

interface KernelInput {
  mode: 'world' | 'manual';
  manualUsCm: number;
  manualLidarCm: number;
  batteryPct: number;
  verbosity: Verbosity;
  /** Ruido real de sensores (σ, ecos perdidos y falsos). */
  noise: boolean;
  /** Filtro de mediana antes de la fusión. */
  filter: boolean;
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
/** Tiempo mínimo que una alerta crítica se mantiene (ms). */
const CRITICAL_HOLD_MS = 1000;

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
  return meters > 0 ? `Semáforo a ${meters} ${meters === 1 ? 'metro' : 'metros'}` : 'Semáforo';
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
  /* Semáforo: sólo se fía de un verde cuyo INICIO vio (pasó por rojo mirándolo). */
  private signalWatching = false;
  private signalLostAt = 0;
  private sawRed = false;
  private lastSignalColor: SignalColor | null = null;
  private lastFlashing = false;
  private lastBlocked = false;
  /** Cuándo vio empezar el verde actual (0 si no lo vio). */
  private greenOnsetAt = 0;
  /** Último "espera el siguiente": evita repetirlo con el intermitente. */
  private waitAdviceAt = 0;
  private readonly announcedAt = new Map<VisionLabel, number>();

  private vision: VisionLabel | null = null;
  private visionUntil = 0;
  private hapticMode: 'idle' | 'preventivo' | 'critico' | 'vision' | 'suelo' = 'idle';

  /* ToF de suelo: estado confirmado y antirrebote de 2 muestras. */
  /* Sensores reales: ruido determinista y filtros de mediana. */
  private readonly sensorNoise = new SensorNoise();
  private readonly usFilter = new MedianFilter(5);
  private readonly lidarFilter = new MedianFilter(3);
  private readonly floorFilter = new MedianFilter(3);

  private floorState: FloorState = 'plano';
  private floorCandidate: FloorState = 'plano';
  private floorCandidateCount = 0;
  private floorClearedAt = 0;
  private lastFloorHazard: FloorState = 'plano';
  private phaseStart = 0;

  /* Movimiento del usuario (sólo en el escenario 3D). */
  private lastPos: { x: number; z: number; at: number } | null = null;
  private approachCmS = 0;
  private movingAt = 0;
  /* Velocidad de acercamiento medida por la propia distancia: cubre a quien viene de frente. */
  private lastDistCm = 0;
  private lastDistAt = 0;
  private closingCmS = 0;
  private lastHead = false;
  private criticalSeenAt = 0;

  /** Una lectura de sensor: ruido opcional y filtro de mediana opcional. */
  private read(
    trueCm: number,
    model: typeof US_NOISE,
    filter: MedianFilter,
    input: KernelInput,
  ): { raw: number; value: number } {
    const raw = input.noise ? this.sensorNoise.apply(trueCm, model) : trueCm;
    if (!input.filter) {
      filter.reset();
      return { raw, value: raw };
    }
    return { raw, value: filter.push(raw) };
  }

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

    /* Lectura real = verdad + ruido; luego el filtro de mediana descarta los picos. */
    const usRead = this.read(clamp(usRaw, US_MIN_CM, US_MAX_CM), US_NOISE, this.usFilter, input);
    const lidarRead = this.read(clamp(lidarRaw, LIDAR_MIN_CM, LIDAR_MAX_CM), LIDAR_NOISE, this.lidarFilter, input);

    const packet: Packet = {
      usCm: usRead.value,
      lidarCm: lidarRead.value,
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

    /* Acercamiento medido: lo que se acerca (un peatón de frente, un auto) acorta
       el tiempo de impacto aunque el usuario esté quieto. Saltos > 60 cm entre
       muestras son un objeto nuevo en el haz, no velocidad. */
    const nearCm = Math.min(clamp(sample.usCm, US_MIN_CM, US_MAX_CM), clamp(sample.lidarCm, LIDAR_MIN_CM, LIDAR_MAX_CM));
    if (this.lastDistAt > 0 && nearCm < 380) {
      const dt = (now - this.lastDistAt) / 1000;
      const jump = this.lastDistCm - nearCm;
      const rate = dt > 0 && Math.abs(jump) < 60 ? jump / dt : 0;
      this.closingCmS += (clamp(rate, 0, 600) - this.closingCmS) * 0.22;
    } else {
      this.closingCmS *= 0.6;
    }
    this.lastDistCm = nearCm;
    this.lastDistAt = now;
    const approach = Math.max(this.approachCmS, this.closingCmS);

    const fused = fuseDistance(sample.usCm, sample.lidarCm, approach, this.lastLevel);
    /* Retención de alerta: una vez crítica se mantiene al menos 1 s aunque la
       estimación de velocidad baje un instante. Evita el "Alto… Alto". */
    if (fused.level === 'critico') this.criticalSeenAt = now;
    const level: AlertLevel =
      fused.level !== 'critico' && this.lastLevel === 'critico' && now - this.criticalSeenAt < CRITICAL_HOLD_MS ? 'critico' : fused.level;

    /* ---------------- ToF de suelo · huecos y bultos ---------------- */
    const floorCm = useWorld ? this.read(live.worldFloorCm, FLOOR_NOISE, this.floorFilter, input).value : FLOOR_EXPECTED_CM;
    const floorRead = classifyFloor(floorCm);
    // Antirrebote: el estado cambia tras 2 lecturas seguidas iguales (~120 ms).
    if (floorRead.state === this.floorCandidate) this.floorCandidateCount += 1;
    else {
      this.floorCandidate = floorRead.state;
      this.floorCandidateCount = 1;
    }
    let floorEntered = false;
    if (this.floorCandidateCount >= 2 && this.floorCandidate !== this.floorState) {
      this.floorState = this.floorCandidate;
      if (this.floorState === 'plano') this.floorClearedAt = now;
      else {
        // Un tramo plano de menos de 0.6 s entre dos lecturas del MISMO tipo es
        // el mismo hueco o bulto (bordes irregulares): no se vuelve a avisar.
        const sameHazard = this.floorState === this.lastFloorHazard && now - this.floorClearedAt < 600;
        floorEntered = !sameHazard;
        this.lastFloorHazard = this.floorState;
      }
    }
    const floorHazard = this.floorState !== 'plano';
    if (floorEntered) {
      const down = this.floorState === 'desnivel';
      const height = Math.abs(floorRead.deltaCm);
      const ahead = Math.round(floorCm * Math.SQRT1_2);
      logs.push({
        level: 'suelo',
        text: `[SUELO] ${down ? 'Hueco' : 'Bulto'} ${down ? '−' : '+'}${height} cm a ${ahead} cm (ToF 45°)`,
      });
      const side = live.floorSide;
      const where = Math.abs(side) > 0.5 ? (side > 0 ? ', derecha' : ', izquierda') : '';
      say('desnivel', `${down ? 'Desnivel' : 'Obstáculo bajo'}${where}`);
      if (!audio) audio = { kind: 'floor', down, pan: side };
    }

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
          // El semáforo con escena lo locuta la máquina de estados de abajo
          // (distancia + luz en una sola frase); el disparo manual sí habla.
          if (label !== 'semaforo' || event.manual || !live.signalInView) say('semaforo', visionSpeech(label, event.distanceCm));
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

    /* ---------------- Semáforo · máquina de estados (Edge AI visual) ----------------
       Regla de seguridad: un verde sólo se anuncia como "recién cambió" si el
       lente lo vio empezar. Si llegas con el verde ya encendido no sabe cuánto
       le queda, así que pide esperar el siguiente. Un auto sobre la cebra o el
       verde intermitente tienen prioridad sobre cualquier verde. */
    const color = live.signalInView ? live.signalColor : null;
    const flashing = live.signalFlashing;
    const blockedCross = live.crosswalkBlocked;
    if (color) {
      this.signalLostAt = 0;
      const sig = (kind: SpeechKind, text: string, log: string) => {
        logs.push({ level: 'vision', text: `[SEMAFORO] ${log}` });
        say(kind, text);
      };
      if (!this.signalWatching) {
        this.signalWatching = true;
        this.sawRed = color === 'rojo';
        const meters = Math.max(1, Math.round(live.signalDistanceCm / 100));
        const where = `Semáforo a ${meters} ${meters === 1 ? 'metro' : 'metros'}`;
        if (color === 'rojo') sig('semaforo', `${where}, rojo, espera`, 'a la vista · rojo');
        else if (blockedCross) sig('trafico', `${where}, auto sobre el cruce, espera`, 'a la vista · verde · cruce ocupado');
        else if (flashing) sig('semaforo', `${where}, verde por terminar, espera`, 'a la vista · verde intermitente');
        else {
          sig('semaforo', `${where}, verde ya iniciado, espera el siguiente`, 'a la vista · verde sin inicio observado');
          this.waitAdviceAt = now;
        }
      } else if (color !== this.lastSignalColor) {
        if (color === 'rojo') {
          this.sawRed = true;
          sig('semaforo', SIGNAL_SPEECH.rojo, `Luz rojo · ${SIGNAL_LOG.rojo}`);
        } else if (color === 'verde') {
          this.greenOnsetAt = this.sawRed ? now : 0;
          if (blockedCross) sig('trafico', 'Verde, pero hay un auto sobre el cruce. Espera', 'Luz verde · cruce ocupado por vehiculo');
          else if (this.sawRed) sig('semaforo', SIGNAL_SPEECH.verde, `Luz verde · ${SIGNAL_LOG.verde}`);
          else {
            sig('semaforo', 'Verde ya iniciado, espera el siguiente', 'Luz verde · inicio no observado');
            this.waitAdviceAt = now;
          }
        } else {
          sig('semaforo', SIGNAL_SPEECH.ambar, `Luz ambar · ${SIGNAL_LOG.ambar}`);
        }
      } else if (color === 'verde' && flashing && !this.lastFlashing) {
        if (live.onCrosswalk) sig('trafico', 'Termina de cruzar', 'Verde intermitente · usuario sobre el cruce');
        else if (now - this.waitAdviceAt > 3000) sig('semaforo', 'Verde por terminar, espera', 'Verde intermitente · no iniciar el cruce');
      } else if (color === 'verde' && blockedCross && !this.lastBlocked) {
        sig('trafico', 'Auto sobre el cruce, espera', 'Vehiculo invade el paso de cebra');
      } else if (color === 'verde' && !blockedCross && this.lastBlocked && !flashing) {
        // Sin saber cuánto le queda al verde, sólo invita a cruzar si empezó hace poco.
        const fresh = this.greenOnsetAt > 0 && now - this.greenOnsetAt < 3000;
        if (fresh || live.onCrosswalk) sig('semaforo', 'Cruce despejado', 'Paso de cebra libre');
        else {
          sig('semaforo', 'Cruce despejado, pero el verde ya avanzó. Espera el siguiente', 'Paso de cebra libre · verde avanzado');
          this.waitAdviceAt = now;
        }
      }
      this.lastSignalColor = color;
      this.lastFlashing = flashing;
      this.lastBlocked = blockedCross;
    } else if (this.signalWatching) {
      // Perder el semáforo de vista 2 s reinicia la observación del ciclo.
      if (this.signalLostAt === 0) this.signalLostAt = now;
      else if (now - this.signalLostAt > 2000) {
        this.signalWatching = false;
        this.sawRed = false;
        this.lastSignalColor = null;
        this.lastFlashing = false;
        this.lastBlocked = false;
      }
    }

    /* El auto sobre la cebra también se avisa si el usuario ya está cruzando,
       aunque no esté mirando el semáforo. */
    if (!color && live.onCrosswalk && blockedCross && !this.lastBlocked) {
      logs.push({ level: 'vision', text: '[SEMAFORO] Vehiculo invade el paso de cebra · usuario cruzando' });
      say('trafico', 'Auto sobre el cruce');
    }
    if (!color) this.lastBlocked = blockedCross;

    const visionActive = this.vision !== null && now < this.visionUntil;
    if (!visionActive) this.vision = null;

    /* ---------------- Política de alertas en dos canales ---------------- */
    const mode: typeof this.hapticMode = visionActive
      ? 'vision'
      : level === 'critico'
        ? 'critico'
        : floorHazard && !still
          ? 'suelo'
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
    const head = useWorld && live.headObstacle && level !== 'idle';
    if (enteredCritical) {
      const side = live.obstacleSide;
      if (head) say('cabeza', 'Alto, cabeza');
      else say('peligro', useWorld && Math.abs(side) > 0.5 ? `Alto, ${side > 0 ? 'derecha' : 'izquierda'}` : 'Alto');
    }
    /* Obstáculo a la altura de la cabeza: el bastón no lo toca y el LiDAR bajo
       no lo ve. Aviso propio (voz + tres pips agudos) al aparecer. */
    if (head && !this.lastHead) {
      logs.push({ level: 'critico', text: `[CABEZA] Obstaculo colgante a ${distance} cm (haz alto del HC-SR04)` });
      if (!enteredCritical) say('cabeza', 'Cuidado, cabeza');
      audio = { kind: 'head' };
    }
    this.lastHead = head;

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
    const latency = estimateLatency({
      source: fused.source,
      distanceCm: fused.distanceCm,
      filterMs: input.filter ? (fused.source === 'Ultrasonido' ? this.usFilter.delayMs : this.lidarFilter.delayMs) : 0,
      processingMs,
      buzzer: buzzerOn,
    });

    live.level = level;
    live.distanceCm = fused.distanceCm;
    live.activePins.us = level !== 'idle' && fused.distanceCm <= fused.usCm + 0.5;
    live.activePins.lidar = level !== 'idle' && fused.distanceCm < fused.usCm;
    live.activePins.battery = low;
    live.activePins.led = hapticOn || buzzerOn;
    live.activePins.buzzer = buzzerOn;
    live.activePins.floor = floorHazard;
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
      latencyMs: Math.round(latency.totalMs),
      latency: {
        samplingMs: latency.samplingMs,
        acquisitionMs: latency.acquisitionMs,
        filterMs: latency.filterMs,
        processingMs: latency.processingMs,
        actuatorMs: latency.actuatorMs,
      },
      usRawCm: Math.round(usRead.raw),
      lidarRawCm: Math.round(lidarRead.raw),
      queueDepth: this.queue.size,
      vision: visionActive ? this.vision : null,
      visionTone: visionActive && this.vision ? VISION_TONE_HZ[this.vision] : null,
      hapticOn,
      hapticPeriodMs: period,
      buzzerOn,
      samples: this.samples,
      samplePeriodMs: SAMPLE_PERIOD_MS,
      floorCm: Math.round(floorCm),
      floorState: this.floorState,
      floorDeltaCm: this.floorState === 'plano' ? 0 : floorRead.deltaCm,
      headObstacle: head,
      closingCmS: Math.round(this.closingCmS),
      side: useWorld ? live.obstacleSide : 0,
    };

    return { telemetry, logs, audio, speech };
  }
}
