import type { VicsekAngle } from '@menger/vicsek';

/** What a key does on the Vicsek page. The grammar mirrors the Menger cube's (see docs/architecture/interaction-architecture.md). */
export type VicsekCommand =
  | { type: 'axis'; axis: 0 | 1 | 2 }
  | { type: 'layer'; direction: 1 | -1 }
  | { type: 'target'; direction: 1 | -1 }
  | { type: 'size'; direction: 1 | -1 }
  | { type: 'whole' }
  | { type: 'turn'; angle: VicsekAngle }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }
  | { type: 'scramble' }
  | { type: 'transparent' }
  | { type: 'guides' }
  | { type: 'help' }
  | { type: 'camera'; preset: 'reset' | 'front' | 'up' | 'right' };

export interface VicsekBinding { codes: string[]; label: string; description: string; command: VicsekCommand }

export const vicsekBindings: VicsekBinding[] = [
  { codes: ['KeyX'], label: 'X', description: 'Layers ⟂ X', command: { type: 'axis', axis: 0 } },
  { codes: ['KeyY'], label: 'Y', description: 'Layers ⟂ Y', command: { type: 'axis', axis: 1 } },
  { codes: ['KeyZ'], label: 'Z', description: 'Layers ⟂ Z', command: { type: 'axis', axis: 2 } },
  { codes: ['BracketLeft'], label: '[', description: 'Previous layer', command: { type: 'layer', direction: -1 } },
  { codes: ['BracketRight'], label: ']', description: 'Next layer', command: { type: 'layer', direction: 1 } },
  { codes: ['KeyQ'], label: 'Q', description: 'Previous target in the layer', command: { type: 'target', direction: -1 } },
  { codes: ['KeyE'], label: 'E', description: 'Next target in the layer', command: { type: 'target', direction: 1 } },
  { codes: ['Minus'], label: '−', description: 'Smaller target', command: { type: 'size', direction: -1 } },
  { codes: ['Equal'], label: '=', description: 'Larger target', command: { type: 'size', direction: 1 } },
  { codes: ['Digit0'], label: '0', description: 'Whole layer', command: { type: 'whole' } },
  { codes: ['KeyA', 'KeyJ'], label: 'A / J', description: 'Turn −90°', command: { type: 'turn', angle: -90 } },
  { codes: ['KeyS', 'KeyK'], label: 'S / K', description: 'Turn 180°', command: { type: 'turn', angle: 180 } },
  { codes: ['KeyD', 'KeyL'], label: 'D / L', description: 'Turn +90°', command: { type: 'turn', angle: 90 } },
  { codes: ['KeyU'], label: 'U', description: 'Undo', command: { type: 'undo' } },
  { codes: ['KeyR'], label: 'R', description: 'Redo', command: { type: 'redo' } },
  { codes: ['Backspace'], label: 'Backspace', description: 'Reset puzzle', command: { type: 'reset' } },
  { codes: ['KeyG'], label: 'G', description: 'Scramble', command: { type: 'scramble' } },
  { codes: ['KeyT'], label: 'T', description: 'Transparent view', command: { type: 'transparent' } },
  { codes: ['KeyF'], label: 'F', description: 'Square outline guide', command: { type: 'guides' } },
  { codes: ['KeyH', 'Slash'], label: 'H / ?', description: 'Show or hide this guide', command: { type: 'help' } },
  { codes: ['KeyC'], label: 'C', description: 'Reset camera', command: { type: 'camera', preset: 'reset' } },
  { codes: ['KeyV'], label: 'V', description: 'Front camera', command: { type: 'camera', preset: 'front' } },
  { codes: ['KeyB'], label: 'B', description: 'Up camera', command: { type: 'camera', preset: 'up' } },
  { codes: ['KeyN'], label: 'N', description: 'Right camera', command: { type: 'camera', preset: 'right' } },
];

const byCode = new Map(vicsekBindings.flatMap((b) => b.codes.map((code) => [code, b.command] as const)));

export const vicsekCommandFor = (event: KeyboardEvent): VicsekCommand | null => {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return null;
  return byCode.get(event.code) ?? null;
};
