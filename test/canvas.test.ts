import { describe, expect, it } from 'vitest';
import {
  RING_OUT, anchorEnd, curvePath, floatingAnchor, linkProblem, nearestAnchor, pointAt, restSwing, ropeCurve, stepSwing, strandsPath,
} from '../web/src/rope.js';
import { align, grid, team, type Box } from '../web/src/layout.js';
import { rank } from '../web/src/rank.js';
import { shareWorkspace } from '../web/src/share.js';
import type { Workspace } from '../server/types.js';

const card = { x: 100, y: 100, w: 400, h: 200 };

describe('rope anchors', () => {
  it('ties the rope to the side and height that was pulled', () => {
    expect(nearestAnchor(card, { x: 505, y: 150 })).toEqual({ side: 'r', at: 0.25 });
    expect(nearestAnchor(card, { x: 200, y: 90 })).toEqual({ side: 't', at: 0.25 });
    expect(nearestAnchor(card, { x: 95, y: 250 })).toEqual({ side: 'l', at: 0.75 });
    expect(nearestAnchor(card, { x: 400, y: 310 })).toEqual({ side: 'b', at: 0.75 });
  });

  it('accepts a drop in the middle of the card, choosing the closest border', () => {
    expect(nearestAnchor(card, { x: 300, y: 280 }).side).toBe('b');
    expect(nearestAnchor(card, { x: 130, y: 200 }).side).toBe('l');
  });

  it('round-trips: the ring of an anchor maps back to the same anchor', () => {
    for (const side of ['t', 'r', 'b', 'l'] as const) {
      for (const at of [0.2, 0.5, 0.8]) {
        const back = nearestAnchor(card, anchorEnd(card, { side, at }));
        expect(back.side).toBe(side);
        expect(back.at).toBeCloseTo(at, 5);
      }
    }
  });

  it('keeps the ring outside the card and away from the corners', () => {
    const e = anchorEnd(card, { side: 'r', at: 0 });
    expect(e.x).toBe(500 + RING_OUT);
    expect(e.y).toBeGreaterThan(card.y);
    expect(anchorEnd({ x: 0, y: 0, w: 10, h: 10 }, { side: 't', at: 1 }).x).toBe(5);
  });

  it('floats toward the other card when no anchor was chosen', () => {
    const at = (x: number, y: number) => floatingAnchor(card, { x, y, w: 400, h: 200 }).side;
    expect([at(900, 100), at(-900, 100), at(100, 900), at(100, -900)]).toEqual(['r', 'l', 'b', 't']);
    expect(floatingAnchor(card, card)).toEqual({ side: 'r', at: 0.5 });
  });
});

describe('rope shape', () => {
  const a = anchorEnd(card, { side: 'r', at: 0.5 });
  const b = anchorEnd({ x: 900, y: 100, w: 400, h: 200 }, { side: 'l', at: 0.5 });

  it('starts and ends on the rings, and only the rope style hangs', () => {
    for (const style of ['rope', 'cable', 'straight'] as const) {
      const c = ropeCurve(a, b, style);
      expect(pointAt(c, 0)).toEqual({ x: a.x, y: a.y });
      expect(pointAt(c, 1)).toEqual({ x: b.x, y: b.y });
    }
    expect(pointAt(ropeCurve(a, b, 'rope'), 0.5).y).toBeGreaterThan(a.y + 20);
    expect(pointAt(ropeCurve(a, b, 'cable'), 0.5).y).toBeCloseTo(a.y, 5);
  });

  it('braids evenly and never writes a broken path', () => {
    const c = ropeCurve(a, b, 'rope');
    const turns = strandsPath(c, 8, 9).split('M').length - 1;
    expect(turns).toBeGreaterThan(38);
    expect(turns).toBeLessThan(60);
    const zero = ropeCurve({ x: 5, y: 5, nx: 1, ny: 0 }, { x: 5, y: 5, nx: 1, ny: 0 }, 'rope');
    expect(curvePath(zero) + strandsPath(zero, 8, 9)).not.toMatch(/NaN|Infinity/);
  });

  it('swings when a card moves and then comes to a complete stop', () => {
    const s = restSwing();
    expect(stepSwing(s, { x: 40, y: 0 }, 0.016)).toBe(true);
    let frames = 0;
    while (stepSwing(s, { x: 0, y: 0 }, 0.016) && frames < 600) frames++;
    expect(frames).toBeLessThan(120);
    expect(s).toEqual(restSwing());
  });

  it('survives a long stall between frames', () => {
    const s = restSwing();
    stepSwing(s, { x: 5000, y: -5000 }, 10);
    for (let i = 0; i < 400; i++) stepSwing(s, { x: 0, y: 0 }, 10);
    expect(s).toEqual(restSwing());
  });

  it('explains which cards cannot be tied', () => {
    expect(linkProblem('note', 'portal')).toBeTruthy();
    expect(linkProblem('portal', 'portal')).toBeTruthy();
    expect(linkProblem('terminal', 'note')).toBeUndefined();
  });
});

describe('tidying', () => {
  const box = (id: string, x: number, y: number, w = 400, h = 300): Box => ({ id, x, y, w, h });
  const overlaps = (boxes: Box[]) => boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y));
  const apply = (boxes: Box[], m: Record<string, { x: number; y: number }>) => boxes.map((b) => ({ ...b, ...m[b.id] }));
  const messy = [box('a', 0, 0), box('b', 50, 40, 720, 460), box('c', 90, 10, 200, 160), box('d', 10, 200), box('e', 300, 90, 900, 640)];

  it('leaves no card on top of another, in any layout', () => {
    expect(overlaps(messy)).toBe(true);
    expect(overlaps(apply(messy, grid(messy)))).toBe(false);
    expect(overlaps(apply(messy, team(messy, [['a', 'b'], ['a', 'c'], ['c', 'd']], 'a')))).toBe(false);
    expect(overlaps(apply(messy, align(messy, 'row')))).toBe(false);
    expect(overlaps(apply(messy, align(messy, 'column')))).toBe(false);
  });

  it('keeps a card level with whoever it hangs from, so ropes do not cross behind other cards', () => {
    const box = (id: string, y: number, h = 400) => ({ id, x: 0, y, w: 500, h });
    const boxes = [box('lead', 0), box('top', 10), box('mid', 500), box('low', 900), box('note', 0, 200)];
    const m = team(boxes, [['lead', 'top'], ['lead', 'mid'], ['lead', 'low'], ['top', 'note']], 'lead');
    expect(m.note.y + 100).toBe(m.top.y + 200);
    expect(overlaps(apply(boxes, m))).toBe(false);
  });

  it('puts the lead first and its team to the right', () => {
    const m = team(messy, [['b', 'a'], ['b', 'c']], 'b');
    expect(m.a.x).toBeGreaterThan(m.b.x + 720);
    expect(m.c.x).toBe(m.a.x);
    expect(Object.keys(m).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('is stable: tidying a tidy grid does nothing', () => {
    const once = apply(messy, grid(messy));
    expect(apply(once, grid(once))).toEqual(once);
  });

  it('aligns to the outermost card', () => {
    const m = align([box('a', 0, 0), box('b', 500, 90)], 'right');
    expect(m).toEqual({ a: { x: 500, y: 0 }, b: { x: 500, y: 90 } });
    expect(align([box('a', 0, 0)], 'left')).toEqual({});
  });
});

describe('sharing unchanged state', () => {
  const ws = (): Workspace => JSON.parse(JSON.stringify({
    id: 'w', name: 'W', dir: '/', createdAt: '', lastOpenedAt: '', floors: [{ id: 'f' }], roles: [], routines: [], viewport: {},
    nodes: [{ id: 'a', type: 'terminal', floorId: 'f', x: 0, y: 0, w: 1, h: 1, data: { name: 'A' } }, { id: 'b', type: 'note', floorId: 'f', x: 0, y: 0, w: 1, h: 1, data: { name: 'B' } }],
    edges: [{ id: 'e', a: 'a', b: 'b' }],
  }));

  it('returns the very same workspace when nothing changed', () => {
    const old = ws();
    expect(shareWorkspace(old, ws())).toBe(old);
  });

  it('replaces only the card that moved, and keeps its data object', () => {
    const old = ws(), next = ws();
    next.nodes[1].x = 50;
    const got = shareWorkspace(old, next);
    expect(got.nodes[0]).toBe(old.nodes[0]);
    expect(got.nodes[1]).not.toBe(old.nodes[1]);
    expect(got.nodes[1].x).toBe(50);
    expect(got.nodes[1].data).toBe(old.nodes[1].data);
    expect(got.edges).toBe(old.edges);
  });

  it('notices removals, additions, reordering and dropped fields', () => {
    const old = ws();
    const gone = ws(); gone.nodes.pop();
    expect(shareWorkspace(old, gone).nodes.map((n) => n.id)).toEqual(['a']);
    const swapped = ws(); swapped.nodes.reverse();
    expect(shareWorkspace(old, swapped).nodes.map((n) => n.id)).toEqual(['b', 'a']);
    const flagged = { ...ws(), unloaded: true };
    expect(shareWorkspace(flagged, ws())).not.toHaveProperty('unloaded');
  });
});

describe('finding things', () => {
  const items = [{ label: 'Funções', words: 'critico' }, { label: 'Novo Muse' }, { label: 'Crítico' }, { label: 'Nota', words: 'decidimos usar pix' }];
  const names = (q: string) => rank(items, q).map((i) => i.label);
  it('ignores accents and puts the name before hidden words', () => expect(names('crit')).toEqual(['Crítico', 'Funções']));
  it('looks inside notes', () => expect(names('pix')).toEqual(['Nota']));
  it('needs every word', () => { expect(names('novo muse')).toEqual(['Novo Muse']); expect(names('novo pix')).toEqual([]); });
  it('keeps everything, in order, when nothing was typed', () => expect(rank(items, ' ')).toBe(items));
});
