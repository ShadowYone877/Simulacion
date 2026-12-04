import { autonomyLabel, CRITICAL_CM, PREVENTIVE_CM } from '../../engine/fusion';
import { useSimStore } from '../../store/useSimStore';

function Stat({ label, value, note, tone, title }: { label: string; value: string; note: string; tone?: string; title?: string }) {
  return (
    <div className="stat" title={title}>
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${tone ?? ''}`}>{value}</span>
      <span className="stat-note">{note}</span>
    </div>
  );
}

export function TelemetryPanel() {
  const t = useSimStore((state) => state.telemetry);
  const audioEnabled = useSimStore((state) => state.audioEnabled);

  const maxRange = 250;
  const marker = Math.min(100, (t.distanceCm / maxRange) * 100);
  const currentMode = t.buzzerOn ? 'alerta completa' : t.level === 'idle' ? 'reposo' : 'háptico';

  return (
    <section className="card">
      <header className="card-head">
        <h2>Telemetría en vivo</h2>
        <span className="card-tag">{t.samples} muestras</span>
      </header>

      <div className={`readout level-${t.level}`}>
        <div className="readout-top">
          <div className="readout-value">
            <span key={t.distanceCm} className="big">
              {t.distanceCm}
            </span>
            <span className="unit">cm</span>
          </div>
          <div className="readout-side">
            <span className={`source-pill src-${t.source === 'Ultrasonido' ? 'us' : t.source === 'LiDAR' ? 'lidar' : 'none'}`}>
              {t.source}
            </span>
            <span className="threshold">{t.threshold}</span>
          </div>
        </div>

        <div className="range" aria-hidden="true">
          <div className="range-zones">
            <span className="z-crit" style={{ width: `${(CRITICAL_CM / maxRange) * 100}%` }} />
            <span className="z-prev" style={{ width: `${((PREVENTIVE_CM - CRITICAL_CM) / maxRange) * 100}%` }} />
            <span className="z-free" style={{ width: `${((maxRange - PREVENTIVE_CM) / maxRange) * 100}%` }} />
          </div>
          <span className="range-marker" style={{ left: `${marker}%` }} />
        </div>
        <div className="range-scale">
          <span>0</span>
          <span>40</span>
          <span>100</span>
          <span>250 cm</span>
        </div>
      </div>

      <div className="stat-grid">
        <Stat
          label="Latencia"
          value={`${t.latencyMs} ms`}
          note={`estimada · filtro ${Math.round(t.latency.filterMs)} ms`}
          tone={t.latencyMs < 250 ? 'ok' : 'warn'}
          title={`Captura → alerta en el hardware\nmuestreo ${t.latency.samplingMs.toFixed(0)} ms + adquisición ${t.latency.acquisitionMs.toFixed(1)} ms + filtro de mediana ${t.latency.filterMs.toFixed(0)} ms + proceso ${t.latency.processingMs.toFixed(3)} ms + actuador ${t.latency.actuatorMs.toFixed(0)} ms`}
        />
        <Stat label="Fuente" value={t.source} note="fusión de sensores" />
        <Stat label="Muestreo" value={`${t.samplePeriodMs} ms`} note="Núcleo 0 · 16.7 Hz" />
        <Stat label="Cola IPC" value={`${t.queueDepth} / 8`} note="FIFO sin bloqueo" />
        <Stat label="Corriente" value={`${t.currentMa} mA`} note={currentMode} />
        <Stat label="Autonomía" value={autonomyLabel(t.autonomyH)} note="celda LiPo 1000 mAh" />
      </div>

      <div className="sensor-pair">
        <div className="sensor-row">
          <span className="sensor-name us">HC-SR04 · ultrasonido</span>
          <span className="sensor-bar">
            <i style={{ width: `${Math.min(100, (t.usCm / 400) * 100)}%` }} className="bar-us" />
          </span>
          <span className="sensor-val" title="filtrado · crudo">
            {t.usCm} cm<em className="sensor-raw">{t.usRawCm}</em>
          </span>
        </div>
        <div className="sensor-row">
          <span className="sensor-name lidar">LiDAR · corto alcance</span>
          <span className="sensor-bar">
            <i style={{ width: `${Math.min(100, (t.lidarCm / 250) * 100)}%` }} className="bar-lidar" />
          </span>
          <span className="sensor-val" title="filtrado · crudo">
            {t.lidarCm} cm<em className="sensor-raw">{t.lidarRawCm}</em>
          </span>
        </div>
        <div className="sensor-row" title="ToF inclinado 45° hacia abajo: ~212 cm en suelo plano">
          <span className="sensor-name floor">ToF suelo · 45°</span>
          <span className="sensor-bar">
            <i style={{ width: `${Math.min(100, (t.floorCm / 320) * 100)}%` }} className={`bar-floor floor-${t.floorState}`} />
          </span>
          <span className="sensor-val">
            {t.floorState === 'plano' ? 'plano' : `${t.floorDeltaCm > 0 ? '+' : '−'}${Math.abs(t.floorDeltaCm)} cm`}
          </span>
        </div>
      </div>

      <div className="energy">
        <div className="energy-head">
          <span>Batería LiPo</span>
          <span className={t.voltage < 3.3 ? 'low' : ''}>
            {t.voltage.toFixed(2)} V · {Math.round(t.batteryPct)} %{t.voltage < 3.3 ? ' · BAJA' : ''}
          </span>
        </div>
        <div className={`energy-bar ${t.voltage < 3.3 ? 'is-low' : ''}`}>
          <i style={{ width: `${t.batteryPct}%` }} />
          <span className="limit" style={{ left: '25%' }} title="Umbral 3.30 V" />
        </div>
        <div className="energy-foot">
          <span>Umbral [ENERGIA] 3.30 V (25 %)</span>
          <span>Audio {audioEnabled ? 'habilitado' : 'en silencio'}</span>
        </div>
      </div>

      <div className="vision-row">
        <span className="vision-label">Edge AI</span>
        {t.vision ? (
          <span className={`vision-chip vision-${t.vision}`}>
            {t.vision} · {t.visionTone} Hz
          </span>
        ) : (
          <span className="vision-idle">sin detección semántica activa</span>
        )}
        <span className={`haptic ${t.hapticOn ? 'is-on' : ''}`} title="Actuador háptico">
          <i />
          {t.hapticPeriodMs > 0 ? `${t.hapticPeriodMs} ms` : '—'}
        </span>
      </div>
    </section>
  );
}
