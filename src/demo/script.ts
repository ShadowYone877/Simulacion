import type { ScenarioId, VisionLabel } from '../engine/types';
import type { UserView, ViewMode } from '../store/useSimStore';

/**
 * Guion del modo presentación.
 *
 * Cada escena es una lista de pasos que se ejecutan EN ORDEN. Los pasos `on`
 * esperan a que el lente diga de verdad un aviso (lo que decide el kernel) y
 * sólo entonces muestran el subtítulo que lo explica: si el aviso no llega a
 * tiempo, el subtítulo no aparece. Así lo que se lee siempre coincide con lo
 * que se oye y con lo que pasa en la escena.
 *
 * Coordenadas en cm sobre la planta: el usuario arranca en (0, 0) mirando
 * hacia -z; los puntos de `walk` esquivan los obstáculos de cada escenario.
 * El semáforo del escenario A arranca su ciclo en rojo al cargar la escena:
 *   0–6 s rojo · 6–10.5 verde (auto sobre la cebra hasta ~9.8 s) · 10.5–12
 *   verde intermitente · 12–18 rojo · 18–22.5 verde limpio · 22.5–24 intermitente.
 */

export type DemoStep =
  | { type: 'caption'; text: string }
  | { type: 'walk'; points: [number, number][] }
  /** Espera a que el usuario llegue al último punto de `walk`. */
  | { type: 'arrive'; timeoutMs: number }
  | { type: 'wait'; ms: number }
  /** Espera a que el lente locute algo que encaje con `speech` y entonces muestra `caption`. */
  | { type: 'on'; speech: RegExp; caption: string; timeoutMs: number; holdMs: number }
  | { type: 'vision'; label: VisionLabel }
  | { type: 'battery'; pct: number }
  | { type: 'view'; view: ViewMode }
  | { type: 'userView'; view: UserView };

export interface DemoScene {
  scenario: ScenarioId;
  title: string;
  view?: ViewMode;
  userView?: UserView;
  steps: DemoStep[];
}

const caption = (text: string): DemoStep => ({ type: 'caption', text });
const walk = (...points: [number, number][]): DemoStep => ({ type: 'walk', points });
const arrive = (timeoutMs = 9000): DemoStep => ({ type: 'arrive', timeoutMs });
const wait = (ms: number): DemoStep => ({ type: 'wait', ms });
/** Tras oír el aviso, su subtítulo se mantiene al menos `holdMs` antes del paso siguiente. */
const on = (speech: RegExp, text: string, timeoutMs = 8000, holdMs = 3000): DemoStep => ({
  type: 'on',
  speech,
  caption: text,
  timeoutMs,
  holdMs,
});

export const DEMO_SCRIPT: DemoScene[] = [
  {
    scenario: 'inicial',
    title: 'Lentes MetaVision',
    view: 'split',
    steps: [
      caption('Ultrasonido, LiDAR, ToF de suelo, haz alto y cámara Edge AI fusionados en un ESP32 con FreeRTOS.'),
      wait(5000),
      caption('El usuario camina hacia un cono: los rayos miden la distancia unas 16 veces por segundo.'),
      walk([0, -235]),
      on(/^Alto/, 'A menos de 1 s del impacto la alerta pasa a crítica: voz «Alto», vibración rápida y pitido.', 7000),
      arrive(),
      wait(2500),
      caption('Rodea el obstáculo y la alerta se apaga sola.'),
      walk([75, -235], [75, -480]),
      arrive(),
      wait(2000),
    ],
  },
  {
    scenario: 'A',
    title: 'A · Semáforo y cruce peatonal',
    view: 'world',
    steps: [
      caption('La cámara reconoce el semáforo y dice la distancia, el color y qué hacer.'),
      on(/rojo/i, 'Semáforo en rojo a la vista: el lente pide esperar.', 4000),
      caption('Se acerca al bordillo; desde ahí la cámara ya ve el semáforo de enfrente.'),
      walk([-45, -10], [-40, -170], [-15, -350]),
      arrive(),
      caption('Espera en el bordillo mirando el semáforo.'),
      // Un ciclo completo con auto dura 24 s: el plazo cubre llegar tarde a uno.
      on(/auto sobre el cruce/i, 'Se pone verde, pero un auto se quedó sobre la cebra: el lente lo ve y pide esperar.', 26000),
      on(/despejado/i, 'El auto se va, pero el verde ya avanzó: sin saber cuánto queda, el lente aconseja esperar el siguiente.', 7000, 2000),
      on(/^Rojo/, 'Vuelve el rojo: espera el ciclo siguiente.', 8000),
      on(/recién cambió/i, 'Verde recién encendido y cebra libre: el lente vio empezar el verde, así que ahora sí cruza.', 9000),
      walk([-45, -1050]),
      arrive(),
      caption('Cruce completado.'),
      wait(2500),
    ],
  },
  {
    scenario: 'B',
    title: 'B · Centro comercial',
    view: 'world',
    steps: [
      caption('Un banco de 35 cm justo delante: el ultrasonido, a 150 cm de altura, no lo ve.'),
      on(/^Alto/, 'El LiDAR bajo sí lo detecta a 30 cm: «Alto».', 4000),
      wait(2500),
      caption('Lo rodea y sigue por el pasillo.'),
      walk([-76, 0], [-76, -120], [-40, -220], [-40, -470]),
      on(/cabeza/i, 'Un toldo a la altura de la cabeza: el bastón pasa por debajo, pero el haz alto (rayos rosas) lo detecta y lo resalta.', 10000),
      arrive(),
      wait(3500),
    ],
  },
  {
    scenario: 'C',
    title: 'C · Parada de autobús',
    view: 'world',
    steps: [
      caption('Una persona espera en la parada, delante del usuario.'),
      on(/Persona/, 'La Edge AI la clasifica: tono propio de 1300 Hz y voz «Persona».', 5000),
      wait(2000),
      caption('Se acerca y la rodea por la derecha.'),
      walk([0, -200]),
      arrive(),
      walk([45, -210], [45, -340]),
      arrive(),
      wait(2500),
    ],
  },
  {
    scenario: 'D',
    title: 'D · Gestión de energía',
    view: 'split',
    steps: [
      caption('Batería al 15 % de carga.'),
      on(/Batería baja/, 'El lente avisa por voz del porcentaje restante; la telemetría muestra la autonomía estimada.', 5000),
      wait(3500),
      caption('La carga sigue bajando: la autonomía se recalcula, pero la voz no repite el aviso para no saturar el oído.'),
      { type: 'battery', pct: 9 },
      wait(3500),
      { type: 'battery', pct: 4 },
      wait(3500),
    ],
  },
  {
    scenario: 'E',
    title: 'E · Calle',
    view: 'world',
    steps: [
      caption('Una piedra pequeña en la banqueta: ni el ultrasonido ni el LiDAR la ven.'),
      walk([0, -250]),
      on(/Obstáculo bajo|Desnivel/, 'El ToF de suelo, inclinado 45°, la detecta antes de pisarla.', 6000),
      arrive(),
      caption('Un peatón viene de frente por la banqueta.'),
      walk([40, -250]),
      on(/Persona/, 'El lente lo clasifica, mide su velocidad de acercamiento y avisa aunque el usuario esté quieto.', 10000),
      wait(1500),
      caption('Se aparta para dejarlo pasar.'),
      walk([95, -250]),
      arrive(),
      wait(3000),
      caption('Sigue por la banqueta hacia un bache.'),
      walk([60, -420], [60, -520]),
      on(/Desnivel/, 'Un bache: el ToF de suelo mide el hueco.', 7000),
      arrive(),
      wait(1500),
      caption('Más adelante hay una rama baja.'),
      walk([60, -600], [0, -640], [0, -690]),
      on(/cabeza/i, 'Una rama a la altura de la cabeza: el bastón y el LiDAR no la tocan, el haz alto sí (resaltada en rosa).', 8000),
      arrive(),
      wait(2500),
      caption('Al final de la banqueta baja a la calle.'),
      walk([45, -690], [95, -1120]),
      on(/Desnivel/, 'Bajada de banqueta: el ToF de suelo mide el desnivel antes de llegar a la calle.', 9000),
      arrive(),
      wait(2000),
    ],
  },
  {
    scenario: 'inicial',
    title: 'Así lo vive el usuario',
    view: 'world',
    userView: 'ciega',
    steps: [
      caption('Pantalla en negro: sólo sonido estéreo, voz y vibración guían el camino.'),
      wait(2500),
      walk([0, -235]),
      on(/^Alto/, 'Sin ver nada, sabe que debe parar: el pitido suena del lado del obstáculo.', 7000),
      arrive(),
      wait(2000),
      caption('Lo esquiva y continúa.'),
      walk([75, -235], [75, -480]),
      arrive(),
      wait(1500),
    ],
  },
  {
    scenario: 'inicial',
    title: 'Lentes MetaVision',
    view: 'split',
    userView: 'off',
    steps: [
      caption('Ayuda complementaria al bastón blanco: alertas sólo cuando importan, para no saturar el oído.'),
      wait(8000),
    ],
  },
];
