import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { Segmented, SettingsAction, SettingsLabel, SettingsMenu } from '@menger/theme';
import {
  applyVicsekMove,
  axisNames,
  createVicsekPuzzle,
  inverseVicsekMove,
  isVicsekSolved,
  layerKey,
  solvedVicsekState,
  vicsekLevels,
  vicsekMovedPieces,
  vicsekScramble,
  vicsekTargetLabel,
  wrongVicsekFaces,
  type AxisIndex,
  type VicsekAngle,
  type VicsekLevel,
  type VicsekMove,
  type VicsekPuzzle,
  type VicsekState,
} from '@menger/vicsek';
import VicsekScene, { type CameraPreset, type VicsekAnimation } from './VicsekScene';
import { vicsekBindings, vicsekCommandFor, type VicsekCommand } from './vicsekKeyboard';

interface QueuedTurn { move: VicsekMove; duration: number; kind: 'manual' | 'undo' | 'redo' | 'scramble' }
interface Selection { axis: AxisIndex; layer: number; target: number }

const durations = { manual: 230, scramble: 70 };
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const angleLabel: Record<VicsekAngle, string> = { [-90]: '−90°', 180: '180°', 90: '+90°' } as Record<VicsekAngle, string>;

const initialLevel = (): VicsekLevel => {
  const n = Number(new URLSearchParams(window.location.search).get('level'));
  return n === 2 || n === 3 ? n : 1;
};

/** The layer of an axis with the most targets (positive side first): a good first selection. */
const defaultSelection = (puzzle: VicsekPuzzle, axis: AxisIndex = 2): Selection => {
  let best = puzzle.extent;
  for (let layer = puzzle.extent; layer >= 0; layer--) {
    if (puzzle.layerTargets.get(layerKey(axis, layer))!.length > puzzle.layerTargets.get(layerKey(axis, best))!.length) best = layer;
  }
  return { axis, layer: best, target: puzzle.layerTargets.get(layerKey(axis, best))![0]! };
};

export default function VicsekApp() {
  const [level, setLevel] = useState<VicsekLevel>(initialLevel);
  const [loading, setLoading] = useState(false);
  const puzzle = useMemo(() => createVicsekPuzzle(level), [level]);
  const [state, setState] = useState<VicsekState>(() => solvedVicsekState(puzzle));
  const [selection, setSelection] = useState<Selection>(() => defaultSelection(puzzle));
  const [busy, setBusy] = useState(false);
  const [moves, setMoves] = useState(0);
  const [history, setHistory] = useState<VicsekMove[]>([]);
  const [future, setFuture] = useState<VicsekMove[]>([]);
  const [scrambled, setScrambled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [transparent, setTransparent] = useState(false);
  const [guides, setGuides] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [camera, setCamera] = useState<{ preset: CameraPreset; request: number }>({ preset: 'reset', request: 0 });

  const animation = useRef<VicsekAnimation | null>(null);
  const queue = useRef<QueuedTurn[]>([]);
  const running = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastPick = useRef<{ slot: number; axis: AxisIndex } | null>(null);

  const layerList = puzzle.layerTargets.get(layerKey(selection.axis, selection.layer))!;
  const target = puzzle.targets[selection.target]!;

  // ---------- turn queue ----------

  const runQueue = useCallback(() => {
    const turn = queue.current.shift();
    if (!turn) {
      running.current = false;
      animation.current = null;
      setBusy(false);
      return;
    }
    running.current = true;
    setBusy(true);
    const before = stateRef.current;
    const t = puzzle.targets[turn.move.target]!;
    const end = (turn.move.angle * Math.PI) / 180;
    animation.current = { axis: t.axis, pivot: new Vector3(...t.pivot3), pieces: new Set(vicsekMovedPieces(puzzle, before, turn.move.target)), angle: 0 };
    const start = performance.now();
    const duration = turn.move.angle === 180 ? turn.duration * 1.35 : turn.duration;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      if (animation.current) animation.current.angle = end * (1 - Math.pow(1 - k, 3));
      if (k < 1) { requestAnimationFrame(step); return; }
      const after = applyVicsekMove(puzzle, before, turn.move);
      stateRef.current = after;
      animation.current = null;
      setState(after);
      if (turn.kind === 'manual' || turn.kind === 'redo') { setHistory((h) => [...h, turn.move]); setMoves((n) => n + 1); }
      if (turn.kind === 'undo') setMoves((n) => Math.max(0, n - 1));
      runQueue();
    };
    requestAnimationFrame(step);
  }, [puzzle]);

  const enqueue = useCallback((turns: QueuedTurn[]) => {
    queue.current.push(...turns);
    if (!running.current) runQueue();
  }, [runQueue]);

  // ---------- actions ----------

  const turn = (angle: VicsekAngle) => {
    if (loading) return;
    if (!target.angles.includes(angle)) {
      setNotice(`${vicsekTargetLabel(target)} only turns ${target.angles.map((a) => angleLabel[a]).join(' / ')}: a quarter turn would collide.`);
      return;
    }
    if (queue.current.some((q) => q.kind !== 'manual') || queue.current.length >= 3) return;
    setNotice(null);
    setFuture([]);
    enqueue([{ move: { target: selection.target, angle }, duration: durations.manual, kind: 'manual' }]);
  };

  const undo = () => {
    if (busy || loading || history.length === 0) return;
    const last = history[history.length - 1]!;
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [...f, last]);
    enqueue([{ move: inverseVicsekMove(last), duration: durations.manual, kind: 'undo' }]);
  };

  const redo = () => {
    if (busy || loading || future.length === 0) return;
    const next = future[future.length - 1]!;
    setFuture((f) => f.slice(0, -1));
    enqueue([{ move: next, duration: durations.manual, kind: 'redo' }]);
  };

  const scramble = () => {
    if (busy || loading) return;
    setHistory([]);
    setFuture([]);
    setMoves(0);
    setScrambled(true);
    setNotice(null);
    enqueue(vicsekScramble(puzzle).map((move) => ({ move, duration: durations.scramble, kind: 'scramble' })));
  };

  const reset = () => {
    if (busy || loading) return;
    setHistory([]);
    setFuture([]);
    setMoves(0);
    setScrambled(false);
    setNotice(null);
    setState(solvedVicsekState(puzzle));
  };

  const changeLevel = (next: VicsekLevel) => {
    if (busy || loading || next === level) return;
    setLoading(true);
    setNotice(next === 3 ? 'Building the Level 3 rotation catalog…' : null);
    // Let the notice paint before the (Level 3: ~2 s) catalog is built.
    window.setTimeout(() => {
      const nextPuzzle = createVicsekPuzzle(next);
      setLevel(next);
      setState(solvedVicsekState(nextPuzzle));
      setSelection(defaultSelection(nextPuzzle, selection.axis));
      setHistory([]);
      setFuture([]);
      setMoves(0);
      setScrambled(false);
      setNotice(null);
      setLoading(false);
      lastPick.current = null;
      const url = new URL(window.location.href);
      if (next === 1) url.searchParams.delete('level'); else url.searchParams.set('level', String(next));
      window.history.replaceState(null, '', url);
    }, 40);
  };

  // ---------- selection ----------

  const selectAxis = (axis: AxisIndex) => {
    setSelection({ axis, layer: selection.layer, target: puzzle.layerTargets.get(layerKey(axis, selection.layer))![0]! });
    setNotice(null);
  };
  const selectLayer = (layer: number) => {
    const clamped = Math.max(-puzzle.extent, Math.min(puzzle.extent, layer));
    setSelection({ axis: selection.axis, layer: clamped, target: puzzle.layerTargets.get(layerKey(selection.axis, clamped))![0]! });
    setNotice(null);
  };
  const cycleTarget = (direction: 1 | -1) => {
    const i = layerList.indexOf(selection.target);
    setSelection({ ...selection, target: layerList[(i + direction + layerList.length) % layerList.length]! });
    setNotice(null);
  };
  /** −: the largest smaller target inside the current one (else any smaller); +: the smallest larger one containing it (else the whole layer). */
  const resize = (direction: 1 | -1) => {
    const own = new Set(target.slots);
    const n = target.slots.length;
    const candidates = layerList.map((i) => puzzle.targets[i]!).map((t, k) => ({ t, i: layerList[k]! }))
      .filter(({ t }) => (direction < 0 ? t.slots.length < n : t.slots.length > n));
    if (!candidates.length) return;
    const related = candidates.filter(({ t }) => (direction < 0 ? t.slots.every((s) => own.has(s)) : target.slots.every((s) => t.slots.includes(s))));
    const pool = related.length ? related : candidates;
    pool.sort((a, b) => (direction < 0 ? b.t.slots.length - a.t.slots.length : a.t.slots.length - b.t.slots.length));
    setSelection({ ...selection, target: pool[0]!.i });
    setNotice(null);
  };

  /** Tap a cube face: the layer through that cube, perpendicular to the face. Tapping again grows the target. */
  const pick = useCallback((piece: number, axis: AxisIndex) => {
    if (loading) return;
    const slot = stateRef.current.slotOf[piece]!;
    const layer = puzzle.slots[slot]![axis];
    const containing = puzzle.layerTargets.get(layerKey(axis, layer))!
      .filter((i) => puzzle.targets[i]!.slots.includes(slot))
      .sort((a, b) => puzzle.targets[a]!.slots.length - puzzle.targets[b]!.slots.length);
    setSelection((current) => {
      const again = lastPick.current && lastPick.current.slot === slot && lastPick.current.axis === axis;
      const at = containing.indexOf(current.target);
      const next = again && at >= 0 ? containing[(at + 1) % containing.length]! : containing[0]!;
      return { axis, layer, target: next };
    });
    lastPick.current = { slot, axis };
    setNotice(null);
  }, [loading, puzzle]);

  // ---------- keyboard ----------

  const run = (command: VicsekCommand) => {
    switch (command.type) {
      case 'axis': return selectAxis(command.axis);
      case 'layer': return selectLayer(selection.layer + command.direction);
      case 'target': return cycleTarget(command.direction);
      case 'size': return resize(command.direction);
      case 'whole': return setSelection({ ...selection, target: layerList[0]! });
      case 'turn': return turn(command.angle);
      case 'undo': return undo();
      case 'redo': return redo();
      case 'reset': return reset();
      case 'scramble': return scramble();
      case 'transparent': return setTransparent((v) => !v);
      case 'guides': return setGuides((v) => !v);
      case 'help': return setHelpOpen((v) => !v);
      case 'camera': return setCamera((c) => ({ preset: command.preset, request: c.request + 1 }));
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = vicsekCommandFor(event);
      if (!command) return;
      if (event.repeat && command.type !== 'turn' && command.type !== 'target' && command.type !== 'layer') return;
      event.preventDefault();
      runRef.current(command);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ---------- view ----------

  const highlighted = useMemo(() => new Set(vicsekMovedPieces(puzzle, state, selection.target)), [puzzle, state, selection.target]);
  const wrong = useMemo(() => wrongVicsekFaces(puzzle, state), [puzzle, state]);
  const solved = scrambled && !busy && isVicsekSolved(puzzle, state);
  const status = loading ? 'Loading…' : solved ? `Solved! (${moves} moves)` : `Moves ${moves}${wrong ? ` · ${wrong} faces off` : ''}`;
  const position = layerList.indexOf(selection.target) + 1;

  const iconButton = 'flex h-11 min-w-11 items-center justify-center rounded-xl px-3 text-base';

  return (
    <main className="min-h-full bg-slate-950 text-slate-100">
      <section className="relative h-[100dvh] w-full overflow-hidden" aria-labelledby="vicsek-title">
        <VicsekScene
          puzzle={puzzle}
          state={state}
          animation={animation}
          selected={target}
          highlighted={highlighted}
          transparent={transparent}
          guides={guides}
          camera={camera}
          onPick={pick}
        />

        <header className="pointer-events-none absolute left-1/2 top-2 z-10 w-[min(40rem,calc(100vw-8rem))] -translate-x-1/2 text-center sm:top-3">
          <p className="hidden text-[10px] font-semibold uppercase tracking-[0.22em] text-cyan-300/80 sm:block">Vicsek fractal twisty puzzle</p>
          <h1 id="vicsek-title" className="truncate text-sm font-bold tracking-wide text-white drop-shadow-lg sm:text-lg">Vicsek Twist · Level {level}</h1>
          <p className={`mt-1 text-xs font-semibold drop-shadow sm:text-sm ${solved ? 'text-emerald-300' : 'text-slate-300'}`} aria-live="polite">{status}</p>
        </header>

        <div className="pointer-events-auto absolute left-2 top-2 z-20 flex gap-2 sm:left-4 sm:top-4">
          <a href="/" className="rounded-md bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700">All puzzles</a>
          <a href="/menger" className="rounded-md bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-100 transition hover:bg-slate-700">Menger Cube</a>
          <button className="hidden px-3 py-2 text-xs sm:block" aria-expanded={helpOpen} onClick={() => setHelpOpen((v) => !v)}>Keys</button>
        </div>

        <div className="pointer-events-auto absolute right-2 top-2 z-20 sm:right-4 sm:top-4">
          <SettingsMenu>
            <div>
              <SettingsLabel>Level</SettingsLabel>
              <Segmented options={vicsekLevels.map((l) => ({ id: l, label: `L${l}` }))} value={level} onChange={changeLevel} disabled={busy || loading} />
            </div>
            <div>
              <SettingsLabel>View</SettingsLabel>
              <div className="grid gap-1">
                <SettingsAction onClick={() => setTransparent((v) => !v)}>{transparent ? 'Show all cubes' : 'Transparent view'}</SettingsAction>
                <SettingsAction onClick={() => setGuides((v) => !v)}>{guides ? 'Hide square outline' : 'Show square outline'}</SettingsAction>
                <SettingsAction onClick={() => setCamera((c) => ({ preset: 'reset', request: c.request + 1 }))}>Reset camera</SettingsAction>
              </div>
            </div>
            <div>
              <SettingsLabel>Puzzle</SettingsLabel>
              <div className="grid gap-1">
                <SettingsAction onClick={undo} disabled={busy || history.length === 0}>Undo</SettingsAction>
                <SettingsAction onClick={redo} disabled={busy || future.length === 0}>Redo</SettingsAction>
                <SettingsAction onClick={scramble} disabled={busy || loading}>Scramble</SettingsAction>
                <SettingsAction onClick={reset} disabled={busy || loading}>Reset</SettingsAction>
              </div>
            </div>
          </SettingsMenu>
        </div>

        {helpOpen && (
          <div className="pointer-events-auto absolute left-2 top-14 z-20 max-h-[calc(100dvh-16rem)] w-[min(300px,calc(100vw-1rem))] overflow-y-auto rounded-xl bg-slate-900/85 p-3 text-xs text-slate-300 shadow-2xl backdrop-blur-sm sm:left-4">
            <p className="mb-2 font-semibold text-slate-100">Keyboard</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {vicsekBindings.map((b) => (
                <div key={b.label} className="contents">
                  <dt><kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-100">{b.label}</kbd></dt>
                  <dd>{b.description}</dd>
                </div>
              ))}
            </dl>
            <p className="mb-1 mt-3 font-semibold text-slate-100">Rotation system</p>
            <ul className="space-y-1">
              <li>• A layer is one cube thick, perpendicular to X, Y or Z ({3 * 3 ** level} layers at Level {level}).</li>
              <li>• A layer can hold several targets: each has a square outline about its pivot and never collides while turning.</li>
              <li>• Tap a cube face to pick the smallest target through it in that face&apos;s layer; tap again for larger ones.</li>
              <li>• Solved = every visible face shows its direction&apos;s colour. Hidden centre cubes never matter.</li>
            </ul>
          </div>
        )}

        <nav
          aria-label="Turn controls"
          className="pointer-events-auto absolute inset-x-0 bottom-0 z-20 mx-auto w-full max-w-xl space-y-2 rounded-t-2xl bg-slate-900/80 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-md sm:bottom-3 sm:rounded-2xl sm:p-3"
        >
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-3 gap-1" role="group" aria-label="Axis">
              {([0, 1, 2] as AxisIndex[]).map((axis) => (
                <button
                  key={axis}
                  aria-pressed={selection.axis === axis}
                  onClick={() => selectAxis(axis)}
                  className={`h-11 text-sm font-semibold ${selection.axis === axis ? 'border-cyan-400 bg-cyan-900/50 text-cyan-100' : ''}`}
                >
                  {axisNames[axis]}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Layer">
              <button className={iconButton} aria-label="Previous layer" disabled={selection.layer <= -puzzle.extent} onClick={() => selectLayer(selection.layer - 1)}>◀</button>
              <span className="w-14 text-center font-mono text-sm text-slate-100" aria-live="polite">{axisNames[selection.axis]}{signed(selection.layer)}</span>
              <button className={iconButton} aria-label="Next layer" disabled={selection.layer >= puzzle.extent} onClick={() => selectLayer(selection.layer + 1)}>▶</button>
            </div>
          </div>

          <div className="flex items-center gap-1" role="group" aria-label="Target">
            <button className={iconButton} aria-label="Previous target" disabled={layerList.length < 2} onClick={() => cycleTarget(-1)}>◀</button>
            <div className="min-w-0 flex-1 text-center">
              <p className="truncate text-xs font-semibold text-slate-100" aria-live="polite">
                {target.whole ? 'Whole layer' : `${target.slots.length} cube${target.slots.length === 1 ? '' : 's'} · ${target.side}×${target.side} @ (${target.pivot.join(', ')})`}
              </p>
              <p className="text-[11px] text-slate-400">Target {position} / {layerList.length}{target.angles.length === 1 ? ' · 180° only' : ''}</p>
            </div>
            <button className={iconButton} aria-label="Next target" disabled={layerList.length < 2} onClick={() => cycleTarget(1)}>▶</button>
            <button className={iconButton} aria-label="Smaller target" disabled={layerList.length < 2} onClick={() => resize(-1)}>−</button>
            <button className={iconButton} aria-label="Larger target" disabled={target.whole} onClick={() => resize(1)}>+</button>
          </div>

          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Turn">
            {([-90, 180, 90] as VicsekAngle[]).map((angle) => (
              <button
                key={angle}
                className="h-12 text-base font-semibold"
                disabled={loading || !target.angles.includes(angle)}
                aria-label={`Turn ${angleLabel[angle]}`}
                onClick={() => turn(angle)}
              >
                {angle === -90 ? '↻ ' : angle === 90 ? '↺ ' : ''}{angleLabel[angle]}
              </button>
            ))}
          </div>

          {notice && <p className="px-1 text-center text-xs text-amber-200" role="status">{notice}</p>}
        </nav>
      </section>
    </main>
  );
}
