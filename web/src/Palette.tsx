import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Cable, Clock, Crown, Drama, Folder, Layers, LayoutGrid, Library, Moon, MessageSquare, Plus, Puzzle, Redo2, Scan, Settings2, Sun, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react';
import { op } from './api';
import { canvas, err, focusCard, linkSelected, nameOf, nextAttention, undo } from './actions';
import { getState, setState, useStore } from './store';
import { AGENT_ICON, iconOf, Tile } from './icons';
import { rank } from './rank';
import { noteColor } from './theme';
import type { TerminalData, Workspace } from './types';

interface Item { id: string; label: string; hint?: string; keys?: string; icon: LucideIcon; color?: string; words?: string; run: () => void }

function build(ws?: Workspace): Item[] {
  const s = getState();
  const out: Item[] = [];
  const waiting = Object.values(s.statuses).filter((x) => x === 'attention').length;
  if (waiting) out.push({ id: 'attention', label: 'Ir para quem precisa de você', hint: `${waiting} esperando`, keys: '⇧⌘A', icon: TriangleAlert, color: '#f04668', run: nextAttention });
  // cards of this workspace first, then the others
  for (const w of [...s.workspaces].sort((a, b) => Number(b.id === ws?.id) - Number(a.id === ws?.id))) {
    for (const n of w.nodes) {
      if (n.type === 'drawing') continue;
      const color = n.type === 'note' ? noteColor((n.data as { color: string }).color) : (n.data as { color?: string }).color ?? '#3784f4';
      out.push({ id: n.id, label: nameOf(n), hint: w.id === ws?.id ? undefined : w.name, words: n.type === 'note' ? (s.notes[n.id] ?? '').slice(0, 2000) : (n.data as TerminalData).command, icon: iconOf(n), color, run: () => { setState({ currentWs: w.id }); focusCard(n.id); } });
    }
  }
  if (ws) {
    for (const p of s.config?.presets ?? []) out.push({ id: `p:${p.id}`, label: `Novo ${p.name}`, hint: p.command || 'terminal', words: 'adicionar criar agente', icon: AGENT_ICON[p.agentType], color: p.color, run: () => void canvas.current?.add('terminal', { presetId: p.id }) });
    out.push(
      { id: 'note', label: 'Nova nota', keys: 'N', icon: Plus, words: 'adicionar criar', run: () => void canvas.current?.add('note') },
      { id: 'portal', label: 'Novo navegador', keys: 'P', icon: Plus, words: 'adicionar criar portal', run: () => void canvas.current?.add('portal') },
      { id: 'tidy', label: 'Organizar cartões', keys: 'G', icon: LayoutGrid, words: 'arrumar alinhar', run: () => canvas.current?.tidy() },
      { id: 'fit', label: 'Ver tudo', keys: '0', icon: Scan, words: 'zoom ajustar', run: () => canvas.current?.fit() },
      { id: 'link', label: 'Ligar os cartões selecionados', keys: '⌥⌘L', icon: Cable, words: 'corda conectar', run: () => void linkSelected(ws.id) },
      { id: 'undo', label: 'Desfazer', keys: '⌘Z', icon: Undo2, run: () => void undo(ws.id) },
      { id: 'redo', label: 'Refazer', keys: '⇧⌘Z', icon: Redo2, run: () => void undo(ws.id, true) },
    );
    for (const f of ws.floors) out.push({ id: `f:${f.id}`, label: `Andar ${f.ground ? 'Térreo' : f.name}`, hint: f.branch, icon: Layers, run: () => setState((x) => ({ currentFloor: { ...x.currentFloor, [ws.id]: f.id } })) });
    for (const t of s.config?.partituras ?? []) out.push({ id: `t:${t.id}`, label: `Montar equipe ${t.name}`, words: 'partitura', icon: Library, run: () => { op('partitura.insert', { wsId: ws.id, floorId: s.currentFloor[ws.id], name: t.name }).catch(err); } });
  }
  for (const w of s.workspaces) if (w.id !== ws?.id) out.push({ id: `w:${w.id}`, label: `Abrir ${w.name}`, hint: 'workspace', icon: Folder, run: () => { setState({ currentWs: w.id }); void op('ws.open', { wsId: w.id }); } });
  const theme = (t: 'light' | 'dark') => () => { op('settings.update', { settings: { theme: t } }).catch(err); };
  const panel = (p: NonNullable<ReturnType<typeof getState>['panel']>) => () => setState({ panel: p });
  out.push(
    { id: 'activity', label: 'Atividade entre os agentes', icon: MessageSquare, run: () => setState({ side: 'activity' }) },
    { id: 'levels', label: 'Níveis de tarefa: qual modelo faz o quê', icon: Crown, words: 'orquestrador dificil facil', run: panel('settings') },
    { id: 'routines', label: 'Rotinas', icon: Clock, words: 'agendar', run: panel('routines') },
    { id: 'roles', label: 'Funções', icon: Drama, words: 'roles critico', run: panel('roles') },
    { id: 'presets', label: 'Agentes prontos', icon: Puzzle, words: 'presets', run: panel('presets') },
    { id: 'settings', label: 'Configurações', keys: '⌘,', icon: Settings2, words: 'nvidia chave tema corda', run: panel('settings') },
    { id: 'light', label: 'Tema claro', icon: Sun, run: theme('light') },
    { id: 'dark', label: 'Tema escuro', icon: Moon, run: theme('dark') },
  );
  return out;
}

export function Palette({ ws }: { ws?: Workspace }) {
  const open = useStore((s) => s.palette);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const items = useMemo(() => (open ? build(ws) : []), [open, ws]);
  const found = useMemo(() => rank(items, q).slice(0, 60), [items, q]);
  // closing hands the keyboard back to where it was, usually a terminal
  const back = useRef<HTMLElement | null>(null);
  if (open && !back.current) back.current = document.activeElement as HTMLElement | null;
  if (!open) back.current = null;
  useEffect(() => { if (open) { setQ(''); setAt(0); } }, [open]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);
  if (!open) return null;
  const close = () => setState({ palette: false });
  const cancel = () => { back.current?.focus?.(); close(); };
  const run = (i?: Item) => { if (!i) return; close(); i.run(); };
  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <div className="palette" role="dialog" aria-label="Buscar e executar">
        <input autoFocus value={q} placeholder="Buscar cartão, comando ou ajuste" spellCheck={false} role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={found[at] && `pal-${at}`}
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'k')) { e.preventDefault(); cancel(); }
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((at + 1) % Math.max(1, found.length)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((at - 1 + found.length) % Math.max(1, found.length)); }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); run(found[at]); }
          }} />
        <ul ref={list} id="palette-list" role="listbox">
          {found.map((i, n) => (
            <li key={i.id} id={`pal-${n}`} role="option" aria-selected={n === at} className={n === at ? 'on' : ''} onMouseMove={() => n !== at && setAt(n)} onClick={() => run(i)}>
              {i.color ? <Tile icon={i.icon} color={i.color} size={22} /> : <span className="tile plain"><i.icon size={15} /></span>}
              <span className="name">{i.label}</span>
              {i.hint && <span className="muted small">{i.hint}</span>}
              {i.keys ? <kbd>{i.keys}</kbd> : n === at && <ArrowRight size={14} className="muted" />}
            </li>
          ))}
          {!found.length && <li className="none muted">Nada com esse nome.</li>}
        </ul>
      </div>
    </div>
  );
}
