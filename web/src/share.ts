import type { PalcoNode, Workspace } from './types';

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function shareList<T extends { id: string }>(old: T[], next: T[], one: (a: T, b: T) => T): T[] {
  const byId = new Map(old.map((x) => [x.id, x]));
  const out = next.map((n) => { const o = byId.get(n.id); return o ? one(o, n) : n; });
  return out.length === old.length && out.every((x, i) => x === old[i]) ? old : out;
}

/**
 * The server sends the whole workspace on every change. Keeping the old objects for whatever did not
 * change is what lets React skip the other cards: moving one note must not redraw ten terminals.
 */
export function shareWorkspace(old: Workspace, next: Workspace): Workspace {
  const out = { ...next };
  out.nodes = shareList(old.nodes, next.nodes, (a, b): PalcoNode => (same(a, b) ? a : same(a.data, b.data) ? { ...b, data: a.data } : b));
  out.edges = shareList(old.edges, next.edges, (a, b) => (same(a, b) ? a : b));
  for (const k of ['floors', 'roles', 'routines', 'viewport'] as const) if (same(old[k], next[k])) (out as Record<string, unknown>)[k] = old[k];
  const keys = new Set([...Object.keys(old), ...Object.keys(out)]) as Set<keyof Workspace>;
  return [...keys].every((k) => old[k] === out[k]) ? old : out;
}
