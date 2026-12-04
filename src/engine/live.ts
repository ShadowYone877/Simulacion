import type { AlertLevel, SignalColor, VisionLabel } from './types';

/**
 * Memoria compartida de la simulación ("sección crítica" del mutex).
 *
 * El kernel escribe aquí en cada tick; los componentes 3D sólo leen desde
 * `useFrame` mediante refs, sin provocar re-render de React. Es el puente
 * entre el firmware simulado y la animación de hardware / entorno.
 */

export interface AudioRequest {
  kind: 'critical' | 'vision' | 'lowbattery' | 'floor' | 'head';
  /** Tono de suelo: `true` = hueco (tono que baja), `false` = bulto (tono que sube). */
  down?: boolean;
  label?: VisionLabel;
  /** Panorámica estéreo -1 (izquierda) … 1 (derecha): de qué lado está el obstáculo. */
  pan?: number;
  /** 0 (lejos) … 1 (pegado): ajusta el volumen del tono. */
  closeness?: number;
}

export const live = {
  /* lecturas muestreadas del último tick */
  usCm: 400,
  lidarCm: 250,
  batteryPct: 92,
  voltage: 4.1,

  /* lectura instantánea del escenario 3D (Raycaster, cada frame) */
  worldUsCm: 400,
  worldLidarCm: 250,
  worldUpdatedAt: 0,
  /** Lado del obstáculo más cercano según el rayo que lo detectó (-1 izq … 1 der). */
  obstacleSide: 0,
  /** El obstáculo más cercano sólo lo ve el haz inclinado hacia arriba: está a la altura de la cabeza. */
  headObstacle: false,
  /** Distancia horizontal (cm) al obstáculo alto más cercano que ve el abanico superior. */
  headDistanceCm: 400,
  /** Lado de ese obstáculo alto (-1 izq … 1 der). */
  headSide: 0,
  /**
   * Instante (s, reloj de la escena) en que arrancó el ciclo del semáforo:
   * cada carga de escenario lo reinicia, así el ciclo empieza siempre en rojo.
   */
  signalEpoch: 0,
  /** Reloj propio de cada agente móvil (s): se detiene mientras cede el paso. */
  agentTime: new Map<string, number>(),
  /** ToF de suelo: rayo más anómalo de los tres y su lado (-1 izq … 1 der). */
  worldFloorCm: 212,
  floorSide: 0,

  /* salida del kernel */
  level: 'idle' as AlertLevel,
  distanceCm: 400,
  activePins: { us: false, lidar: false, battery: false, led: false, buzzer: false, floor: false },
  hapticOn: false,
  buzzerOn: false,

  /**
   * Color que muestra el cabezal del semáforo (lo escribe la escena 3D).
   * `null` mientras no haya un semáforo publicado: sin esto, un aviso manual
   * en un escenario sin semáforo repetiría el último color visto.
   */
  signalColor: null as SignalColor | null,
  /** Verde intermitente (el cruce está por cerrarse). */
  signalFlashing: false,
  /** Hay un semáforo delante (≤ 6 m, dentro del campo de visión) y a qué distancia. */
  signalInView: false,
  signalDistanceCm: 0,
  /** Edge AI: un vehículo ocupa el paso de cebra. */
  crosswalkBlocked: false,
  /** El usuario ya está sobre el paso de cebra. */
  onCrosswalk: false,

  /* jugador en el entorno 3D (cm) */
  player: { x: 0, z: 0, heading: 0 },

  /**
   * Piloto automático del modo presentación: la escena 3D camina sola hacia
   * cada punto de `queue` (cm, en planta) y lo descarta al llegar. `hold`
   * congela la marcha (presentación en pausa).
   */
  autopilot: {
    queue: [] as [number, number][],
    hold: false,
    /** Orientación a la que girar en el sitio cuando no hay puntos pendientes (rad). */
    face: null as number | null,
  },
};

/** Evento Edge AI: la etiqueta y, si el detector la midió, su distancia. */
export interface VisionEvent {
  label: VisionLabel;
  distanceCm?: number;
  /** Disparado desde el panel: se anuncia aunque el aviso se repita. */
  manual?: boolean;
}

/** Eventos Edge AI disparados por la escena 3D o la UI (consumidos por el kernel). */
export const pendingVision: VisionEvent[] = [];

export function queueVision(label: VisionLabel, distanceCm?: number, manual = false): void {
  pendingVision.push({ label, distanceCm, manual });
}
