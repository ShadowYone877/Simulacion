import { useSimStore } from '../../store/useSimStore';
import { UserViewPicker } from './UserViewOverlay';

const PIN_ROWS: { comp: string; pin: string; esp: string; fn: string; key: 'us' | 'lidar' | 'bat' | 'led' | 'buzzer' | 'floor' }[] = [
  { comp: 'HC-SR04', pin: 'VCC', esp: '5V', fn: 'Alimentación 5 V', key: 'us' },
  { comp: 'HC-SR04', pin: 'TRIG', esp: 'GPIO 14', fn: 'Disparo ultrasónico', key: 'us' },
  { comp: 'HC-SR04', pin: 'ECHO', esp: 'GPIO 15', fn: 'Recepción del eco', key: 'us' },
  { comp: 'Pot 1 · Batería', pin: 'SIG', esp: 'GPIO 34', fn: 'Nivel de carga (4.20 V máx.)', key: 'bat' },
  { comp: 'Pot 2 · LiDAR', pin: 'SIG', esp: 'GPIO 35', fn: 'Corto alcance 20–250 cm (tobillera)', key: 'lidar' },
  { comp: 'VL53L1X · suelo', pin: 'VIN', esp: '3V3', fn: 'Alimentación 3.3 V', key: 'floor' },
  { comp: 'VL53L1X · suelo', pin: 'SDA', esp: 'GPIO 21', fn: 'I²C datos · huecos y bultos', key: 'floor' },
  { comp: 'VL53L1X · suelo', pin: 'SCL', esp: 'GPIO 22', fn: 'I²C reloj', key: 'floor' },
  { comp: 'LED háptico', pin: 'A', esp: 'GPIO 26', fn: 'Vibración preventiva/crítica', key: 'led' },
  { comp: 'Buzzer', pin: '+', esp: 'GPIO 13', fn: 'Tonos diferenciados', key: 'buzzer' },
];

export function HardwareHud() {
  const t = useSimStore((state) => state.telemetry);

  const active: Record<string, boolean> = {
    us: t.level !== 'idle' && t.source === 'Ultrasonido',
    lidar: t.level !== 'idle' && t.source === 'LiDAR',
    bat: t.voltage < 3.3,
    led: t.hapticOn,
    buzzer: t.buzzerOn,
    floor: t.floorState !== 'plano',
  };

  return (
    <div className="hud hud-left">
      <details className="pinmap">
        <summary>
          Mapa de pines <span>17 cables · 3V3 / 5V / GND · I²C</span>
        </summary>
        <table>
          <thead>
            <tr>
              <th>Componente</th>
              <th>Pin</th>
              <th>ESP32</th>
              <th>Función</th>
            </tr>
          </thead>
          <tbody>
            {PIN_ROWS.map((row) => (
              <tr key={`${row.comp}-${row.pin}`} className={active[row.key] ? 'is-active' : ''}>
                <td>{row.comp}</td>
                <td>{row.pin}</td>
                <td>
                  <code>{row.esp}</code>
                </td>
                <td>{row.fn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function WorldHud() {
  const t = useSimStore((state) => state.telemetry);

  return (
    <>
      <UserViewPicker />
      <div className="hud hud-bottom">
        <div className="keys">
          <span>
            <kbd>W</kbd>
            <kbd>S</kbd> avanzar
          </span>
          <span>
            <kbd>A</kbd>
            <kbd>D</kbd> desplazar
          </span>
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> girar
          </span>
          <span>
            <kbd>Shift</kbd> correr
          </span>
          <span className="keys-muted">arrastra el ratón para orientar</span>
        </div>
      </div>

      {t.headObstacle && (
        <div className="head-alert" role="status">
          <i aria-hidden="true">▲</i>
          Obstáculo a la altura de la cabeza
          {Math.abs(t.side) > 0.5 && <em>{t.side > 0 ? ' · derecha' : ' · izquierda'}</em>}
        </div>
      )}

      <div className={`world-readout level-${t.level}`}>
        <span className="wr-source">{t.source === '—' ? 'sin obstáculo' : t.source}</span>
        <span className="wr-value">
          {t.distanceCm}
          <em>cm</em>
        </span>
      </div>
    </>
  );
}
