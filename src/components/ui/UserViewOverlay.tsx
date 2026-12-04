import { useEffect } from 'react';
import { audioEngine, speechEngine } from '../../audio/audioEngine';
import { useSimStore, type UserView } from '../../store/useSimStore';

const OPTIONS: { id: UserView; label: string; hint: string }[] = [
  { id: 'off', label: 'Normal', hint: 'Vista completa del simulador' },
  { id: 'baja', label: 'Baja visión', hint: 'Desenfoque, poco contraste y visión en túnel' },
  { id: 'ciega', label: 'Ceguera', hint: 'Pantalla negra: sólo sonido y vibración' },
];

/**
 * Selector de "vista del usuario". Al activarla se encienden audio y voz en
 * el mismo clic (las políticas de autoplay exigen un gesto del usuario).
 */
export function UserViewPicker() {
  const userView = useSimStore((state) => state.userView);
  const setUserView = useSimStore((state) => state.setUserView);
  const audioEnabled = useSimStore((state) => state.audioEnabled);
  const speechEnabled = useSimStore((state) => state.speechEnabled);
  const setAudioEnabled = useSimStore((state) => state.setAudioEnabled);
  const setSpeechEnabled = useSimStore((state) => state.setSpeechEnabled);

  const pick = async (view: UserView) => {
    if (view !== 'off') {
      if (!audioEnabled) {
        await audioEngine.enable();
        setAudioEnabled(true);
      }
      if (!speechEnabled) {
        speechEngine.enable();
        setSpeechEnabled(true);
      }
    }
    setUserView(view);
  };

  return (
    <div className="userview-picker" role="group" aria-label="Vista del usuario">
      <span className="userview-title">Vista del usuario</span>
      <div className="segmented small">
        {OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            title={option.hint}
            className={userView === option.id ? 'is-active' : ''}
            aria-pressed={userView === option.id}
            onClick={() => void pick(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Capa de pantalla completa que simula lo que percibe una persona con baja
 * visión o ceguera. No intercepta el ratón (se sigue orientando arrastrando)
 * ni el teclado. Muestra dos "motores" de vibración, izquierdo y derecho,
 * porque la vibración no se puede sentir en una computadora.
 */
export function UserViewOverlay() {
  const userView = useSimStore((state) => state.userView);
  const setUserView = useSimStore((state) => state.setUserView);
  const hapticOn = useSimStore((state) => state.telemetry.hapticOn);
  const side = useSimStore((state) => state.telemetry.side);
  const level = useSimStore((state) => state.telemetry.level);

  useEffect(() => {
    if (userView === 'off') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setUserView('off');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userView, setUserView]);

  /* En un celular, la vibración es real. */
  useEffect(() => {
    if (userView === 'off' || !hapticOn) return;
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(level === 'critico' ? 70 : 40);
  }, [hapticOn, userView, level]);

  if (userView === 'off') return null;

  // Reparto izquierda/derecha según el lado del obstáculo (centro: los dos por igual).
  const left = hapticOn ? Math.min(1, 0.55 - side * 0.45) : 0;
  const right = hapticOn ? Math.min(1, 0.55 + side * 0.45) : 0;

  return (
    <div className={`userview userview-${userView}`} aria-live="off">
      <div className="userview-motors" aria-hidden="true">
        <span className={`motor level-${level}`} style={{ opacity: 0.25 + left * 0.75, transform: `scale(${1 + left * 0.35})` }}>
          <i />
          izq.
        </span>
        <span className="motor-label">vibración</span>
        <span className={`motor level-${level}`} style={{ opacity: 0.25 + right * 0.75, transform: `scale(${1 + right * 0.35})` }}>
          <i />
          der.
        </span>
      </div>
      <div className="userview-foot">
        <span>
          {userView === 'ciega' ? 'Ceguera total' : 'Baja visión'} · camina con <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> y escucha
        </span>
        <button type="button" onClick={() => setUserView('off')}>
          Salir <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}
