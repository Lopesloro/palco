import { EventEmitter } from 'node:events';
import { PalcoError, type Core } from './core.js';
import type { BandData, Edge, PalcoNode, Workspace } from './types.js';

const MAX_STEPS = 50;
const MERGE_MS = 800;

/** Field names of a card's data are written "data.name"; everything else is a field of the entity itself. */
type Fields = Record<string, { from?: unknown; to?: unknown }>;

type Change = { kind: 'node' | 'edge'; wsId: string; id: string } & (
  | { did: 'added' }
  | { did: 'removed'; entity: PalcoNode | Edge; index: number; note?: string }
  | { did: 'changed'; fields: Fields }
);

interface Step {
  label: string;
  changes: Change[];
}

interface Stacks {
  undo: Step[];
  redo: Step[];
  /** The last step, while a quick follow-up on the same fields may still join it. */
  merge?: { key: string; at: number };
  /** Counts last announced, to stay quiet when nothing changed. */
  sent: string;
}

type Snapshot = Map<string, { kind: 'node' | 'edge'; wsId: string; index: number; json: string }>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function flatten(entity: Record<string, unknown>) {
  const { id: _id, data, ...own } = entity;
  void _id;
  const out: Record<string, unknown> = { ...own };
  for (const [k, v] of Object.entries((data ?? {}) as object)) out[`data.${k}`] = v;
  return out;
}

/**
 * Undo and redo for what the human does on the canvas. A step is the difference one op made, field by
 * field, so undoing it leaves alone whatever agents changed elsewhere in the meantime.
 */
export class History extends EventEmitter {
  private stacks = new Map<string, Stacks>();

  constructor(private core: Core) {
    super();
    core.store.on('workspace-deleted', (id: string) => this.stacks.delete(id));
  }

  counts(wsId: string) {
    const st = this.stacks.get(wsId);
    return { undo: st?.undo.length ?? 0, redo: st?.redo.length ?? 0 };
  }

  all() {
    return Object.fromEntries([...this.core.store.workspaces.keys()].map((id) => [id, this.counts(id)]));
  }

  /** Runs one synchronous op and remembers what it changed. `removing` are the cards it may delete. */
  record<T>(wsId: string, label: string, fn: () => T, opts: { removing?: string[]; merge?: boolean } = {}): T {
    const { result, changes } = this.track(fn, opts.removing);
    if (!changes.length) return result;
    const st = this.of(wsId);
    st.redo = [];
    const [only] = changes;
    const key = opts.merge && changes.length === 1 && only.did === 'changed' ? `${only.id} ${Object.keys(only.fields).sort()}` : '';
    const last = st.undo.at(-1);
    if (key && last && st.merge?.key === key && Date.now() - st.merge.at < MERGE_MS) {
      const into = last.changes[0] as Extract<Change, { did: 'changed' }>;
      for (const [k, f] of Object.entries((only as typeof into).fields)) into.fields[k].to = f.to;
    } else {
      st.undo.push({ label, changes });
      if (st.undo.length > MAX_STEPS) st.undo.shift();
    }
    st.merge = key ? { key, at: Date.now() } : undefined;
    this.announce(wsId, st);
    return result;
  }

  undo(wsId: string) {
    const st = this.of(wsId);
    return this.travel(wsId, st, st.undo, st.redo, 'Nada para desfazer.');
  }

  redo(wsId: string) {
    const st = this.of(wsId);
    return this.travel(wsId, st, st.redo, st.undo, 'Nada para refazer.');
  }

  private of(wsId: string) {
    this.core.ws(wsId);
    let st = this.stacks.get(wsId);
    if (!st) this.stacks.set(wsId, st = { undo: [], redo: [], sent: '0 0' });
    return st;
  }

  private announce(wsId: string, st: Stacks) {
    const sent = `${st.undo.length} ${st.redo.length}`;
    if (sent === st.sent) return;
    st.sent = sent;
    this.emit('change', wsId, st.undo.length, st.redo.length);
  }

  /**
   * Reverts the newest step of one stack. What the revert really changed becomes the step on the other
   * stack, so ropes or text added after the original action come back too. Steps with nothing left to
   * revert (their cards are gone) are dropped on the way.
   */
  private travel(wsId: string, st: Stacks, from: Step[], to: Step[], empty: string) {
    st.merge = undefined;
    for (let step = from.pop(); step; step = from.pop()) {
      const { changes } = this.track(() => this.revert(step.changes), step.changes.filter((c) => c.did === 'added').map((c) => c.id));
      if (!changes.length) continue;
      to.push({ label: step.label, changes });
      this.announce(wsId, st);
      const revived = changes.some((c) => c.did === 'added' && this.core.nodeById(c.id)?.type === 'terminal');
      const label = revived ? `${step.label} (o terminal voltou com um processo novo; o antigo já terminou)` : step.label;
      return { label, ...this.counts(wsId) };
    }
    this.announce(wsId, st);
    throw new PalcoError(empty);
  }

  // ------------------------------------------------------------------ diff
  private snapshot(): Snapshot {
    const out: Snapshot = new Map();
    for (const ws of this.core.store.workspaces.values()) {
      ws.nodes.forEach((n, index) => out.set(n.id, { kind: 'node', wsId: ws.id, index, json: JSON.stringify(n) }));
      ws.edges.forEach((e, index) => out.set(e.id, { kind: 'edge', wsId: ws.id, index, json: JSON.stringify(e) }));
    }
    return out;
  }

  private track<T>(fn: () => T, removing: string[] = []): { result: T; changes: Change[] } {
    const notes = new Map<string, string>();
    for (const id of removing) {
      const hit = this.core.store.findWorkspaceOfNode(id);
      if (hit?.node.type === 'note') notes.set(id, this.core.store.readNote(hit.ws.id, id));
    }
    const before = this.snapshot();
    const result = fn();
    const after = this.snapshot();
    const changes: Change[] = [];
    for (const [id, b] of before) {
      const a = after.get(id);
      const base = { kind: b.kind, wsId: b.wsId, id };
      if (!a) changes.push({ ...base, did: 'removed', entity: JSON.parse(b.json), index: b.index, note: notes.get(id) });
      else if (a.json !== b.json) {
        const [was, is] = [flatten(JSON.parse(b.json)), flatten(JSON.parse(a.json))];
        const fields: Fields = {};
        for (const k of new Set([...Object.keys(was), ...Object.keys(is)])) if (!same(was[k], is[k])) fields[k] = { from: was[k], to: is[k] };
        if (Object.keys(fields).length) changes.push({ ...base, did: 'changed', fields });
      }
    }
    for (const [id, a] of after) if (!before.has(id)) changes.push({ kind: a.kind, wsId: a.wsId, id, did: 'added' });
    return { result, changes };
  }

  // ---------------------------------------------------------------- revert
  private revert(changes: Change[]) {
    const { store } = this.core;
    const touched = new Set<Workspace>();
    const each = <D extends Change['did']>(kind: Change['kind'], did: D, fn: (ws: Workspace, c: Extract<Change, { did: D }>) => void) => {
      for (const c of changes) {
        const ws = store.workspaces.get(c.wsId);
        if (!ws || c.kind !== kind || c.did !== did) continue;
        fn(ws, c as Extract<Change, { did: D }>);
        touched.add(ws);
      }
    };
    // cards first, then the bands that hold them, then the ropes between them
    each('node', 'removed', (ws, c) => { if ((c.entity as PalcoNode).type !== 'band') this.restoreNode(ws, c.entity as PalcoNode, c.index, c.note); });
    each('node', 'removed', (ws, c) => { if ((c.entity as PalcoNode).type === 'band') this.restoreNode(ws, c.entity as PalcoNode, c.index); });
    each('node', 'changed', (ws, c) => this.revertNode(ws, c.id, c.fields));
    each('edge', 'added', (_ws, c) => this.core.disconnect(c.id));
    each('edge', 'changed', (ws, c) => this.revertEdge(ws, c.id, c.fields));
    each('edge', 'removed', (ws, c) => { const e = c.entity as Edge; if (this.pairIsFree(e.a, e.b)) ws.edges.push(structuredClone(e)); });
    each('node', 'added', (ws, c) => this.core.removeNode(ws, c.id));
    for (const ws of touched) store.touch(ws);
  }

  private restoreNode(ws: Workspace, entity: PalcoNode, index: number, note?: string) {
    const floor = ws.floors.find((f) => f.id === entity.floorId);
    if (!floor || this.core.nodeById(entity.id)) return;
    const node = structuredClone(entity);
    if (node.type === 'band') {
      const band = node.data as BandData;
      band.members = band.members.filter((m) => this.canJoin(m));
      if (band.members.length < 2) return;
    }
    if (node.type !== 'drawing') (node.data as { name: string }).name = this.core.store.uniqueNodeName(ws, (node.data as { name: string }).name);
    ws.nodes.splice(index, 0, node);
    if (note !== undefined) this.core.store.writeNote(ws.id, node.id, note);
    if (node.type === 'terminal' && !floor.unloaded && !ws.unloaded) this.core.sessions.start(ws, node);
  }

  private revertNode(ws: Workspace, id: string, fields: Fields) {
    const node = ws.nodes.find((n) => n.id === id);
    if (!node) return;
    for (const [key, { from, to }] of Object.entries(fields)) {
      if (key === 'floorId' && !ws.floors.some((f) => f.id === from)) continue;
      const inData = key.startsWith('data.');
      const target = (inData ? node.data : node) as Record<string, unknown>;
      const k = inData ? key.slice(5) : key;
      if (from === undefined) delete target[k];
      else if (key === 'data.name') target.name = this.core.store.uniqueNodeName(ws, String(from), id);
      else if (key === 'data.members') target.members = this.revertMembers(target.members as string[], from as string[], (to ?? []) as string[]);
      else target[k] = structuredClone(from);
    }
    if (node.type === 'band' && fields['data.members'] && (node.data as BandData).members.length < 2) this.core.removeNode(ws, id);
  }

  /** Undoes who joined and who left in this step only; anyone who came or went later stays that way. */
  private revertMembers(now: string[], from: string[], to: string[]) {
    const back = from.filter((m) => !now.includes(m) && !to.includes(m) && this.canJoin(m));
    const members = [...now.filter((m) => from.includes(m) || !to.includes(m)), ...back];
    const order = (m: string) => { const i = from.indexOf(m); return i < 0 ? from.length : i; };
    return members.sort((a, b) => order(a) - order(b));
  }

  private canJoin(id: string) {
    return this.core.nodeById(id)?.type === 'terminal' && !this.core.bandOf(id);
  }

  private revertEdge(ws: Workspace, id: string, fields: Fields) {
    const edge = ws.edges.find((e) => e.id === id);
    if (!edge) return;
    const a = (fields.a?.from ?? edge.a) as string, b = (fields.b?.from ?? edge.b) as string;
    if ((fields.a || fields.b) && !this.pairIsFree(a, b)) return;
    for (const [k, { from }] of Object.entries(fields)) {
      if (from === undefined) delete (edge as unknown as Record<string, unknown>)[k];
      else (edge as unknown as Record<string, unknown>)[k] = structuredClone(from);
    }
  }

  private pairIsFree(a: string, b: string) {
    if (this.core.findEdge(a, b)) return false;
    try { this.core.checkPair(a, b); return true; } catch { return false; }
  }
}
