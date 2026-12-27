import { op } from './api';
import { getState, setState, toast } from './store';
import type { AlignTo } from './layout';
import type { Anchor, PalcoNode, TerminalData } from './types';

/** What a new card should be tied to as soon as it exists (a rope dropped on empty canvas). */
export interface Tether { nodeId: string; anchor: Anchor }

export interface CanvasApi {
  add(type: PalcoNode['type'], extra?: Record<string, unknown>, at?: { x: number; y: number }, tether?: Tether): Promise<PalcoNode | undefined>;
  tidy(): void;
  align(to: AlignTo): void;
  /** Fills the view with one card; again, or Esc, goes back to where you were. */
  expand(id: string): void;
  fit(): void;
  zoom(by: number): void;
}

/** The mounted canvas. Toolbar, palette and shortcuts all act through it. */
export const canvas: { current?: CanvasApi } = {};

export const err = (e: unknown) => toast((e as Error).message);
export const nameOf = (n: PalcoNode) => (n.data as { name?: string }).name ?? '';
export const focusCard = (id: string) => setState({ focusNode: { id, at: Date.now() } });

export async function undo(wsId: string, redo = false) {
  try {
    const r = await op<{ label: string }>(redo ? 'history.redo' : 'history.undo', { wsId });
    toast(r.label, redo ? 'Refeito' : 'Desfeito');
  } catch (e) { err(e); }
}

export const undoToast = (wsId: string, text: string) => toast(text, 'Palco', { label: 'Desfazer', run: () => void undo(wsId) });

/** A terminal running an agent loses its conversation when removed, so only those ask first. */
export const needsConfirm = (n: PalcoNode) => n.type === 'terminal'
  && ((n.data as TerminalData).agentType !== 'shell' || getState().statuses[n.id] === 'busy')
  && getState().statuses[n.id] !== 'exited';

export async function linkSelected(wsId: string) {
  const ids = getState().selection;
  if (ids.length < 2) return toast('Selecione dois ou mais cartões (Shift+clique).', 'Corda');
  // the first card is the hub: one gesture ties it to all the others
  let tied = 0;
  for (const b of ids.slice(1)) await op('edge.add', { wsId, a: ids[0], b }).then(() => { tied++; }, err);
  if (tied > 1) toast(`${tied} cordas criadas.`, 'Corda');
}

/** Cycles through whoever is stopped waiting for an answer from the human. */
let lastAttention = '';
export function nextAttention() {
  const s = getState();
  const waiting = s.workspaces.flatMap((w) => w.nodes.filter((n) => s.statuses[n.id] === 'attention').map((n) => ({ w, n })));
  if (!waiting.length) return toast('Ninguém está esperando você.');
  const next = waiting[(waiting.findIndex((x) => x.n.id === lastAttention) + 1) % waiting.length];
  lastAttention = next.n.id;
  setState({ currentWs: next.w.id });
  focusCard(next.n.id);
}
