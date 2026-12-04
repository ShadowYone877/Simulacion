import { VISION_TONE_HZ } from '../engine/fusion';
import type { VisionLabel } from '../engine/types';

/**
 * Síntesis de alertas con Web Audio API.
 * El AudioContext sólo se crea tras un gesto del usuario (política de autoplay).
 */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Atenúa los tonos mientras habla la voz (ducking). */
  private duckGain: GainNode | null = null;
  enabled = false;

  async enable(): Promise<void> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.duckGain = this.ctx.createGain();
      this.duckGain.gain.value = 1;
      this.master.connect(this.duckGain);
      this.duckGain.connect(this.ctx.destination);
    }
    await this.ctx.resume();
    this.enabled = true;
  }

  async disable(): Promise<void> {
    this.enabled = false;
    await this.ctx?.suspend();
  }

  /** Baja los tonos al 30 % mientras la voz habla, para que se entienda sin subir el volumen. */
  duck(on: boolean): void {
    if (!this.ctx || !this.duckGain) return;
    this.duckGain.gain.setTargetAtTime(on ? 0.3 : 1, this.ctx.currentTime, 0.08);
  }

  /**
   * Tono con envolvente ADSR corta (sin clics). `pan` coloca el sonido a la
   * izquierda (-1) o a la derecha (1): el usuario sabe hacia dónde está el
   * obstáculo sin escuchar ninguna palabra.
   */
  tone(freq: number, durationMs = 170, type: OscillatorType = 'sine', peak = 0.3, pan = 0): void {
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
    let panner: StereoPannerNode | null = null;
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(panner);
      panner.connect(this.master);
    } else {
      gain.connect(this.master);
    }
    osc.start(now);
    osc.stop(now + dur + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
  }

  /**
   * Pulso crítico tipo sensor de estacionamiento: senoidal corto y suave (no
   * una sirena cuadrada). El kernel decide la cadencia según la distancia; aquí
   * sólo sube un poco el volumen al acercarse.
   */
  criticalAlarm(pan = 0, closeness = 0.5): void {
    this.tone(880, 80, 'sine', 0.12 + closeness * 0.12, pan);
  }

  visionTone(label: VisionLabel, pan = 0): void {
    this.tone(VISION_TONE_HZ[label], 140, 'sine', 0.18, pan);
  }

  /**
   * Aviso de suelo sin palabras: dos notas que BAJAN para un hueco (bache,
   * hoyo, bajada) y que SUBEN para un bulto (piedra, bordillo).
   */
  floorTone(down: boolean, pan = 0): void {
    const [a, b] = down ? [700, 460] : [460, 700];
    this.tone(a, 90, 'sine', 0.2, pan);
    window.setTimeout(() => this.tone(b, 120, 'sine', 0.2, pan), 105);
  }

  /** Obstáculo a la altura de la cabeza: tres pips agudos que suben. */
  headTone(pan = 0): void {
    [1100, 1320, 1560].forEach((f, i) => window.setTimeout(() => this.tone(f, 60, 'sine', 0.16, pan), i * 85));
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
    this.duckGain = null;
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
 * El estado del semáforo (prioridad ≥ 3) sigue siendo cierto aunque espere
 * más: la frase anterior ("Semáforo a 6 metros, verde ya iniciado…") dura
 * unos 3 s y descartaba el cambio de luz que llegaba mientras tanto. Si la luz
 * vuelve a cambiar, el aviso nuevo sustituye al de la ranura.
 */
const STALE_INFO_MS = 6000;
/** Desde esta prioridad un aviso interrumpido por otro urgente se retoma después. */
const RESUME_PRIORITY = 3;
/** Desde esta prioridad (peligro) el aviso interrumpe al que se está diciendo. */
const PREEMPT_PRIORITY = 4;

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
  /** Voces que fallaron o nunca arrancaron: no se vuelven a elegir. */
  private readonly badVoices = new Set<string>();
  /** Enunciado pendiente de confirmar que arrancó (para detectar voces mudas). */
  private startCheck: number | null = null;
  private retried = false;
  private readonly reported = new Set<string>();
  /** Mensajes de diagnóstico para la consola serial del simulador. */
  onStatus: ((message: string) => void) | null = null;
  /** Se llama cuando un enunciado EMPIEZA a sonar de verdad (subtítulos). */
  onSpeak: ((text: string) => void) | null = null;

  private report(message: string): void {
    if (this.reported.has(message)) return;
    this.reported.add(message);
    this.onStatus?.(message);
  }
  private listenerAdded = false;
  /** Marca de tiempo del enunciado en curso (0 si no hay ninguno propio). */
  private startedAt = 0;
  /** Desde cuándo la cola dice estar ocupada sin enunciado que lo explique. */
  private stuckSince = 0;
  private queuedText: string | null = null;
  private queuedAt = 0;
  private queuedPriority = 0;
  /** Prioridad del enunciado en curso. */
  private currentPriority = 0;
  private preemptTimer: number | null = null;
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

  /**
   * Elige la voz en español más fiable: primero las LOCALES (en Linux las da
   * speech-dispatcher/espeak-ng; las de red de Google no funcionan en Brave ni
   * sin internet), y dentro de ellas México → EE. UU./Latinoamérica → cualquiera.
   */
  private pickVoice(): void {
    const synth = this.synth();
    if (!synth) return;
    const voices = synth.getVoices();
    if (voices.length === 0) {
      // Chrome entrega la lista de forma asíncrona: se reintenta en voiceschanged.
      window.setTimeout(() => {
        if (this.enabled && synth.getVoices().length === 0) {
          this.report(
            '[VOZ] El navegador no ofrece ninguna voz. En Linux instala speech-dispatcher y espeak-ng y reinicia el navegador; en Brave baja los escudos de este sitio.',
          );
        }
      }, 2500);
      return;
    }
    const usable = voices.filter((v) => /^es/i.test(v.lang) && !this.badVoices.has(v.voiceURI));
    const rank = (v: SpeechSynthesisVoice): number =>
      (v.localService ? 0 : 10) + (/^es[-_]MX/i.test(v.lang) ? 0 : /^es[-_](US|419)/i.test(v.lang) ? 1 : 2);
    usable.sort((a, b) => rank(a) - rank(b));
    this.voice = usable[0] ?? null;
    this.voicesReady = true;
    if (this.voice) {
      this.report(`[VOZ] Usando "${this.voice.name}" (${this.voice.lang}, ${this.voice.localService ? 'local' : 'en red'})`);
    } else {
      this.report(`[VOZ] Hay ${voices.length} voces pero ninguna en español: se usa la voz por defecto del sistema.`);
    }
  }

  /** La voz actual falló: se descarta y se reintenta el aviso UNA vez con la siguiente. */
  private failVoice(text: string, priority: number, reason: string): void {
    const bad = this.voice;
    if (bad) {
      this.badVoices.add(bad.voiceURI);
      this.report(`[VOZ] "${bad.name}" no funcionó (${reason}); probando otra voz`);
    } else {
      this.report(`[VOZ] La síntesis falló (${reason}). Revisa el volumen del sistema y que speech-dispatcher esté instalado.`);
    }
    this.voicesReady = false;
    this.pickVoice();
    if (!this.retried && (this.voice || bad)) {
      this.retried = true;
      this.say(text, priority);
    }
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
    if (now - this.queuedAt > (this.queuedPriority >= RESUME_PRIORITY ? STALE_INFO_MS : STALE_MS)) {
      this.queuedText = null;
      return;
    }
    if (now - this.lastAt < MIN_GAP_MS) return;
    const text = this.queuedText;
    const priority = this.queuedPriority;
    this.queuedText = null;
    this.queuedPriority = 0;
    this.say(text, priority);
  }

  /**
   * `priority` sigue a SPEECH_PRIORITY: un aviso de peligro (4) interrumpe lo
   * que se esté diciendo; los demás esperan su turno, y en la ranura de espera
   * un aviso menos importante nunca sustituye a uno más importante.
   */
  speak(text: string, priority = 1): void {
    if (!this.enabled || !text) return;
    const synth = this.synth();
    if (!synth) return;

    const now = performance.now();
    const repeatMs = priority >= PREEMPT_PRIORITY ? 2500 : 6000;
    if (text === this.lastText && now - this.lastAt < repeatMs) return;

    const busy = this.startedAt > 0 || synth.speaking || synth.pending;
    if (priority >= PREEMPT_PRIORITY && busy && priority > this.currentPriority) {
      this.preempt(text, priority);
      return;
    }
    if (busy || now - this.lastAt < MIN_GAP_MS) {
      if (!this.queuedText || priority >= this.queuedPriority) {
        this.queuedText = text;
        this.queuedAt = now;
        this.queuedPriority = priority;
      }
      return;
    }
    this.say(text, priority);
  }

  /**
   * Corta el enunciado en curso y dice el aviso urgente. Chrome descarta un
   * speak() inmediatamente posterior a cancel(): por eso la breve espera.
   */
  private preempt(text: string, priority: number): void {
    // Un aviso del semáforo cortado a medias se repite después del urgente.
    const resume = this.startedAt > 0 && this.currentPriority >= RESUME_PRIORITY && this.lastText !== text ? this.lastText : null;
    const resumePriority = this.currentPriority;
    this.queuedText = resume;
    this.queuedAt = performance.now();
    this.queuedPriority = resume ? resumePriority : 0;
    this.startedAt = 0;
    this.synth()?.cancel();
    if (this.preemptTimer !== null) window.clearTimeout(this.preemptTimer);
    this.preemptTimer = window.setTimeout(() => {
      this.preemptTimer = null;
      this.say(text, priority);
    }, 60);
  }

  private say(text: string, priority = 1): void {
    const synth = this.synth();
    if (!synth) return;
    if (!this.voicesReady) this.pickVoice();

    const utterance = new SpeechSynthesisUtterance(text);
    if (this.voice) utterance.voice = this.voice;
    utterance.lang = this.voice?.lang ?? 'es-MX';
    utterance.rate = 1.05;
    utterance.pitch = 1;
    utterance.volume = 0.9;
    utterance.onstart = () => {
      if (this.startCheck !== null) window.clearTimeout(this.startCheck);
      this.startCheck = null;
      this.retried = false;
      audioEngine.duck(true);
      this.onSpeak?.(text);
    };
    utterance.onend = () => {
      this.startedAt = 0;
      this.stuckSince = 0;
      this.currentPriority = 0;
      audioEngine.duck(false);
      this.flush();
    };
    utterance.onerror = (event) => {
      if (this.startCheck !== null) window.clearTimeout(this.startCheck);
      this.startCheck = null;
      this.startedAt = 0;
      this.stuckSince = 0;
      this.currentPriority = 0;
      audioEngine.duck(false);
      // 'interrupted'/'canceled' los provoca un aviso más urgente: no es fallo de la voz.
      if (event.error !== 'interrupted' && event.error !== 'canceled') this.failVoice(text, priority, event.error);
    };

    this.lastText = text;
    this.currentPriority = priority;
    this.lastAt = performance.now();
    this.startedAt = this.lastAt;
    this.stuckSince = 0;
    synth.speak(utterance);
    // Una voz "muda" (de red bloqueada, módulo roto) no da error: nunca arranca.
    if (this.startCheck !== null) window.clearTimeout(this.startCheck);
    this.startCheck = window.setTimeout(() => {
      this.startCheck = null;
      if (this.startedAt === 0) return;
      this.startedAt = 0;
      synth.cancel();
      this.failVoice(text, priority, 'no arrancó en 3 s');
    }, 3000);
  }

  /** Libera la cola del navegador y descarta lo pendiente. */
  private reset(): void {
    this.startedAt = 0;
    this.stuckSince = 0;
    this.queuedText = null;
    this.queuedPriority = 0;
    this.currentPriority = 0;
    audioEngine.duck(false);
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
