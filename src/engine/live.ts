import type { AlertLevel, VisionLabel } from './types';

/**
 * Memoria compartida de la simulación ("sección crítica" del mutex).
 *
 * El kernel escribe aquí en cada tick; los componentes 3D sólo leen desde
 * `useFrame` mediante refs, sin provocar re-render de React. Es el puente
 * entre el firmware simulado y la animación de hardware / entorno.
 */

export interface AudioRequest {
  kind: 'critical' | 'vision' | 'lowbattery';
  label?: VisionLabel;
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

  /* salida del kernel */
  level: 'idle' as AlertLevel,
  distanceCm: 400,
  activePins: { us: false, lidar: false, battery: false, led: false, buzzer: false },
  hapticOn: false,
  buzzerOn: false,

  /* jugador en el entorno 3D (cm) */
  player: { x: 0, z: 0, heading: 0 },
};

/** Eventos Edge AI disparados por la UI (consumidos por el kernel). */
export const pendingVision: VisionLabel[] = [];

export function queueVision(label: VisionLabel): void {
  pendingVision.push(label);
}
