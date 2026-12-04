import type { SignalColor } from './types';

/**
 * Ciclo del semáforo peatonal y del auto que invade el cruce.
 *
 * Funciones puras del tiempo de la escena (s): la cabeza del semáforo, el
 * auto, las colisiones y la telemetría leen el mismo reloj, así que siempre
 * están sincronizados.
 *
 *   0  – 6   rojo
 *   6  – 10.5 verde
 *   10.5 – 12 verde intermitente (por terminar)
 */
export const SIGNAL_CYCLE_S = 12;
const RED_END_S = 6;
const FLASH_START_S = 10.5;

export interface SignalState {
  color: SignalColor;
  /** Verde intermitente: el cruce está por cerrarse. */
  flashing: boolean;
}

export function signalAt(timeS: number): SignalState {
  const t = timeS % SIGNAL_CYCLE_S;
  if (t < RED_END_S) return { color: 'rojo', flashing: false };
  return { color: 'verde', flashing: t >= FLASH_START_S };
}

/** Parpadeo visible (2 Hz) del verde intermitente. */
export function signalLampOn(timeS: number): boolean {
  return Math.floor((timeS % SIGNAL_CYCLE_S) * 4) % 2 === 0;
}

/**
 * Posición X del auto que se pasa la línea de alto: en ciclos alternos frena
 * tarde, queda ENCIMA del paso de cebra durante los primeros 3 s del verde
 * peatonal y luego se va. Devuelve `null` cuando no está en escena.
 *
 *   5.0 – 6.0  entra frenando desde la derecha
 *   6.0 – 9.0  detenido sobre el cruce (con el peatón en verde)
 *   9.0 – 10.0 arranca y sale por la izquierda
 */
export function invaderCarX(timeS: number, stopX: number): number | null {
  const cycle = Math.floor(timeS / SIGNAL_CYCLE_S);
  if (cycle % 2 === 1) return null; // ciclo limpio: el auto sí respeta el alto
  const t = timeS % SIGNAL_CYCLE_S;
  if (t < 5 || t >= 10) return null;
  if (t < 6) {
    const k = t - 5; // 0 → 1, desacelerando
    return stopX + 520 * (1 - k) * (1 - k);
  }
  if (t < 9) return stopX;
  const k = t - 9; // 0 → 1, acelerando
  return stopX - 560 * k * k;
}
