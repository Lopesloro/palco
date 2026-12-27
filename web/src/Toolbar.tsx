import { useEffect, useState } from 'react';
import {
  AlignStartHorizontal, AlignStartVertical, Cable, Columns3, LayoutGrid, Map as MapIcon, Minus, MousePointer2, MoveUpRight, PenLine, Plus,
  Redo2, Rows3, Scan, Square, StickyNote, Undo2, Users, Globe, Smartphone, Ellipsis,
} from 'lucide-react';
import { useViewport } from '@xyflow/react';
import { op } from './api';
import { canvas, err, linkSelected, undo } from './actions';
import { setState, useStore } from './store';
import { AGENT_ICON, Tile } from './icons';
import { linkProblem } from './rope';
import { Icon } from './ui';
import type { NodeType, PalcoNode, Preset, Workspace } from './types';

type Pick = (type: PalcoNode['type'], extra?: Record<string, unknown>) => void;
const NONE: Preset[] = [];

/** Everything that can be put on the canvas, in one list. `from` hides what a rope from that card cannot reach. */
export function AddList({ title, from, onPick }: { title: string; from?: NodeType; onPick: Pick }) {
  const presets = useStore((s) => s.config?.presets ?? NONE);
  const [all, setAll] = useState(false);
  const shown = presets.filter((p) => all || p.quickStart);
  const ok = (t: NodeType) => !from || !linkProblem(from, t);
  return (
    <div className="add-list">
      <div className="menu-title">{title}</div>
      {shown.map((p) => (
        <button key={p.id} onClick={() => onPick('terminal', { presetId: p.id })}>
          <Tile icon={AGENT_ICON[p.agentType]} color={p.color} /> <b>{p.name}</b> <span className="muted">{p.command || 'terminal do sistema'}</span>
        </button>
      ))}
      {!all && shown.length < presets.length && <button onClick={() => setAll(true)}><Ellipsis size={18} /> <b>Mais {presets.length - shown.length}</b></button>}
      <hr />
      {ok('note') && <button onClick={() => onPick('note')}><Tile icon={StickyNote} color="#f5b301" /> <b>Nota</b> <span className="muted">texto que os agentes leem</span></button>}
      {ok('portal') && <button onClick={() => onPick('portal')}><Tile icon={Globe} color="#3784f4" /> <b>Navegador</b> <span className="muted">você e os agentes usam</span></button>}
      {ok('device') && <button onClick={() => onPick('device', { data: { name: 'Android', platform: 'android' } })}><Tile icon={Smartphone} color="#12b76a" /> <b>Android</b> <span className="muted">celular ou emulador</span></button>}
      {ok('device') && <button onClick={() => onPick('device', { data: { name: 'iPhone', platform: 'ios' } })}><Tile icon={Smartphone} color="#8a94a6" /> <b>Simulador iOS</b> <span className="muted">precisa do Xcode</span></button>}
    </div>
  );
}

/** The fixed bar at the top: one click puts a card on the canvas, no dialogs. */
export function Toolbar() {
  const tool = useStore((s) => s.tool);
  const presets = useStore((s) => s.config?.presets ?? NONE);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!more) return;
    const close = () => setMore(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [more]);
  const add: Pick = (type, extra) => { setMore(false); void canvas.current?.add(type, extra); };
  return (
    <div className="toolbar" onClick={(e) => e.stopPropagation()}>
      {presets.filter((p) => p.quickStart).map((p) => (
        <button key={p.id} className="tool" data-tip={p.name} aria-label={`Adicionar ${p.name}`} onClick={() => add('terminal', { presetId: p.id })}>
          <Tile icon={AGENT_ICON[p.agentType]} color={p.color} size={24} />
        </button>
      ))}
      <span className="sep" />
      <button className="tool" data-tip="Nota (N)" aria-label="Adicionar nota" onClick={() => add('note')}><StickyNote size={18} /></button>
      <button className="tool" data-tip="Navegador (P)" aria-label="Adicionar navegador" onClick={() => add('portal')}><Globe size={18} /></button>
      <button className={`tool ${more ? 'on' : ''}`} data-tip="Tudo que dá para adicionar" aria-label="Mais opções" onClick={() => setMore(!more)}><Plus size={18} /></button>
      <span className="sep" />
      {([['select', MousePointer2, 'Selecionar (V)'], ['pen', PenLine, 'Caneta (D)'], ['arrow', MoveUpRight, 'Seta (A)'], ['rect', Square, 'Retângulo (R)']] as const).map(([t, I, tip]) => (
        <button key={t} className={`tool ${tool === t ? 'on' : ''}`} data-tip={tip} aria-label={tip} onClick={() => setState({ tool: t })}><I size={18} /></button>
      ))}
      {more && <div className="menu"><AddList title="Adicionar" onPick={add} /></div>}
    </div>
  );
}

/** Appears while two or more cards are selected. */
export function SelectionBar({ ws }: { ws: Workspace }) {
  const selection = useStore((s) => s.selection);
  const cards = ws.nodes.filter((n) => selection.includes(n.id) && n.type !== 'drawing');
  if (cards.length < 2) return null;
  const members = cards.filter((n) => n.type === 'terminal').map((n) => n.id);
  return (
    <div className="selection-bar">
      <b>{cards.length} cartões</b>
      <button onClick={() => void linkSelected(ws.id)}><Cable size={15} /> Ligar</button>
      <button onClick={() => canvas.current?.tidy()}><LayoutGrid size={15} /> Organizar</button>
      {members.length > 1 && <button onClick={() => op('band.create', { wsId: ws.id, name: 'Banda', members }).catch(err)}><Users size={15} /> Agrupar</button>}
      <span className="sep" />
      <Icon title="Em linha" onClick={() => canvas.current?.align('row')}><Columns3 size={15} /></Icon>
      <Icon title="Em coluna" onClick={() => canvas.current?.align('column')}><Rows3 size={15} /></Icon>
      <Icon title="Alinhar à esquerda" onClick={() => canvas.current?.align('left')}><AlignStartVertical size={15} /></Icon>
      <Icon title="Alinhar no topo" onClick={() => canvas.current?.align('top')}><AlignStartHorizontal size={15} /></Icon>
    </div>
  );
}

const ZERO = { undo: 0, redo: 0 };

/** Bottom corner: undo, tidy, map and zoom. */
export function ViewControls({ ws }: { ws: Workspace }) {
  const { zoom } = useViewport();
  const history = useStore((s) => s.history[ws.id] ?? ZERO);
  const minimap = useStore((s) => s.minimap);
  return (
    <div className="view-controls">
      <Icon title="Desfazer (⌘Z)" disabled={!history.undo} onClick={() => void undo(ws.id)}><Undo2 size={16} /></Icon>
      <Icon title="Refazer (⇧⌘Z)" disabled={!history.redo} onClick={() => void undo(ws.id, true)}><Redo2 size={16} /></Icon>
      <span className="sep" />
      <Icon title="Organizar (G): equipe, depois grade" onClick={() => canvas.current?.tidy()}><LayoutGrid size={16} /></Icon>
      <Icon title="Mapa (M)" active={minimap} onClick={() => setState({ minimap: !minimap })}><MapIcon size={16} /></Icon>
      <Icon title="Ver tudo (0)" onClick={() => canvas.current?.fit()}><Scan size={16} /></Icon>
      <span className="sep" />
      <Icon title="Diminuir" onClick={() => canvas.current?.zoom(1 / 1.25)}><Minus size={16} /></Icon>
      <span className="zoom">{Math.round(zoom * 100)}%</span>
      <Icon title="Aumentar" onClick={() => canvas.current?.zoom(1.25)}><Plus size={16} /></Icon>
    </div>
  );
}
