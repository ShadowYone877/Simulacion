import { useEffect } from 'react';
import { audioEngine, speechEngine } from './audio/audioEngine';
import { HardwareScene } from './components/3d/HardwareScene';
import { WorldScene } from './components/3d/WorldScene';
import { ConsolePanel } from './components/ui/ConsolePanel';
import { ControlPanel } from './components/ui/ControlPanel';
import { HardwareHud, WorldHud } from './components/ui/Hud';
import { TelemetryPanel } from './components/ui/TelemetryPanel';
import { TopBar } from './components/ui/TopBar';
import { UserViewOverlay } from './components/ui/UserViewOverlay';
import { SAMPLE_PERIOD_MS } from './engine/fusion';
import { MetaVisionKernel } from './engine/kernel';
import { DemoDirector } from './demo/DemoDirector';
import { useSimStore } from './store/useSimStore';

export default function App() {
  const view = useSimStore((state) => state.view);
  const speechEnabled = useSimStore((state) => state.speechEnabled);

  /* Bucle del firmware simulado: un tick cada 60 ms. */
  useEffect(() => {
    const kernel = new MetaVisionKernel();
    const timer = window.setInterval(() => {
      const state = useSimStore.getState();
      if (state.paused) return;

      const result = kernel.run({
        mode: state.sensorMode,
        manualUsCm: state.manualUsCm,
        manualLidarCm: state.manualLidarCm,
        batteryPct: state.batteryPct,
        verbosity: state.verbosity,
        noise: state.sensorNoise,
        filter: state.medianFilter,
      });

      state.applyTelemetry(result.telemetry);
      if (result.logs.length > 0) state.pushLogs(result.logs);

      if (state.audioEnabled && result.audio) {
        const { pan = 0, closeness = 0.5 } = result.audio;
        if (result.audio.kind === 'critical') audioEngine.criticalAlarm(pan, closeness);
        else if (result.audio.kind === 'vision' && result.audio.label) audioEngine.visionTone(result.audio.label, pan);
        else if (result.audio.kind === 'floor') audioEngine.floorTone(result.audio.down ?? true, pan);
        else if (result.audio.kind === 'head') audioEngine.headTone(pan);
        else if (result.audio.kind === 'lowbattery') audioEngine.lowBatteryTone();
      }

      if (result.speech) {
        state.noteSpeech(result.speech.text);
        if (state.speechEnabled) speechEngine.speak(result.speech.text, result.speech.priority);
      }
    }, SAMPLE_PERIOD_MS);

    return () => {
      window.clearInterval(timer);
      audioEngine.dispose();
      speechEngine.stop();
    };
  }, []);

  /* Diagnóstico de la voz (qué voz se usa o por qué no suena) en la consola serial. */
  useEffect(() => {
    speechEngine.onStatus = (message) => useSimStore.getState().pushLog('sistema', message);
    speechEngine.onSpeak = (text) => useSimStore.getState().setVoiceLine(text);
    return () => {
      speechEngine.onStatus = null;
      speechEngine.onSpeak = null;
    };
  }, []);

  useEffect(() => {
    if (speechEnabled) speechEngine.enable();
    else speechEngine.disable();
  }, [speechEnabled]);

  return (
    <div className="app">
      <TopBar />

      <main className={`main ${view === 'split' ? 'is-split' : ''}`}>
        <section className="stage">
          {view !== 'world' && (
            <div className="viewport">
              <div className="vp-label">
                <span className="vp-index">01</span> Arquitectura de hardware y lentes
              </div>
              <HardwareScene />
              <HardwareHud />
            </div>
          )}

          {view !== 'hardware' && (
            <div className="viewport">
              <div className="vp-label">
                <span className="vp-index">02</span> Simulación espacial del entorno
              </div>
              <WorldScene />
              <WorldHud />
            </div>
          )}
        </section>

        <aside className="sidebar">
          <TelemetryPanel />
          <ControlPanel />
          <ConsolePanel />
        </aside>
      </main>
      <UserViewOverlay />
      <DemoDirector />
    </div>
  );
}
