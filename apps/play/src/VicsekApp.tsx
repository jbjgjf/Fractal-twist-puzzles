import { useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { generateVicsek } from '@menger/engine';
import { Segmented, SettingsLabel, SettingsMenu } from '@menger/theme';
import InstancedCubieMeshes from './components/InstancedCubieMeshes';

const emptyMap = new Map();
const noop = () => {};

export default function VicsekApp() {
  const [level, setLevel] = useState(1);
  const cubies = useMemo(() => generateVicsek(level), [level]);
  const grid = 3 ** level;
  return <main className="relative h-dvh w-full bg-slate-950">
    <Canvas camera={{ position: [6, 6, 6], fov: 50, near: 0.1, far: 100 }}>
      <color attach="background" args={['#0f172a']} />
      <ambientLight intensity={0.9} />
      <hemisphereLight args={['#ffffff', '#0f172a', 0.3]} />
      <directionalLight position={[8, 10, 6]} intensity={1.8} />
      <directionalLight position={[-8, -2, -6]} intensity={0.6} />
      <InstancedCubieMeshes key={level} cubies={cubies} size={2.65 / grid} gap={0.24 / grid}
        transparent={false} dimmed={false} highlighted={false} frameById={emptyMap} turnTargetById={emptyMap}
        dragPreview={null} onPointerDown={noop} onPointerMove={noop} onPointerUp={noop} onClick={noop} />
      <OrbitControls makeDefault enableDamping enablePan={false} minDistance={3.2} maxDistance={22} />
    </Canvas>
    <header className="absolute left-5 top-4 z-10 sm:left-7 sm:top-5">
      <h1 className="text-[15px] font-semibold tracking-tight text-slate-100">Vicsek Twist Fractal</h1>
      <a href="/" className="mt-2 block text-xs text-cyan-300">All puzzles</a>
    </header>
    <div className="absolute right-3 top-3 z-10 sm:right-5 sm:top-4"><SettingsMenu>
      <SettingsLabel>Level</SettingsLabel>
      <Segmented options={[1, 2, 3, 4, 5].map(id => ({ id, label: String(id) }))} value={level} onChange={setLevel} />
    </SettingsMenu></div>
    <p className="pointer-events-none absolute bottom-7 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/80 px-4 py-2 text-xs text-slate-200">Drag to rotate · Scroll to zoom</p>
  </main>;
}
