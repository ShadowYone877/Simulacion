import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { FLOOR_MAX_CM, FLOOR_TILT_RAD, LIDAR_MOUNT_CM, US_MOUNT_CM, clamp } from '../../engine/fusion';
import { live, queueVision } from '../../engine/live';
import { invaderCarX, signalAt, signalLampOn } from '../../engine/signal';
import type { ScenarioId, VisionLabel } from '../../engine/types';
import { BASE_OBJECTS, FRONT_WALL, HALL, SCENARIOS, agentPose, groundHeightAt, type Ambience, type WorldObject } from '../../engine/world';
import { useSimStore } from '../../store/useSimStore';

interface SensorTag {
  id?: string;
  sensor: 'us' | 'lidar' | 'both';
  vision?: VisionLabel;
  label?: string;
}

function tagFor(def: WorldObject): { mv: SensorTag } {
  return { mv: { id: def.id, sensor: def.sensor, vision: def.vision, label: def.label } };
}

/** Fuera de escena el auto se aparca detrás del muro, lejos de los rayos. */
const CAR_PARKED_OFFSET = 2400;

/** Alcance de la cámara Edge AI para reconocer un semáforo (cm). */
const SIGNAL_RANGE_CM = 1000;

/**
 * Abanico del haz alto (cabeza): 4 elevaciones × 3 direcciones. Un solo rayo
 * a 12° pasaba POR DEBAJO de una rama cuando el usuario ya estaba cerca, y
 * no veía nada que colgara a un lado del eje. Con elevaciones de 12° a 43° el
 * haz cubre desde ~20 cm hasta ~2 m por delante, a la altura de la cabeza.
 */
const HEAD_ELEVATIONS = [0.21, 0.32, 0.45, 0.75];
const HEAD_YAWS = [0, -0.16, 0.16];
const HEAD_RAY_COUNT = HEAD_ELEVATIONS.length * HEAD_YAWS.length;
/** Altura de la cintura (cm): lo que llega hasta aquí está apoyado en el suelo. */
const WAIST_CM = 100;
/** Altura máxima que vigila el haz alto (cm): cabeza + margen. */
const HEAD_TOP_CM = 200;

/** Última posición válida del jugador: la cara de la pared de cierre + margen. */
const FRONT_STOP_Z = FRONT_WALL.position[1] + FRONT_WALL.size[2] / 2 + 14;

/** Sube por la jerarquía hasta el grupo del objeto etiquetado (el obstáculo entero). */
function findTagged(object: THREE.Object3D | null): THREE.Object3D | null {
  let current = object;
  while (current) {
    if (current.userData?.mv?.id) return current;
    current = current.parent;
  }
  return null;
}

function tagOf(object: THREE.Object3D): SensorTag | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const tag = (current.userData as { mv?: SensorTag }).mv;
    if (tag) return tag;
    current = current.parent;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Objetos del entorno                                                 */
/* ------------------------------------------------------------------ */

/** Cabezal del semáforo: ciclo rojo → ámbar → verde (sin setState). */
function TrafficHead({ y, depth }: { y: number; depth: number }) {
  const red = useRef<THREE.MeshStandardMaterial>(null);
  const amber = useRef<THREE.MeshStandardMaterial>(null);
  const green = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    // Mismo reloj que la telemetría (WorldContent publica el estado al kernel).
    const t = clock.elapsedTime - live.signalEpoch;
    const { color, flashing } = signalAt(t);
    const greenLit = color === 'verde' && (!flashing || signalLampOn(t));
    if (red.current) red.current.emissiveIntensity = color === 'rojo' ? 3.4 : 0.04;
    if (amber.current) amber.current.emissiveIntensity = 0.04;
    if (green.current) green.current.emissiveIntensity = greenLit ? 3.4 : 0.04;
  });

  return (
    <group position={[0, y, depth]}>
      <mesh position={[0, 21, 0]}>
        <sphereGeometry args={[7.5, 16, 12]} />
        <meshStandardMaterial ref={red} color="#3b1111" emissive="#ff4d4d" emissiveIntensity={0.04} toneMapped={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[7.5, 16, 12]} />
        <meshStandardMaterial ref={amber} color="#3b2a0e" emissive="#ffb347" emissiveIntensity={0.04} toneMapped={false} />
      </mesh>
      <mesh position={[0, -21, 0]}>
        <sphereGeometry args={[7.5, 16, 12]} />
        <meshStandardMaterial ref={green} color="#0f2f21" emissive="#4be3a1" emissiveIntensity={0.04} toneMapped={false} />
      </mesh>
    </group>
  );
}

interface WallLook {
  wash: THREE.Texture;
  color: string;
  accent: string;
}

/** Auto que invade el cruce: se mueve en X con el reloj del semáforo. */
function InvaderCar({ def }: { def: WorldObject }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const x = invaderCarX(clock.elapsedTime - live.signalEpoch, def.position[0]);
    ref.current.position.x = x === null ? CAR_PARKED_OFFSET : x - def.position[0];
  });
  return (
    <group ref={ref}>
      <CarBody def={def} />
    </group>
  );
}

/** Carrocería de un auto orientado a lo largo de X (faros hacia −X). */
function CarBody({ def }: { def: WorldObject }) {
  const [w, h, d] = def.size;
  return (
    <group>
      <mesh position={[0, h * 0.32, 0]}>
        <boxGeometry args={[w, h * 0.5, d]} />
        <meshStandardMaterial color={def.color ?? '#8a2f2f'} roughness={0.45} metalness={0.4} />
      </mesh>
      <mesh position={[-w * 0.05, h * 0.75, 0]}>
        <boxGeometry args={[w * 0.5, h * 0.4, d * 0.9]} />
        <meshPhysicalMaterial color="#1c2a33" roughness={0.15} metalness={0.3} />
      </mesh>
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * w * 0.32, 18, sz * d * 0.46]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[18, 18, 14, 18]} />
            <meshStandardMaterial color="#0d0f11" roughness={0.9} />
          </mesh>
        )),
      )}
      <mesh position={[-w / 2 - 1, h * 0.38, 0]}>
        <boxGeometry args={[2, 10, d * 0.7]} />
        <meshStandardMaterial color="#fff6d8" emissive="#fff1c2" emissiveIntensity={1.4} toneMapped={false} />
      </mesh>
    </group>
  );
}

function ObjectMesh({ def, wall }: { def: WorldObject; wall: WallLook }) {
  const [w, h, d] = def.size;
  const color = def.color ?? '#5c6a75';
  const moverRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);

  /* Agentes móviles: la pose sale de su propio reloj (WorldContent lo
     detiene cuando el usuario está delante, para que cedan el paso). */
  useFrame(() => {
    if (!def.path || !moverRef.current) return;
    const t = live.agentTime.get(def.id) ?? 0;
    const pose = agentPose(def, t);
    moverRef.current.position.set(pose.x, def.elevation ?? 0, pose.z);
    // Los autos se modelan a lo largo de X; las personas giran hacia donde caminan.
    moverRef.current.rotation.y = def.kind === 'vehiculo' ? pose.heading - Math.PI / 2 : pose.heading;
    if (bodyRef.current) bodyRef.current.position.y = pose.moving && def.kind === 'persona' ? Math.abs(Math.sin(t * 7)) * 2.4 : 0;
  });

  if (def.kind === 'vehiculo' && def.path) {
    return (
      <group ref={moverRef} position={[def.position[0], 0, def.position[1]]} userData={tagFor(def)}>
        <CarBody def={def} />
      </group>
    );
  }

  if (def.kind === 'vehiculo') {
    return (
      <group position={[def.position[0], 0, def.position[1]]} userData={tagFor(def)}>
        <InvaderCar def={def} />
      </group>
    );
  }

  return (
    <group ref={moverRef} position={[def.position[0], def.elevation ?? 0, def.position[1]]} userData={tagFor(def)}>
      <group ref={bodyRef}>
      {def.kind === 'caja' && (
        <mesh position={[0, h / 2, 0]}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={color} roughness={0.82} metalness={0.06} />
        </mesh>
      )}

      {def.kind === 'cono' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <coneGeometry args={[w / 2, h, 24]} />
            <meshStandardMaterial color={color} roughness={0.7} metalness={0.05} />
          </mesh>
          <mesh position={[0, h * 0.52, 0]}>
            <cylinderGeometry args={[w * 0.26, w * 0.3, h * 0.12, 24]} />
            <meshStandardMaterial color="#e8eef4" roughness={0.6} />
          </mesh>
          <mesh position={[0, 1.2, 0]}>
            <boxGeometry args={[w * 0.9, 2.4, d * 0.9]} />
            <meshStandardMaterial color={color} roughness={0.8} />
          </mesh>
        </>
      )}

      {def.kind === 'banco' && (
        <>
          <mesh position={[0, h * 0.42, 0]}>
            <boxGeometry args={[w * 0.94, h * 0.84, d]} />
            <meshStandardMaterial color={color} roughness={0.8} />
          </mesh>
          <mesh position={[0, h * 0.92, 0]}>
            <boxGeometry args={[w, h * 0.16, d]} />
            <meshStandardMaterial color="#7d6b52" roughness={0.68} />
          </mesh>
          <mesh position={[0, h * 0.44, d * 0.48]}>
            <boxGeometry args={[w * 0.96, 2.2, 0.8]} />
            <meshStandardMaterial color="#1d2a33" roughness={0.5} metalness={0.4} />
          </mesh>
        </>
      )}

      {def.kind === 'persona' && (
        <>
          <mesh position={[0, 34, 0]}>
            <cylinderGeometry args={[13, 15, 68, 16]} />
            <meshStandardMaterial color="#22303a" roughness={0.8} />
          </mesh>
          <mesh position={[0, 106, 0]}>
            <capsuleGeometry args={[18, 60, 6, 14]} />
            <meshStandardMaterial color={color} roughness={0.68} />
          </mesh>
          <mesh position={[0, 163, 0]}>
            <sphereGeometry args={[13, 22, 16]} />
            <meshStandardMaterial color="#c9a58a" roughness={0.65} />
          </mesh>
        </>
      )}

      {def.kind === 'puerta' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={color} roughness={0.62} metalness={0.1} />
          </mesh>
          <mesh position={[0, h * 0.9, d * 0.42]}>
            <boxGeometry args={[w * 0.55, h * 0.12, d * 0.12]} />
            <meshPhysicalMaterial color="#9fe3ff" transparent opacity={0.35} roughness={0.1} />
          </mesh>
          <mesh position={[w * 0.22, h * 0.47, d * 0.5]}>
            <sphereGeometry args={[3, 12, 12]} />
            <meshStandardMaterial color="#d9c27a" metalness={0.9} roughness={0.3} />
          </mesh>
        </>
      )}

      {def.kind === 'escaleras' && (
        <group>
          {Array.from({ length: 6 }).map((_, i) => (
            <mesh key={i} position={[0, ((i + 1) * h) / 12, -i * (d / 6) + d / 3.2]}>
              <boxGeometry args={[w, ((i + 1) * h) / 6, d / 6]} />
              <meshStandardMaterial color={i % 2 === 0 ? color : '#33414d'} roughness={0.85} />
            </mesh>
          ))}
          <mesh position={[0, h * 0.34, -d * 0.62]}>
            <boxGeometry args={[w * 0.06, h * 0.66, d * 0.05]} />
            <meshStandardMaterial color="#8d99a3" metalness={0.7} roughness={0.4} />
          </mesh>
        </group>
      )}

      {def.kind === 'planta' && (
        <>
          <mesh position={[0, 18, 0]}>
            <cylinderGeometry args={[w / 2, w / 2.4, 36, 18]} />
            <meshStandardMaterial color="#4a3a30" roughness={0.85} />
          </mesh>
          {[
            [0, 78, 0, 22],
            [10, 62, 6, 15],
            [-11, 66, -6, 14],
            [2, 96, -4, 13],
          ].map(([x, y, z, r], i) => (
            <mesh key={i} position={[x, y, z]}>
              <sphereGeometry args={[r, 14, 12]} />
              <meshStandardMaterial color={i % 2 === 0 ? color : '#3f845f'} roughness={0.9} />
            </mesh>
          ))}
        </>
      )}

      {def.kind === 'muro' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial
              color={wall.color}
              emissive={wall.accent}
              emissiveMap={wall.wash}
              emissiveIntensity={0.42}
              roughness={0.9}
              metalness={0.08}
            />
          </mesh>
          <mesh position={[0, 9, d / 2 + 1]}>
            <boxGeometry args={[w - 12, 5, 2]} />
            <meshStandardMaterial color={wall.accent} emissive={wall.accent} emissiveIntensity={0.5} toneMapped={false} />
          </mesh>
        </>
      )}

      {def.kind === 'semaforo' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <cylinderGeometry args={[w / 2, w / 2, h, 16]} />
            <meshStandardMaterial color={color} roughness={0.5} metalness={0.5} />
          </mesh>
          <mesh position={[0, h - 40, 0]}>
            <boxGeometry args={[w + 6, 66, d + 2]} />
            <meshStandardMaterial color="#111a21" roughness={0.55} metalness={0.35} />
          </mesh>
          <TrafficHead y={h - 40} depth={d / 2 + 2} />
        </>
      )}

      {def.kind === 'senal' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <cylinderGeometry args={[w / 2, w / 2 + 1, h, 12]} />
            <meshStandardMaterial color="#8a969f" metalness={0.6} roughness={0.35} />
          </mesh>
          <mesh position={[0, h - 26, 0]}>
            <boxGeometry args={[Math.max(26, w * 4), 40, 4]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} roughness={0.55} />
          </mesh>
          <mesh position={[0, h - 4, 0]}>
            <sphereGeometry args={[4, 12, 10]} />
            <meshStandardMaterial color="#eaf4ff" emissive="#cfe9ff" emissiveIntensity={1.6} toneMapped={false} />
          </mesh>
        </>
      )}

      {def.kind === 'marquesina' && (
        <>
          <mesh position={[0, h - 5, 0]}>
            <boxGeometry args={[w, 10, d]} />
            <meshStandardMaterial color="#33434f" roughness={0.55} metalness={0.4} />
          </mesh>
          <mesh position={[0, h - 14, 0]}>
            <boxGeometry args={[w - 12, 5, d - 14]} />
            <meshStandardMaterial color="#dfeaf2" emissive="#bfe6ff" emissiveIntensity={0.9} toneMapped={false} />
          </mesh>
          {[-1, 1].map((sx) => (
            <mesh key={sx} position={[(sx * (w - 12)) / 2, h / 2, -d / 2 + 12]}>
              <cylinderGeometry args={[3.5, 3.5, h, 10]} />
              <meshStandardMaterial color="#7d8a94" metalness={0.6} roughness={0.4} />
            </mesh>
          ))}
          <mesh position={[0, h * 0.42, d / 2 - 3]}>
            <boxGeometry args={[w - 14, h * 0.78, 3]} />
            <meshPhysicalMaterial color="#9fe3ff" transparent opacity={0.16} roughness={0.08} metalness={0} />
          </mesh>
          <mesh position={[0, 44, -d * 0.18]}>
            <boxGeometry args={[w - 26, 6, 38]} />
            <meshStandardMaterial color="#8a6a45" roughness={0.7} />
          </mesh>
        </>
      )}

      {def.kind === 'mostrador' && (
        <>
          <mesh position={[0, h * 0.45, 0]}>
            <boxGeometry args={[w, h * 0.9, d * 0.8]} />
            <meshStandardMaterial color={color} roughness={0.7} />
          </mesh>
          <mesh position={[0, h * 0.92, 0]}>
            <boxGeometry args={[w + 10, 8, d * 0.9]} />
            <meshStandardMaterial color="#e8eef4" roughness={0.35} metalness={0.2} />
          </mesh>
          <mesh position={[0, h + 22, -d * 0.2]}>
            <boxGeometry args={[w * 0.7, 22, 4]} />
            <meshStandardMaterial color="#2b7a86" emissive="#3fd6c6" emissiveIntensity={0.9} toneMapped={false} />
          </mesh>
        </>
      )}

      {def.kind === 'estante' && (
        <>
          <mesh position={[0, h / 2, -d / 2 + 4]}>
            <boxGeometry args={[w, h, 6]} />
            <meshStandardMaterial color="#3a4954" roughness={0.8} />
          </mesh>
          {[0.28, 0.54, 0.8].map((f) => (
            <mesh key={f} position={[0, h * f, 0]}>
              <boxGeometry args={[w - 6, 4, d - 12]} />
              <meshStandardMaterial color="#5b6d78" roughness={0.6} metalness={0.25} />
            </mesh>
          ))}
          {[0.32, 0.44, 0.6, 0.68, 0.86].map((f, i) => (
            <mesh key={`p-${i}`} position={[i % 2 === 0 ? -w * 0.2 : w * 0.18, h * f, 8]}>
              <boxGeometry args={[w * 0.3, 18, 16]} />
              <meshStandardMaterial color={i % 2 === 0 ? '#b8613f' : '#3f7fb8'} roughness={0.65} />
            </mesh>
          ))}
        </>
      )}

      {(def.kind === 'bache' || def.kind === 'hoyo') && (
        <>
          {/* Mancha oscura a ras de suelo: el hueco real lo modela `floor`. */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.6, 0]} scale={[w / 2, d / 2, 1]}>
            <circleGeometry args={[1, 28]} />
            <meshStandardMaterial color={color} roughness={1} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.7, 0]} scale={[w / 2, d / 2, 1]}>
            <ringGeometry args={[0.9, 1, 28]} />
            <meshStandardMaterial color={def.kind === 'hoyo' ? '#4a5056' : '#2a2f33'} roughness={0.9} />
          </mesh>
        </>
      )}

      {def.kind === 'roca' && (
        <mesh position={[0, h / 2, 0]} scale={[w / 2, h / 2, d / 2]}>
          <dodecahedronGeometry args={[1, 0]} />
          <meshStandardMaterial color={color} roughness={0.95} flatShading />
        </mesh>
      )}

      {def.kind === 'desnivel' && (
        <>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.5, 0]}>
            <planeGeometry args={[w, d]} />
            <meshStandardMaterial color={color} roughness={1} />
          </mesh>
          {/* Canto de la banqueta pintado en el borde cercano. */}
          <mesh position={[0, 1, d / 2]}>
            <boxGeometry args={[w, 2, 8]} />
            <meshStandardMaterial color="#d9c27a" roughness={0.7} />
          </mesh>
        </>
      )}

      {def.kind === 'fuente' && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <cylinderGeometry args={[w / 2, w / 2, h, 32]} />
            <meshStandardMaterial color={color} roughness={0.75} />
          </mesh>
          <mesh position={[0, h - 5, 0]}>
            <cylinderGeometry args={[w / 2 - 8, w / 2 - 8, 6, 32]} />
            <meshStandardMaterial color="#4fb3c9" emissive="#2b7f92" emissiveIntensity={0.8} roughness={0.15} metalness={0.5} />
          </mesh>
          <mesh position={[0, h + 18, 0]}>
            <cylinderGeometry args={[6, 10, 42, 16]} />
            <meshStandardMaterial color="#6a7a86" roughness={0.5} metalness={0.4} />
          </mesh>
        </>
      )}

      {def.kind === 'letrero' && (
        <>
          {[-1, 1].map((sx) => (
            <mesh key={sx} position={[sx * w * 0.38, h + 40, 0]}>
              <cylinderGeometry args={[0.6, 0.6, 80, 6]} />
              <meshStandardMaterial color="#8d99a3" metalness={0.7} roughness={0.4} />
            </mesh>
          ))}
          <mesh position={[0, h / 2, 0]}>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.45} roughness={0.5} />
          </mesh>
          <mesh position={[0, h / 2, d / 2 + 0.6]}>
            <boxGeometry args={[w * 0.7, h * 0.28, 0.6]} />
            <meshStandardMaterial color="#eaf4ff" emissive="#cfe9ff" emissiveIntensity={0.8} toneMapped={false} />
          </mesh>
        </>
      )}

      {def.kind === 'toldo' && (
        <>
          <mesh position={[0, h / 2, 0]} rotation={[0.12, 0, 0]}>
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial color={color} roughness={0.8} side={THREE.DoubleSide} />
          </mesh>
          {Array.from({ length: 6 }).map((_, k) => (
            <mesh key={k} position={[-w / 2 + (k + 0.5) * (w / 6), -4, d / 2 - 2]}>
              <boxGeometry args={[w / 6 - 3, 10, 2]} />
              <meshStandardMaterial color={k % 2 === 0 ? '#e8e2d4' : color} roughness={0.8} />
            </mesh>
          ))}
        </>
      )}

      {def.kind === 'rama' && (
        <>
          <mesh position={[0, h * 0.35, 0]} rotation={[0, 0, Math.PI / 2 - 0.08]}>
            <cylinderGeometry args={[3, 5.5, w, 8]} />
            <meshStandardMaterial color={color} roughness={0.95} />
          </mesh>
          {[
            [w * 0.42, h * 0.5, 0, 22],
            [w * 0.18, h * 0.7, 10, 18],
            [w * 0.3, h * 0.2, -12, 16],
            [-w * 0.05, h * 0.6, 4, 14],
          ].map(([x, y, z, r], k) => (
            <mesh key={k} position={[x, y, z]}>
              <sphereGeometry args={[r, 12, 10]} />
              <meshStandardMaterial color={k % 2 === 0 ? '#2f6b4f' : '#3f845f'} roughness={0.9} />
            </mesh>
          ))}
        </>
      )}
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Lentes del jugador + cono y rayos de detección                      */
/* ------------------------------------------------------------------ */

/* Proporciones del usuario (cm). Los ojos quedan a la altura del ultrasonido. */
const HIP_Y = 86;
const SHOULDER_Y = 131;
const LEG_LEN = 82;
const ARM_LEN = 54;
/** Alcance máximo de la punta del bastón (cm desde el centro del cuerpo). */
const CANE_REACH = 112;
/** Media apertura del barrido del bastón (rad): cubre algo más que los hombros. */
const CANE_SWEEP = 0.42;

/** Bastón blanco: puño negro, caña blanca, franja roja y contera. */
function WhiteCane({ caneRef, shaftRef, bandRef, tipRef }: {
  caneRef: React.RefObject<THREE.Group>;
  shaftRef: React.RefObject<THREE.Mesh>;
  bandRef: React.RefObject<THREE.Mesh>;
  tipRef: React.RefObject<THREE.Mesh>;
}) {
  const unitShaft = useMemo(() => new THREE.CylinderGeometry(1.05, 1.05, 1, 10).translate(0, -0.5, 0), []);
  useEffect(() => () => unitShaft.dispose(), [unitShaft]);
  return (
    <group ref={caneRef}>
      <mesh ref={shaftRef} geometry={unitShaft}>
        <meshStandardMaterial color="#f2f4f5" roughness={0.35} metalness={0.15} />
      </mesh>
      <mesh position={[0, -7, 0]}>
        <cylinderGeometry args={[1.25, 1.25, 16, 12]} />
        <meshStandardMaterial color="#15181b" roughness={0.8} />
      </mesh>
      <mesh ref={bandRef}>
        <cylinderGeometry args={[1.2, 1.2, 22, 10]} />
        <meshStandardMaterial color="#d23a3a" roughness={0.4} emissive="#5a0e0e" emissiveIntensity={0.3} />
      </mesh>
      <mesh ref={tipRef}>
        <sphereGeometry args={[1.6, 12, 10]} />
        <meshStandardMaterial color="#2b2f33" roughness={0.6} />
      </mesh>
    </group>
  );
}

/**
 * Usuario de los lentes: cuerpo con marcha animada y bastón blanco que barre
 * en arco sincronizado con los pasos (la punta va al lado contrario del pie
 * que avanza, técnica de dos puntos). Si los sensores bajos ven algo cerca,
 * el bastón acorta el alcance para "tocarlo" en vez de atravesarlo.
 */
function PlayerRig({ playerRef }: { playerRef: React.RefObject<THREE.Group> }) {
  const ledMat = useRef<THREE.MeshStandardMaterial>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const caneRef = useRef<THREE.Group>(null);
  const shaftRef = useRef<THREE.Mesh>(null);
  const bandRef = useRef<THREE.Mesh>(null);
  const tipRef = useRef<THREE.Mesh>(null);

  const motion = useRef({ x: 0, z: 0, walk: 0, phase: 0, sweep: 0, reach: CANE_REACH, init: false });
  const tmp = useMemo(
    () => ({
      hand: new THREE.Vector3(),
      tip: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      down: new THREE.Vector3(0, -1, 0),
      euler: new THREE.Euler(0, 0, 0, 'YXZ'),
    }),
    [],
  );

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const on = live.hapticOn || live.buzzerOn;
    if (ledMat.current) {
      ledMat.current.emissiveIntensity += ((on ? 5 : 0.15) - ledMat.current.emissiveIntensity) * (1 - Math.pow(0.002, dt));
    }
    const player = playerRef.current;
    if (!player) return;
    const m = motion.current;

    /* velocidad real del cuerpo → intensidad y fase de la marcha */
    if (!m.init) {
      m.x = player.position.x;
      m.z = player.position.z;
      m.init = true;
    }
    const moved = Math.hypot(player.position.x - m.x, player.position.z - m.z);
    m.x = player.position.x;
    m.z = player.position.z;
    const speed = dt > 0 && moved < 60 ? moved / dt : 0;
    const target = clamp(speed / 195, 0, 1.6);
    m.walk += (Math.min(target, 1) - m.walk) * (1 - Math.pow(0.004, dt));
    m.phase += dt * Math.PI * 2 * (0.9 + 0.8 * target) * (m.walk > 0.02 ? 1 : 0);

    const swing = Math.sin(m.phase) * 0.42 * m.walk;
    if (legL.current) legL.current.rotation.x = swing;
    if (legR.current) legR.current.rotation.x = -swing;
    if (armL.current) armL.current.rotation.x = -swing * 0.8;
    if (torso.current) torso.current.rotation.x = -0.05 * m.walk;
    const bob = Math.abs(Math.sin(m.phase)) * 1.4 * m.walk;
    player.position.y = bob;

    /* barrido del bastón: sigue la marcha; en reposo vuelve al centro */
    const sweepTarget = m.walk > 0.05 ? Math.sin(m.phase) : 0;
    m.sweep += (sweepTarget - m.sweep) * (1 - Math.pow(0.0005, dt));
    const near = Math.min(live.lidarCm, live.usCm);
    m.reach += (clamp(near - 6, 45, CANE_REACH) - m.reach) * (1 - Math.pow(0.002, dt));
    const phi = m.sweep * CANE_SWEEP;

    /* brazo derecho apuntando hacia la punta; mano = hombro + brazo rotado */
    const armPitch = 0.72;
    const armYaw = -phi * 0.55;
    if (armR.current) armR.current.rotation.set(armPitch, armYaw, 0, 'YXZ');
    tmp.euler.set(armPitch, armYaw, 0, 'YXZ');
    tmp.hand.set(0, -ARM_LEN, 0).applyEuler(tmp.euler).add(new THREE.Vector3(19, SHOULDER_Y, 7));

    tmp.tip.set(Math.sin(phi) * m.reach, -bob, 7 - Math.cos(phi) * m.reach);
    tmp.dir.subVectors(tmp.tip, tmp.hand);
    const length = tmp.dir.length();
    tmp.dir.normalize();

    if (caneRef.current) {
      caneRef.current.position.copy(tmp.hand);
      caneRef.current.quaternion.setFromUnitVectors(tmp.down, tmp.dir);
    }
    if (shaftRef.current) shaftRef.current.scale.set(1, length, 1);
    if (bandRef.current) bandRef.current.position.set(0, -length + 13, 0);
    if (tipRef.current) tipRef.current.position.set(0, -length, 0);
  });

  const skin = '#c9a58a';
  const jacket = '#2f4858';
  const pants = '#252d36';
  const shoe = '#15191d';

  return (
    <group ref={playerRef}>
      {/* piernas (pivote en la cadera) */}
      {[
        { ref: legL, x: -8 },
        { ref: legR, x: 8 },
      ].map(({ ref, x }) => (
        <group key={x} ref={ref} position={[x, HIP_Y, 7]}>
          <mesh position={[0, -LEG_LEN / 2 + 2, 0]}>
            <capsuleGeometry args={[6.5, LEG_LEN - 16, 4, 12]} />
            <meshStandardMaterial color={pants} roughness={0.85} />
          </mesh>
          <mesh position={[0, -LEG_LEN - 1, -4]}>
            <boxGeometry args={[10, 7, 25]} />
            <meshStandardMaterial color={shoe} roughness={0.7} />
          </mesh>
          {x > 0 && (
            /* LiDAR de corto alcance en una tobillera, a 22 cm del suelo */
            <mesh position={[0, LIDAR_MOUNT_CM - HIP_Y, -7.5]}>
              <boxGeometry args={[6, 3.4, 2.4]} />
              <meshStandardMaterial color="#2a2440" emissive="#a78bfa" emissiveIntensity={0.55} roughness={0.5} metalness={0.4} />
            </mesh>
          )}
        </group>
      ))}

      {/* torso, cuello y cabeza */}
      <group ref={torso} position={[0, HIP_Y, 7]}>
        <mesh position={[0, 24, 0]} scale={[1.15, 1, 0.72]}>
          <capsuleGeometry args={[14, 30, 6, 16]} />
          <meshStandardMaterial color={jacket} roughness={0.75} />
        </mesh>
        {/* franja reflectante */}
        <mesh position={[0, 22, 0]} scale={[1.17, 1, 0.74]}>
          <cylinderGeometry args={[14.2, 14.2, 3, 24, 1, true]} />
          <meshStandardMaterial color="#d8dee3" emissive="#9fb0bb" emissiveIntensity={0.35} roughness={0.3} />
        </mesh>
        <mesh position={[0, 52, 0]}>
          <cylinderGeometry args={[4.5, 5, 10, 12]} />
          <meshStandardMaterial color={skin} roughness={0.65} />
        </mesh>
      </group>
      <mesh position={[0, US_MOUNT_CM + 2, 7]} scale={[1, 1.12, 1]}>
        <sphereGeometry args={[9.5, 22, 16]} />
        <meshStandardMaterial color={skin} roughness={0.65} />
      </mesh>
      <mesh position={[0, US_MOUNT_CM + 4.5, 8.5]} scale={[1.04, 1.1, 1.06]}>
        <sphereGeometry args={[9.6, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
        <meshStandardMaterial color="#2a2220" roughness={0.9} />
      </mesh>

      {/* brazo izquierdo libre */}
      <group ref={armL} position={[-19, SHOULDER_Y, 7]}>
        <mesh position={[0, -ARM_LEN / 2, 0]}>
          <capsuleGeometry args={[4.5, ARM_LEN - 12, 4, 10]} />
          <meshStandardMaterial color={jacket} roughness={0.75} />
        </mesh>
        <mesh position={[0, -ARM_LEN, 0]}>
          <sphereGeometry args={[4.4, 12, 10]} />
          <meshStandardMaterial color={skin} roughness={0.65} />
        </mesh>
      </group>
      {/* brazo derecho: sostiene el bastón */}
      <group ref={armR} position={[19, SHOULDER_Y, 7]}>
        <mesh position={[0, -ARM_LEN / 2, 0]}>
          <capsuleGeometry args={[4.5, ARM_LEN - 12, 4, 10]} />
          <meshStandardMaterial color={jacket} roughness={0.75} />
        </mesh>
        <mesh position={[0, -ARM_LEN, 0]}>
          <sphereGeometry args={[4.6, 12, 10]} />
          <meshStandardMaterial color={skin} roughness={0.65} />
        </mesh>
      </group>
      <WhiteCane caneRef={caneRef} shaftRef={shaftRef} bandRef={bandRef} tipRef={tipRef} />

      {/* lentes MetaVision a la altura de los ojos */}
      <group position={[0, US_MOUNT_CM, -2.6]}>
        {[-4.6, 4.6].map((x) => (
          <mesh key={x} position={[x, 0, 0]}>
            <boxGeometry args={[7.2, 4.4, 0.7]} />
            <meshStandardMaterial color="#1b2731" roughness={0.25} metalness={0.7} transparent opacity={0.94} />
          </mesh>
        ))}
        <mesh position={[0, 1.2, 0]}>
          <boxGeometry args={[2.4, 0.8, 0.8]} />
          <meshStandardMaterial color="#2f4353" metalness={0.8} roughness={0.3} />
        </mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} position={[sx * 8.6, 1, 6]}>
            <boxGeometry args={[0.8, 1, 12]} />
            <meshStandardMaterial color="#22313d" metalness={0.7} roughness={0.35} />
          </mesh>
        ))}
        {/* módulo del ultrasonido y la cámara sobre el puente */}
        <mesh position={[0, 3.2, 0.4]}>
          <boxGeometry args={[6, 1.8, 1.2]} />
          <meshStandardMaterial color="#0f3b32" roughness={0.5} metalness={0.3} />
        </mesh>
        <mesh position={[6.6, 2.4, -0.8]}>
          <sphereGeometry args={[0.9, 14, 12]} />
          <meshStandardMaterial ref={ledMat} color="#3a1010" emissive="#ff4d4d" emissiveIntensity={0.15} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Escena del entorno                                                  */
/* ------------------------------------------------------------------ */

/**
 * Lavado de luz vertical pintado en el muro.
 *
 * Las luminarias del techo no alcanzan las paredes (en unidades de cm el
 * decaimiento cuadrático deja la pared casi negra), y al arrimar la cámara a
 * un muro el encuadre se llena de esa superficie. Este gradiente emisivo
 * garantiza que el muro siempre se lea como pared iluminada.
 */
function makeWallWash(accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const tint = new THREE.Color(accent);
    const grad = ctx.createLinearGradient(0, 256, 0, 0);
    for (const [stop, level] of [[0, 0.07], [0.3, 0.3], [0.72, 0.52], [1, 0.74]] as const) {
      grad.addColorStop(stop, `#${tint.clone().multiplyScalar(level).getHexString()}`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeLineGeometry(rayCount: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rayCount * 6), 3));
  return geometry;
}

function writeRays(geometry: THREE.BufferGeometry, origin: THREE.Vector3, dirs: THREE.Vector3[], dists: number[]): void {
  const attr = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < dirs.length; i += 1) {
    const d = dists[i];
    attr.setXYZ(i * 2, origin.x, origin.y, origin.z);
    attr.setXYZ(i * 2 + 1, origin.x + dirs[i].x * d, origin.y + dirs[i].y * d, origin.z + dirs[i].z * d);
  }
  attr.needsUpdate = true;
}

function WorldContent({ scenario, resetKey, showRays }: { scenario: ScenarioId; resetKey: number; showRays: boolean }) {
  const hallRef = useRef<THREE.Group>(null);
  const playerRef = useRef<THREE.Group>(null);
  const coneRef = useRef<THREE.Mesh>(null);
  const coneMat = useRef<THREE.MeshBasicMaterial>(null);
  const rimRef = useRef<THREE.Mesh>(null);
  const rimMat = useRef<THREE.MeshBasicMaterial>(null);
  const hitRef = useRef<THREE.Mesh>(null);
  const usLines = useRef<THREE.LineSegments>(null);
  const lidarLines = useRef<THREE.LineSegments>(null);
  const floorLines = useRef<THREE.LineSegments>(null);
  const headLines = useRef<THREE.LineSegments>(null);
  const headBox = useRef<THREE.Mesh>(null);
  const headBoxMat = useRef<THREE.MeshBasicMaterial>(null);
  const headDot = useRef<THREE.Mesh>(null);

  const { camera, gl, clock } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const coneGeometry = useMemo(() => {
    const geo = new THREE.ConeGeometry(1, 1, 40, 1, true);
    geo.translate(0, -0.5, 0);
    geo.rotateX(Math.PI / 2);
    return geo;
  }, []);
  const usGeometry = useMemo(() => makeLineGeometry(3), []);
  const lidarGeometry = useMemo(() => makeLineGeometry(3), []);
  const floorGeometry = useMemo(() => makeLineGeometry(3), []);
  const headGeometry = useMemo(() => makeLineGeometry(HEAD_RAY_COUNT), []);
  const ambience: Ambience = SCENARIOS[scenario].ambience;
  const wallWash = useMemo(() => makeWallWash(ambience.accent), [ambience]);

  const keys = useRef<Set<string>>(new Set());
  const heading = useRef(0);
  /** Última posición con avance real del piloto automático (detección de atasco). */
  const pilotStall = useRef({ x: 0, z: 0, since: 0, queue: null as [number, number][] | null });
  const follow = useRef(new THREE.Vector3(0, 205, 230));
  const pinchRef = useRef(0);
  const visionCooldown = useRef<Map<string, number>>(new Map());
  /** Último anuncio de cada objeto concreto (por id) y a qué distancia se hizo. */
  const announced = useRef<Map<string, { at: number; distance: number }>>(new Map());

  const objects = useMemo(
    () => [...(SCENARIOS[scenario].useBase ? BASE_OBJECTS : []), ...SCENARIOS[scenario].objects, FRONT_WALL],
    [scenario],
  );
  const stepZones = useMemo(() => objects.filter((obj) => obj.kind === 'desnivel'), [objects]);
  const signals = useMemo(() => objects.filter((obj) => obj.kind === 'semaforo'), [objects]);
  const invader = useMemo(() => objects.find((obj) => obj.kind === 'vehiculo' && !obj.path) ?? null, [objects]);
  const agents = useMemo(() => objects.filter((obj) => obj.path), [objects]);
  /** Rectángulo que cubren las franjas del paso de cebra (null si no hay cruce). */
  const crosswalk = useMemo(() => {
    const stripes = objects.filter((obj) => obj.vision === 'cruce');
    if (stripes.length === 0) return null;
    return {
      x0: Math.min(...stripes.map((o) => o.position[0] - o.size[0] / 2)),
      x1: Math.max(...stripes.map((o) => o.position[0] + o.size[0] / 2)),
      z0: Math.min(...stripes.map((o) => o.position[1] - o.size[2] / 2)),
      z1: Math.max(...stripes.map((o) => o.position[1] + o.size[2] / 2)),
    };
  }, [objects]);
  const wallLook = useMemo<WallLook>(
    () => ({ wash: wallWash, color: ambience.wall, accent: ambience.accent }),
    [wallWash, ambience],
  );

  /* Limpieza explícita de recursos creados a mano. */
  useEffect(
    () => () => {
      coneGeometry.dispose();
      usGeometry.dispose();
      lidarGeometry.dispose();
      floorGeometry.dispose();
      headGeometry.dispose();
      wallWash.dispose();
      // Sin escena no hay semáforo publicado: ningún color que anunciar.
      live.signalColor = null;
      live.signalInView = false;
      live.crosswalkBlocked = false;
      live.onCrosswalk = false;
    },
    [coneGeometry, usGeometry, lidarGeometry, floorGeometry, headGeometry, wallWash],
  );

  /* Posición inicial al cambiar de escenario. */
  useEffect(() => {
    const [x, z] = SCENARIOS[scenario].player;
    // El color del escenario anterior no vale para éste, y el ciclo del
    // semáforo vuelve a empezar en rojo.
    live.signalColor = null;
    live.signalEpoch = clock.elapsedTime;
    heading.current = 0;
    if (playerRef.current) {
      playerRef.current.position.set(x, 0, z);
      playerRef.current.rotation.y = 0;
    }
    live.player.x = x;
    live.player.z = z;
    live.player.heading = 0;
    visionCooldown.current.clear();
    announced.current.clear();
    live.agentTime.clear();
  }, [scenario, resetKey, clock]);

  /* Teclado. */
  useEffect(() => {
    const block = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
    const onDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      keys.current.add(key);
      if (block.has(key)) event.preventDefault();
    };
    const onUp = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase());
    const onBlur = () => keys.current.clear();
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  /* Arrastre con el ratón para orientar la mirada. */
  useEffect(() => {
    const el = gl.domElement;
    let dragging = false;
    let lastX = 0;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      dragging = true;
      lastX = event.clientX;
      el.style.cursor = 'grabbing';
    };
    const onMove = (event: PointerEvent) => {
      if (!dragging) return;
      heading.current -= (event.clientX - lastX) * 0.006;
      lastX = event.clientX;
    };
    const onUp = () => {
      dragging = false;
      el.style.cursor = 'grab';
    };
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointerleave', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onUp);
    };
  }, [gl]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const player = playerRef.current;
    if (!player) return;

    /* ---- movimiento del usuario ---- */
    const pressed = keys.current;
    let forwardInput = (pressed.has('w') || pressed.has('arrowup') ? 1 : 0) - (pressed.has('s') || pressed.has('arrowdown') ? 1 : 0);
    let strafeInput = (pressed.has('d') ? 1 : 0) - (pressed.has('a') ? 1 : 0);
    let turnInput = (pressed.has('arrowleft') ? 1 : 0) - (pressed.has('arrowright') ? 1 : 0);

    /* Piloto automático (modo presentación): se desplaza hacia el siguiente
       punto SIN girar el cuerpo (pasos laterales, como una persona con bastón
       que esquiva algo), así los sensores siguen mirando el camino y no la
       pared. Si un obstáculo lo frena demasiado tiempo, descarta el punto
       para no quedarse atascado. */
    const pilot = live.autopilot;
    const autoTurn = (target: number) => {
      const err = Math.atan2(Math.sin(target - heading.current), Math.cos(target - heading.current));
      heading.current += clamp(err, -2.4 * dt, 2.4 * dt);
      return Math.abs(err);
    };
    if (!pilot.hold && pilot.queue.length > 0) {
      const [tx, tz] = pilot.queue[0];
      const dx = tx - player.position.x;
      const dz = tz - player.position.z;
      const m = pilotStall.current;
      if (m.queue !== pilot.queue) {
        // Caminata nueva: el temporizador de atasco arranca desde aquí.
        m.queue = pilot.queue;
        m.x = player.position.x;
        m.z = player.position.z;
        m.since = state.clock.elapsedTime;
      }
      const dist = Math.hypot(dx, dz);
      if (dist < 12) {
        pilot.queue.shift();
        m.since = state.clock.elapsedTime;
      } else {
        // Dirección al punto expresada en los ejes del usuario (frente / derecha).
        const ux = dx / dist;
        const uz = dz / dist;
        const hNow = heading.current;
        forwardInput = ux * -Math.sin(hNow) + uz * -Math.cos(hNow);
        strafeInput = ux * Math.cos(hNow) + uz * -Math.sin(hNow);
        const progress = Math.hypot(player.position.x - m.x, player.position.z - m.z);
        if (progress > 8) {
          m.x = player.position.x;
          m.z = player.position.z;
          m.since = state.clock.elapsedTime;
        } else if (state.clock.elapsedTime - m.since > 2.2) {
          pilot.queue.shift();
          m.since = state.clock.elapsedTime;
        }
      }
      turnInput = 0;
      if (pilot.face !== null) autoTurn(pilot.face);
    } else if (!pilot.hold && pilot.face !== null) {
      if (autoTurn(pilot.face) < 0.01) pilot.face = null;
      turnInput = 0;
    }

    heading.current += turnInput * dt * 1.9;
    const h = heading.current;
    const fx = -Math.sin(h);
    const fz = -Math.cos(h);
    const rx = Math.cos(h);
    const rz = -Math.sin(h);

    const speed = pressed.has('shift') ? 340 : 195;
    const nextX = player.position.x + (fx * forwardInput + rx * strafeInput) * speed * dt;
    const nextZ = player.position.z + (fz * forwardInput + rz * strafeInput) * speed * dt;

    /* Posición actual del auto que invade el cruce (null si no está). */
    const signalT = state.clock.elapsedTime - live.signalEpoch;
    const carX = invader ? invaderCarX(signalT, invader.position[0]) : null;
    const carHits = (x: number, z: number) =>
      invader !== null &&
      carX !== null &&
      Math.abs(x - carX) < invader.size[0] / 2 + 14 &&
      Math.abs(z - invader.position[1]) < invader.size[2] / 2 + 14;

    /* Agentes móviles: avanzan con su propio reloj y CEDEN EL PASO (se
       detienen) si el usuario está delante de ellos en su dirección de marcha. */
    const poses = new Map<string, { x: number; z: number }>();
    for (const agent of agents) {
      const t = live.agentTime.get(agent.id) ?? 0;
      const pose = agentPose(agent, t);
      const mx = -Math.sin(pose.heading);
      const mz = -Math.cos(pose.heading);
      const ux = player.position.x - pose.x;
      const uz = player.position.z - pose.z;
      const along = ux * mx + uz * mz;
      const lateral = Math.abs(ux * mz - uz * mx);
      const reach = agent.kind === 'vehiculo' ? agent.size[0] / 2 + 160 : 85;
      const halfWidth = (agent.kind === 'vehiculo' ? agent.size[2] : agent.size[0]) / 2 + 30;
      const yielding = pose.moving && along > 0 && along < reach && lateral < halfWidth;
      if (!yielding) live.agentTime.set(agent.id, t + dt);
      poses.set(agent.id, pose);
    }
    const agentHits = (x: number, z: number) =>
      agents.some((agent) => {
        const pose = poses.get(agent.id);
        if (!pose) return false;
        return Math.abs(x - pose.x) < agent.size[0] / 2 + 14 && Math.abs(z - pose.z) < agent.size[2] / 2 + 14;
      });

    const blocked = (x: number, z: number) =>
      carHits(x, z) ||
      agentHits(x, z) ||
      objects.some(
        (obj) =>
          obj.kind !== 'vehiculo' &&
          !obj.path &&
          obj.solid !== false &&
          Math.abs(x - obj.position[0]) < obj.size[0] / 2 + 14 &&
          Math.abs(z - obj.position[1]) < obj.size[2] / 2 + 14,
      );

    if (!blocked(nextX, player.position.z)) player.position.x = clamp(nextX, -132, 132);
    if (!blocked(player.position.x, nextZ)) player.position.z = clamp(nextZ, FRONT_STOP_Z, 240);
    player.rotation.y = h;

    live.player.x = player.position.x;
    live.player.z = player.position.z;
    live.player.heading = h;

    /* ---- semáforo y paso de cebra (lo que "ve" la cámara Edge AI) ---- */
    if (signals.length > 0) {
      const sig = signalAt(signalT);
      live.signalColor = sig.color;
      live.signalFlashing = sig.flashing;
      // El semáforo más cercano delante, a ≤ 10 m y dentro de ±40°: la cámara
      // distingue la luz a esa distancia, así que al llegar al bordillo ya ve
      // el semáforo de enfrente (antes, a 6.4 m, quedaba fuera de alcance).
      let nearest = Infinity;
      for (const obj of signals) {
        const dx = obj.position[0] - player.position.x;
        const dz = obj.position[1] - player.position.z;
        const ahead = dx * fx + dz * fz;
        const dist = Math.hypot(dx, dz);
        if (ahead > 0 && dist < SIGNAL_RANGE_CM && ahead / dist > Math.cos(0.7)) nearest = Math.min(nearest, dist);
      }
      live.signalInView = Number.isFinite(nearest);
      live.signalDistanceCm = Number.isFinite(nearest) ? nearest : 0;
    } else {
      live.signalColor = null;
      live.signalFlashing = false;
      live.signalInView = false;
    }
    if (crosswalk) {
      live.onCrosswalk =
        player.position.x > crosswalk.x0 && player.position.x < crosswalk.x1 &&
        player.position.z > crosswalk.z0 && player.position.z < crosswalk.z1;
      live.crosswalkBlocked =
        invader !== null &&
        carX !== null &&
        carX - invader.size[0] / 2 < crosswalk.x1 &&
        carX + invader.size[0] / 2 > crosswalk.x0 &&
        invader.position[1] - invader.size[2] / 2 < crosswalk.z1 &&
        invader.position[1] + invader.size[2] / 2 > crosswalk.z0;
    } else {
      live.onCrosswalk = false;
      live.crosswalkBlocked = false;
    }

    /* ---- cámara al hombro: el desplazamiento lateral rompe la vista axial del cono ---- */
    const narrow = Math.max(0, 1 - state.size.width / Math.max(1, state.size.height));
    // Más alta y abierta que antes: el cuerpo del usuario no tapa el bastón ni el haz.
    const back = 265 + narrow * 195;
    const height = 240 + narrow * 76;
    const side = 96;
    const desired = new THREE.Vector3(
      player.position.x - fx * back + rx * side,
      height,
      player.position.z - fz * back + rz * side,
    );
    desired.x = clamp(desired.x, -140, 140);
    follow.current.lerp(desired, 1 - Math.pow(0.0016, dt));
    camera.position.copy(follow.current);

    /* Sin espacio detrás (pared lateral) la cámara se acerca y mira al jugador
       en vez de dejarle fuera de cuadro. */
    const camFlat = Math.hypot(camera.position.x - player.position.x, camera.position.z - player.position.z);
    const pinchTarget = clamp((180 - camFlat) / 80, 0, 1);
    pinchRef.current += (pinchTarget - pinchRef.current) * (1 - Math.pow(0.02, dt));
    const pinch = pinchRef.current;
    camera.lookAt(
      player.position.x + fx * 260 * (1 - pinch) + rx * 24 * (1 - pinch),
      55 + pinch * 90,
      player.position.z + fz * 260 * (1 - pinch) + rz * 24 * (1 - pinch),
    );
    camera.up.set(0, 1, 0);

    /* ---- trazado de rayos de los dos sensores ---- */
    const hall = hallRef.current;
    if (!hall) return;

    const originUs = new THREE.Vector3(player.position.x, US_MOUNT_CM, player.position.z);
    const originLidar = new THREE.Vector3(player.position.x, LIDAR_MOUNT_CM, player.position.z);
    // El rayo central va primero: en un empate el obstáculo cuenta como "al frente".
    // Ángulo negativo = derecha del usuario.
    const usAngles = [0, -0.11, 0.11];
    const lidarAngles = [0, -0.12, 0.12];

    const usDirs: THREE.Vector3[] = [];
    const usDists: number[] = [];
    let usMin = 400;
    let usSide = 0;

    for (const angle of usAngles) {
      const dir = new THREE.Vector3(-Math.sin(h + angle), 0, -Math.cos(h + angle));
      usDirs.push(dir);
      raycaster.set(originUs, dir);
      raycaster.far = 400;
      const hits = raycaster.intersectObject(hall, true);
      let distance = 400;
      for (const hit of hits) {
        const tag = tagOf(hit.object);
        if (!tag || tag.sensor === 'lidar' || hit.distance < 3) continue;
        distance = hit.distance;
        break;
      }
      usDists.push(distance);
      if (distance < usMin) {
        usMin = distance;
        usSide = clamp(-angle / 0.11, -1, 1);
      }
    }

    const lidarDirs: THREE.Vector3[] = [];
    const lidarDists: number[] = [];
    let lidarMin = 250;
    let lidarSide = 0;

    for (const angle of lidarAngles) {
      const dir = new THREE.Vector3(-Math.sin(h + angle), 0, -Math.cos(h + angle));
      lidarDirs.push(dir);
      raycaster.set(originLidar, dir);
      raycaster.far = 250;
      const hits = raycaster.intersectObject(hall, true);
      let distance = 250;
      for (const hit of hits) {
        const tag = tagOf(hit.object);
        if (!tag || tag.sensor === 'us' || hit.distance < 3) continue;
        distance = hit.distance;
        break;
      }
      lidarDists.push(distance);
      if (distance < lidarMin) {
        lidarMin = distance;
        lidarSide = clamp(-angle / 0.12, -1, 1);
      }
    }

    /* Haz alto (cabeza): abanico inclinado hacia arriba que "ve" lo que cuelga
       a la altura de la cabeza (ramas, toldos, letreros), por donde pasan los
       rayos horizontales y el bastón. Se mide la distancia HORIZONTAL, que es
       la que el usuario tiene para frenar. */
    const headDirs: THREE.Vector3[] = [];
    const headDists: number[] = [];
    /* Rayos a la cintura y al ras del LiDAR en las MISMAS direcciones que el
       abanico: lo que también llega a esa altura (una persona, un poste, la
       pared, un auto) apoya en el suelo y no es un obstáculo "colgante",
       aunque el haz alto lo toque antes. Una rama o un toldo no llegan. */
    const originWaist = new THREE.Vector3(player.position.x, WAIST_CM, player.position.z);
    const lowAt = HEAD_YAWS.map((yaw) => {
      const dir = new THREE.Vector3(-Math.sin(h + yaw), 0, -Math.cos(h + yaw));
      let low = 400;
      for (const origin of [originWaist, originLidar]) {
        raycaster.set(origin, dir);
        raycaster.far = 400;
        for (const hit of raycaster.intersectObject(hall, true)) {
          if (!tagOf(hit.object) || hit.distance < 3) continue;
          low = Math.min(low, hit.distance);
          break;
        }
      }
      return low;
    });
    let upMin = 400;
    let upObject: THREE.Object3D | null = null;
    let upPoint: THREE.Vector3 | null = null;
    const headHits: { flat: number; side: number }[] = [];
    for (const elev of HEAD_ELEVATIONS) {
      HEAD_YAWS.forEach((yaw, k) => {
        const dir = new THREE.Vector3(-Math.sin(h + yaw) * Math.cos(elev), Math.sin(elev), -Math.cos(h + yaw) * Math.cos(elev));
        raycaster.set(originUs, dir);
        // Hasta 2.3 m por delante y sólo hasta 2 m de altura: lo que cuelga
        // más alto (el cabezal del semáforo, un letrero alto) no golpea la cabeza.
        raycaster.far = Math.min(230 / Math.cos(elev), (HEAD_TOP_CM - US_MOUNT_CM) / Math.sin(elev));
        let along = raycaster.far;
        for (const hit of raycaster.intersectObject(hall, true)) {
          const tag = tagOf(hit.object);
          if (!tag || tag.sensor === 'lidar' || hit.distance < 3) continue;
          along = hit.distance;
          const flat = hit.distance * Math.cos(elev);
          if (flat + 25 < lowAt[k]) {
            headHits.push({ flat, side: clamp(-yaw / 0.16, -1, 1) });
            if (flat < upMin) {
              upMin = flat;
              upObject = hit.object;
              upPoint = hit.point.clone();
            }
          }
          break;
        }
        headDirs.push(dir);
        headDists.push(along);
      });
    }
    // Lado: media de los rayos que tocan el obstáculo cerca del mínimo. Una
    // rama que cruza delante da ~0 (al frente), no el lado de una hoja suelta.
    const near = headHits.filter((hit) => hit.flat < upMin + 20);
    const upSide = near.length > 0 ? near.reduce((sum, hit) => sum + hit.side, 0) / near.length : 0;
    live.headObstacle = upMin < 230;
    live.headDistanceCm = upMin;
    live.headSide = upSide;
    if (live.headObstacle && upMin < usMin) {
      usMin = upMin;
      usSide = upSide;
    }
    // Se publica DESPUÉS de sumar el haz alto: antes el kernel recibía sólo los
    // rayos horizontales y nunca veía la distancia a una rama o un toldo.
    live.worldUsCm = usMin;
    live.worldLidarCm = lidarMin;

    live.obstacleSide = usMin <= lidarMin ? usSide : lidarSide;

    /* ---- ToF de suelo: 3 rayos a 45° hacia abajo marchando sobre el relieve ---- */
    // Sólo las zonas amplias (bajada a la calle) cambian la altura del usuario;
    // en un bache o junto a una piedra el cuerpo sigue sobre la banqueta.
    const footY = groundHeightAt(stepZones, player.position.x, player.position.z);
    const floorOrigin = new THREE.Vector3(player.position.x, US_MOUNT_CM + footY, player.position.z);
    const cosT = Math.cos(FLOOR_TILT_RAD);
    const sinT = Math.sin(FLOOR_TILT_RAD);
    const expected = US_MOUNT_CM / sinT;
    const floorAttr = floorGeometry.getAttribute('position') as THREE.BufferAttribute;
    let floorWorst = expected;
    let floorSide = 0;
    [0, -0.15, 0.15].forEach((angle, i) => {
      const dx = -Math.sin(h + angle) * cosT;
      const dz = -Math.cos(h + angle) * cosT;
      let t = FLOOR_MAX_CM;
      for (let step = 60; step <= FLOOR_MAX_CM; step += 2) {
        const px = floorOrigin.x + dx * step;
        const pz = floorOrigin.z + dz * step;
        const py = floorOrigin.y - sinT * step;
        if (py <= groundHeightAt(objects, px, pz)) {
          t = step;
          break;
        }
      }
      // Se queda el rayo que más se aparta del suelo plano (hueco o bulto).
      if (Math.abs(t - expected) > Math.abs(floorWorst - expected)) {
        floorWorst = t;
        floorSide = clamp(-angle / 0.15, -1, 1);
      }
      floorAttr.setXYZ(i * 2, floorOrigin.x, floorOrigin.y, floorOrigin.z);
      floorAttr.setXYZ(i * 2 + 1, floorOrigin.x + dx * t, floorOrigin.y - sinT * t, floorOrigin.z + dz * t);
    });
    floorAttr.needsUpdate = true;
    live.worldFloorCm = floorWorst;
    live.floorSide = floorSide;
    live.worldUpdatedAt = performance.now();

    /* ---- Edge AI automático: objetos etiquetados a menos de 3.5 m ---- */
    if (useSimStore.getState().autoVision) {
      const now = performance.now();
      raycaster.set(new THREE.Vector3(player.position.x, 100, player.position.z), new THREE.Vector3(fx, 0, fz));
      raycaster.far = 350;
      for (const hit of raycaster.intersectObject(hall, true)) {
        const tag = tagOf(hit.object);
        if (!tag?.vision) continue;
        // Cada objeto se anuncia una vez; sólo se repite si te acercas más de
        // 1.5 m desde el último aviso o si pasaron 25 s.
        const key = tag.id ?? tag.label ?? tag.vision;
        const prev = announced.current.get(key);
        const fresh =
          !prev || now - prev.at > 25000 || (hit.distance < prev.distance - 150 && now - prev.at > 4000);
        if (fresh) {
          announced.current.set(key, { at: now, distance: hit.distance });
          queueVision(tag.vision, hit.distance);
        }
        break;
      }

      /* Cruce peatonal: las franjas van a ras de suelo, así que el rayo
         horizontal no las toca; se detecta por proximidad en la marcha. */
      for (const obj of objects) {
        if (obj.vision !== 'cruce') continue;
        const dx = obj.position[0] - player.position.x;
        const dz = obj.position[1] - player.position.z;
        const ahead = dx * fx + dz * fz;
        const lateral = dx * rx + dz * rz;
        if (ahead <= 0 || ahead > 400 || Math.abs(lateral) > 170) continue;
        const last = visionCooldown.current.get('cruce') ?? 0;
        if (now - last < 5200) break;
        visionCooldown.current.set('cruce', now);
        queueVision('cruce', ahead);
        break;
      }
    }

    /* ---- visualización de conos, rayos y marcador de impacto ---- */
    const color = live.level === 'critico' ? '#ff6b6b' : live.level === 'preventivo' ? '#f5b34a' : '#4be3d1';

    const beamLength = live.level === 'idle' ? Math.max(usMin, 200) : Math.max(live.distanceCm, 45);
    const beamRadius = Math.tan(0.16) * beamLength;

    if (coneRef.current) {
      coneRef.current.visible = showRays;
      coneRef.current.position.set(originUs.x, originUs.y, originUs.z);
      coneRef.current.rotation.y = h;
      coneRef.current.scale.set(beamRadius, beamRadius, beamLength);
    }
    if (coneMat.current) {
      coneMat.current.color.set(color);
      coneMat.current.opacity = live.level === 'critico' ? 0.24 : 0.16;
    }

    /* borde del haz: marca el alcance real del ultrasonido */
    if (rimRef.current) {
      rimRef.current.visible = showRays;
      rimRef.current.position.set(originUs.x + fx * beamLength, originUs.y, originUs.z + fz * beamLength);
      rimRef.current.rotation.set(0, h, 0);
      rimRef.current.scale.setScalar(beamRadius);
    }
    if (rimMat.current) {
      rimMat.current.color.set(color);
      rimMat.current.opacity = live.level === 'critico' ? 0.9 : 0.55;
    }

    if (usLines.current) {
      usLines.current.visible = showRays;
      writeRays(usGeometry, originUs, usDirs, usDists);
      (usLines.current.material as THREE.LineBasicMaterial).color.set('#8be9ff');
    }
    if (floorLines.current) floorLines.current.visible = showRays;
    if (headLines.current) {
      headLines.current.visible = showRays;
      writeRays(headGeometry, originUs, headDirs, headDists);
      const mat = headLines.current.material as THREE.LineBasicMaterial;
      mat.color.set(live.headObstacle ? '#ff5fd2' : '#ffa8e8');
      mat.opacity = live.headObstacle ? 0.95 : 0.35;
    }
    /* Obstáculo alto detectado: caja pulsante alrededor del objeto y punto
       donde lo toca el haz, para que se vea qué está avisando el lente. */
    const headTarget = live.headObstacle ? findTagged(upObject) : null;
    if (headBox.current) {
      headBox.current.visible = headTarget !== null;
      if (headTarget) {
        const box = new THREE.Box3().setFromObject(headTarget);
        const size = box.getSize(new THREE.Vector3());
        box.getCenter(headBox.current.position);
        headBox.current.scale.set(size.x + 10, size.y + 10, size.z + 10);
      }
    }
    if (headBoxMat.current) headBoxMat.current.opacity = 0.55 + Math.sin(state.clock.elapsedTime * 8) * 0.35;
    if (headDot.current) {
      headDot.current.visible = live.headObstacle && upPoint !== null;
      if (upPoint) headDot.current.position.copy(upPoint);
    }
    if (lidarLines.current) {
      lidarLines.current.visible = showRays;
      writeRays(lidarGeometry, originLidar, lidarDirs, lidarDists);
      (lidarLines.current.material as THREE.LineBasicMaterial).color.set('#c4b0ff');
    }

    if (hitRef.current) {
      const markerDistance = live.level === 'idle' ? usMin : live.distanceCm;
      // Con un obstáculo colgante el punto rosa ya marca el impacto, arriba:
      // el aro rojo a ras de suelo lo situaría en el sitio equivocado.
      const show = live.level !== 'idle' && markerDistance < 320 && !live.headObstacle;
      hitRef.current.visible = show && showRays;
      if (show) {
        hitRef.current.position.set(
          originUs.x + fx * markerDistance,
          markerDistance < 60 ? LIDAR_MOUNT_CM + 4 : US_MOUNT_CM - 6,
          originUs.z + fz * markerDistance,
        );
        const pulse = 1 + Math.sin(state.clock.elapsedTime * 6) * 0.12;
        hitRef.current.scale.setScalar((0.7 + (1 - Math.min(1, markerDistance / 320)) * 0.5) * pulse);
      }
    }
  });

  return (
    <>
      <group ref={hallRef}>
        {/* suelo */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -1200]}>
          <planeGeometry args={[320, 3000]} />
          <meshStandardMaterial color={ambience.floor} emissive={ambience.glow} emissiveIntensity={1.6} roughness={0.95} metalness={0.05} />
        </mesh>

        {/* muros */}
        {[-160, 160].map((x) => (
          <mesh key={x} position={[x, HALL.wallHeight / 2, -1200]} userData={{ mv: { sensor: 'both', label: 'Muro' } }}>
            <boxGeometry args={[20, HALL.wallHeight, 3000]} />
            <meshStandardMaterial
              color={ambience.wall}
              emissive={ambience.accent}
              emissiveMap={wallWash}
              emissiveIntensity={0.42}
              roughness={0.9}
              metalness={0.08}
            />
          </mesh>
        ))}

        {/* guía luminosa + pilastras: el muro no se apaga al arrimarse la cámara */}
        {[-148, 148].map((x) => (
          <group key={`wall-${x}`}>
            <mesh position={[x, 9, -1200]}>
              <boxGeometry args={[4, 5, 2980]} />
              <meshStandardMaterial color={ambience.accent} emissive={ambience.accent} emissiveIntensity={0.5} toneMapped={false} />
            </mesh>
            {Array.from({ length: 8 }).map((_, i) => (
              <mesh key={i} position={[x, HALL.wallHeight / 2, 100 - i * 400]}>
                <boxGeometry args={[6, HALL.wallHeight, 16]} />
                <meshStandardMaterial
                  color={ambience.wall}
                  emissive={ambience.glow}
                  emissiveIntensity={1.4}
                  roughness={0.85}
                />
              </mesh>
            ))}
          </group>
        ))}

        {/* luminarias */}
        {Array.from({ length: 8 }).map((_, i) => (
          <group key={i} position={[0, 292, 120 - i * 340]}>
            <mesh>
              <boxGeometry args={[110, 4, 22]} />
              <meshStandardMaterial color="#dff3ff" emissive="#bfe8ff" emissiveIntensity={2.4} toneMapped={false} />
            </mesh>
            <pointLight position={[0, -8, 0]} intensity={95} distance={420} decay={2} color={ambience.accent} />
          </group>
        ))}

        {objects.map((def) => (
          <ObjectMesh key={def.id} def={def} wall={wallLook} />
        ))}
      </group>

      <Grid
        position={[0, 0.7, -1200]}
        args={[320, 3000]}
        cellSize={50}
        cellThickness={0.5}
        cellColor="#152430"
        sectionSize={200}
        sectionThickness={0.9}
        sectionColor="#1f3a4c"
        fadeDistance={1900}
        fadeStrength={1.2}
      />

      <PlayerRig playerRef={playerRef} />

      <mesh ref={coneRef} geometry={coneGeometry} position={[0, US_MOUNT_CM, 0]} renderOrder={2}>
        <meshBasicMaterial ref={coneMat} color="#4be3d1" transparent opacity={0.13} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>

      <mesh ref={rimRef} renderOrder={3} visible={false}>
        <ringGeometry args={[0.94, 1, 56]} />
        <meshBasicMaterial ref={rimMat} color="#4be3d1" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>

      <lineSegments ref={usLines} geometry={usGeometry} frustumCulled={false} renderOrder={3}>
        <lineBasicMaterial color="#8be9ff" transparent opacity={0.75} depthWrite={false} />
      </lineSegments>
      <lineSegments ref={lidarLines} geometry={lidarGeometry} frustumCulled={false} renderOrder={3}>
        <lineBasicMaterial color="#c4b0ff" transparent opacity={0.8} depthWrite={false} />
      </lineSegments>
      <lineSegments ref={floorLines} geometry={floorGeometry} frustumCulled={false} renderOrder={3}>
        <lineBasicMaterial color="#ffc861" transparent opacity={0.85} />
      </lineSegments>

      <lineSegments ref={headLines} geometry={headGeometry} frustumCulled={false} renderOrder={3}>
        <lineBasicMaterial color="#ffa8e8" transparent opacity={0.35} depthWrite={false} />
      </lineSegments>
      <mesh ref={headBox} visible={false} renderOrder={5}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial ref={headBoxMat} color="#ff5fd2" wireframe transparent opacity={0.8} depthTest={false} toneMapped={false} />
      </mesh>
      <mesh ref={headDot} visible={false} renderOrder={6}>
        <sphereGeometry args={[6, 16, 12]} />
        <meshBasicMaterial color="#ff5fd2" depthTest={false} toneMapped={false} />
      </mesh>

      <mesh ref={hitRef} position={[0, US_MOUNT_CM, -100]} renderOrder={4}>
        <ringGeometry args={[16, 24, 32]} />
        <meshBasicMaterial color="#ff6b6b" transparent opacity={0.85} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </>
  );
}

export function WorldScene() {
  const scenario = useSimStore((state) => state.scenario);
  const resetKey = useSimStore((state) => state.scenarioNonce);
  const showRays = useSimStore((state) => state.showRays);
  const ambience = SCENARIOS[scenario].ambience;

  return (
    <Canvas dpr={[1, 1.7]} gl={{ antialias: true }} camera={{ position: [0, 158, 220], fov: 55, near: 1, far: 7000 }}>
      <color attach="background" args={[ambience.bg]} />
      <fog attach="fog" args={[ambience.bg, 700, 2700]} />
      <ambientLight intensity={ambience.ambient} />
      <hemisphereLight args={[ambience.accent, ambience.glow, 0.7]} />
      <directionalLight position={[180, 340, 180]} intensity={1.15} color="#d6ecff" />
      {/* Barrido lateral sobre los muros: las luminarias centrales no llegan a
          las paredes (decaimiento cuadrático) y el muro se veía casi negro. */}
      <directionalLight position={[-360, 240, -300]} intensity={0.95} color={ambience.accent} />
      <directionalLight position={[360, 240, -300]} intensity={0.95} color={ambience.accent} />
      <WorldContent scenario={scenario} resetKey={resetKey} showRays={showRays} />
    </Canvas>
  );
}
