import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { LIDAR_MOUNT_CM, US_MOUNT_CM, clamp } from '../../engine/fusion';
import { live, queueVision } from '../../engine/live';
import type { ScenarioId, VisionLabel } from '../../engine/types';
import { BASE_OBJECTS, HALL, SCENARIOS, type WorldObject } from '../../engine/world';
import { useSimStore } from '../../store/useSimStore';

interface SensorTag {
  sensor: 'us' | 'lidar' | 'both';
  vision?: VisionLabel;
  label?: string;
}

function tagFor(def: WorldObject): { mv: SensorTag } {
  return { mv: { sensor: def.sensor, vision: def.vision, label: def.label } };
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

function ObjectMesh({ def }: { def: WorldObject }) {
  const [w, h, d] = def.size;
  const color = def.color ?? '#5c6a75';

  return (
    <group position={[def.position[0], 0, def.position[1]]} userData={tagFor(def)}>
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
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Lentes del jugador + cono y rayos de detección                      */
/* ------------------------------------------------------------------ */

function PlayerRig({ playerRef }: { playerRef: React.RefObject<THREE.Group> }) {
  const ledMat = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }, dt) => {
    const on = live.hapticOn || live.buzzerOn;
    if (ledMat.current) {
      ledMat.current.emissiveIntensity += ((on ? 5 : 0.15) - ledMat.current.emissiveIntensity) * (1 - Math.pow(0.002, dt));
    }
    if (playerRef.current) {
      const bob = Math.sin(clock.elapsedTime * 2.2) * 0.6;
      playerRef.current.position.y = bob;
    }
  });

  return (
    <group ref={playerRef}>
      <group position={[0, US_MOUNT_CM, 0]}>
        {[-6.4, 6.4].map((x) => (
          <mesh key={x} position={[x, 0, 0]}>
            <boxGeometry args={[5.6, 4.0, 0.6]} />
            <meshStandardMaterial color="#22313d" roughness={0.4} metalness={0.7} transparent opacity={0.92} />
          </mesh>
        ))}
        <mesh position={[0, 1.2, 0]}>
          <boxGeometry args={[3.0, 0.6, 0.6]} />
          <meshStandardMaterial color="#2f4353" metalness={0.8} roughness={0.3} />
        </mesh>
        <mesh position={[0, 2.6, 0.6]}>
          <boxGeometry args={[5.0, 1.4, 0.6]} />
          <meshStandardMaterial color="#0f3b32" roughness={0.5} metalness={0.3} />
        </mesh>
        <mesh position={[5.6, 2.0, -1.6]}>
          <sphereGeometry args={[0.9, 14, 12]} />
          <meshStandardMaterial ref={ledMat} color="#3a1010" emissive="#ff4d4d" emissiveIntensity={0.15} toneMapped={false} />
        </mesh>
      </group>
      <mesh position={[0, LIDAR_MOUNT_CM, 1.0]}>
        <boxGeometry args={[3.2, 2.2, 1.6]} />
        <meshStandardMaterial color="#2a2440" emissive="#a78bfa" emissiveIntensity={0.35} roughness={0.5} metalness={0.4} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Escena del entorno                                                  */
/* ------------------------------------------------------------------ */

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
    attr.setXYZ(i * 2 + 1, origin.x + dirs[i].x * d, origin.y, origin.z + dirs[i].z * d);
  }
  attr.needsUpdate = true;
}

function WorldContent({ scenario, showRays }: { scenario: ScenarioId; showRays: boolean }) {
  const hallRef = useRef<THREE.Group>(null);
  const playerRef = useRef<THREE.Group>(null);
  const coneRef = useRef<THREE.Mesh>(null);
  const coneMat = useRef<THREE.MeshBasicMaterial>(null);
  const rimRef = useRef<THREE.Mesh>(null);
  const rimMat = useRef<THREE.MeshBasicMaterial>(null);
  const hitRef = useRef<THREE.Mesh>(null);
  const usLines = useRef<THREE.LineSegments>(null);
  const lidarLines = useRef<THREE.LineSegments>(null);

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const coneGeometry = useMemo(() => {
    const geo = new THREE.ConeGeometry(1, 1, 40, 1, true);
    geo.translate(0, -0.5, 0);
    geo.rotateX(Math.PI / 2);
    return geo;
  }, []);
  const usGeometry = useMemo(() => makeLineGeometry(3), []);
  const lidarGeometry = useMemo(() => makeLineGeometry(3), []);

  const keys = useRef<Set<string>>(new Set());
  const heading = useRef(0);
  const follow = useRef(new THREE.Vector3(0, 205, 230));
  const pinchRef = useRef(0);
  const visionCooldown = useRef<Map<string, number>>(new Map());

  const objects = useMemo(() => [...BASE_OBJECTS, ...SCENARIOS[scenario].objects], [scenario]);

  /* Limpieza explícita de recursos creados a mano. */
  useEffect(
    () => () => {
      coneGeometry.dispose();
      usGeometry.dispose();
      lidarGeometry.dispose();
    },
    [coneGeometry, usGeometry, lidarGeometry],
  );

  /* Posición inicial al cambiar de escenario. */
  useEffect(() => {
    const [x, z] = SCENARIOS[scenario].player;
    heading.current = 0;
    if (playerRef.current) {
      playerRef.current.position.set(x, 0, z);
      playerRef.current.rotation.y = 0;
    }
    live.player.x = x;
    live.player.z = z;
    live.player.heading = 0;
    visionCooldown.current.clear();
  }, [scenario]);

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
    const forwardInput = (pressed.has('w') || pressed.has('arrowup') ? 1 : 0) - (pressed.has('s') || pressed.has('arrowdown') ? 1 : 0);
    const strafeInput = (pressed.has('d') ? 1 : 0) - (pressed.has('a') ? 1 : 0);
    const turnInput = (pressed.has('arrowleft') ? 1 : 0) - (pressed.has('arrowright') ? 1 : 0);

    heading.current += turnInput * dt * 1.9;
    const h = heading.current;
    const fx = -Math.sin(h);
    const fz = -Math.cos(h);
    const rx = Math.cos(h);
    const rz = -Math.sin(h);

    const speed = pressed.has('shift') ? 340 : 195;
    const nextX = player.position.x + (fx * forwardInput + rx * strafeInput) * speed * dt;
    const nextZ = player.position.z + (fz * forwardInput + rz * strafeInput) * speed * dt;

    const blocked = (x: number, z: number) =>
      objects.some((obj) => Math.abs(x - obj.position[0]) < obj.size[0] / 2 + 14 && Math.abs(z - obj.position[1]) < obj.size[2] / 2 + 14);

    if (!blocked(nextX, player.position.z)) player.position.x = clamp(nextX, -132, 132);
    if (!blocked(player.position.x, nextZ)) player.position.z = clamp(nextZ, -2520, 240);
    player.rotation.y = h;

    live.player.x = player.position.x;
    live.player.z = player.position.z;
    live.player.heading = h;

    /* ---- cámara al hombro: el desplazamiento lateral rompe la vista axial del cono ---- */
    const narrow = Math.max(0, 1 - state.size.width / Math.max(1, state.size.height));
    const back = 230 + narrow * 195;
    const height = 205 + narrow * 76;
    const side = 70;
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
    const usAngles = [-0.11, 0, 0.11];
    const lidarAngles = [-0.12, 0, 0.12];

    const usDirs: THREE.Vector3[] = [];
    const usDists: number[] = [];
    let usMin = 400;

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
      if (distance < usMin) usMin = distance;
    }

    const lidarDirs: THREE.Vector3[] = [];
    const lidarDists: number[] = [];
    let lidarMin = 250;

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
      if (distance < lidarMin) lidarMin = distance;
    }

    live.worldUsCm = usMin;
    live.worldLidarCm = lidarMin;
    live.worldUpdatedAt = performance.now();

    /* ---- Edge AI automático: objetos etiquetados a menos de 3.5 m ---- */
    if (useSimStore.getState().autoVision) {
      const now = performance.now();
      raycaster.set(new THREE.Vector3(player.position.x, 100, player.position.z), new THREE.Vector3(fx, 0, fz));
      raycaster.far = 350;
      for (const hit of raycaster.intersectObject(hall, true)) {
        const tag = tagOf(hit.object);
        if (!tag?.vision) continue;
        const key = tag.label ?? tag.vision;
        const last = visionCooldown.current.get(key) ?? 0;
        if (now - last > 5200) {
          visionCooldown.current.set(key, now);
          queueVision(tag.vision);
        }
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
    if (lidarLines.current) {
      lidarLines.current.visible = showRays;
      writeRays(lidarGeometry, originLidar, lidarDirs, lidarDists);
      (lidarLines.current.material as THREE.LineBasicMaterial).color.set('#c4b0ff');
    }

    if (hitRef.current) {
      const markerDistance = live.level === 'idle' ? usMin : live.distanceCm;
      const show = live.level !== 'idle' && markerDistance < 320;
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
          <meshStandardMaterial color="#0b1219" roughness={0.95} metalness={0.05} />
        </mesh>

        {/* muros */}
        {[-160, 160].map((x) => (
          <mesh key={x} position={[x, HALL.wallHeight / 2, -1200]} userData={{ mv: { sensor: 'both', label: 'Muro' } }}>
            <boxGeometry args={[20, HALL.wallHeight, 3000]} />
            <meshStandardMaterial color="#16232e" roughness={0.9} metalness={0.08} />
          </mesh>
        ))}
        <mesh position={[0, HALL.wallHeight / 2, -2700]} userData={{ mv: { sensor: 'both', label: 'Muro frontal' } }}>
          <boxGeometry args={[340, HALL.wallHeight, 20]} />
          <meshStandardMaterial color="#14202a" roughness={0.9} />
        </mesh>

        {/* luminarias */}
        {Array.from({ length: 8 }).map((_, i) => (
          <group key={i} position={[0, 292, 120 - i * 340]}>
            <mesh>
              <boxGeometry args={[110, 4, 22]} />
              <meshStandardMaterial color="#dff3ff" emissive="#bfe8ff" emissiveIntensity={2.4} toneMapped={false} />
            </mesh>
            <pointLight position={[0, -8, 0]} intensity={95} distance={420} decay={2} color="#cfe9ff" />
          </group>
        ))}

        {objects.map((def) => (
          <ObjectMesh key={def.id} def={def} />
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

      <mesh ref={hitRef} position={[0, US_MOUNT_CM, -100]} renderOrder={4}>
        <ringGeometry args={[16, 24, 32]} />
        <meshBasicMaterial color="#ff6b6b" transparent opacity={0.85} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </>
  );
}

export function WorldScene() {
  const scenario = useSimStore((state) => state.scenario);
  const showRays = useSimStore((state) => state.showRays);

  return (
    <Canvas dpr={[1, 1.7]} gl={{ antialias: true }} camera={{ position: [0, 158, 220], fov: 55, near: 1, far: 7000 }}>
      <color attach="background" args={['#070b11']} />
      <fog attach="fog" args={['#070b11', 700, 2700]} />
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#8fd0ff', '#0a1018', 0.55]} />
      <directionalLight position={[180, 340, 180]} intensity={1.15} color="#d6ecff" />
      <directionalLight position={[-200, 180, -400]} intensity={0.35} color="#4be3d1" />
      <WorldContent scenario={scenario} showRays={showRays} />
    </Canvas>
  );
}
