import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { NodeResizer, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  ArrowLeft, ArrowRight, Circle, CircleStop, Crown, Eye, Globe, Lock, LockOpen, Maximize2, Pencil, Plus, RotateCw, ScanEye, Send, SlidersHorizontal,
  Smartphone, StickyNote, Triangle, Users, X,
} from 'lucide-react';
import { cli, onMessage, op, send } from '../api';
import { canvas, err, focusCard, nameOf, needsConfirm, undoToast } from '../actions';
import { getState, pairKey, setState, toast, useStore } from '../store';
import { iconOf, AGENT_ICON, Tile } from '../icons';
import { pullRope } from '../Ropes';
import { noteColor } from '../theme';
import { Icon, Markdown, StatusDot, STATUS_LABEL, dialog, useDebounced } from '../ui';
import { XTerm } from './XTerm';
import { ChatView } from './ChatView';
import { Assistant } from '../Assistant';
import type { BandData, DeviceData, DrawingData, NoteData, PalcoNode, PortalData, TerminalData } from '../types';

export interface NodeDataIn<T = unknown> {
  node: PalcoNode<T>;
  wsId: string;
  [k: string]: unknown;
}

/** The strip around the card where ropes are pulled from: any point, on any side. */
const RopeZone = memo(function RopeZone({ id }: { id: string }) {
  const follow = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const flat = r.width > r.height;
    e.currentTarget.style.setProperty('--p', `${(flat ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height) * 100}%`);
  };
  return (
    <div className="rope-zone nodrag nopan">
      {(['t', 'r', 'b', 'l'] as const).map((side) => (
        <div key={side} className={`strip ${side}`} title="Puxe uma corda daqui" onPointerMove={follow} onPointerLeave={(e) => e.currentTarget.style.removeProperty('--p')} onPointerDown={(e) => pullRope.current?.(id, e)}><i /></div>
      ))}
    </div>
  );
});

const saveSize = (wsId: string, id: string) => (_: unknown, p: { x: number; y: number; width: number; height: number }) => {
  op('node.update', { wsId, nodeId: id, patch: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) } }).catch(err);
};

function Frame({ id, wsId, selected, className, style, min, ratio, children }: {
  id: string; wsId: string; selected?: boolean; className: string; style?: CSSProperties; min: [number, number]; ratio?: boolean; children: ReactNode;
}) {
  return (
    <>
      <RopeZone id={id} />
      <NodeResizer isVisible={selected} minWidth={min[0]} minHeight={min[1]} keepAspectRatio={ratio} onResizeEnd={saveSize(wsId, id)} />
      <div className={`card ${className} ${selected ? 'sel' : ''}`} style={style}>{children}</div>
    </>
  );
}

const expandOnDouble = (id: string) => (e: React.MouseEvent) => {
  if (!(e.target as HTMLElement).closest('button,input,select,.title')) canvas.current?.expand(id);
};

/** Double click to rename in place; Enter saves, Esc gives up. */
function Title({ wsId, node }: { wsId: string; node: PalcoNode<{ name: string }> }) {
  const [draft, setDraft] = useState<string>();
  if (draft === undefined) return <b className="title" title="Duplo clique para renomear" onDoubleClick={() => setDraft(node.data.name)}>{node.data.name}</b>;
  const done = (save: boolean) => {
    setDraft(undefined);
    const name = draft.trim();
    if (save && name && name !== node.data.name) void update(wsId, node.id, { name });
  };
  return (
    <input className="title-edit nodrag" autoFocus value={draft} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} />
  );
}

/** Ids of the cards wired to this one (ropes and band mates). A string, so it only changes when the links do. */
const linkIds = (wsId: string, nodeId: string) => {
  const ws = getState().workspaces.find((w) => w.id === wsId);
  if (!ws) return '';
  const ids = new Set<string>();
  for (const e of ws.edges) { if (e.a === nodeId) ids.add(e.b); if (e.b === nodeId) ids.add(e.a); }
  for (const b of ws.nodes) if (b.type === 'band') {
    const m = (b.data as BandData).members;
    if (m.includes(nodeId)) m.forEach((x) => x !== nodeId && ids.add(x));
  }
  return ws.nodes.filter((n) => ids.has(n.id)).map((n) => `${n.id}:${nameOf(n)}`).join('\n');
};

function LinksBar({ wsId, nodeId, empty }: { wsId: string; nodeId: string; empty: string }) {
  const key = useStore(() => linkIds(wsId, nodeId));
  const hot = useStore((s) => Object.keys(s.pulses).filter((k) => k.includes(nodeId)).join(' '));
  const links = useMemo(() => {
    const ids = key.split('\n').map((l) => l.split(':')[0]);
    return getState().workspaces.find((w) => w.id === wsId)?.nodes.filter((n) => ids.includes(n.id)) ?? [];
  }, [key, wsId]);
  if (!links.length) return <div className="links"><span className="muted">{empty}</span></div>;
  return (
    <div className="links">
      {links.map((l) => {
        const I = iconOf(l);
        return (
          <button key={l.id} className={`chip ${hot.includes(pairKey(l.id, nodeId)) ? 'hot' : ''}`} title={`Ir até ${nameOf(l)}`} onClick={() => focusCard(l.id)}>
            <I size={12} /> {nameOf(l)}
          </button>
        );
      })}
    </div>
  );
}

const update = (wsId: string, nodeId: string, data: Record<string, unknown>) => op('node.update', { wsId, nodeId, patch: { data } }).catch(err);

/** Everything comes back with undo, so only a running agent asks first. */
async function remove(wsId: string, node: PalcoNode) {
  if (needsConfirm(node) && !await dialog(`Remover ${nameOf(node)}? O processo é encerrado e a conversa dele termina.`, [], { submit: 'Remover', danger: true })) return;
  await op('node.remove', { wsId, nodeId: node.id }).then(() => undoToast(wsId, `${nameOf(node)} removido.`), err);
}

const ExpandButton = ({ id }: { id: string }) => <Icon title="Encher a tela (F). Esc volta" onClick={() => canvas.current?.expand(id)}><Maximize2 size={14} /></Icon>;
const RemoveButton = ({ wsId, node }: { wsId: string; node: PalcoNode }) => <Icon title="Remover" onClick={() => void remove(wsId, node)}><X size={15} /></Icon>;

// ------------------------------------------------------------------ terminal
export const TerminalNode = memo(({ data, selected }: NodeProps) => {
  const { node, wsId } = data as NodeDataIn<TerminalData>;
  const d = node.data;
  const status = useStore((s) => s.statuses[node.id]) ?? 'exited';
  const role = useStore((s) => (d.roleId ? [...(s.workspaces.find((w) => w.id === wsId)?.roles ?? []), ...(s.config?.roles ?? [])].find((r) => r.id === d.roleId)?.name : undefined));
  const why = useStore((s) => s.attention[node.id]);
  const helper = useStore((s) => s.helper);
  const shell = d.agentType === 'shell';
  return (
    <Frame id={node.id} wsId={wsId} selected={selected} className={`terminal st-${status}`} style={{ ['--accent' as string]: d.color }} min={[360, 200]}>
      <header className="drag-handle" onDoubleClick={expandOnDouble(node.id)}>
        <Tile icon={AGENT_ICON[d.agentType] ?? AGENT_ICON.custom} color={d.color} emoji={d.icon} size={22} />
        <Title wsId={wsId} node={node} />
        {d.maestro && <span className="crown" title="Orquestrador: enxerga e coordena os agentes deste andar"><Crown size={13} /></span>}
        {role && <span className="tag">{role}</span>}
        <span className={`status st-${status}`}><StatusDot status={status} /> {STATUS_LABEL[status]}</span>
        <span className="spacer" />
        <div className="seg mini nodrag">
          <button className={!d.chat ? 'on' : ''} onClick={() => d.chat && update(wsId, node.id, { chat: false })}>Terminal</button>
          <button className={d.chat ? 'on' : ''} onClick={() => !d.chat && update(wsId, node.id, { chat: true })}>Conversa</button>
        </div>
        <span className="acts">
          {helper && !shell && <Icon title="Ombro: resumir o que este agente fez" onClick={() => op('ombro.now', { nodeId: node.id }).then(() => setState({ side: 'ombro' })).catch((e) => toast((e as Error).message, 'Ombro'))}><ScanEye size={14} /></Icon>}
          <Icon title="Interromper (Ctrl-C)" onClick={() => op('node.interrupt', { nodeId: node.id }).catch(err)}><CircleStop size={14} /></Icon>
          <Icon title="Reiniciar processo" onClick={() => op('node.restart', { nodeId: node.id }).catch(err)}><RotateCw size={14} /></Icon>
          <Icon title="Ajustes deste cartão, no painel ao lado" onClick={() => { setState({ side: 'card' }); focusCard(node.id); }}><SlidersHorizontal size={14} /></Icon>
          <ExpandButton id={node.id} />
        </span>
        <RemoveButton wsId={wsId} node={node} />
      </header>
      {status === 'attention' && <div className="attention-bar"><b>{d.name} precisa de você:</b> {why ?? 'espera uma resposta'}. Responda abaixo; até lá, nada é enviado para ele.</div>}
      <LinksBar wsId={wsId} nodeId={node.id} empty={d.maestro ? 'Enxerga todos os agentes deste andar' : 'Puxe uma corda da borda para ligar'} />
      <div className="body">{d.chat ? <ChatView id={node.id} name={d.name} /> : <XTerm id={node.id} />}</div>
      {shell && !d.chat && <Assistant nodeId={node.id} />}
    </Frame>
  );
});

// ---------------------------------------------------------------------- note
export const NoteNode = memo(({ data, selected }: NodeProps) => {
  const { node, wsId } = data as NodeDataIn<NoteData>;
  const d = node.data;
  const remote = useStore((s) => s.notes[node.id]);
  const [text, setText] = useState(remote ?? '');
  const [editing, setEditing] = useState(!d.preview);
  const focused = useRef(false);
  useEffect(() => {
    if (remote === undefined) op<string>('note.read', { wsId, nodeId: node.id }).then((c) => setState((s) => ({ notes: { ...s.notes, [node.id]: c } }))).catch(() => {});
  }, [wsId, node.id, remote]);
  useEffect(() => { if (!focused.current && remote !== undefined) setText(remote); }, [remote]);
  const save = useDebounced((v: string) => op('note.write', { wsId, nodeId: node.id, content: v }), 400);
  const bg = noteColor(d.color);
  return (
    <Frame id={node.id} wsId={wsId} selected={selected} className="note" style={{ ['--note' as string]: bg }} min={[180, 120]}>
      <header className="drag-handle" onDoubleClick={expandOnDouble(node.id)}>
        <StickyNote size={15} />
        <Title wsId={wsId} node={node} />
        {d.stack && <span className="tag">{d.stack}</span>}
        <span className="spacer" />
        <Icon title={d.locked ? 'Destrancar (agentes podem editar)' : 'Trancar (agentes só leem)'} onClick={() => update(wsId, node.id, { locked: !d.locked })}>{d.locked ? <Lock size={14} /> : <LockOpen size={14} />}</Icon>
        <Icon title={editing ? 'Visualizar' : 'Editar'} onClick={() => { setEditing(!editing); update(wsId, node.id, { preview: editing }); }}>{editing ? <Eye size={14} /> : <Pencil size={14} />}</Icon>
        <Icon title="Enviar o conteúdo aos agentes ligados a esta nota" onClick={() => op<number>('node.sendNote', { nodeId: node.id }).then((n) => toast(`Nota enviada a ${n} agente(s).`, d.name)).catch((e) => toast((e as Error).message, d.name))}><Send size={14} /></Icon>
        <ExpandButton id={node.id} />
        <RemoveButton wsId={wsId} node={node} />
      </header>
      <LinksBar wsId={wsId} nodeId={node.id} empty="Puxe uma corda até um agente para ele ler" />
      <div className="body nodrag nowheel">
        {editing ? (
          <textarea
            value={text}
            placeholder="Markdown…"
            onFocus={() => { focused.current = true; }}
            onBlur={() => { focused.current = false; }}
            onChange={(e) => { setText(e.target.value); save(e.target.value); }}
          />
        ) : (
          <div className="note-preview" onDoubleClick={() => setEditing(true)}>
            {text.trim() ? <Markdown src={text} /> : <span className="muted">Nota vazia. Duplo clique para escrever.</span>}
          </div>
        )}
      </div>
    </Frame>
  );
});

// -------------------------------------------------------------------- portal
/** Asks for live pictures only while the card is on screen in a visible tab: each one costs the Mac work. */
function useWatch(id: string, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    let near = false, on = false;
    const sync = () => {
      const want = near && !document.hidden;
      if (want !== on) { on = want; send({ t: want ? 'watch' : 'unwatch', id }); }
    };
    const io = new IntersectionObserver(([e]) => { near = e.isIntersecting; sync(); });
    io.observe(ref.current!);
    document.addEventListener('visibilitychange', sync);
    const off = onMessage((m) => { if (m.t === 'open') { on = false; sync(); } }); // the server forgot this tab
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', sync); off(); if (on) send({ t: 'unwatch', id }); };
  }, [id]);
}

export const PortalNode = memo(({ data, selected }: NodeProps) => {
  const { node, wsId } = data as NodeDataIn<PortalData>;
  const d = node.data;
  const img = useRef<HTMLImageElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState(d.url);
  const [err, setErr] = useState('');
  const [hasFrame, setHasFrame] = useState(false);
  useEffect(() => setUrl(d.url), [d.url]);

  useEffect(() => {
    const off = onMessage((m) => {
      if (m.id !== node.id) return;
      if (m.t === 'frame' && img.current) { img.current.src = `data:image/jpeg;base64,${m.data}`; setHasFrame(true); setErr(''); }
      if (m.t === 'portal-error') setErr(m.error);
    });
    return () => { off(); };
  }, [node.id]);
  useWatch(node.id, body);

  // keep the remote viewport equal to the on-screen size so pixels map 1:1
  const pushViewport = useDebounced((w: number, h: number) => send({ t: 'portal-viewport', id: node.id, width: w, height: h }), 500);
  useEffect(() => {
    const el = body.current!;
    const ro = new ResizeObserver(() => {
      if (d.ua && d.ua !== 'desktop') return;
      const w = el.offsetWidth, h = el.offsetHeight;
      if (w > 50 && h > 50 && (Math.abs(w - d.viewport.width) > 2 || Math.abs(h - d.viewport.height) > 2)) pushViewport(w, h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [node.id, d.ua, d.viewport.width, d.viewport.height]);

  const pt = (e: React.MouseEvent | React.WheelEvent) => {
    const r = img.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * d.viewport.width, y: ((e.clientY - r.top) / r.height) * d.viewport.height };
  };
  const input = (ev: Record<string, unknown>) => send({ t: 'portal-input', id: node.id, ev });
  const lastMove = useRef(0);
  const btn = (b: number) => (b === 2 ? 'right' : b === 1 ? 'middle' : 'left');

  return (
    <Frame id={node.id} wsId={wsId} selected={selected} className="portal" min={[320, 240]}>
      <header className="drag-handle" onDoubleClick={expandOnDouble(node.id)}>
        <Tile icon={Globe} color="#3784f4" size={22} />
        <Title wsId={wsId} node={node} />
        <Icon title="Voltar" onClick={() => input({ kind: 'back' })}><ArrowLeft size={15} /></Icon>
        <Icon title="Avançar" onClick={() => input({ kind: 'forward' })}><ArrowRight size={15} /></Icon>
        <Icon title="Recarregar" onClick={() => input({ kind: 'reload' })}><RotateCw size={14} /></Icon>
        <form className="urlbar nodrag" onSubmit={(e) => { e.preventDefault(); input({ kind: 'navigate', url }); }}>
          <input autoFocus={!d.url} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Endereço ou localhost:3000" spellCheck={false} />
        </form>
        <select className="mini nodrag" value={d.ua ?? 'desktop'} title="Dispositivo" onChange={(e) => void fetchUa(node.id, e.target.value)}>
          <option value="desktop">desktop</option><option value="ios">iPhone</option><option value="android">Android</option>
        </select>
        <ExpandButton id={node.id} />
        <RemoveButton wsId={wsId} node={node} />
      </header>
      <div
        className="body portal-view nodrag nowheel nopan"
        ref={body}
        tabIndex={0}
        onMouseDown={(e) => { e.currentTarget.focus(); if (img.current) input({ kind: 'down', ...pt(e), button: btn(e.button) }); }}
        onMouseUp={(e) => img.current && input({ kind: 'up', ...pt(e), button: btn(e.button) })}
        onMouseMove={(e) => { const t = performance.now(); if (img.current && t - lastMove.current > 40) { lastMove.current = t; input({ kind: 'move', ...pt(e) }); } }}
        onWheel={(e) => img.current && input({ kind: 'wheel', ...pt(e), dx: e.deltaX, dy: e.deltaY })}
        onContextMenu={(e) => e.preventDefault()}
        onPaste={(e) => { e.preventDefault(); input({ kind: 'text', text: e.clipboardData.getData('text') }); }}
        onKeyUp={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // keys belong to the page: never let React Flow see Backspace/Delete and remove this card
          e.stopPropagation();
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') return; // let paste event fire
          e.preventDefault();
          const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && e.key.length > 1 && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
          input({ kind: 'key', key: e.key === ' ' ? ' ' : e.key, mods });
        }}
      >
        <img ref={img} alt="" draggable={false} style={{ aspectRatio: `${d.viewport.width} / ${d.viewport.height}`, opacity: hasFrame ? 1 : 0 }} />
        {!hasFrame && <div className="portal-wait">{err ? `Erro: ${err}` : d.url ? 'Abrindo navegador…' : 'Digite um endereço acima.'}</div>}
      </div>
    </Frame>
  );
});

async function fetchUa(nodeId: string, ua: string) {
  const r = await cli(['portal', 'ua', nameOfNode(nodeId), ua]);
  if (r.code) toast(r.out, 'Portal');
}

function nameOfNode(id: string) {
  for (const w of getState().workspaces) {
    const n = w.nodes.find((x) => x.id === id);
    if (n) return `${(n.data as { name: string }).name} @ ${w.name}`;
  }
  return '';
}

// ---------------------------------------------------------------------- band
export const BandNode = memo(({ data, selected }: NodeProps) => {
  const { node, wsId } = data as NodeDataIn<BandData>;
  const d = node.data;
  const ws = useStore((s) => s.workspaces.find((w) => w.id === wsId));
  const statuses = useStore((s) => s.statuses);
  const rf = useReactFlow();
  const members = useMemo(() => d.members.map((id) => ws?.nodes.find((n) => n.id === id)).filter(Boolean) as PalcoNode<TerminalData>[], [d.members, ws]);
  const addSelected = () => {
    const sel = rf.getNodes().filter((n) => n.selected && n.type === 'terminal' && !d.members.includes(n.id)).map((n) => n.id);
    if (!sel.length) return toast('Selecione terminais no canvas (Shift+clique) e clique de novo.', 'Band');
    void op('band.setMembers', { wsId, bandId: node.id, members: [...d.members, ...sel] }).catch((e) => toast((e as Error).message));
  };
  const busy = members.filter((m) => statuses[m.id] === 'busy').length;
  return (
    <Frame id={node.id} wsId={wsId} selected={selected} className="band" style={{ ['--accent' as string]: d.color }} min={[200, 120]}>
      <header className="drag-handle" onDoubleClick={expandOnDouble(node.id)}>
        <Tile icon={Users} color={d.color} emoji={d.icon} size={22} />
        <Title wsId={wsId} node={node} />
        <span className="muted small">{busy}/{members.length} trabalhando</span>
        <span className="spacer" />
        <Icon title="Adicionar terminais selecionados" onClick={addSelected}><Plus size={15} /></Icon>
        <ExpandButton id={node.id} />
        <RemoveButton wsId={wsId} node={node} />
      </header>
      <ul className="body band-list nodrag nowheel">
        {[...members].sort((a, b) => Number(!!b.data.maestro) - Number(!!a.data.maestro)).map((m) => (
          <li key={m.id} onClick={() => focusCard(m.id)}>
            <StatusDot status={statuses[m.id]} />
            <span>{m.data.name}{m.data.maestro && <Crown size={12} />}</span>
            <span className="muted small">{STATUS_LABEL[statuses[m.id] ?? 'exited']}</span>
            <b className="x" title="Tirar da band" onClick={(e) => { e.stopPropagation(); void op('band.setMembers', { wsId, bandId: node.id, members: d.members.filter((x) => x !== m.id) }); }}>×</b>
          </li>
        ))}
      </ul>
    </Frame>
  );
});

// ------------------------------------------------------------------- drawing
export const DrawingNode = memo(({ data, selected }: NodeProps) => {
  const { node } = data as NodeDataIn<DrawingData>;
  const d = node.data;
  const pts = d.points;
  let shape: React.ReactNode = null;
  if (d.kind === 'rect' && pts.length >= 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    shape = <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(b[0] - a[0])} height={Math.abs(b[1] - a[1])} rx={8} />;
  } else if (d.kind === 'arrow' && pts.length >= 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const h = 14 + d.width * 2;
    const p1 = [b[0] - h * Math.cos(ang - 0.45), b[1] - h * Math.sin(ang - 0.45)];
    const p2 = [b[0] - h * Math.cos(ang + 0.45), b[1] - h * Math.sin(ang + 0.45)];
    shape = <><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} /><polyline points={`${p1.join(',')} ${b.join(',')} ${p2.join(',')}`} /></>;
  } else {
    shape = <polyline points={pts.map((p) => p.join(',')).join(' ')} />;
  }
  return (
    <svg className={`drawing ${selected ? 'sel' : ''}`} width={node.w} height={node.h} style={{ overflow: 'visible' }}>
      <g fill="none" stroke={d.color} strokeWidth={d.width} strokeLinecap="round" strokeLinejoin="round">{shape}</g>
    </svg>
  );
});


// -------------------------------------------------------------------- device
export const DeviceNode = memo(({ data, selected }: NodeProps) => {
  const { node, wsId } = data as NodeDataIn<DeviceData>;
  const d = node.data;
  const img = useRef<HTMLImageElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState('');
  const [size, setSize] = useState<{ w: number; h: number }>();
  const down = useRef<{ x: number; y: number; t: number } | undefined>(undefined);
  useEffect(() => {
    const off = onMessage((m) => {
      if (m.id !== node.id) return;
      if (m.t === 'frame' && img.current) {
        img.current.src = `data:image/${m.fmt === 'png' ? 'png' : 'jpeg'};base64,${m.data}`;
        setErr('');
      }
      if (m.t === 'portal-error') setErr(m.error);
    });
    return () => { off(); };
  }, [node.id]);
  useWatch(node.id, screen);
  const pt = (e: React.MouseEvent) => {
    const r = img.current!.getBoundingClientRect();
    const w = img.current!.naturalWidth, h = img.current!.naturalHeight;
    return { x: ((e.clientX - r.left) / r.width) * w, y: ((e.clientY - r.top) / r.height) * h };
  };
  const input = (ev: Record<string, unknown>) => send({ t: 'device-input', id: node.id, ev });
  return (
    <Frame id={node.id} wsId={wsId} selected={selected} className="device" min={[220, 360]} ratio>
      <header className="drag-handle" onDoubleClick={expandOnDouble(node.id)}>
        <Tile icon={Smartphone} color="#12b76a" size={22} />
        <Title wsId={wsId} node={node} />
        <span className="tag">{d.platform === 'ios' ? 'Simulador iOS' : 'Android'}</span>
        <span className="spacer" />
        {d.platform === 'android' && <>
          <Icon title="Voltar" onClick={() => input({ kind: 'key', key: 'back' })}><Triangle size={13} style={{ rotate: '-90deg' }} /></Icon>
          <Icon title="Início" onClick={() => input({ kind: 'key', key: 'home' })}><Circle size={13} /></Icon>
        </>}
        <ExpandButton id={node.id} />
        <RemoveButton wsId={wsId} node={node} />
      </header>
      <LinksBar wsId={wsId} nodeId={node.id} empty="Puxe uma corda até um agente para ele operar o aparelho" />
      <div
        ref={screen}
        className="body device-view nodrag nowheel nopan"
        tabIndex={0}
        onMouseDown={(e) => { if (img.current?.naturalWidth) down.current = { ...pt(e), t: Date.now() }; }}
        onMouseUp={(e) => {
          if (!down.current || !img.current?.naturalWidth) return;
          const p = pt(e), s = down.current;
          down.current = undefined;
          if (Math.hypot(p.x - s.x, p.y - s.y) > 20) input({ kind: 'swipe', x: Math.round(s.x), y: Math.round(s.y), x2: Math.round(p.x), y2: Math.round(p.y) });
          else input({ kind: 'tap', x: p.x, y: p.y });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (e.key.length === 1) input({ kind: 'text', text: e.key });
          else input({ kind: 'key', key: { Backspace: 'delete', Enter: 'enter', Escape: 'back', Tab: 'tab', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key] ?? e.key });
        }}
        onKeyUp={(e) => e.stopPropagation()}
      >
        <img ref={img} alt="" draggable={false} onLoad={() => img.current && setSize({ w: img.current.naturalWidth, h: img.current.naturalHeight })} style={{ opacity: size ? 1 : 0 }} />
        {!size && <div className="portal-wait">{err ? <span>{err}</span> : 'Conectando ao aparelho…'}</div>}
      </div>
    </Frame>
  );
});

export const nodeTypes = { terminal: TerminalNode, note: NoteNode, portal: PortalNode, band: BandNode, drawing: DrawingNode, device: DeviceNode };
