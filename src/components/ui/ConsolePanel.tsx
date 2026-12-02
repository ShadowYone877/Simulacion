import { useEffect, useRef } from 'react';
import { useSimStore } from '../../store/useSimStore';

export function ConsolePanel() {
  const logs = useSimStore((state) => state.logs);
  const clearLogs = useSimStore((state) => state.clearLogs);
  const paused = useSimStore((state) => state.paused);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  return (
    <section className="card console-card">
      <header className="card-head">
        <h2>Consola serial</h2>
        <div className="console-actions">
          {paused && <span className="paused-tag">PAUSA</span>}
          <span className="card-tag">{logs.length}</span>
          <button type="button" className="ghost-btn" onClick={clearLogs}>
            Limpiar
          </button>
        </div>
      </header>

      <div className="console" ref={scroller}>
        {logs.length === 0 && <p className="console-empty">Esperando paquetes de la cola IPC…</p>}
        {logs.map((entry) => (
          <div key={entry.id} className={`log log-${entry.level}`}>
            <span className="log-time">{entry.time}</span>
            <span className="log-text">{entry.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
