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

  /** Sirena crítica de dos tonos (25 cm – banda de peligro). */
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

/** Locución opcional en español (Web Speech API). */
class SpeechEngine {
  enabled = false;
  private lastSpoken = '';

  speak(text: string): void {
    if (!this.enabled || !text) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this.lastSpoken = text;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-MX';
    utterance.rate = 1.05;
    utterance.pitch = 1;
    utterance.volume = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  get last(): string {
    return this.lastSpoken;
  }

  stop(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }
}

export const speechEngine = new SpeechEngine();
