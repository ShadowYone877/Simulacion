import { audioEngine, speechEngine } from '../../audio/audioEngine';
import { useSimStore, type ViewMode } from '../../store/useSimStore';

const VIEWS: { id: ViewMode; label: string }[] = [
  { id: 'split', label: 'Ambas' },
  { id: 'hardware', label: 'Hardware' },
  { id: 'world', label: 'Entorno' },
];

export function TopBar() {
  const view = useSimStore((state) => state.view);
  const setView = useSimStore((state) => state.setView);
  const audioEnabled = useSimStore((state) => state.audioEnabled);
  const speechEnabled = useSimStore((state) => state.speechEnabled);
  const setAudioEnabled = useSimStore((state) => state.setAudioEnabled);
  const setSpeechEnabled = useSimStore((state) => state.setSpeechEnabled);
  const telemetry = useSimStore((state) => state.telemetry);
  const demoActive = useSimStore((state) => state.demoActive);
  const setDemoActive = useSimStore((state) => state.setDemoActive);

  /* El clic de inicio sirve de gesto para desbloquear audio y voz. */
  const startDemo = async () => {
    if (!audioEnabled) {
      await audioEngine.enable();
      setAudioEnabled(true);
    }
    if (!useSimStore.getState().speechEnabled) {
      speechEngine.enable();
      setSpeechEnabled(true);
    }
    setDemoActive(true);
  };

  const toggleAudio = async () => {
    if (audioEnabled) {
      await audioEngine.disable();
      setAudioEnabled(false);
    } else {
      await audioEngine.enable();
      setAudioEnabled(true);
    }
  };

  const levelLabel = telemetry.level === 'critico' ? 'CRÍTICO' : telemetry.level === 'preventivo' ? 'PREVENTIVO' : 'LIBRE';

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">
          <span />
        </div>
        <div>
          <h1>Lentes MetaVision</h1>
          <p className="brand-sub">Simulador 3D · FreeRTOS ESP32 · Fusión sensorial + Edge AI</p>
        </div>
      </div>

      <div className="topbar-chips">
        <span className={`chip ${telemetry.hapticOn ? 'chip-on chip-red' : ''}`}>
          <i className={`dot ${telemetry.hapticOn ? 'dot-live' : ''}`} />
          LED GPIO 26
        </span>
        <span className={`chip ${telemetry.buzzerOn ? 'chip-on chip-amber' : ''}`}>
          <i className={`dot ${telemetry.buzzerOn ? 'dot-live' : ''}`} />
          Buzzer GPIO 13
        </span>
        <span className={`chip ${telemetry.voltage < 3.3 ? 'chip-on chip-amber' : ''}`}>
          <i className="dot" />
          {telemetry.voltage.toFixed(2)} V · {Math.round(telemetry.batteryPct)} %
        </span>
        <span className={`chip level-${telemetry.level}`}>
          <i className="dot" />
          {levelLabel}
        </span>
      </div>

      <div className="topbar-actions">
        <button
          type="button"
          className={`audio-btn demo-btn ${demoActive ? 'is-on' : ''}`}
          onClick={() => (demoActive ? setDemoActive(false) : void startDemo())}
          title="Recorrido automático por todos los escenarios, con subtítulos"
        >
          <span className="audio-icon">{demoActive ? '■' : '▶'}</span>
          {demoActive ? 'Detener' : 'Presentación'}
        </button>

        <div className="segmented" role="group" aria-label="Vista 3D">
          {VIEWS.map((item) => (
            <button key={item.id} type="button" className={view === item.id ? 'is-active' : ''} onClick={() => setView(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        <button type="button" className={`audio-btn ${audioEnabled ? 'is-on' : ''}`} onClick={() => void toggleAudio()}>
          <span className="audio-icon">{audioEnabled ? '◉' : '◌'}</span>
          Audio {audioEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          className={`audio-btn ${speechEnabled ? 'is-on' : ''}`}
          disabled={!audioEnabled}
          title={audioEnabled ? 'Locución con Web Speech API' : 'Activa el audio primero'}
          onClick={() => {
            // Todo gesto del usuario sirve para desbloquear la Web Speech API.
            if (speechEnabled) {
              speechEngine.disable();
              setSpeechEnabled(false);
            } else {
              speechEngine.enable();
              setSpeechEnabled(true);
            }
          }}
        >
          <span className="audio-icon">{speechEnabled ? '🗣' : '…'}</span>
          Voz {speechEnabled ? 'ON' : 'OFF'}
        </button>
      </div>
    </header>
  );
}
