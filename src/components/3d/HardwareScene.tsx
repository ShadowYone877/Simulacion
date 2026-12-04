import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, Line, OrbitControls, RoundedBox } from '@react-three/drei';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { live } from '../../engine/live';
import { useSimStore } from '../../store/useSimStore';

type Triple = [number, number, number];

/* ------------------------------------------------------------------ */
/* Etiquetas flotantes (hotspots)                                      */
/* ------------------------------------------------------------------ */

function Hotspot({ position, title, sub, accent }: { position: Triple; title: string; sub: string; accent: string }) {
  return (
    <Html position={position} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
      <div className="hotspot">
        <span className="hotspot-dot" style={{ background: accent, boxShadow: `0 0 10px ${accent}` }} />
        <div className="hotspot-body">
          <strong>{title}</strong>
          <span>{sub}</span>
        </div>
      </div>
    </Html>
  );
}

/* ------------------------------------------------------------------ */
/* Lentes MetaVision                                                   */
/* ------------------------------------------------------------------ */

function Glasses() {
  const trigger = useRef<THREE.Mesh>(null);
  const triggerMat = useRef<THREE.MeshStandardMaterial>(null);
  const led = useRef<THREE.MeshStandardMaterial>(null);
  const ledGlow = useRef<THREE.Mesh>(null);
  const tofWin = useRef<THREE.MeshStandardMaterial>(null);
  const tofBeam = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const k = 1 - Math.pow(0.002, dt);
    const pulsing = live.level !== 'idle' && live.usCm < 200;
    if (trigger.current) {
      const target = pulsing ? 1 + Math.sin(t * 9) * 0.06 : 1;
      trigger.current.scale.z += (target - trigger.current.scale.z) * k;
    }
    if (triggerMat.current) {
      triggerMat.current.emissiveIntensity += ((pulsing ? 1.4 : 0.25) - triggerMat.current.emissiveIntensity) * k;
    }
    const on = live.hapticOn || live.buzzerOn;
    if (led.current) led.current.emissiveIntensity += ((on ? 5 : 0.1) - led.current.emissiveIntensity) * k;
    if (ledGlow.current) {
      const s = on ? 1.8 + Math.sin(t * 12) * 0.15 : 0.9;
      ledGlow.current.scale.setScalar(ledGlow.current.scale.x + (s - ledGlow.current.scale.x) * k);
    }
    /* ToF de suelo: la ventana y el haz se encienden al detectar hueco o bulto */
    const floorHit = live.activePins.floor;
    if (tofWin.current) tofWin.current.emissiveIntensity += ((floorHit ? 4 : 0.6) - tofWin.current.emissiveIntensity) * k;
    if (tofBeam.current) {
      const target = floorHit ? 0.32 + Math.sin(t * 10) * 0.08 : 0.1;
      tofBeam.current.opacity += (target - tofBeam.current.opacity) * k;
    }
  });

  return (
    <group position={[0, 4, 6]}>
      {/* armazón */}
      {[-5.6, 5.6].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <RoundedBox args={[5, 3.6, 0.5]} radius={0.55} smoothness={4}>
            <meshStandardMaterial color="#2f4353" roughness={0.32} metalness={0.75} />
          </RoundedBox>
          <mesh position={[0, 0, 0.16]}>
            <planeGeometry args={[4.4, 3.0]} />
            <meshPhysicalMaterial color="#9be9ff" transparent opacity={0.16} roughness={0.08} metalness={0.2} />
          </mesh>
          <mesh position={[0, 0, -0.2]}>
            <boxGeometry args={[4.6, 3.2, 0.12]} />
            <meshStandardMaterial color="#0e1a23" roughness={0.8} />
          </mesh>
        </group>
      ))}

      {/* puente + varillas */}
      <mesh position={[0, 1.0, 0]}>
        <boxGeometry args={[2.8, 0.55, 0.5]} />
        <meshStandardMaterial color="#3b5264" roughness={0.3} metalness={0.8} />
      </mesh>
      {[-8.5, 8.5].map((x) => (
        <group key={x}>
          <mesh position={[x, 0.4, -4.8]} rotation={[0.1, x > 0 ? 0.09 : -0.09, 0]}>
            <boxGeometry args={[0.55, 0.75, 9.6]} />
            <meshStandardMaterial color="#33485a" roughness={0.35} metalness={0.7} />
          </mesh>
          <mesh position={[x * 1.02, -0.3, -9.3]}>
            <boxGeometry args={[0.5, 1.5, 0.5]} />
            <meshStandardMaterial color="#1b2a36" roughness={0.5} metalness={0.4} />
          </mesh>
        </group>
      ))}

      {/* módulo HC-SR04 sobre el puente */}
      <group position={[0, 3.1, 0.5]}>
        <mesh>
          <boxGeometry args={[4.8, 2.1, 0.3]} />
          <meshStandardMaterial color="#0f3b32" roughness={0.55} metalness={0.35} />
        </mesh>
        {[-1.5, 1.5].map((x) => (
          <mesh key={x} ref={x === -1.5 ? trigger : undefined} position={[x, 0, 0.55]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.82, 0.82, 0.9, 24]} />
            <meshStandardMaterial ref={x === -1.5 ? triggerMat : undefined} color="#c9d6df" roughness={0.35} metalness={0.55} emissive="#4be3d1" emissiveIntensity={0.2} />
          </mesh>
        ))}
        <mesh position={[0, -1.25, 0.2]}>
          <boxGeometry args={[2.2, 0.4, 0.2]} />
          <meshStandardMaterial color="#8b9aa6" roughness={0.5} metalness={0.6} />
        </mesh>
      </group>

      {/* VL53L1X · ToF de suelo entre los lentes, inclinado 45° hacia abajo */}
      <group position={[0, -0.3, 0.5]} rotation={[Math.PI / 4, 0, 0]}>
        <mesh>
          <boxGeometry args={[2.6, 1.6, 0.25]} />
          <meshStandardMaterial color="#1d1b33" roughness={0.5} metalness={0.4} />
        </mesh>
        <mesh position={[0, 0, 0.18]}>
          <boxGeometry args={[0.9, 0.5, 0.12]} />
          <meshStandardMaterial ref={tofWin} color="#3a2c10" emissive="#ffc861" emissiveIntensity={0.6} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0, 4.2]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[1.5, 8, 24, 1, true]} />
          <meshBasicMaterial ref={tofBeam} color="#ffc861" transparent opacity={0.1} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </group>

      {/* LED háptico y buzzer integrados en la varilla derecha */}
      <mesh ref={ledGlow} position={[9.1, 1.3, -3.2]}>
        <sphereGeometry args={[0.9, 16, 16]} />
        <meshBasicMaterial color="#ff5a5a" transparent opacity={0.2} />
      </mesh>
      <mesh position={[9.1, 1.3, -3.2]}>
        <sphereGeometry args={[0.45, 16, 16]} />
        <meshStandardMaterial ref={led} color="#3a1010" emissive="#ff4d4d" emissiveIntensity={0.1} toneMapped={false} />
      </mesh>
      <mesh position={[8.9, 1.4, -6.6]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.7, 0.7, 0.9, 20]} />
        <meshStandardMaterial color="#1c2733" roughness={0.6} metalness={0.5} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Bastón blanco (complemento: los lentes no lo sustituyen)            */
/* ------------------------------------------------------------------ */

function WhiteCaneModel({ position }: { position: Triple }) {
  const tip = useRef<THREE.MeshStandardMaterial>(null);
  useFrame((_, dt) => {
    // La contera se ilumina con la alerta de suelo: es lo que el bastón tocaría.
    if (!tip.current) return;
    const target = live.activePins.floor ? 2.4 : 0.15;
    tip.current.emissiveIntensity += (target - tip.current.emissiveIntensity) * (1 - Math.pow(0.002, dt));
  });
  return (
    // De pie y recargado hacia la maqueta: puño arriba, contera en el suelo.
    <group position={position} rotation={[0, 0, 0.16]} scale={0.6}>
      <mesh>
        <cylinderGeometry args={[0.42, 0.42, 46, 14]} />
        <meshStandardMaterial color="#f2f4f5" roughness={0.35} metalness={0.15} />
      </mesh>
      <mesh position={[0, 21, 0]}>
        <cylinderGeometry args={[0.62, 0.62, 5.5, 14]} />
        <meshStandardMaterial color="#15181b" roughness={0.8} />
      </mesh>
      <mesh position={[0, 24.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.1, 0.16, 8, 20]} />
        <meshStandardMaterial color="#15181b" roughness={0.8} />
      </mesh>
      <mesh position={[0, -17.5, 0]}>
        <cylinderGeometry args={[0.47, 0.47, 7, 14]} />
        <meshStandardMaterial color="#d23a3a" roughness={0.4} />
      </mesh>
      <mesh position={[0, -23.4, 0]}>
        <sphereGeometry args={[0.85, 16, 12]} />
        <meshStandardMaterial ref={tip} color="#2b2f33" emissive="#ffc861" emissiveIntensity={0.15} roughness={0.6} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Potenciómetros (batería / LiDAR)                                    */
/* ------------------------------------------------------------------ */

function Stand({ position, accent }: { position: Triple; accent: string }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.4, 0]}>
        <cylinderGeometry args={[4.2, 4.6, 0.8, 32]} />
        <meshStandardMaterial color="#16222c" roughness={0.6} metalness={0.5} />
      </mesh>
      <mesh position={[0, 0.82, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[3.7, 4.1, 36]} />
        <meshBasicMaterial color={accent} transparent opacity={0.35} />
      </mesh>
    </group>
  );
}

function Potentiometer({
  position,
  accent,
  source,
}: {
  position: Triple;
  accent: string;
  source: 'battery' | 'lidar';
}) {
  const knob = useRef<THREE.Group>(null);
  const body = useRef<THREE.MeshStandardMaterial>(null);

  useFrame((_, dt) => {
    const pct = source === 'battery' ? live.batteryPct : ((live.lidarCm - 20) / 230) * 100;
    const target = -Math.PI * 0.78 + (Math.min(100, Math.max(0, pct)) / 100) * Math.PI * 1.56;
    if (knob.current) knob.current.rotation.y += (target - knob.current.rotation.y) * (1 - Math.pow(0.001, dt));
    if (body.current) {
      const alarm = source === 'battery' && live.voltage < 3.3;
      const target2 = alarm ? 1.3 + Math.sin(performance.now() / 150) * 0.7 : 0.22;
      body.current.emissiveIntensity += (target2 - body.current.emissiveIntensity) * (1 - Math.pow(0.01, dt));
    }
  });

  return (
    <group position={position}>
      <Stand position={[0, 0, 0]} accent={accent} />
      <mesh position={[0, 2.2, 0]}>
        <cylinderGeometry args={[2.3, 2.5, 2.4, 28]} />
        <meshStandardMaterial color="#1d2b36" roughness={0.55} metalness={0.35} />
      </mesh>
      <mesh position={[0, 3.45, 0]}>
        <cylinderGeometry args={[2.35, 2.35, 0.35, 28]} />
        <meshStandardMaterial ref={body} color="#243642" emissive={accent} emissiveIntensity={0.22} roughness={0.4} metalness={0.4} />
      </mesh>
      <group ref={knob} position={[0, 3.6, 0]}>
        <mesh position={[0, 0.5, 0]}>
          <cylinderGeometry args={[1.55, 1.7, 1.0, 24]} />
          <meshStandardMaterial color="#0c141b" roughness={0.45} metalness={0.6} />
        </mesh>
        <mesh position={[0, 1.05, 0.85]}>
          <boxGeometry args={[0.24, 0.14, 1.0]} />
          <meshBasicMaterial color={accent} />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Actuadores externos                                                 */
/* ------------------------------------------------------------------ */

function LedActuator({ position }: { position: Triple }) {
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  const halo = useRef<THREE.Mesh>(null);
  const lamp = useRef<THREE.PointLight>(null);

  useFrame(({ clock }, dt) => {
    const on = live.hapticOn || live.buzzerOn;
    const k = 1 - Math.pow(0.0015, dt);
    if (mat.current) mat.current.emissiveIntensity += ((on ? 5 : 0.12) - mat.current.emissiveIntensity) * k;
    if (lamp.current) lamp.current.intensity += ((on ? 22 : 0) - lamp.current.intensity) * k;
    if (halo.current) {
      const s = on ? 1.7 + Math.sin(clock.elapsedTime * 14) * 0.12 : 0.9;
      halo.current.scale.setScalar(halo.current.scale.x + (s - halo.current.scale.x) * k);
    }
  });

  return (
    <group position={position}>
      <Stand position={[0, 0, 0]} accent="#ff6b6b" />
      <mesh position={[0, 1.6, 0]}>
        <cylinderGeometry args={[0.9, 0.9, 2.0, 20]} />
        <meshStandardMaterial color="#c8d2da" roughness={0.35} metalness={0.55} />
      </mesh>
      <mesh position={[0, 2.9, 0]}>
        <sphereGeometry args={[1.5, 24, 18, 0, Math.PI * 2, 0, Math.PI / 1.7]} />
        <meshStandardMaterial ref={mat} color="#431414" emissive="#ff4d4d" emissiveIntensity={0.12} roughness={0.2} metalness={0.1} toneMapped={false} />
      </mesh>
      <mesh ref={halo} position={[0, 2.9, 0]}>
        <sphereGeometry args={[2.1, 20, 16]} />
        <meshBasicMaterial color="#ff6b6b" transparent opacity={0.16} />
      </mesh>
      <pointLight ref={lamp} position={[0, 3.4, 0]} color="#ff5a5a" intensity={0} distance={30} />
    </group>
  );
}

function BuzzerActuator({ position }: { position: Triple }) {
  const grp = useRef<THREE.Group>(null);
  const ring = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }, dt) => {
    if (!grp.current) return;
    const s = live.buzzerOn ? 1 + Math.sin(clock.elapsedTime * 52) * 0.025 : 1;
    const k = 1 - Math.pow(0.005, dt);
    grp.current.scale.setScalar(grp.current.scale.x + (s - grp.current.scale.x) * k);
    if (ring.current) {
      const target = live.buzzerOn ? 1.5 : 0.15;
      ring.current.emissiveIntensity += (target - ring.current.emissiveIntensity) * k;
    }
  });

  return (
    <group position={position}>
      <Stand position={[0, 0, 0]} accent="#ffa94d" />
      <group ref={grp}>
        <mesh position={[0, 2.3, 0]}>
          <cylinderGeometry args={[2.6, 2.6, 2.2, 32]} />
          <meshStandardMaterial color="#141d26" roughness={0.5} metalness={0.45} />
        </mesh>
        <mesh position={[0, 3.45, 0]}>
          <cylinderGeometry args={[0.8, 0.8, 0.5, 24]} />
          <meshStandardMaterial ref={ring} color="#20242c" emissive="#ffa94d" emissiveIntensity={0.15} />
        </mesh>
        <mesh position={[0, 3.5, 0]}>
          <sphereGeometry args={[0.55, 16, 12]} />
          <meshBasicMaterial color="#05080b" />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Placa ESP32 con pines activos                                       */
/* ------------------------------------------------------------------ */

type PinMode = 'us' | 'lidar' | 'battery' | 'led' | 'buzzer' | 'floor';

const PADS: { x: number; mode: PinMode; color: string }[] = [
  { x: -7.2, mode: 'us', color: '#4be3d1' },
  { x: -5.4, mode: 'us', color: '#4be3d1' },
  { x: -3.6, mode: 'lidar', color: '#a78bfa' },
  { x: -1.8, mode: 'battery', color: '#f5b34a' },
  { x: 0, mode: 'led', color: '#ff6b6b' },
  { x: 1.8, mode: 'buzzer', color: '#ffa94d' },
  { x: 3.6, mode: 'floor', color: '#ffc861' },
  { x: 5.4, mode: 'floor', color: '#ffc861' },
];

function PinPad({ position, mode, color }: { position: Triple; mode: PinMode; color: string }) {
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame((_, dt) => {
    if (!mat.current) return;
    const on = live.activePins[mode];
    const target = on ? 5 : 0.25;
    mat.current.emissiveIntensity += (target - mat.current.emissiveIntensity) * (1 - Math.pow(0.002, dt));
  });
  return (
    <mesh position={position}>
      <boxGeometry args={[1.35, 0.5, 0.95]} />
      <meshStandardMaterial ref={mat} color={color} emissive={color} emissiveIntensity={0.25} metalness={0.6} roughness={0.3} toneMapped={false} />
    </mesh>
  );
}

function Esp32Board() {
  return (
    <group position={[0, 22.5, -11]} rotation={[0.6, 0, 0]}>
      <mesh>
        <boxGeometry args={[18, 1.8, 9.5]} />
        <meshStandardMaterial color="#15614b" roughness={0.55} metalness={0.25} emissive="#0b3a2d" emissiveIntensity={0.5} />
      </mesh>
      {/* contorno superior: separa la placa del fondo oscuro */}
      <Line
        points={[
          [-9, 0.95, -4.75],
          [9, 0.95, -4.75],
          [9, 0.95, 4.75],
          [-9, 0.95, 4.75],
          [-9, 0.95, -4.75],
        ]}
        color="#4be3d1"
        lineWidth={1.1}
        transparent
        opacity={0.45}
      />
      {/* blindaje RF y antena */}
      <mesh position={[2.4, 1.25, 0]}>
        <boxGeometry args={[7.6, 1.2, 6.4]} />
        <meshStandardMaterial color="#9aa7b0" roughness={0.35} metalness={0.9} />
      </mesh>
      <mesh position={[-6.6, 1.1, 0]}>
        <boxGeometry args={[3.6, 0.9, 4.6]} />
        <meshStandardMaterial color="#20303a" roughness={0.5} metalness={0.6} />
      </mesh>
      <mesh position={[7.6, 1.0, 0]}>
        <boxGeometry args={[2.4, 1.4, 3.2]} />
        <meshStandardMaterial color="#8d99a3" roughness={0.4} metalness={0.85} />
      </mesh>
      {/* USB en el borde frontal */}
      <mesh position={[0, 1.0, 5.15]}>
        <boxGeometry args={[3.2, 1.4, 1.2]} />
        <meshStandardMaterial color="#aeb8c1" roughness={0.3} metalness={0.95} />
      </mesh>
      {/* pines */}
      {PADS.map((pad, i) => (
        <PinPad key={i} position={[pad.x, 1.1, 4.05]} mode={pad.mode} color={pad.color} />
      ))}
      {Array.from({ length: 9 }).map((_, i) => (
        <mesh key={i} position={[-8 + i * 2, 1.05, -4.3]}>
          <boxGeometry args={[0.85, 0.3, 0.65]} />
          <meshStandardMaterial color="#c9a227" metalness={0.9} roughness={0.35} />
        </mesh>
      ))}
      {Array.from({ length: 7 }).map((_, i) => (
        <mesh key={`b${i}`} position={[-7.5 + i * 2.4, 0.2, -4.9]}>
          <boxGeometry args={[1.4, 0.25, 0.5]} />
          <meshStandardMaterial color="#0b1c16" roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Cableado y flujo FreeRTOS                                           */
/* ------------------------------------------------------------------ */

function wire(from: Triple, to: Triple, lift = 6): Triple[] {
  const pts: Triple[] = [];
  for (let i = 0; i <= 18; i += 1) {
    const t = i / 18;
    pts.push([
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t + Math.sin(Math.PI * t) * lift,
      from[2] + (to[2] - from[2]) * t,
    ]);
  }
  return pts;
}

function Wiring() {
  const boardEdge: Triple = [0, 18.2, -10.4];
  return (
    <group>
      <Line points={wire([-20, 4.6, 4], [-3.6, boardEdge[1], boardEdge[2]], 7)} color="#2f4a5c" lineWidth={1.4} transparent opacity={0.9} />
      <Line points={wire([-20, 4.6, -8], [-1.8, boardEdge[1], boardEdge[2]], 7)} color="#2f4a5c" lineWidth={1.4} transparent opacity={0.9} />
      <Line points={wire([20, 3.4, 6], [0.8, boardEdge[1], boardEdge[2]], 7)} color="#3a3140" lineWidth={1.4} transparent opacity={0.9} />
      <Line points={wire([20, 3.4, -6], [2.6, boardEdge[1], boardEdge[2]], 7)} color="#3a3140" lineWidth={1.4} transparent opacity={0.9} />
      <Line points={wire([0, 8.1, 6.6], [-6.2, boardEdge[1], boardEdge[2]], 9)} color="#284a4a" lineWidth={1.4} transparent opacity={0.9} />
      {/* bus I²C del ToF de suelo (SDA 21 · SCL 22) */}
      <Line points={wire([0, 3.3, 6.9], [4.5, boardEdge[1], boardEdge[2]], 11)} color="#4a4228" lineWidth={1.4} transparent opacity={0.9} />
    </group>
  );
}

const FLOW_NODES = [
  { x: -23, label: 'NÚCLEO 0', sub: 'Percepción · 60 ms', color: '#4be3d1' },
  { x: -8, label: 'COLA IPC', sub: 'xQueueCreate(8)', color: '#7fb2d1' },
  { x: 7, label: 'MUTEX', sub: 'xSemaphore', color: '#f5b34a' },
  { x: 22, label: 'NÚCLEO 1', sub: 'Fusión + Edge AI', color: '#a78bfa' },
];

function DataFlow() {
  const packet = useRef<THREE.Mesh>(null);
  const packetMat = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(({ clock }) => {
    const t = (clock.elapsedTime * 0.9) % 1;
    if (packet.current) {
      packet.current.position.x = -23 + t * 45;
      packet.current.position.z = 0.6;
    }
    if (packetMat.current) {
      packetMat.current.color.set(live.level === 'critico' ? '#ff6b6b' : live.level === 'preventivo' ? '#f5b34a' : '#4be3d1');
    }
  });

  return (
    <group position={[0, -8, 0]}>
      {FLOW_NODES.map((node) => (
        <group key={node.label} position={[node.x, 0, 0]}>
          <mesh>
            <boxGeometry args={[12, 3.6, 0.6]} />
            <meshStandardMaterial color="#101c25" roughness={0.7} metalness={0.3} emissive={node.color} emissiveIntensity={0.12} />
          </mesh>
          <mesh position={[0, 0, 0.42]}>
            <boxGeometry args={[11.2, 0.25, 0.05]} />
            <meshBasicMaterial color={node.color} />
          </mesh>
          <Html position={[0, -3.4, 0]} center zIndexRange={[12, 0]} style={{ pointerEvents: 'none' }}>
            <div className="flow-label" style={{ borderColor: `${node.color}55` }}>
              <b style={{ color: node.color }}>{node.label}</b>
              <span>{node.sub}</span>
            </div>
          </Html>
        </group>
      ))}
      {/* flechas */}
      {[-15.5, -0.5, 14.5].map((x) => (
        <mesh key={x} position={[x, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.7, 1.6, 12]} />
          <meshBasicMaterial color="#31505f" />
        </mesh>
      ))}
      <mesh ref={packet} position={[-23, 0, 0.6]}>
        <sphereGeometry args={[0.55, 12, 12]} />
        <meshBasicMaterial ref={packetMat} color="#4be3d1" />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Encuadre adaptable                                                   */
/* ------------------------------------------------------------------ */

const CAMERA_FOV = 38;
const FIT_CENTER_Y = 10;
const FIT_HALF_H = 24;
const FIT_HALF_W = 31;

/**
 * Ajusta la distancia de cámara al alto/ancho real del lienzo para que la
 * maqueta completa (lentes, ESP32, potenciómetros y actuadores) entre en
 * cuadro sin recortes, también en la vista dividida.
 */
function FitCamera() {
  const camera = useThree((state) => state.camera);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);

  useEffect(() => {
    const aspect = width / Math.max(1, height);
    const vTan = Math.tan((CAMERA_FOV * Math.PI) / 360);
    const distance = Math.max(FIT_HALF_H / vTan, FIT_HALF_W / (vTan * aspect));
    camera.position.set(0, FIT_CENTER_Y + distance * 0.18, distance * 0.97);
    camera.lookAt(0, FIT_CENTER_Y, 0);
  }, [camera, width, height]);

  return null;
}

/* ------------------------------------------------------------------ */
/* Escena                                                              */
/* ------------------------------------------------------------------ */

export function HardwareScene() {
  const hotspots = useSimStore((state) => state.hotspots);

  return (
    <Canvas dpr={[1, 1.8]} gl={{ antialias: true }} camera={{ position: [0, 22, 66], fov: CAMERA_FOV, near: 1, far: 400 }}>
      <color attach="background" args={['#060a0f']} />
      <fog attach="fog" args={['#060a0f', 90, 210]} />
      <ambientLight intensity={0.65} />
      <hemisphereLight args={['#8fd8ff', '#0a1118', 0.5]} />
      <directionalLight position={[26, 48, 42]} intensity={1.7} color="#e6f4ff" />
      <directionalLight position={[-34, 26, -22]} intensity={0.8} color="#4be3d1" />
      <pointLight position={[0, 26, 22]} intensity={220} distance={140} decay={2} color="#9fd8ff" />

      <FitCamera />
      <Glasses />
      <Esp32Board />
      <Potentiometer position={[-20, 0, 4]} accent="#f5b34a" source="battery" />
      <Potentiometer position={[-20, 0, -8]} accent="#a78bfa" source="lidar" />
      <LedActuator position={[20, 0, 6]} />
      <BuzzerActuator position={[20, 0, -6]} />
      <Wiring />
      <DataFlow />
      <WhiteCaneModel position={[29, 2, -14]} />

      {hotspots && (
        <group>
          <Hotspot position={[0, 9.4, 8.4]} title="HC-SR04 · Ultrasonido" sub="TRIG 14 · ECHO 15 · 5 V" accent="#4be3d1" />
          <Hotspot position={[0, 28, -10]} title="ESP32 DevKit" sub="Core 0 + Core 1 · cola + mutex" accent="#58d68d" />
          <Hotspot position={[-20, 9.6, 4]} title="Pot 1 · Batería LiPo" sub="GPIO 34 · aviso < 3.30 V" accent="#f5b34a" />
          <Hotspot position={[-20, 9.6, -8]} title="Pot 2 · LiDAR (tobillera)" sub="GPIO 35 · 20–250 cm · a 22 cm del suelo" accent="#a78bfa" />
          <Hotspot position={[0, 0.4, 9.6]} title="VL53L1X · ToF de suelo" sub="I²C SDA 21 · SCL 22 · 45° abajo" accent="#ffc861" />
          <Hotspot position={[27, 17, -14]} title="Bastón blanco" sub="complemento · los lentes no lo sustituyen" accent="#e8eef4" />
          <Hotspot position={[20, 6.2, 6]} title="LED · Actuador háptico" sub="GPIO 26 → GND" accent="#ff6b6b" />
          <Hotspot position={[20, 10.6, -6]} title="Buzzer · Audio / voz" sub="GPIO 13 · 950/1300/1750 Hz" accent="#ffa94d" />
        </group>
      )}

      <Grid
        position={[0, -12, 0]}
        args={[240, 240]}
        cellSize={5}
        cellThickness={0.5}
        cellColor="#12202b"
        sectionSize={25}
        sectionThickness={0.9}
        sectionColor="#1c3444"
        fadeDistance={190}
        fadeStrength={1.4}
        infiniteGrid
      />

      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        minDistance={40}
        maxDistance={420}
        minPolarAngle={0.35}
        maxPolarAngle={Math.PI / 2.05}
        target={[0, FIT_CENTER_Y, 0]}
      />
    </Canvas>
  );
}
