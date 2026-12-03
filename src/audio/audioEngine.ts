import { VISION_TONE_HZ } from '../engine/fusion';
import type { VisionLabel } from '../engine/types';

/**
 * Síntesis de alertas con Web Audio API.
 * El AudioContext sólo se crea tras un gesto del usuario (política de autoplay).
 */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  enabled = false;

  async enable(): Promise<void> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
    }
    await this.ctx.resume();
    this.enabled = true;
  }

  async disable(): Promise<void> {
    this.enabled = false;
    await this.ctx?.suspend();
  }

  /** Tono con envolvente ADSR corta (sin clics). */
  tone(freq: number, durationMs = 170, type: OscillatorType = 'sine', peak = 0.3): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = durationMs / 1000;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.setValueAtTime(peak, now + dur * 0.62);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Sirena crítica de dos tonos (40 cm – banda de peligro). */
  criticalAlarm(): void {
    this.tone(2100, 95, 'square', 0.22);
    window.setTimeout(() => this.tone(1450, 95, 'square', 0.22), 110);
  }

  visionTone(label: VisionLabel): void {
    this.tone(VISION_TONE_HZ[label], 190, 'sine', 0.3);
  }

  lowBatteryTone(): void {
    this.tone(520, 150, 'triangle', 0.18);
    window.setTimeout(() => this.tone(390, 220, 'triangle', 0.18), 170);
  }

  dispose(): void {
    this.enabled = false;
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }
}

export const audioEngine = new AudioEngine();

/** Vigilancia de la cola de locución. */
const WATCHDOG_MS = 600;
/** Un enunciado propio no debe ocupar la cola más de lo que tarda en leerse. */
const budgetMs = (text: string): number => 4000 + text.length * 160;
/** Pausa mínima entre avisos para no solaparlos. */
const MIN_GAP_MS = 1400;
/** Antigüedad máxima de un aviso en espera: si llega tarde ya no sirve. */
const STALE_MS = 2500;

/**
 * Locución opcional en español (Web Speech API).
 *
 * Tres trampas de Chrome obligan a no llamar a speak() a ciegas:
 *  1. La lista de voces llega de forma asíncrona: hablar antes deja el
 *     enunciado mudo y sale minutos después.
 *  2. cancel() inmediatamente antes de speak() descarta la locución.
 *  3. La cola se atasca: `speaking`/`pending` pueden quedarse en true para
 *     siempre, y entonces no vuelve a sonar ningún aviso.
 *
 * Por eso calentamos las voces en el gesto, no cancelamos por aviso, usamos
 * una única ranura (el aviso más reciente gana, la cola nunca crece) y un
 * vigilante periódico que desatasca la cola cuando se queda colgada.
 */
class SpeechEngine {
  enabled = false;
  private lastText = '';
  private lastAt = 0;
  private voice: SpeechSynthesisVoice | null = null;
  private voicesReady = false;
  private listenerAdded = false;
  /** Marca de tiempo del enunciado en curso (0 si no hay ninguno propio). */
  private startedAt = 0;
  /** Desde cuándo la cola dice estar ocupada sin enunciado que lo explique. */
  private stuckSince = 0;
  private queuedText: string | null = null;
  private queuedAt = 0;
  private watchdog: number | null = null;

  private synth(): SpeechSynthesis | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    return window.speechSynthesis;
  }

  /** Debe llamarse desde el gesto del botón: desbloquea y precarga las voces. */
  enable(): void {
    this.enabled = true;
    const synth = this.synth();
    if (!synth) return;
    this.pickVoice();
    if (!this.listenerAdded) {
      this.listenerAdded = true;
      synth.addEventListener('voiceschanged', () => this.pickVoice());
    }
    if (this.watchdog === null) this.watchdog = window.setInterval(() => this.guard(), WATCHDOG_MS);
    synth.resume();
  }

  private pickVoice(): void {
    const synth = this.synth();
    if (!synth) return;
    const voices = synth.getVoices();
    if (voices.length === 0) return;
    this.voice =
      voices.find((v) => /^es/i.test(v.lang) && /google|m[oó]nica|paulina|sabina|helena|jorge/i.test(v.name)) ??
      voices.find((v) => /^es/i.test(v.lang)) ??
      null;
    this.voicesReady = true;
  }

  /** Desatasca la cola: sin esto, un enunciado perdido la deja muda para siempre. */
  private guard(): void {
    const synth = this.synth();
    if (!synth || !this.enabled) return;
    if (synth.paused) synth.resume();

    const now = performance.now();
    if (this.startedAt > 0) {
      if (now - this.startedAt > budgetMs(this.lastText)) this.reset();
      return;
    }
    if (synth.speaking || synth.pending) {
      // Cola fantasma: el navegador conserva el estado sin enunciado vivo.
      if (this.stuckSince === 0) this.stuckSince = now;
      else if (now - this.stuckSince > 1500) this.reset();
      return;
    }
    this.stuckSince = 0;
    this.flush();
  }

  private flush(): void {
    if (!this.queuedText) return;
    const now = performance.now();
    if (now - this.queuedAt > STALE_MS) {
      this.queuedText = null;
      return;
    }
    if (now - this.lastAt < MIN_GAP_MS) return;
    const text = this.queuedText;
    this.queuedText = null;
    this.say(text);
  }

  speak(text: string): void {
    if (!this.enabled || !text) return;
    const synth = this.synth();
    if (!synth) return;

    const now = performance.now();
    if (text === this.lastText && now - this.lastAt < 6000) return;
    if (synth.speaking || synth.pending || now - this.lastAt < MIN_GAP_MS) {
      // Una sola ranura: el aviso reciente sustituye al anterior.
      this.queuedText = text;
      this.queuedAt = now;
      return;
    }
    this.say(text);
  }

  private say(text: string): void {
    const synth = this.synth();
    if (!synth) return;
    if (!this.voicesReady) this.pickVoice();

    const utterance = new SpeechSynthesisUtterance(text);
    if (this.voice) utterance.voice = this.voice;
    utterance.lang = this.voice?.lang ?? 'es-MX';
    utterance.rate = 1.05;
    utterance.pitch = 1;
    utterance.volume = 0.9;
    utterance.onend = () => {
      this.startedAt = 0;
      this.stuckSince = 0;
      this.flush();
    };
    utterance.onerror = () => {
      this.startedAt = 0;
      this.stuckSince = 0;
    };

    this.lastText = text;
    this.lastAt = performance.now();
    this.startedAt = this.lastAt;
    this.stuckSince = 0;
    synth.speak(utterance);
  }

  /** Libera la cola del navegador y descarta lo pendiente. */
  private reset(): void {
    this.startedAt = 0;
    this.stuckSince = 0;
    this.queuedText = null;
    this.synth()?.cancel();
  }

  stop(): void {
    this.reset();
    this.lastText = '';
    this.lastAt = 0;
  }

  disable(): void {
    this.enabled = false;
    if (this.watchdog !== null) {
      window.clearInterval(this.watchdog);
      this.watchdog = null;
    }
    this.stop();
  }
}

export const speechEngine = new SpeechEngine();
