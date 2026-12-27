import type { Anchor, NodeType } from './types';

/** Geometry and motion of the ropes. No React and no DOM here, so all of it can be tested. */

export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface End extends Pt { nx: number; ny: number }
export type RopeStyle = 'rope' | 'cable' | 'straight';

/** How far outside the card the ring sits, in canvas pixels. */
export const RING_OUT = 11;
const CORNER = 18;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const NORMAL: Record<Anchor['side'], [number, number]> = { t: [0, -1], b: [0, 1], l: [-1, 0], r: [1, 0] };

/** The ring of an anchor: just outside the border, never on a rounded corner. */
export function anchorEnd(r: Rect, a: Anchor, out = RING_OUT): End {
  const [nx, ny] = NORMAL[a.side];
  const along = (start: number, len: number) => {
    const inset = Math.min(CORNER, len / 2);
    return start + clamp(a.at * len, inset, len - inset);
  };
  if (a.side === 't' || a.side === 'b') return { x: along(r.x, r.w), y: (a.side === 't' ? r.y : r.y + r.h) + ny * out, nx, ny };
  return { x: (a.side === 'l' ? r.x : r.x + r.w) + nx * out, y: along(r.y, r.h), nx, ny };
}

/** The border point closest to `p`, wherever `p` is (inside or outside the card). */
export function nearestAnchor(r: Rect, p: Pt): Anchor {
  const px = clamp(p.x, r.x, r.x + r.w), py = clamp(p.y, r.y, r.y + r.h);
  const ax = r.w ? (px - r.x) / r.w : 0.5, ay = r.h ? (py - r.y) / r.h : 0.5;
  const options: [number, Anchor][] = [
    [Math.hypot(p.x - px, p.y - r.y), { side: 't', at: ax }],
    [Math.hypot(p.x - px, p.y - (r.y + r.h)), { side: 'b', at: ax }],
    [Math.hypot(p.x - r.x, p.y - py), { side: 'l', at: ay }],
    [Math.hypot(p.x - (r.x + r.w), p.y - py), { side: 'r', at: ay }],
  ];
  return options.reduce((best, o) => (o[0] < best[0] ? o : best))[1];
}

/** Where a rope without a fixed anchor leaves `from`: the border point facing `to`. */
export function floatingAnchor(from: Rect, to: Rect): Anchor {
  const cx = from.x + from.w / 2, cy = from.y + from.h / 2;
  const dx = to.x + to.w / 2 - cx, dy = to.y + to.h / 2 - cy;
  if (!dx && !dy) return { side: 'r', at: 0.5 };
  if (Math.abs(dx) * from.h >= Math.abs(dy) * from.w) {
    return { side: dx > 0 ? 'r' : 'l', at: clamp(0.5 + (dy / Math.abs(dx)) * (from.w / 2) / from.h, 0, 1) };
  }
  return { side: dy > 0 ? 'b' : 't', at: clamp(0.5 + (dx / Math.abs(dy)) * (from.h / 2) / from.w, 0, 1) };
}

export interface Curve { p0: Pt; c1: Pt; c2: Pt; p3: Pt }

/** Leaves each ring straight out of its card, hangs with the distance and follows the swing. */
export function ropeCurve(a: End, b: End, style: RopeStyle, swing: Pt = { x: 0, y: 0 }): Curve {
  if (style === 'straight') return { p0: a, c1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, c2: { x: b.x - (b.x - a.x) / 3, y: b.y - (b.y - a.y) / 3 }, p3: b };
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const reach = clamp(dist * 0.36, 14, 190);
  const sag = style === 'rope' ? Math.min(110, dist * 0.16) : 0;
  const s = style === 'rope' ? swing : { x: 0, y: 0 };
  return {
    p0: a,
    c1: { x: a.x + a.nx * reach + s.x, y: a.y + a.ny * reach + sag + s.y },
    c2: { x: b.x + b.nx * reach + s.x, y: b.y + b.ny * reach + sag + s.y },
    p3: b,
  };
}

const f = (n: number) => n.toFixed(1);
export const curvePath = ({ p0, c1, c2, p3 }: Curve) => `M${f(p0.x)} ${f(p0.y)}C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p3.x)} ${f(p3.y)}`;

export function pointAt({ p0, c1, c2, p3 }: Curve, t: number): Pt {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p3.x, y: a * p0.y + b * c1.y + c * c2.y + d * p3.y };
}

/**
 * The twist: one short S-shaped stroke per turn of the rope, all in a single path.
 * Spacing follows arc length, so the braid does not stretch on tight curves.
 */
export function strandsPath(curve: Curve, width: number, pitch: number): string {
  const rough = Math.hypot(curve.p3.x - curve.p0.x, curve.p3.y - curve.p0.y);
  const steps = clamp(Math.round(rough / 10), 16, 160);
  const hw = width / 2;
  let out = '';
  let prev = pointAt(curve, 0);
  let next = pitch / 2;
  let run = 0;
  for (let i = 1; i <= steps; i++) {
    const cur = pointAt(curve, i / steps);
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const tx = dx / len, ty = dy / len;
      while (next <= run + len) {
        const k = next - run;
        const x = prev.x + tx * k, y = prev.y + ty * k;
        const s = pitch * 0.55;
        // normal is (-ty, tx)
        const ax = x + ty * hw - tx * s, ay = y - tx * hw - ty * s;
        const bx = x - ty * hw + tx * s, by = y + tx * hw + ty * s;
        out += `M${f(ax)} ${f(ay)}C${f(ax + tx * s)} ${f(ay + ty * s)} ${f(bx - tx * s)} ${f(by - ty * s)} ${f(bx)} ${f(by)}`;
        next += pitch;
      }
    }
    run += len;
    prev = cur;
  }
  return out;
}

export interface Swing { x: number; y: number; vx: number; vy: number }
export const restSwing = (): Swing => ({ x: 0, y: 0, vx: 0, vy: 0 });

/** One step of the damped spring that makes a rope lag behind its cards. True while still moving. */
export function stepSwing(s: Swing, moved: Pt, dt: number): boolean {
  s.x = clamp(s.x - moved.x * 0.9, -160, 160);
  s.y = clamp(s.y - moved.y * 0.9, -160, 160);
  // small fixed steps keep the spring stable when a frame is late
  for (let left = Math.min(dt, 0.05); left > 0; left -= 0.008) {
    const h = Math.min(left, 0.008);
    s.vx += (-170 * s.x - 11 * s.vx) * h;
    s.vy += (-170 * s.y - 11 * s.vy) * h;
    s.x += s.vx * h;
    s.y += s.vy * h;
  }
  if (Math.abs(s.x) + Math.abs(s.y) < 0.25 && Math.abs(s.vx) + Math.abs(s.vy) < 3) {
    s.x = s.y = s.vx = s.vy = 0;
    return false;
  }
  return true;
}

/** Why two cards cannot be tied (the server has the last word; this is for feedback while dragging). */
export function linkProblem(a: NodeType, b: NodeType): string | undefined {
  const t = new Set([a, b]);
  if (t.has('drawing')) return 'Desenhos não recebem cordas';
  if (t.has('note') && (t.has('portal') || t.has('device'))) return 'Notas não se ligam a portais nem aparelhos';
  if (a === 'portal' && b === 'portal') return 'Dois portais não se ligam';
  return undefined;
}
