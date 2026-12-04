import { SAMPLE_PERIOD_MS, VISION_TONE_HZ, type Verbosity } from '../../engine/fusion';
import { SCENARIOS } from '../../engine/world';
import type { ScenarioId, VisionLabel } from '../../engine/types';
import { useSimStore } from '../../store/useSimStore';

const PRESETS: ScenarioId[] = ['inicial', 'A', 'B', 'C', 'D', 'E'];

const VERBOSITY: { id: Verbosity; label: string; hint: string }[] = [
  { id: 'silencioso', label: 'Silencioso', hint: 'Sólo vibración; la voz únicamente para peligro y batería' },
  { id: 'normal', label: 'Normal', hint: 'Avisos cortos de una o dos palabras' },
  { id: 'detallado', label: 'Detallado', hint: 'Añade la distancia a cada objeto clasificado' },
];

const VISION_ACTIONS: { label: VisionLabel; text: string }[] = [
  { label: 'objeto', text: 'obstáculo general' },
  { label: 'persona', text: 'referencia espacial' },
  { label: 'puerta', text: 'referencia espacial' },
  { label: 'escaleras', text: 'desnivel' },
  // Avisos informativos: se locutan pero no ocupan el canal háptico.
  { label: 'semaforo', text: 'aviso de luz · solo voz' },
  { label: 'cruce', text: 'paso peatonal · solo voz' },
];

function Toggle({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button type="button" className={`toggle ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)} disabled={disabled} title={hint}>
      <span className="toggle-track">
        <span className="toggle-thumb" />
      </span>
      <span className="toggle-text">
        {label}
        {hint && <em>{hint}</em>}
      </span>
    </button>
  );
}

export function ControlPanel() {
  const scenario = useSimStore((state) => state.scenario);
  const applyScenario = useSimStore((state) => state.applyScenario);
  const sensorMode = useSimStore((state) => state.sensorMode);
  const setSensorMode = useSimStore((state) => state.setSensorMode);
  const manualUsCm = useSimStore((state) => state.manualUsCm);
  const manualLidarCm = useSimStore((state) => state.manualLidarCm);
  const batteryPct = useSimStore((state) => state.batteryPct);
  const setManualUs = useSimStore((state) => state.setManualUs);
  const setManualLidar = useSimStore((state) => state.setManualLidar);
  const setBattery = useSimStore((state) => state.setBattery);
  const triggerVision = useSimStore((state) => state.triggerVision);
  const hotspots = useSimStore((state) => state.hotspots);
  const showRays = useSimStore((state) => state.showRays);
  const autoVision = useSimStore((state) => state.autoVision);
  const paused = useSimStore((state) => state.paused);
  const setHotspots = useSimStore((state) => state.setHotspots);
  const setShowRays = useSimStore((state) => state.setShowRays);
  const setAutoVision = useSimStore((state) => state.setAutoVision);
  const setPaused = useSimStore((state) => state.setPaused);
  const verbosity = useSimStore((state) => state.verbosity);
  const sensorNoise = useSimStore((state) => state.sensorNoise);
  const medianFilter = useSimStore((state) => state.medianFilter);
  const setSensorNoise = useSimStore((state) => state.setSensorNoise);
  const setMedianFilter = useSimStore((state) => state.setMedianFilter);
  const setVerbosity = useSimStore((state) => state.setVerbosity);

  return (
    <section className="card">
      <header className="card-head">
        <h2>Escenarios y control</h2>
        <span className="card-tag">T = {SAMPLE_PERIOD_MS} ms</span>
      </header>

      <div className="preset-grid">
        {PRESETS.map((id) => {
          const preset = SCENARIOS[id];
          return (
            <button
              key={id}
              type="button"
              className={`preset ${scenario === id ? 'is-active' : ''}`}
              onClick={() => applyScenario(id)}
              title={preset.hint}
            >
              <strong>{id === 'inicial' ? 'Inicio' : id}</strong>
              <span>{preset.name.replace(/^[A-E] · /, '')}</span>
            </button>
          );
        })}
      </div>

      <div className="mode-row">
        <span className="group-label">Detalle de voz</span>
        <div className="segmented small" role="group" aria-label="Detalle de voz">
          {VERBOSITY.map((item) => (
            <button
              key={item.id}
              type="button"
              className={verbosity === item.id ? 'is-active' : ''}
              title={item.hint}
              onClick={() => setVerbosity(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mode-row">
        <span className="group-label">Entrada de sensores</span>
        <div className="segmented small">
          <button type="button" className={sensorMode === 'world' ? 'is-active' : ''} onClick={() => setSensorMode('world')}>
            Escenario 3D
          </button>
          <button type="button" className={sensorMode === 'manual' ? 'is-active' : ''} onClick={() => setSensorMode('manual')}>
            Manual
          </button>
        </div>
      </div>

      <div className="sliders">
        <label className="slider">
          <span className="slider-head">
            <b>HC-SR04 · distancia frontal</b>
            <em>{manualUsCm} cm</em>
          </span>
          <input type="range" min={2} max={400} step={1} value={manualUsCm} onChange={(event) => setManualUs(Number(event.target.value))} />
          <span className="slider-scale">
            <span>2 cm</span>
            <span>400 cm</span>
          </span>
        </label>

        <label className="slider">
          <span className="slider-head">
            <b>Potenciómetro 2 · LiDAR (GPIO 35)</b>
            <em>{manualLidarCm} cm</em>
          </span>
          <input type="range" min={20} max={250} step={1} value={manualLidarCm} onChange={(event) => setManualLidar(Number(event.target.value))} />
          <span className="slider-scale">
            <span>20 cm</span>
            <span>250 cm</span>
          </span>
        </label>

        <label className="slider">
          <span className="slider-head">
            <b>Potenciómetro 1 · batería (GPIO 34)</b>
            <em>{(3.0 + (batteryPct / 100) * 1.2).toFixed(2)} V</em>
          </span>
          <input type="range" min={0} max={100} step={1} value={batteryPct} onChange={(event) => setBattery(Number(event.target.value))} />
          <span className="slider-scale">
            <span>3.00 V</span>
            <span>4.20 V</span>
          </span>
        </label>
      </div>

      <div className="group">
        <span className="group-label">Edge AI · eventos de cámara</span>
        <div className="vision-grid">
          {VISION_ACTIONS.map((action) => (
            <button key={action.label} type="button" className="vision-btn" onClick={() => triggerVision(action.label)}>
              <strong>{action.label}</strong>
              <span>
                {VISION_TONE_HZ[action.label]} Hz · {action.text}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="group">
        <span className="group-label">Visualización</span>
        <div className="toggle-grid">
          <Toggle label="Hotspots" checked={hotspots} onChange={setHotspots} />
          <Toggle label="Rayos 3D" checked={showRays} onChange={setShowRays} />
          <Toggle label="Auto-visión" checked={autoVision} onChange={setAutoVision} hint="detección al acercarse" />
          <Toggle label="Pausa" checked={paused} onChange={setPaused} hint="congela el kernel" />
        </div>
      </div>

      <div className="group">
        <span className="group-label">Sensores reales</span>
        <div className="toggle-grid">
          <Toggle label="Ruido real" checked={sensorNoise} onChange={setSensorNoise} hint="σ, ecos perdidos y falsos" />
          <Toggle label="Filtro mediana" checked={medianFilter} onChange={setMedianFilter} hint="limpia picos · +60–120 ms" />
        </div>
      </div>

      <p className="disclaimer">
        Ayuda complementaria: no sustituye el bastón blanco ni las técnicas de movilidad. Las alertas auditivas se reservan para
        peligro crítico o contexto semántico para no saturar el canal auditivo.
      </p>
    </section>
  );
}
