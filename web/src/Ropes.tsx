import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ViewportPortal, useReactFlow } from '@xyflow/react';
import { Shuffle, Unplug } from 'lucide-react';
import { op } from './api';
import { err, nameOf, undoToast, type Tether } from './actions';
import { getState, pairKey, setState, toast, useStore } from './store';
import {
  anchorEnd, curvePath, floatingAnchor, linkProblem, nearestAnchor, pointAt, restSwing, ropeCurve, stepSwing, strandsPath,
  type End, type Pt, type Rect, type RopeStyle, type Swing,
} from './rope';
import { noteColor } from './theme';
import type { Anchor, BandData, PalcoNode, Workspace } from './types';

const WIDTH: Record<RopeStyle, number> = { rope: 8, cable: 5, straight: 3 };
const BLUE = '#3784f4';
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const colorOf = (n: PalcoNode) => {
  const c = (n.data as { color?: string }).color;
  return n.type === 'note' ? noteColor(c ?? 'yellow') : n.type === 'device' ? '#12b76a' : c || BLUE;
};

interface Item { id: string; a: string; b: string; anchorA?: Anchor; anchorB?: Anchor; band?: boolean; ca: string; cb: string }

interface Live {
  item: Item;
  swing: Swing;
  mid?: Pt;
  drawn: string;
  g?: SVGGElement | null;
  rings: { a?: SVGGElement | null; b?: SVGGElement | null };
  bar?: HTMLDivElement | null;
}

/** The rope being pulled right now: from a fixed ring to the pointer. */
interface Pull {
  from: { id: string; anchor: Anchor };
  /** set when an existing rope is being moved by one of its rings */
  edge?: { id: string; end: 'a' | 'b'; was: string };
}
interface Over { id: string; name: string; problem?: string }

/** The strips around a card call this; the mounted layer answers. */
export const pullRope: { current?: (nodeId: string, e: React.PointerEvent) => void } = {};

function draw(g: SVGGElement, a: End, b: End, style: RopeStyle, swing: Swing, colors: [string, string]) {
  const curve = ropeCurve(a, b, style, swing);
  const d = curvePath(curve);
  for (const p of g.querySelectorAll<SVGPathElement>('[data-d]')) p.setAttribute('d', d);
  g.querySelector('.strands')?.setAttribute('d', style === 'rope' ? strandsPath(curve, WIDTH.rope, 8.5) : '');
  const grad = g.querySelector('linearGradient');
  if (grad) {
    // a gradient with no length paints nothing
    const flat = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1;
    grad.setAttribute('x1', String(a.x)); grad.setAttribute('y1', String(a.y));
    grad.setAttribute('x2', String(flat ? b.x + 1 : b.x)); grad.setAttribute('y2', String(b.y));
    grad.children[0].setAttribute('stop-color', colors[0]);
    grad.children[1].setAttribute('stop-color', colors[1]);
  }
  return curve;
}

/** Shadow, dark edge, colored body, twist and highlight: this stack is what gives the rope its volume. */
const Strokes = ({ id, style, band }: { id: string; style: RopeStyle; band?: boolean }) => (band ? <path data-d className="band-link" /> : (
  <>
    <defs><linearGradient id={`g-${id}`} gradientUnits="userSpaceOnUse"><stop offset="0.12" /><stop offset="0.88" /></linearGradient></defs>
    <path data-d className="shadow" strokeWidth={WIDTH[style] + 3} />
    <path data-d className="edge" strokeWidth={WIDTH[style] + 2.5} />
    <path data-d className="body" strokeWidth={WIDTH[style]} stroke={`url(#g-${id})`} />
    <path className="strands" />
    <path data-d className="shine" strokeWidth={WIDTH[style] * 0.26} />
    <path data-d className="flow" strokeWidth={WIDTH[style] * 0.62} />
  </>
));

const Ring = ({ color }: { color: string }) => (
  <>
    <g>
      <circle className="ring-hit" r={13} />
      <circle className="ring-out" r={7.5} />
      <circle className="ring-in" r={5.4} stroke={color} />
      <path className="ring-shine" d="M-4.2 -3.4A5.4 5.4 0 0 1 2 -5" />
    </g>
  </>
);

export const RopeLayer = memo(function RopeLayer({ ws, floorId, moved, onDropEmpty }: {
  ws: Workspace;
  floorId: string;
  /** changes whenever a card moves or resizes */
  moved: unknown;
  onDropEmpty: (t: Tether, client: Pt, flow: Pt) => void;
}) {
  const rf = useReactFlow();
  const style = useStore((s) => s.config?.settings.ropeStyle ?? 'rope');
  const pulses = useStore((s) => s.pulses);
  const statuses = useStore((s) => s.statuses);
  const selected = useStore((s) => s.rope);
  const [pull, setPull] = useState<Pull>();
  const [over, setOver] = useState<Over>();

  const items = useMemo<Item[]>(() => {
    const here = new Map(ws.nodes.filter((n) => n.floorId === floorId).map((n) => [n.id, n]));
    const color = (id: string) => colorOf(here.get(id)!);
    return [
      ...ws.edges.filter((e) => here.has(e.a) && here.has(e.b)).map((e) => ({ ...e, ca: color(e.a), cb: color(e.b) })),
      ...[...here.values()].filter((n) => n.type === 'band').flatMap((b) => (b.data as BandData).members.filter((m) => here.has(m))
        .map((m) => ({ id: `band:${b.id}:${m}`, a: b.id, b: m, band: true, ca: color(b.id), cb: color(m) }))),
    ];
  }, [ws.nodes, ws.edges, floorId]);

  // ---------------------------------------------------------------- motion
  // Shapes are written straight to the DOM once per frame; React only decides which ropes exist.
  const lives = useRef(new Map<string, Live>());
  const live = (id: string) => {
    let l = lives.current.get(id);
    if (!l) lives.current.set(id, l = { item: undefined as never, swing: restSwing(), drawn: '', rings: {} });
    return l;
  };
  const styleRef = useRef(style);
  styleRef.current = style;
  const ghost = useRef<{ g?: SVGGElement | null; box?: SVGRectElement | null; tag?: HTMLDivElement | null; swing: Swing; mid?: Pt }>({ swing: restSwing() });
  const drag = useRef<{ pull: Pull; client: Pt; start: Pt; over?: Over; live: boolean } | undefined>(undefined);
  const frame = useRef({ raf: 0, last: 0 });

  const rectOf = (id: string): Rect | undefined => {
    const n = rf.getInternalNode(id);
    if (!n) return undefined;
    const { x, y } = n.internals.positionAbsolute;
    return { x, y, w: n.measured.width ?? n.width ?? 0, h: n.measured.height ?? n.height ?? 0 };
  };

  const swingBy = (s: { swing: Swing; mid?: Pt }, a: End, b: End, dt: number) => {
    const mid = pointAt(ropeCurve(a, b, styleRef.current), 0.5);
    const by = s.mid ? { x: mid.x - s.mid.x, y: mid.y - s.mid.y } : { x: 0, y: 0 };
    s.mid = mid;
    if (calm.matches || styleRef.current !== 'rope') { s.swing = restSwing(); return false; }
    return stepSwing(s.swing, by, dt);
  };

  const paint = (dt: number) => {
    let moving = false;
    for (const l of lives.current.values()) {
      if (!l.item || !l.g) continue;
      const ra = rectOf(l.item.a), rb = rectOf(l.item.b);
      if (!ra || !rb) continue;
      const a = anchorEnd(ra, l.item.anchorA ?? floatingAnchor(ra, rb)), b = anchorEnd(rb, l.item.anchorB ?? floatingAnchor(rb, ra));
      if (l.item.band) {
        const d = curvePath(ropeCurve(a, b, 'cable'));
        if (d !== l.drawn) { l.drawn = d; l.g.firstElementChild?.setAttribute('d', d); }
        continue;
      }
      if (swingBy(l, a, b, dt)) moving = true;
      const key = `${styleRef.current}${l.item.ca}${l.item.cb}${a.x},${a.y},${b.x},${b.y},${l.swing.x.toFixed(1)},${l.swing.y.toFixed(1)}`;
      if (key === l.drawn) continue;
      l.drawn = key;
      const curve = draw(l.g, a, b, styleRef.current, l.swing, [l.item.ca, l.item.cb]);
      l.rings.a?.setAttribute('transform', `translate(${a.x} ${a.y})`);
      l.rings.b?.setAttribute('transform', `translate(${b.x} ${b.y})`);
      if (l.bar) { const m = pointAt(curve, 0.5); l.bar.style.left = `${m.x}px`; l.bar.style.top = `${m.y}px`; }
    }
    const d = drag.current;
    if (d?.live) {
      paintGhost(d, dt);
      moving = true;
    }
    return moving;
  };

  const paintGhost = (d: NonNullable<typeof drag.current>, dt: number) => {
    edgePan(d.client);
    const p = rf.screenToFlowPosition(d.client);
    const ra = rectOf(d.pull.from.id);
    const { g, box, tag } = ghost.current;
    if (!ra || !g) return;
    const hit = cardAt(p, d.pull.from.id);
    const rb = hit && rectOf(hit.id);
    const a = anchorEnd(ra, d.pull.from.anchor);
    const dist = Math.hypot(p.x - a.x, p.y - a.y) || 1;
    const b: End = hit && rb && !hit.problem ? anchorEnd(rb, nearestAnchor(rb, p)) : { ...p, nx: (a.x - p.x) / dist, ny: (a.y - p.y) / dist };
    swingBy(ghost.current, a, b, dt);
    draw(g, a, b, styleRef.current, ghost.current.swing, [g.dataset.color ?? BLUE, hit?.problem ? '#f04668' : g.dataset.color ?? BLUE]);
    g.querySelector('.tip')?.setAttribute('transform', `translate(${b.x} ${b.y})`);
    if (box) {
      box.style.display = rb ? '' : 'none';
      if (rb) for (const [k, v] of Object.entries({ x: rb.x - 6, y: rb.y - 6, width: rb.w + 12, height: rb.h + 12 })) box.setAttribute(k, String(v));
    }
    if (tag) { tag.style.left = `${p.x}px`; tag.style.top = `${p.y}px`; }
    if (hit?.id !== d.over?.id) { d.over = hit; setOver(hit); }
  };

  const wake = useRef(() => {});
  wake.current = () => {
    const f = frame.current;
    if (f.raf) return;
    f.last = performance.now();
    const tick = (t: number) => {
      const moving = paint(Math.max(0.001, (t - f.last) / 1000));
      f.last = t;
      f.raf = moving ? requestAnimationFrame(tick) : 0;
    };
    f.raf = requestAnimationFrame(tick);
  };

  // draw once right away (a hidden tab gets no animation frames), then let it settle
  useLayoutEffect(() => {
    const ids = new Set(items.map((i) => i.id));
    for (const id of [...lives.current.keys()]) if (!ids.has(id)) lives.current.delete(id);
    for (const i of items) live(i.id).item = i;
    paint(0.001);
    wake.current();
  }, [items, style, selected]);
  useEffect(() => { wake.current(); }, [moved]);
  useEffect(() => () => cancelAnimationFrame(frame.current.raf), []);

  // a message passing plucks the rope
  const plucked = useRef<Record<string, number>>({});
  useEffect(() => {
    for (const i of items) {
      const p = pulses[pairKey(i.a, i.b)];
      if (p && !i.band && plucked.current[i.id] !== p.at) { plucked.current[i.id] = p.at; live(i.id).swing.vy += 220; wake.current(); }
    }
  }, [pulses, items]);

  // --------------------------------------------------------------- pulling
  const cardAt = (p: Pt, except: string): Over | undefined => {
    const from = ws.nodes.find((n) => n.id === except);
    let best: { n: PalcoNode; z: number } | undefined;
    for (const n of ws.nodes) {
      if (n.id === except || n.floorId !== floorId || n.type === 'drawing') continue;
      const r = rectOf(n.id);
      const z = rf.getInternalNode(n.id)?.internals.z ?? 0;
      // the strip around the card counts as the card
      if (r && p.x > r.x - 22 && p.x < r.x + r.w + 22 && p.y > r.y - 22 && p.y < r.y + r.h + 22 && (!best || z >= best.z)) best = { n, z };
    }
    return best && { id: best.n.id, name: nameOf(best.n), problem: from && linkProblem(from.type, best.n.type) };
  };

  /** Pulling a rope to the edge of the screen moves the canvas with it. */
  const edgePan = (c: Pt) => {
    const r = document.querySelector('.canvas')?.getBoundingClientRect();
    if (!r) return;
    const push = (v: number, lo: number, hi: number) => (v < lo + 44 ? (lo + 44 - v) / 4 : v > hi - 44 ? (hi - 44 - v) / 4 : 0);
    const dx = push(c.x, r.left, r.right), dy = push(c.y, r.top, r.bottom);
    if (!dx && !dy) return;
    const vp = rf.getViewport();
    void rf.setViewport({ x: vp.x + Math.max(-14, Math.min(14, dx)), y: vp.y + Math.max(-14, Math.min(14, dy)), zoom: vp.zoom });
  };

  const begin = (p: Pull, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY };
    const d = { pull: p, client: start, start, live: false } as NonNullable<typeof drag.current>;
    drag.current = d;
    ghost.current.swing = restSwing();
    ghost.current.mid = undefined;
    const move = (ev: PointerEvent) => {
      d.client = { x: ev.clientX, y: ev.clientY };
      if (!d.live && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4) {
        d.live = true;
        document.body.dataset.roping = '1';
        setPull(p);
      }
      if (d.live) wake.current();
    };
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      delete document.body.dataset.roping;
      drag.current = undefined;
      setPull(undefined);
      setOver(undefined);
      if (!d.live) { if (commit && p.edge) setState({ rope: p.edge.id }); return; }
      if (commit) void drop(p, d.client);
    };
    const up = (ev: PointerEvent) => { d.client = { x: ev.clientX, y: ev.clientY }; end(true); };
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); end(false); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  const drop = async (p: Pull, client: Pt) => {
    // outside the canvas (side bars, composer) nothing is tied or cut
    if (!document.elementFromPoint(client.x, client.y)?.closest('.react-flow')) return;
    const flow = rf.screenToFlowPosition(client);
    const hit = cardAt(flow, p.from.id);
    const rect = hit && rectOf(hit.id);
    try {
      if (!hit || !rect) {
        const home = rectOf(p.from.id);
        // back over the card it came from: changed your mind
        if (home && flow.x > home.x && flow.x < home.x + home.w && flow.y > home.y && flow.y < home.y + home.h) return;
        if (!p.edge) return onDropEmpty({ nodeId: p.from.id, anchor: p.from.anchor }, client, flow);
        await op('edge.remove', { edgeId: p.edge.id });
        return undoToast(ws.id, 'Corda solta.');
      }
      if (hit.problem) return toast(`${hit.problem}.`, 'Corda');
      const anchor = nearestAnchor(rect, flow);
      if (!p.edge) await op('edge.add', { wsId: ws.id, a: p.from.id, b: hit.id, anchorA: p.from.anchor, anchorB: anchor });
      else if (hit.id === p.edge.was) await op('edge.anchor', { edgeId: p.edge.id, [p.edge.end === 'a' ? 'anchorA' : 'anchorB']: anchor });
      else await op('edge.reconnect', { edgeId: p.edge.id, end: p.edge.end, nodeId: hit.id, anchor });
    } catch (e) { toast((e as Error).message, 'Corda'); }
  };

  pullRope.current = (nodeId, e) => {
    const r = rectOf(nodeId);
    if (r) begin({ from: { id: nodeId, anchor: nearestAnchor(r, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })) } }, e);
  };
  useEffect(() => () => { pullRope.current = undefined; }, []);

  const pullRing = (i: Item, end: 'a' | 'b', e: React.PointerEvent) => {
    const other = end === 'a' ? 'b' : 'a';
    const ro = rectOf(i[other]), rs = rectOf(i[end]);
    if (!ro || !rs) return;
    const anchor = (other === 'a' ? i.anchorA : i.anchorB) ?? floatingAnchor(ro, rs);
    begin({ from: { id: i[other], anchor }, edge: { id: i.id, end, was: i[end] } }, e);
  };

  const real = items.filter((i) => !i.band);
  const chosen = real.find((i) => i.id === selected);
  const source = pull && ws.nodes.find((n) => n.id === pull.from.id);
  const names = (i: Item) => [i.a, i.b].map((id) => nameOf(ws.nodes.find((n) => n.id === id)!));

  return (
    <ViewportPortal>
      <svg className="ropes" aria-hidden>
        {items.map((i) => {
          const p = pulses[pairKey(i.a, i.b)];
          const busy = statuses[i.a] === 'busy' || statuses[i.b] === 'busy';
          return (
            <g key={i.id} className={`rope ${p ? 'talk' : busy ? 'busy' : ''} ${p?.from === i.b ? 'rev' : ''} ${i.id === selected ? 'sel' : ''} ${pull?.edge?.id === i.id ? 'lifted' : ''}`} ref={(g) => { live(i.id).g = g; }}>
              <Strokes id={i.id} style={style} band={i.band} />
              {!i.band && (
                <path data-d className="hit" onPointerDown={(e) => { e.stopPropagation(); setState({ rope: i.id }); }}>
                  <title>{names(i).join(' e ')}: clique para opções, arraste uma argola para mudar</title>
                </path>
              )}
            </g>
          );
        })}
      </svg>
      <svg className="rings" aria-hidden>
        {real.map((i) => (['a', 'b'] as const).map((end) => (
          <g key={i.id + end} className={`ring ${i.id === selected ? 'sel' : ''} ${pull?.edge?.id === i.id ? 'lifted' : ''}`} ref={(g) => { live(i.id).rings[end] = g; }} onPointerDown={(e) => pullRing(i, end, e)}>
            <Ring color={end === 'a' ? i.ca : i.cb} />
          </g>
        )))}
      </svg>
      {pull && source && (
        <>
          <svg className="ropes ghost" aria-hidden>
            <rect ref={(r) => { ghost.current.box = r; }} className={`drop-box ${over?.problem ? 'bad' : ''}`} rx={18} style={{ display: 'none' }} />
            <g className="rope" data-color={colorOf(source)} ref={(g) => { ghost.current.g = g; }}>
              <Strokes id="ghost" style={style} />
              <g className="ring tip"><Ring color={over?.problem ? '#f04668' : colorOf(source)} /></g>
            </g>
          </svg>
          <div className={`rope-tag ${over?.problem ? 'bad' : over ? 'ok' : ''}`} ref={(t) => { ghost.current.tag = t; }}>
            {over ? over.problem ?? `Ligar a ${over.name}` : pull.edge ? 'Soltar aqui tira a corda' : 'Soltar aqui cria um cartão ligado'}
          </div>
        </>
      )}
      {chosen && !pull && (
        <div className="rope-bar" ref={(b) => { live(chosen.id).bar = b; live(chosen.id).drawn = ''; }} onPointerDown={(e) => e.stopPropagation()}>
          <span>{names(chosen)[0]} <i>e</i> {names(chosen)[1]}</span>
          {(chosen.anchorA || chosen.anchorB) && (
            <button title="Pontas automáticas: a corda escolhe o lado mais perto" onClick={() => op('edge.anchor', { edgeId: chosen.id, anchorA: null, anchorB: null }).catch(err)}><Shuffle size={14} /></button>
          )}
          <button title="Tirar a corda (Delete)" onClick={() => void removeRope(ws.id, chosen.id)}><Unplug size={14} /> Soltar</button>
        </div>
      )}
    </ViewportPortal>
  );
});

export async function removeRope(wsId: string, edgeId: string) {
  if (getState().rope === edgeId) setState({ rope: undefined });
  await op('edge.remove', { edgeId }).then(() => undoToast(wsId, 'Corda solta.'), err);
}
