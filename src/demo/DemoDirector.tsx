import { useCallback, useEffect, useRef, useState } from 'react';
import { live } from '../engine/live';
import { useSimStore } from '../store/useSimStore';
import { DEMO_SCRIPT, type DemoStep } from './script';

const TICK_MS = 100;
/** Tiempo que permanece en pantalla lo último que dijo la voz (ms). */
const VOICE_SHOW_MS = 4500;

/** Detiene al usuario y olvida los puntos pendientes del piloto automático. */
function clearPilot(): void {
  live.autopilot.queue = [];
  live.autopilot.face = null;
  live.autopilot.hold = false;
}

/** Primer aviso del kernel posterior a `since` que encaje con `pattern` (su instante, o 0). */
function spokeSince(pattern: RegExp, since: number): number {
  return useSimStore.getState().speechLog.find((entry) => entry.at > since && pattern.test(entry.text))?.at ?? 0;
}

/**
 * Modo presentación: reproduce el guion de `script.ts` paso a paso, mueve al
 * usuario con el piloto automático y muestra dos líneas para el público: la
 * narración y, debajo, lo que la voz del lente está diciendo en ese momento.
 * Teclas (también las de un presentador inalámbrico):
 * Espacio = pausa · AvPág / N = siguiente · RePág / P = anterior · Esc = salir.
 */
export function DemoDirector() {
  const active = useSimStore((state) => state.demoActive);
  const voiceLine = useSimStore((state) => state.voiceLine);
  const speechEnabled = useSimStore((state) => state.speechEnabled);
  const speechLog = useSimStore((state) => state.speechLog);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [caption, setCaption] = useState('');
  const [stepPos, setStepPos] = useState(0);
  const [, setClock] = useState(0);
  /** Paso actual y cuánto tiempo (de reproducción) lleva activo. */
  const step = useRef(0);
  const stepElapsed = useRef(0);
  /** Instante (performance.now) en que empezó el paso: base de los `on`. */
  const stepStartedAt = useRef(0);
  /** Inicio de la escena: un aviso de la escena anterior nunca cuenta. */
  const sceneStartedAt = useRef(0);
  /** Cuándo se oyó el aviso que espera el paso `on` actual (0 = todavía no). */
  const heardAt = useRef(0);
  /** Instante del último aviso que cumplió un `on`: el siguiente sólo acepta avisos posteriores. */
  const lastMatchAt = useRef(0);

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
    step.current = 0;
    heardAt.current = 0;
    stepElapsed.current = 0;
    stepStartedAt.current = performance.now();
    sceneStartedAt.current = stepStartedAt.current;
    lastMatchAt.current = 0;
    setIndex(i);
    setCaption('');
    setStepPos(0);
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

  /* Motor del guion: ejecuta pasos hasta encontrar uno que tenga que esperar. */
  useEffect(() => {
    if (!active || !playing) return;
    live.autopilot.hold = false;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      // Tiempo real (acotado): el guion no se retrasa si el navegador va justo.
      stepElapsed.current += Math.min(now - last, 250);
      last = now;
      const steps = DEMO_SCRIPT[index].steps;
      const store = useSimStore.getState();

      const advance = () => {
        step.current += 1;
        stepElapsed.current = 0;
        stepStartedAt.current = now;
        heardAt.current = 0;
      };

      for (let guard = 0; guard < 20 && step.current < steps.length; guard += 1) {
        const current: DemoStep = steps[step.current];
        const elapsed = stepElapsed.current;
        let done = true;
        switch (current.type) {
          case 'caption':
            setCaption(current.text);
            break;
          case 'walk':
            live.autopilot.queue = current.points.map(([x, z]) => [x, z] as [number, number]);
            break;
          case 'arrive':
            done = live.autopilot.queue.length === 0 || elapsed >= current.timeoutMs;
            break;
          case 'wait':
            done = elapsed >= current.ms;
            break;
          case 'on': {
            // Vale un aviso llegado hasta 4 s antes de este paso (mientras el
            // subtítulo anterior seguía en pantalla), pero nunca uno de la
            // escena anterior ni el que ya cumplió el paso previo.
            if (heardAt.current === 0) {
              const since = Math.max(sceneStartedAt.current, lastMatchAt.current, stepStartedAt.current - 4000);
              const at = spokeSince(current.speech, since);
              if (at > 0) {
                lastMatchAt.current = at;
                heardAt.current = now;
                setCaption(current.caption);
              }
            }
            // Oído: el subtítulo se queda en pantalla un mínimo para poder leerlo.
            done = heardAt.current > 0 ? now - heardAt.current >= current.holdMs : elapsed >= current.timeoutMs;
            break;
          }
          case 'vision':
            store.triggerVision(current.label);
            break;
          case 'battery':
            store.setBattery(current.pct);
            break;
          case 'view':
            store.setView(current.view);
            break;
          case 'userView':
            store.setUserView(current.view);
            break;
        }
        if (!done) break;
        advance();
      }

      setStepPos(step.current / steps.length);
      setClock(now);
      if (step.current >= steps.length) startScene(index + 1);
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

  /* Lo que dice la voz: el enunciado que de verdad empezó a sonar. Sin voz
     activada (o sin voces en el sistema) se muestra lo que el lente decidió decir. */
  const now = performance.now();
  const lastLogged = speechLog[speechLog.length - 1];
  const spoken = speechEnabled && voiceLine ? voiceLine : lastLogged ?? null;
  // Sólo lo dicho en esta escena: nada de arrastrar la última frase de la anterior.
  const showVoice = spoken !== null && spoken.at >= sceneStartedAt.current && now - spoken.at < VOICE_SHOW_MS;

  return (
    <div className="demo" role="region" aria-label="Presentación automática">
      <div className="demo-steps" aria-hidden="true">
        {DEMO_SCRIPT.map((_, i) => (
          <span key={i} className={`demo-step ${i < index ? 'is-done' : ''}`}>
            <i style={{ width: i < index ? '100%' : i === index ? `${stepPos * 100}%` : '0%' }} />
          </span>
        ))}
      </div>

      <div className="demo-body">
        <span className="demo-count">
          {String(index + 1).padStart(2, '0')} / {String(DEMO_SCRIPT.length).padStart(2, '0')}
        </span>
        <div className="demo-text">
          <h2>{scene.title}</h2>
          <p key={caption} aria-live="polite">
            {caption}
          </p>
          <div className={`demo-voice ${showVoice ? 'is-on' : ''}`} aria-hidden="true">
            <span className="demo-voice-tag">Voz del lente</span>
            <q key={spoken?.at}>{showVoice && spoken ? spoken.text : '…'}</q>
          </div>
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
