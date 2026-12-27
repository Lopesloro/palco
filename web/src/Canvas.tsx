import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, Background, BackgroundVariant, MiniMap, useReactFlow, SelectionMode,
  type Node as RFNode, type NodeChangeset, type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { op } from './api';
import { canvas, err, focusCard, nameOf, needsConfirm, undoToast, type Tether } from './actions';
import { getState, setState, useStore } from './store';
import { nodeTypes, type NodeDataIn } from './nodes/nodes';
import { AddList, SelectionBar, Toolbar, ViewControls } from './Toolbar';
import { RopeLayer, removeRope } from './Ropes';
import { align, grid, team, type Box, type Moves } from './layout';
import { linkProblem } from './rope';
import { noteColor } from './theme';
import { dialog } from './ui';
import type { DrawingData, PalcoNode, TerminalData, Workspace } from './types';

const toRF = (n: PalcoNode, wsId: string, selected: boolean): RFNode => ({
  id: n.id,
  type: n.type,
  position: { x: n.x, y: n.y },
  data: { node: n, wsId } satisfies NodeDataIn,
  width: n.w,
  height: n.h,
  style: { width: n.w, height: n.h },
  selected,
  dragHandle: n.type === 'drawing' ? undefined : '.drag-handle',
  // ropes hang at 1: behind the cards, above the canvas
  zIndex: n.type === 'drawing' ? 0 : n.type === 'band' ? 2 : 3,
});

/** Fitted cards stay clear of the bars at the top and bottom. */
const ROOM = { top: '84px', bottom: '74px', x: '44px' } as const;

const inkColor = () => '#3784f4';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function Canvas({ ws, floorId }: { ws: Workspace; floorId: string }) {
  const rf = useReactFlow();
  const tool = useStore((s) => s.tool);
  const focus = useStore((s) => s.focusNode);
  const minimap = useStore((s) => s.minimap);
  const [nodes, setNodes] = useState<RFNode[]>([]);
  const held = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; fx: number; fy: number; tether?: Tether }>();
  const here = useMemo(() => ws.nodes.filter((n) => n.floorId === floorId), [ws.nodes, floorId]);
  const hereRef = useRef(here);
  hereRef.current = here;

  // Rebuild from server state, keeping local selection and in-flight drags. A card whose server object
  // did not change keeps its React Flow object too, so its memo holds and it is not drawn again.
  useEffect(() => {
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      const next = here.map((n) => {
        const old = byId.get(n.id);
        if (old && (held.current.has(n.id) || ((old.data as NodeDataIn).node === n && old.position.x === n.x && old.position.y === n.y))) {
          return (old.data as NodeDataIn).node === n ? old : { ...old, data: { node: n, wsId: ws.id } };
        }
        return toRF(n, ws.id, !!old?.selected);
      });
      return next.length === prev.length && next.every((n, i) => n === prev[i]) ? prev : next;
    });
  }, [here, ws.id]);

  // ------------------------------------------------------------- viewport
  const zoomVar = (zoom: number) => {
    // rings, strips and labels keep a usable size when the canvas is far away
    root.current?.style.setProperty('--iz', String(Math.min(2.6, Math.max(0.8, 1 / zoom))));
    root.current?.classList.toggle('far', zoom < 0.42);
  };
  const restored = useRef('');
  useEffect(() => {
    const key = `${ws.id}:${floorId}`;
    if (restored.current === key) return;
    restored.current = key;
    const vp = ws.viewport[floorId];
    requestAnimationFrame(() => {
      const done = vp ? rf.setViewport(vp) : here.length ? rf.fitView({ padding: ROOM, maxZoom: 1 }) : rf.setViewport({ x: 80, y: 60, zoom: 0.9 });
      void done.then(() => zoomVar(rf.getZoom()));
    });
  }, [ws.id, floorId]);
  const vpTimer = useRef<number>(undefined);
  const onMove = (_: unknown, vp: Viewport) => zoomVar(vp.zoom);
  const onMoveEnd = (_: unknown, vp: Viewport) => {
    zoomVar(vp.zoom);
    window.clearTimeout(vpTimer.current);
    // while a card fills the view, the place to come back to is the one before it
    if (!expanded.current) vpTimer.current = window.setTimeout(() => op('ws.viewport', { wsId: ws.id, floorId, viewport: vp }), 600);
  };

  const expanded = useRef<{ id: string; back: Viewport } | undefined>(undefined);
  const glide = reduced.matches ? 0 : 380;
  const collapse = () => {
    const e = expanded.current;
    expanded.current = undefined;
    if (e) void rf.setViewport(e.back, { duration: glide });
    return !!e;
  };
  const expand = (id: string) => {
    if (expanded.current?.id === id) { collapse(); return; }
    expanded.current = { id, back: expanded.current?.back ?? rf.getViewport() };
    void rf.fitView({ nodes: [{ id }], duration: glide, maxZoom: 1.6, padding: { top: '76px', bottom: '70px', x: '30px' } });
  };

  useEffect(() => {
    if (!focus) return;
    const n = ws.nodes.find((x) => x.id === focus.id);
    if (!n) return;
    if (n.floorId !== floorId) { setState((s) => ({ currentFloor: { ...s.currentFloor, [ws.id]: n.floorId } })); return; }
    // a stale request (switching floors remounts the canvas) must not steal the view
    if (Date.now() - focus.at > 4000) return;
    const t = setTimeout(() => {
      expanded.current = undefined;
      setNodes((ns) => ns.map((x) => (x.selected === (x.id === n.id) ? x : { ...x, selected: x.id === n.id })));
      void rf.fitView({ nodes: [{ id: n.id }], duration: glide, maxZoom: 1, padding: '12%' });
    }, 60);
    return () => clearTimeout(t);
  }, [focus?.at, floorId]);

  // --------------------------------------------------------------- moving
  const onNodesChange = useCallback((changes: NodeChangeset<RFNode>) => {
    setNodes((ns) => changes.applyTo(ns));
    // remember drags in flight so a server broadcast mid-drag does not snap nodes back;
    // the final position is saved once, in onNodeDragStop
    for (const c of changes) if (c.type === 'position' && c.dragging) held.current.add(c.id);
  }, []);

  const commit = async (moves: Moves) => {
    const ids = Object.keys(moves);
    try {
      await op('node.updateMany', { wsId: ws.id, items: ids.map((nodeId) => ({ nodeId, patch: moves[nodeId] })) });
    } catch (e) { err(e); } finally { ids.forEach((id) => held.current.delete(id)); }
  };

  const onNodeDragStop = useCallback((_: unknown, __: RFNode, dragged: RFNode[]) => {
    void commit(Object.fromEntries(dragged.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }])));
  }, [ws.id]);

  /** Cards glide to their new places, ropes swinging along, and the result is saved as one undo step. */
  const glideTo = (moves: Moves, then?: () => void) => {
    const from = new Map(rf.getNodes().filter((n) => moves[n.id]).map((n) => [n.id, n.position]));
    const todo = [...from].filter(([id, p]) => p.x !== moves[id].x || p.y !== moves[id].y).map(([id]) => id);
    if (!todo.length) return then?.();
    todo.forEach((id) => held.current.add(id));
    const set = (k: number) => setNodes((ns) => ns.map((n) => {
      const a = from.get(n.id), b = moves[n.id];
      return a && b && todo.includes(n.id) ? { ...n, position: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k } } : n;
    }));
    const start = performance.now();
    const step = () => {
      const t = glide ? Math.min(1, (performance.now() - start) / 420) : 1;
      set(1 - (1 - t) ** 3);
      if (t < 1) requestAnimationFrame(step);
      else { void commit(Object.fromEntries(todo.map((id) => [id, moves[id]]))); then?.(); }
    };
    step();
  };

  const boxes = (): Box[] => {
    const sel = getState().selection;
    const cards = rf.getNodes().filter((n) => n.type !== 'drawing');
    const chosen = cards.filter((n) => sel.includes(n.id));
    return (chosen.length > 1 ? chosen : cards).map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 }));
  };
  const layouts = useRef(0);
  const tidy = () => {
    const b = boxes();
    if (b.length < 2) return;
    const lead = here.find((n) => n.type === 'terminal' && (n.data as TerminalData).maestro)?.id;
    const links = ws.edges.map((e) => [e.a, e.b] as [string, string]);
    const all = b.length === here.filter((n) => n.type !== 'drawing').length;
    glideTo(layouts.current++ % 2 ? grid(b) : team(b, links, lead), () => { if (all) void rf.fitView({ duration: glide, padding: ROOM, maxZoom: 1 }); });
  };

  // ----------------------------------------------------- adding, removing
  const add = async (type: PalcoNode['type'], extra: Record<string, unknown> = {}, at?: { x: number; y: number }, tether?: Tether) => {
    try {
      const n = await op<PalcoNode>('node.add', { wsId: ws.id, type, floorId, ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}), ...extra });
      if (tether) {
        const from = here.find((x) => x.id === tether.nodeId);
        if (from && !linkProblem(from.type, type)) await op('edge.add', { wsId: ws.id, a: tether.nodeId, b: n.id, anchorA: tether.anchor });
      }
      if (!at) focusCard(n.id);
      return n;
    } catch (e) { err(e); return undefined; }
  };

  const onBeforeDelete = useCallback(async ({ nodes: ns }: { nodes: RFNode[] }) => {
    const cards = ns.map((n) => (n.data as NodeDataIn).node);
    const agents = cards.filter(needsConfirm);
    if (agents.length) {
      const ok = await dialog(`Remover ${agents.length === 1 ? nameOf(agents[0]) : `${agents.length} agentes`}? O processo é encerrado e a conversa dele termina.`, [], { submit: 'Remover', danger: true });
      if (!ok) return false;
    }
    if (cards.length) await op('node.remove', { wsId: ws.id, nodeId: cards.map((n) => n.id) }).then(() => undoToast(ws.id, cards.length === 1 ? 'Cartão removido.' : `${cards.length} cartões removidos.`), err);
    return false; // the server broadcast removes them
  }, [ws.id]);

  canvas.current = { add, tidy, align: (to) => glideTo(align(boxes(), to)), expand, fit: () => { expanded.current = undefined; void rf.fitView({ duration: glide, padding: ROOM, maxZoom: 1 }); }, zoom: (by) => void rf.zoomTo(rf.getZoom() * by, { duration: 160 }) };
  useEffect(() => () => { canvas.current = undefined; }, []);

  // ------------------------------------------------------------ drawing
  const [stroke, setStroke] = useState<[number, number][]>([]);
  const drawing = tool !== 'select';
  const pointer = (e: React.PointerEvent) => {
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    return [p.x, p.y] as [number, number];
  };
  const finishStroke = async () => {
    const pts = stroke;
    setStroke([]);
    if (pts.length < 2) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    const w = Math.max(10, Math.max(...xs) - minX), h = Math.max(10, Math.max(...ys) - minY);
    const simplified = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1).map(([x, y]) => [Math.round(x - minX), Math.round(y - minY)] as [number, number]);
    const data: DrawingData = { kind: tool as DrawingData['kind'], points: simplified, color: inkColor(), width: 3 };
    await op('node.add', { wsId: ws.id, type: 'drawing', floorId, x: Math.round(minX), y: Math.round(minY), w: Math.round(w), h: Math.round(h), data });
  };
  const screenStroke = stroke.map(([x, y]) => {
    const vp = rf.getViewport();
    return [x * vp.zoom + vp.x, y * vp.zoom + vp.y];
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable],.portal-view,.device-view,.modal,.palette');
      if (typing) return;
      const rope = getState().rope;
      if (e.key === 'Escape') {
        if (menu) setMenu(undefined);
        else if (rope) setState({ rope: undefined });
        else if (!collapse()) setState({ tool: 'select' });
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && rope) { e.preventDefault(); void removeRope(ws.id, rope); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ws.id, menu]);

  const openMenu = useCallback((tether: Tether | undefined, client: { x: number; y: number }, flow: { x: number; y: number }) => {
    setMenu({ x: client.x, y: client.y, fx: flow.x, fy: flow.y, tether });
  }, []);

  return (
    <div className="canvas" ref={root} onPointerDownCapture={(e) => { if (menu && !(e.target as HTMLElement).closest('.ctx-menu')) setMenu(undefined); }}>
      <ReactFlow
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onBeforeDelete={onBeforeDelete}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        onPaneClick={() => getState().rope && setState({ rope: undefined })}
        onPaneContextMenu={(e) => { e.preventDefault(); openMenu(undefined, { x: e.clientX, y: e.clientY }, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })); }}
        onSelectionChange={({ nodes: sel }) => {
          const ids = sel.map((n) => n.id), old = getState().selection;
          // keep the order cards were picked in: the first one is the hub when tying several
          const next = [...old.filter((id) => ids.includes(id)), ...ids.filter((id) => !old.includes(id))];
          if (next.length !== old.length || next.some((id, i) => id !== old[i])) setState({ selection: next, ...(next.length ? { rope: undefined } : {}) });
        }}
        nodesConnectable={false}
        selectionMode={SelectionMode.Partial}
        selectionOnDrag={false}
        panOnScroll
        zoomOnPinch
        panActivationKeyCode={null}
        zoomActivationKeyCode="Meta"
        multiSelectionKeyCode={['Shift', 'Meta']}
        deleteKeyCode={['Backspace', 'Delete']}
        minZoom={0.1}
        maxZoom={2.5}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
        onlyRenderVisibleElements={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="var(--dots)" />
        <RopeLayer ws={ws} floorId={floorId} moved={nodes} onDropEmpty={openMenu} />
        {minimap && <Minimap />}
      </ReactFlow>
      <Toolbar />
      <SelectionBar ws={ws} />
      <ViewControls ws={ws} />

      {drawing && (
        <div
          className="draw-layer"
          onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setStroke([pointer(e)]); }}
          onPointerMove={(e) => {
            if (!stroke.length) return;
            const p = pointer(e);
            setStroke((s) => (tool === 'pen' ? [...s, p] : [s[0], p]));
          }}
          onPointerUp={() => void finishStroke()}
        >
          <svg width="100%" height="100%">
            {screenStroke.length > 1 && (tool === 'rect'
              ? <rect x={Math.min(screenStroke[0][0], screenStroke[1][0])} y={Math.min(screenStroke[0][1], screenStroke[1][1])} width={Math.abs(screenStroke[1][0] - screenStroke[0][0])} height={Math.abs(screenStroke[1][1] - screenStroke[0][1])} rx={8} fill="none" stroke="#3784f4" strokeWidth={3} />
              : <polyline points={screenStroke.map((p) => p.join(',')).join(' ')} fill="none" stroke="#3784f4" strokeWidth={3} strokeLinecap="round" />)}
          </svg>
          <div className="draw-hint">Desenhando ({tool === 'pen' ? 'caneta' : tool === 'arrow' ? 'seta' : 'retângulo'}) — Esc para sair</div>
        </div>
      )}

      {menu && (
        <div className="ctx-menu" ref={(el) => {
          // never open past the edge of the window
          if (!el) return;
          el.style.left = `${Math.min(menu.x, innerWidth - el.offsetWidth - 10)}px`;
          el.style.top = `${Math.max(10, Math.min(menu.y, innerHeight - el.offsetHeight - 10))}px`;
        }}>
          <AddList
            title={menu.tether ? `Criar e ligar a ${nameOf(here.find((n) => n.id === menu.tether!.nodeId) ?? here[0])}` : 'Adicionar aqui'}
            from={menu.tether && here.find((n) => n.id === menu.tether!.nodeId)?.type}
            onPick={(type, extra) => { setMenu(undefined); void add(type, extra, { x: menu.fx, y: menu.fy }, menu.tether); }}
          />
        </div>
      )}

      {here.length === 0 && (
        <div className="onboarding">
          <h2>Palco vazio</h2>
          <p>Coloque o primeiro agente na barra acima, ou clique com o botão direito em qualquer lugar.</p>
          <dl>
            <dt>Ligar</dt><dd>Passe o mouse na borda de um cartão e puxe a corda até outro. Quem está ligado se enxerga.</dd>
            <dt>Pedir</dt><dd>Escreva embaixo e mencione com @. Um agente com coroa manda no andar inteiro.</dd>
            <dt>Achar</dt><dd><kbd>⌘K</kbd> abre qualquer cartão, comando ou ajuste.</dd>
          </dl>
        </div>
      )}
    </div>
  );
}

function Minimap() {
  const statuses = useStore((s) => s.statuses);
  return (
    <MiniMap pannable zoomable position="bottom-left" nodeBorderRadius={14} nodeColor={(n) => {
      const pn = (n.data as NodeDataIn).node;
      if (pn.type === 'note') return noteColor((pn.data as { color: string }).color);
      if (statuses[pn.id] === 'attention') return '#f04668';
      return (pn.data as { color?: string }).color ?? '#8a94a6';
    }} maskColor="var(--mask)" />
  );
}
