import { useCallback, useEffect, useRef, useState } from 'react';
import { live } from '../engine/live';
import { useSimStore } from '../store/useSimStore';
import { DEMO_SCRIPT, type DemoAction } from './script';

const TICK_MS = 100;

/** Detiene al usuario y olvida los puntos pendientes del piloto automático. */
function clearPilot(): void {
  live.autopilot.queue = [];
  live.autopilot.face = null;
  live.autopilot.hold = false;
}

function runAction(action: DemoAction, setCaption: (text: string) => void): void {
  const store = useSimStore.getState();
  switch (action.type) {
    case 'walk':
      live.autopilot.queue = action.points.map(([x, z]) => [x, z] as [number, number]);
      break;
    case 'face':
      live.autopilot.face = action.heading;
      break;
    case 'vision':
      store.triggerVision(action.label);
      break;
    case 'battery':
      store.setBattery(action.pct);
      break;
    case 'view':
      store.setView(action.view);
      break;
    case 'userView':
      store.setUserView(action.view);
      break;
    case 'caption':
      setCaption(action.text);
      break;
  }
}

/**
 * Modo presentación: reproduce el guion de `script.ts` escena por escena,
 * mueve al usuario con el piloto automático y muestra subtítulos para el
 * público. Teclas (también las de un presentador inalámbrico):
 * Espacio = pausa · AvPág / N = siguiente · RePág / P = anterior · Esc = salir.
 */
export function DemoDirector() {
  const active = useSimStore((state) => state.demoActive);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [caption, setCaption] = useState('');
  const [progress, setProgress] = useState(0);
  const elapsed = useRef(0);
  const fired = useRef(0);

  const startScene = useCallback((next: number) => {
    const total = DEMO_SCRIPT.length;
    const i = ((next % total) + total) % total;
    const scene = DEMO_SCRIPT[i];
    const store = useSimStore.getState();
    clearPilot();
    store.applyScenario(scene.scenario);
    if (scene.view) store.setView(scene.view);
    const userView = scene.userView ?? 'off';
    if (store.userView !== userView) store.setUserView(userView);
    elapsed.current = 0;
    fired.current = 0;
    setIndex(i);
    setCaption(scene.caption);
    setProgress(0);
  }, []);

  const stop = useCallback(() => {
    const store = useSimStore.getState();
    store.setDemoActive(false);
    store.pushLog('sistema', '[PRESENTACIÓN] Fin del modo automático: controles manuales disponibles');
  }, []);

  /* Al entrar: estado de partida conocido y primera escena. */
  useEffect(() => {
    if (!active) return;
    const store = useSimStore.getState();
    store.setPaused(false);
    store.setHotspots(true);
    store.setShowRays(true);
    store.setAutoVision(true);
    store.setVerbosity('normal');
    if (!store.sensorNoise) store.setSensorNoise(true);
    if (!store.medianFilter) store.setMedianFilter(true);
    store.pushLog('sistema', '[PRESENTACIÓN] Modo automático iniciado');
    setPlaying(true);
    startScene(0);
    /* Al salir (Esc, ✕ o el botón de la barra): devuelve el control manual. */
    return () => {
      clearPilot();
      const state = useSimStore.getState();
      if (state.userView !== 'off') state.setUserView('off');
    };
  }, [active, startScene]);

  /* Reloj del guion. */
  useEffect(() => {
    if (!active || !playing) return;
    live.autopilot.hold = false;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const scene = DEMO_SCRIPT[index];
      // Tiempo real (acotado): el guion no se retrasa si el navegador va justo.
      const now = performance.now();
      elapsed.current += Math.min(now - last, 250);
      last = now;
      while (fired.current < scene.actions.length && scene.actions[fired.current].at <= elapsed.current) {
        runAction(scene.actions[fired.current].action, setCaption);
        fired.current += 1;
      }
      setProgress(Math.min(1, elapsed.current / scene.durationMs));
      if (elapsed.current >= scene.durationMs) startScene(index + 1);
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
      live.autopilot.hold = true;
    };
  }, [active, playing, index, startScene]);

  /* Atajos de teclado / presentador. */
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === ' ') setPlaying((p) => !p);
      else if (key === 'pagedown' || key === 'n') startScene(index + 1);
      else if (key === 'pageup' || key === 'p') startScene(index - 1);
      else if (key === 'escape') stop();
      else return;
      event.preventDefault();
      // Evita que Espacio vuelva a "pulsar" el último botón con foco.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, index, startScene, stop]);

  if (!active) return null;
  const scene = DEMO_SCRIPT[index];

  return (
    <div className="demo" role="region" aria-label="Presentación automática" aria-live="polite">
      <div className="demo-steps" aria-hidden="true">
        {DEMO_SCRIPT.map((_, i) => (
          <span key={i} className={`demo-step ${i < index ? 'is-done' : ''}`}>
            <i style={{ width: i < index ? '100%' : i === index ? `${progress * 100}%` : '0%' }} />
          </span>
        ))}
      </div>

      <div className="demo-body">
        <span className="demo-count">
          {String(index + 1).padStart(2, '0')} / {String(DEMO_SCRIPT.length).padStart(2, '0')}
        </span>
        <div className="demo-text">
          <h2>{scene.title}</h2>
          <p key={caption}>{caption}</p>
        </div>
        <div className="demo-controls">
          <button type="button" onClick={() => startScene(index - 1)} title="Escena anterior (RePág)" aria-label="Escena anterior">
            ⏮
          </button>
          <button type="button" onClick={() => setPlaying((p) => !p)} title="Pausa (Espacio)" aria-label={playing ? 'Pausar' : 'Reanudar'}>
            {playing ? '⏸' : '▶'}
          </button>
          <button type="button" onClick={() => startScene(index + 1)} title="Escena siguiente (AvPág)" aria-label="Escena siguiente">
            ⏭
          </button>
          <button type="button" className="demo-exit" onClick={stop} title="Salir (Esc)" aria-label="Salir de la presentación">
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
