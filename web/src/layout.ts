import type { Rect } from './rope';

/** Tidying the canvas: pure functions from cards to new positions. */

export interface Box extends Rect { id: string }
export type Moves = Record<string, { x: number; y: number }>;
export type AlignTo = 'left' | 'right' | 'top' | 'bottom' | 'row' | 'column';

/** Room between cards: enough for a rope and its two rings. */
export const GAP = 96;

const origin = (boxes: Box[]) => ({ x: Math.min(...boxes.map((b) => b.x)), y: Math.min(...boxes.map((b) => b.y)) });
const readingOrder = (a: Box, b: Box) => (Math.abs(a.y - b.y) > 120 ? a.y - b.y : a.x - b.x);

/** Rows in reading order, about as wide as they are tall. */
export function grid(boxes: Box[], gap = GAP): Moves {
  if (!boxes.length) return {};
  const o = origin(boxes);
  const sorted = [...boxes].sort(readingOrder);
  const area = sorted.reduce((n, b) => n + (b.w + gap) * (b.h + gap), 0);
  const maxW = Math.max(Math.sqrt(area * 1.6), ...sorted.map((b) => b.w));
  const out: Moves = {};
  let x = 0, y = 0, rowH = 0;
  for (const b of sorted) {
    if (x > 0 && x + b.w > maxW) { x = 0; y += rowH + gap; rowH = 0; }
    out[b.id] = { x: Math.round(o.x + x), y: Math.round(o.y + y) };
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

/**
 * The team view: the lead on the left, then one column per number of ropes away from it.
 * Cards nobody tied go in a grid underneath.
 */
export function team(boxes: Box[], links: [string, string][], lead?: string, gap = GAP): Moves {
  if (!boxes.length) return {};
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const near = new Map<string, string[]>(boxes.map((b) => [b.id, []]));
  for (const [a, b] of links) if (byId.has(a) && byId.has(b)) { near.get(a)!.push(b); near.get(b)!.push(a); }
  const hub = lead && byId.has(lead) ? lead : [...near].sort((a, b) => b[1].length - a[1].length)[0][0];
  if (!near.get(hub)!.length) return grid(boxes, gap);

  const level = new Map([[hub, 0]]);
  for (const id of level.keys()) for (const n of near.get(id)!) if (!level.has(n)) level.set(n, level.get(id)! + 1);
  const columns: Box[][] = [];
  for (const [id, l] of level) (columns[l] ??= []).push(byId.get(id)!);
  for (const c of columns) c.sort((a, b) => a.y - b.y);

  const o = origin(boxes);
  const heightOf = (c: Box[]) => c.reduce((n, b) => n + b.h + gap, -gap);
  const tallest = Math.max(...columns.map(heightOf));
  const out: Moves = {};
  let x = o.x;
  const middle = (id: string) => out[id].y + byId.get(id)!.h / 2;
  let bottom = o.y + tallest;
  for (const [l, c] of columns.entries()) {
    // each card wants to be level with the ones it hangs from
    const want = new Map(c.map((b) => {
      const up = near.get(b.id)!.filter((n) => level.get(n) === l - 1);
      return [b.id, l < 2 ? 0 : up.reduce((n, id) => n + middle(id), 0) / up.length - b.h / 2];
    }));
    if (l > 1) c.sort((a, b) => want.get(a.id)! - want.get(b.id)!);
    let y = l < 2 ? o.y + (tallest - heightOf(c)) / 2 : o.y;
    for (const b of c) {
      if (l > 1) y = Math.max(y, want.get(b.id)!);
      out[b.id] = { x: Math.round(x), y: Math.round(y) };
      y += b.h + gap;
    }
    bottom = Math.max(bottom, y - gap);
    x += Math.max(...c.map((b) => b.w)) + gap * 1.6;
  }
  const loose = boxes.filter((b) => !level.has(b.id));
  const below = grid(loose, gap);
  const lo = loose.length ? origin(loose) : o;
  for (const [id, p] of Object.entries(below)) out[id] = { x: p.x - lo.x + o.x, y: Math.round(p.y - lo.y + bottom + gap) };
  return out;
}

export function align(boxes: Box[], to: AlignTo, gap = GAP): Moves {
  if (boxes.length < 2) return {};
  const o = origin(boxes);
  const right = Math.max(...boxes.map((b) => b.x + b.w)), bottom = Math.max(...boxes.map((b) => b.y + b.h));
  if (to === 'row' || to === 'column') {
    const row = to === 'row';
    let at = row ? o.x : o.y;
    return Object.fromEntries([...boxes].sort((a, b) => (row ? a.x - b.x : a.y - b.y)).map((b) => {
      const p = row ? { x: Math.round(at), y: Math.round(o.y) } : { x: Math.round(o.x), y: Math.round(at) };
      at += (row ? b.w : b.h) + gap;
      return [b.id, p];
    }));
  }
  return Object.fromEntries(boxes.map((b) => [b.id, {
    x: Math.round(to === 'left' ? o.x : to === 'right' ? right - b.w : b.x),
    y: Math.round(to === 'top' ? o.y : to === 'bottom' ? bottom - b.h : b.y),
  }]));
}
