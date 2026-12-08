import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { useTheme } from '@menger/theme';
import { BoxGeometry, EdgesGeometry, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { perpIndices, vicsekRotations, type AxisIndex, type VicsekPuzzle, type VicsekState, type VicsekTarget } from '@menger/vicsek';

/** The turn in flight: which pieces move, about which axis and pivot, and how far they have turned (radians). */
export interface VicsekAnimation {
  axis: AxisIndex;
  pivot: Vector3;
  pieces: Set<number>;
  angle: number;
}

export type CameraPreset = 'reset' | 'front' | 'up' | 'right';

interface Props {
  puzzle: VicsekPuzzle;
  state: VicsekState;
  animation: MutableRefObject<VicsekAnimation | null>;
  selected: VicsekTarget | null;
  highlighted: Set<number>;
  transparent: boolean;
  guides: boolean;
  camera: { preset: CameraPreset; request: number };
  /** A cube face was tapped: the piece and the axis of the face's world normal. */
  onPick: (piece: number, axis: AxisIndex) => void;
}

/** Face colours in BoxGeometry order: +X, −X, +Y, −Y, +Z, −Z. */
export const vicsekFaceColors = ['#d63a3a', '#f08a24', '#f4d23c', '#f2f2ee', '#2fa65a', '#2f6fd6'];

/** The puzzle spans 3^level cells; this scales it to a constant on-screen size. */
const worldSize = 5;

const rotationQuaternions = vicsekRotations.map((m) =>
  new Quaternion().setFromRotationMatrix(new Matrix4().set(m[0]!, m[1]!, m[2]!, 0, m[3]!, m[4]!, m[5]!, 0, m[6]!, m[7]!, m[8]!, 0, 0, 0, 0, 1)));
const axisVectors = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const box = new BoxGeometry(0.93, 0.93, 0.93);
const boxEdges = new EdgesGeometry(new BoxGeometry(0.95, 0.95, 0.95));
const noRaycast = () => undefined;

const materialSet = (highlight: boolean, faded: boolean) => vicsekFaceColors.map((color) => new MeshStandardMaterial({
  color,
  roughness: 0.55,
  metalness: 0,
  // A faint lift only: a strong tint would read as a different face colour.
  emissive: highlight ? '#ffffff' : '#000000',
  emissiveIntensity: highlight ? 0.07 : 0,
  transparent: faded,
  opacity: faded ? 0.12 : 1,
  depthWrite: !faded,
}));
const materials = {
  normal: materialSet(false, false),
  highlight: materialSet(true, false),
  faded: materialSet(false, true),
};

function Piece({ puzzle, index, slot, rot, highlighted, faded, accent, animation, onPick }: {
  puzzle: VicsekPuzzle;
  index: number;
  slot: number;
  rot: number;
  highlighted: boolean;
  faded: boolean;
  accent: string;
  animation: MutableRefObject<VicsekAnimation | null>;
  onPick: (piece: number, axis: AxisIndex) => void;
}) {
  const meshRef = useRef<Mesh>(null);
  const spin = useMemo(() => new Quaternion(), []);
  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const p = puzzle.slots[slot]!;
    mesh.position.set(p[0], p[1], p[2]);
    mesh.quaternion.copy(rotationQuaternions[rot]!);
    const turn = animation.current;
    if (turn && turn.pieces.has(index)) {
      spin.setFromAxisAngle(axisVectors[turn.axis]!, turn.angle);
      mesh.quaternion.premultiply(spin);
      mesh.position.sub(turn.pivot).applyQuaternion(spin).add(turn.pivot);
    }
  });
  const onClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (event.delta > 6 || !event.face || !meshRef.current) return;
    const n = event.face.normal.clone().applyQuaternion(meshRef.current.quaternion);
    const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    onPick(index, a.indexOf(Math.max(...a)) as AxisIndex);
  };
  return (
    <mesh
      ref={meshRef}
      geometry={box}
      material={faded ? materials.faded : highlighted ? materials.highlight : materials.normal}
      raycast={faded ? noRaycast : Mesh.prototype.raycast}
      onClick={onClick}
      castShadow={!faded}
    >
      {highlighted && (
        <lineSegments geometry={boxEdges} renderOrder={5}>
          <lineBasicMaterial color={accent} />
        </lineSegments>
      )}
    </mesh>
  );
}

/** The selected target's square outline, drawn on both faces of its layer. */
function SquareGuide({ target, color }: { target: VicsekTarget; color: string }) {
  const loops = useMemo(() => {
    const [iu, iv] = perpIndices[target.axis];
    const h = target.side / 2 + 0.04;
    return [-0.52, 0.52].map((offset) => [[-h, -h], [h, -h], [h, h], [-h, h], [-h, -h]].map(([du, dv]) => {
      const p: [number, number, number] = [0, 0, 0];
      p[target.axis] = target.layer + offset;
      p[iu] = target.pivot[0] + du!;
      p[iv] = target.pivot[1] + dv!;
      return p;
    }));
  }, [target]);
  return (
    <group>
      {loops.map((points, i) => <Line key={i} points={points} color={color} lineWidth={2.5} depthTest={false} renderOrder={20} />)}
    </group>
  );
}

const presets: Record<CameraPreset, { position: [number, number, number]; up: [number, number, number] }> = {
  reset: { position: [6.2, 5.2, 7.4], up: [0, 1, 0] },
  front: { position: [0, 0, 10.5], up: [0, 1, 0] },
  up: { position: [0, 10.5, 0], up: [0, 0, -1] },
  right: { position: [10.5, 0, 0], up: [0, 1, 0] },
};

function CameraRig({ preset, request }: { preset: CameraPreset; request: number }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    const { position, up } = presets[preset];
    camera.position.set(...position);
    camera.up.set(...up);
    camera.lookAt(0, 0, 0);
    const orbit = controls as unknown as { target?: Vector3; update?: () => void } | null;
    orbit?.target?.set(0, 0, 0);
    orbit?.update?.();
  }, [camera, controls, preset, request]);
  return null;
}

export default function VicsekScene({ puzzle, state, animation, selected, highlighted, transparent, guides, camera, onPick }: Props) {
  const theme = useTheme();
  const scale = worldSize / 3 ** puzzle.level;
  return (
    <Canvas className="touch-none" shadows camera={{ position: presets.reset.position, fov: 45, near: 0.1, far: 100 }}>
      <color attach="background" args={[theme.background]} />
      <ambientLight intensity={0.85} />
      <hemisphereLight args={['#ffffff', theme.background, 0.35]} />
      <directionalLight castShadow position={[8, 11, 6]} intensity={1.6} shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
      <directionalLight position={[-7, -3, -6]} intensity={0.55} />

      <group scale={scale}>
        {state.slotOf.map((slot, index) => (
          <Piece
            key={`${puzzle.level}-${index}`}
            puzzle={puzzle}
            index={index}
            slot={slot}
            rot={state.rot[index]!}
            highlighted={highlighted.has(index)}
            faded={transparent && highlighted.size > 0 && !highlighted.has(index)}
            accent={theme.accentHex}
            animation={animation}
            onPick={onPick}
          />
        ))}
        {guides && selected && <SquareGuide target={selected} color={theme.accentHex} />}
      </group>

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -3.6, 0]} receiveShadow>
        <planeGeometry args={[30, 30]} />
        <shadowMaterial opacity={theme.resolved === 'dark' ? 0.2 : 0.12} />
      </mesh>

      <OrbitControls makeDefault enableDamping dampingFactor={0.06} enablePan={false} rotateSpeed={0.8} zoomSpeed={0.8} minDistance={3.5} maxDistance={24} />
      <CameraRig preset={camera.preset} request={camera.request} />
    </Canvas>
  );
}
