import { create } from 'zustand';
import { voltageFromPct, type Verbosity } from '../engine/fusion';
import { live, queueVision } from '../engine/live';
import type { LogEntry, LogLevel, ScenarioId, Telemetry, VisionLabel } from '../engine/types';
import { SCENARIOS } from '../engine/world';

export type ViewMode = 'split' | 'hardware' | 'world';

/** Simulación de lo que percibe el usuario: normal, baja visión o ceguera total. */
export type UserView = 'off' | 'baja' | 'ciega';

interface SimState {
  view: ViewMode;
  scenario: ScenarioId;
  /** Aumenta en cada carga de escenario (aunque se repita): reubica al usuario. */
  scenarioNonce: number;
  sensorMode: 'world' | 'manual';
  manualUsCm: number;
  manualLidarCm: number;
  batteryPct: number;
  audioEnabled: boolean;
  speechEnabled: boolean;
  verbosity: Verbosity;
  userView: UserView;
  hotspots: boolean;
  showRays: boolean;
  autoVision: boolean;
  sensorNoise: boolean;
  medianFilter: boolean;
  paused: boolean;
  /** Modo presentación: el guion automático controla la simulación. */
  demoActive: boolean;
  /** Lo que la voz está diciendo ahora mismo (subtítulos de la presentación). */
  voiceLine: { text: string; at: number } | null;
  /** Avisos que el kernel decidió locutar (últimos 12), para sincronizar el guion. */
  speechLog: { text: string; at: number }[];
  telemetry: Telemetry;
  logs: LogEntry[];
  logSeq: number;

  setView: (view: ViewMode) => void;
  applyScenario: (id: ScenarioId) => void;
  setSensorMode: (mode: 'world' | 'manual') => void;
  setManualUs: (cm: number) => void;
  setManualLidar: (cm: number) => void;
  setBattery: (pct: number) => void;
  setAudioEnabled: (on: boolean) => void;
  setSpeechEnabled: (on: boolean) => void;
  setVerbosity: (verbosity: Verbosity) => void;
  setUserView: (view: UserView) => void;
  setHotspots: (on: boolean) => void;
  setShowRays: (on: boolean) => void;
  setAutoVision: (on: boolean) => void;
  setSensorNoise: (on: boolean) => void;
  setMedianFilter: (on: boolean) => void;
  setPaused: (on: boolean) => void;
  setDemoActive: (on: boolean) => void;
  setVoiceLine: (text: string) => void;
  noteSpeech: (text: string) => void;
  applyTelemetry: (telemetry: Telemetry) => void;
  pushLogs: (lines: { level: LogLevel; text: string }[]) => void;
  pushLog: (level: LogLevel, text: string) => void;
  clearLogs: () => void;
  triggerVision: (label: VisionLabel) => void;
}

const initialTelemetry: Telemetry = {
  level: 'idle',
  distanceCm: 400,
  source: '—',
  usCm: 400,
  lidarCm: 250,
  threshold: '> 100 cm · libre',
  voltage: voltageFromPct(92),
  batteryPct: 92,
  currentMa: 85,
  autonomyH: 10.8,
  latencyMs: 0,
  latency: { samplingMs: 0, acquisitionMs: 0, filterMs: 0, processingMs: 0, actuatorMs: 0 },
  usRawCm: 400,
  lidarRawCm: 250,
  queueDepth: 0,
  vision: null,
  visionTone: null,
  hapticOn: false,
  hapticPeriodMs: 0,
  buzzerOn: false,
  samples: 0,
  samplePeriodMs: 60,
  floorCm: 212,
  floorState: 'plano',
  floorDeltaCm: 0,
  headObstacle: false,
  closingCmS: 0,
  side: 0,
};

function stamp(): string {
  const d = new Date();
  const base = d.toLocaleTimeString('es-MX', { hour12: false });
  return `${base}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export const useSimStore = create<SimState>()((set, get) => ({
  view: 'split',
  scenario: 'inicial',
  scenarioNonce: 0,
  sensorMode: 'world',
  manualUsCm: SCENARIOS.inicial.usCm,
  manualLidarCm: SCENARIOS.inicial.lidarCm,
  batteryPct: SCENARIOS.inicial.batteryPct,
  audioEnabled: false,
  speechEnabled: false,
  verbosity: 'normal',
  userView: 'off',
  hotspots: true,
  showRays: true,
  autoVision: true,
  sensorNoise: true,
  medianFilter: true,
  paused: false,
  demoActive: false,
  voiceLine: null,
  speechLog: [],
  telemetry: initialTelemetry,
  logs: [],
  logSeq: 0,

  setView: (view) => set({ view }),

  applyScenario: (id) => {
    const scenario = SCENARIOS[id];
    live.player.x = scenario.player[0];
    live.player.z = scenario.player[1];
    live.player.heading = 0;
    live.worldUsCm = scenario.usCm;
    live.worldLidarCm = scenario.lidarCm;
    set((state) => ({
      scenario: id,
      scenarioNonce: state.scenarioNonce + 1,
      sensorMode: 'world',
      manualUsCm: scenario.usCm,
      manualLidarCm: scenario.lidarCm,
      batteryPct: scenario.batteryPct,
    }));
    get().pushLog('sistema', `[ESCENARIO ${id === 'inicial' ? 'INICIAL' : id}] ${scenario.hint}`);
  },

  setSensorMode: (mode) => {
    if (mode === get().sensorMode) return;
    set({ sensorMode: mode });
    get().pushLog(
      'sistema',
      mode === 'world'
        ? '[ENTRADA] Sensores acoplados al escenario 3D (Raycaster)'
        : '[ENTRADA] Sensores en modo manual (potenciómetros Wokwi)',
    );
  },

  setManualUs: (cm) => set({ manualUsCm: cm, sensorMode: 'manual' }),
  setManualLidar: (cm) => set({ manualLidarCm: cm, sensorMode: 'manual' }),
  setBattery: (pct) => set({ batteryPct: pct }),

  setAudioEnabled: (on) => {
    set({ audioEnabled: on });
    if (!on) set({ speechEnabled: false });
  },
  setSpeechEnabled: (on) => set({ speechEnabled: on }),
  setVerbosity: (verbosity) => set({ verbosity }),
  setUserView: (userView) => {
    set({ userView });
    get().pushLog(
      'sistema',
      userView === 'off'
        ? '[VISTA] Vista normal'
        : `[VISTA] ${userView === 'ciega' ? 'Ceguera total' : 'Baja visión'}: navega con sonido y vibración`,
    );
  },
  setHotspots: (on) => set({ hotspots: on }),
  setShowRays: (on) => set({ showRays: on }),
  setAutoVision: (on) => set({ autoVision: on }),
  setSensorNoise: (on) => {
    set({ sensorNoise: on });
    get().pushLog('sistema', on ? '[SENSORES] Ruido real activado (σ, ecos perdidos y falsos)' : '[SENSORES] Sensores ideales, sin ruido');
  },
  setMedianFilter: (on) => {
    set({ medianFilter: on });
    get().pushLog('sistema', on ? '[SENSORES] Filtro de mediana activado (US 5 · LiDAR 3 · suelo 3)' : '[SENSORES] Filtro de mediana desactivado');
  },
  setPaused: (on) => set({ paused: on }),
  setDemoActive: (on) => set({ demoActive: on }),
  setVoiceLine: (text) => set({ voiceLine: { text, at: performance.now() } }),
  noteSpeech: (text) => set((state) => ({ speechLog: [...state.speechLog, { text, at: performance.now() }].slice(-12) })),

  applyTelemetry: (telemetry) => set({ telemetry }),

  pushLogs: (lines) => {
    if (lines.length === 0) return;
    const seq = get().logSeq;
    const time = stamp();
    const entries: LogEntry[] = lines.map((line, index) => ({
      id: seq + index + 1,
      time,
      level: line.level,
      text: line.text,
    }));
    set((state) => ({
      logs: [...state.logs, ...entries].slice(-160),
      logSeq: seq + lines.length,
    }));
  },

  pushLog: (level, text) => {
    const seq = get().logSeq;
    set((state) => ({
      logs: [...state.logs, { id: seq + 1, time: stamp(), level, text }].slice(-160),
      logSeq: seq + 1,
    }));
  },

  clearLogs: () => set({ logs: [] }),

  triggerVision: (label) => {
    queueVision(label, undefined, true);
  },
}));
