import { useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { op, token } from './api';
import { currentFloorId, currentWorkspace, getState, setState, toast, useStore, type State } from './store';
import { Clock, Crown, Drama, CircleQuestionMark, Layers, Library, Plus, Puzzle, Search, Settings2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { canvas, err, focusCard, linkSelected, nextAttention, undo } from './actions';
import { Canvas } from './Canvas';
import { Palette } from './Palette';
import { AGENT_ICON, Tile } from './icons';
import { useTheme } from './theme';
import { Composer } from './Composer';
import { Panel } from './Panels';
import { ComputerBar, SidePanel } from './SidePanel';
import { DialogHost, StatusDot, STATUS_LABEL, dialog } from './ui';
import type { Floor, PalcoNode, TerminalData, Workspace } from './types';

const PANELS: [NonNullable<State['panel']>, string, LucideIcon][] = [
  ['routines', 'Rotinas', Clock], ['roles', 'Funções', Drama], ['presets', 'Agentes prontos', Puzzle],
  ['partituras', 'Partituras', Library], ['settings', 'Configurações', Settings2], ['help', 'Ajuda', CircleQuestionMark],
];

async function newWorkspace() {
  const home = getState().home;
  const r = await dialog('Novo workspace', [
    { key: 'name', label: 'Nome', placeholder: 'Meu projeto' },
    { key: 'dir', label: 'Pasta do projeto', value: home, hint: 'Os terminais começam aqui. Andares com git usam esta pasta.' },
  ], { submit: 'Criar' });
  if (!r?.name) return;
  const ws = await op<Workspace>('ws.create', { name: r.name, dir: r.dir || home }).catch(err);
  if (ws) setState({ currentWs: ws.id });
}

async function workspaceMenu(ws: Workspace) {
  const r = await dialog(`Workspace ${ws.name}`, [
    { key: 'name', label: 'Nome', value: ws.name },
    { key: 'dir', label: 'Pasta', value: ws.dir },
    { key: 'delete', label: 'Apagar este workspace (encerra os terminais; não toca nos arquivos do projeto)', type: 'checkbox', value: 'false' },
  ], { submit: 'Aplicar' });
  if (!r) return;
  if (r.delete === 'true') {
    if (await dialog(`Apagar "${ws.name}" de vez?`, [], { submit: 'Apagar', danger: true })) await op('ws.delete', { wsId: ws.id }).catch(err);
    return;
  }
  if (r.name !== ws.name) await op('ws.rename', { wsId: ws.id, name: r.name }).catch(err);
  if (r.dir !== ws.dir) await op('ws.setDir', { wsId: ws.id, dir: r.dir }).catch(err);
}

function Sidebar({ ws, floorId }: { ws?: Workspace; floorId?: string }) {
  const workspaces = useStore((s) => s.workspaces);
  const statuses = useStore((s) => s.statuses);
  const connected = useStore((s) => s.connected);
  const version = useStore((s) => s.version);
  const panel = useStore((s) => s.panel);
  const agents = useMemo(() => (ws?.nodes.filter((n) => n.type === 'terminal') ?? []) as PalcoNode<TerminalData>[], [ws]);
  const toggle = (p: State['panel']) => setState({ panel: panel === p ? undefined : p });
  return (
    <nav className="sidebar">
      <div className="brand"><Logo /> Palco <span className={`conn ${connected ? 'on' : ''}`} title={connected ? 'Conectado' : 'Reconectando'} /></div>
      <button className="search" onClick={() => setState({ palette: true })}><Search size={14} /> Buscar ou executar <kbd>⌘K</kbd></button>
      <h5>Workspaces <button className="icon-btn" title="Novo workspace" aria-label="Novo workspace" onClick={() => void newWorkspace()}><Plus size={14} /></button></h5>
      <ul className="ws-list">
        {workspaces.map((w, i) => {
          const terms = w.nodes.filter((n) => n.type === 'terminal');
          const busy = terms.filter((n) => statuses[n.id] === 'busy').length;
          const waiting = terms.filter((n) => statuses[n.id] === 'attention').length;
          return (
            <li key={w.id} className={w.id === ws?.id ? 'on' : ''} onClick={() => { setState({ currentWs: w.id }); void op('ws.open', { wsId: w.id }); }} onDoubleClick={() => void workspaceMenu(w)} title={`${w.dir}\n⌘${i + 1}. Duplo clique para editar`}>
              <span className="name">{w.name}</span>
              {waiting > 0 && <span className="count attn">{waiting}</span>}
              {busy > 0 && <span className="count busy">{busy}</span>}
              <span className="muted small">{terms.length || ''}</span>
            </li>
          );
        })}
      </ul>

      {ws && (
        <>
          <h5>Agentes</h5>
          <ul className="agent-list">
            {agents.map((a) => {
              const floor = ws.floors.find((f) => f.id === a.floorId);
              const st = statuses[a.id] ?? 'exited';
              return (
                <li key={a.id} onClick={() => focusCard(a.id)} className={a.floorId === floorId ? '' : 'other-floor'} title={STATUS_LABEL[st]}>
                  <Tile icon={AGENT_ICON[a.data.agentType] ?? AGENT_ICON.custom} color={a.data.color} emoji={a.data.icon} />
                  <span className="name">{a.data.name}</span>
                  {a.data.maestro && <Crown size={12} className="crown" />}
                  {floor && !floor.ground && <span className="muted small">{floor.name}</span>}
                  <StatusDot status={st} />
                </li>
              );
            })}
            {!agents.length && <li className="muted none">Nenhum agente ainda</li>}
          </ul>
        </>
      )}

      <div className="side-foot">
        {PANELS.map(([p, label, I]) => <button key={p} className={panel === p ? 'on' : ''} onClick={() => toggle(p)}><I size={15} /> {label}</button>)}
        <div className="muted small ver">Palco {version}</div>
      </div>
    </nav>
  );
}

/** Two card ends and the rope between them. */
export const Logo = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <path d="M5 6C5 21 19 21 19 6" stroke="url(#logo)" strokeWidth="4.4" strokeLinecap="round" />
    <circle cx="5" cy="5.6" r="3.1" fill="#3784f4" /><circle cx="19" cy="5.6" r="3.1" fill="#ff4bb2" />
    <defs><linearGradient id="logo" x1="5" y1="6" x2="19" y2="6" gradientUnits="userSpaceOnUse"><stop stopColor="#3784f4" /><stop offset="1" stopColor="#ff4bb2" /></linearGradient></defs>
  </svg>
);

async function newFloor(ws: Workspace) {
  const r = await dialog('Novo andar (cópia isolada do workspace)', [
    { key: 'name', label: 'Nome', placeholder: 'Experimento' },
    { key: 'branch', label: 'Branch (se for repositório git)', placeholder: 'palco/experimento' },
    { key: 'copy', label: 'Clonar node_modules e arquivos não rastreados (copy-on-write)', type: 'checkbox', value: 'false' },
    { key: 'noGit', label: 'Sem git: cópia simples da pasta', type: 'checkbox', value: 'false' },
  ], { submit: 'Criar andar' });
  if (!r?.name) return;
  try {
    const res = await op<{ floor: Floor; note: string }>('floor.create', { wsId: ws.id, name: r.name, opts: { branch: r.branch || undefined, copy: r.copy === 'true', noGit: r.noGit === 'true' } });
    setState((s) => ({ currentFloor: { ...s.currentFloor, [ws.id]: res.floor.id } }));
    toast(res.note, `Andar ${res.floor.name}`);
  } catch (e) { err(e); }
}

async function floorMenu(ws: Workspace, f: Floor) {
  if (f.ground) return toast('O térreo é a pasta principal do workspace.');
  const r = await dialog(`Andar ${f.name}`, [
    { key: 'action', label: 'Ação', type: 'select', value: 'land', options: [
      { value: 'land', label: f.git ? `Integrar (merge de ${f.branch} e apagar o andar)` : 'Integrar (só para andares git)' },
      { value: 'land-keep', label: 'Integrar e manter o andar' },
      { value: 'unload', label: f.unloaded ? 'Recarregar agentes' : 'Descarregar (para os agentes)' },
      { value: 'rename', label: 'Renomear' },
      { value: 'delete', label: 'Apagar andar (descarta mudanças não integradas)' },
    ] },
    { key: 'name', label: 'Novo nome (para renomear)', value: f.name },
  ], { submit: 'Executar' });
  if (!r) return;
  try {
    if (r.action === 'land' || r.action === 'land-keep') toast(await op<string>('floor.land', { wsId: ws.id, name: f.name, opts: { keepFloor: r.action === 'land-keep', deleteBranch: r.action === 'land' } }), 'Land');
    else if (r.action === 'unload') { if (f.unloaded) await op('floor.load', { wsId: ws.id, floorId: f.id }); else await op('floor.unload', { wsId: ws.id, name: f.name }); }
    else if (r.action === 'rename') await op('floor.rename', { wsId: ws.id, floorId: f.id, name: r.name });
    else if (r.action === 'delete' && await dialog(`Apagar o andar ${f.name}? Mudanças não integradas são perdidas.`, [], { submit: 'Apagar', danger: true })) {
      toast(await op<string>('floor.remove', { wsId: ws.id, name: f.name, opts: { force: true } }));
      setState((s) => ({ currentFloor: { ...s.currentFloor, [ws.id]: ws.floors.find((x) => x.ground)!.id } }));
    }
  } catch (e) { err(e); }
}

function TopBar({ ws, floorId }: { ws: Workspace; floorId: string }) {
  const side = useStore((s) => s.side);
  const attentionCount = useStore((s) => ws.nodes.filter((n) => s.statuses[n.id] === 'attention').length);
  const floor = ws.floors.find((f) => f.id === floorId);
  return (
    <div className="topbar">
      <div className="ws-title">
        <b>{ws.name}</b>
        <span className="muted small" title={ws.dir}>{ws.dir.replace(/^\/Users\/[^/]+/, '~')}</span>
      </div>
      <div className="floors">
        {ws.floors.map((f) => (
          <button key={f.id} className={`floor ${f.id === floorId ? 'on' : ''} ${f.unloaded ? 'unloaded' : ''}`}
            onClick={() => setState((s) => ({ currentFloor: { ...s.currentFloor, [ws.id]: f.id } }))}
            onDoubleClick={() => void floorMenu(ws, f)}
            title={`${f.dir}${f.branch ? `\nbranch ${f.branch}` : ''}${f.ground ? '' : '\nduplo clique: integrar, renomear, apagar'}`}>
            {f.ground ? 'Térreo' : f.name}
            {f.status && <span className={`fstate s-${f.status.state ?? 'working'}`} title={f.status.text}>{f.status.progress ?? f.status.state ?? '•'}</span>}
          </button>
        ))}
        <button className="ghost" title="Novo andar: cópia isolada do projeto (git worktree)" onClick={() => void newFloor(ws)}><Layers size={14} /> Novo andar</button>
      </div>
      <span className="spacer" />
      {attentionCount > 0 && <button className="attention-pill" title="Ir até quem está parado esperando você (⇧⌘A)" onClick={nextAttention}><TriangleAlert size={14} /> {attentionCount === 1 ? '1 agente precisa de você' : `${attentionCount} agentes precisam de você`}</button>}
      <div className="seg">
        {([['activity', 'Atividade', 'O que passa entre os agentes'], ['card', 'Cartão', 'Ajustes do cartão selecionado'], ['ombro', 'Ombro', 'Resumos locais das tarefas terminadas']] as const).map(([k, label, tip]) => (
          <button key={k} className={side === k ? 'on' : ''} title={tip} onClick={() => setState({ side: side === k ? undefined : k })}>{label}</button>
        ))}
      </div>
      {floor?.status?.text && <div className="floor-status muted small">{floor.name}: {floor.status.text}</div>}
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast" role="status"><div><b>{t.title}</b><div>{t.text}</div></div>
          {t.action && <button onClick={() => { t.action!.run(); setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}

const PLAIN_KEYS: Record<string, () => void> = {
  v: () => setState({ tool: 'select' }), d: () => setState({ tool: 'pen' }), a: () => setState({ tool: 'arrow' }), r: () => setState({ tool: 'rect' }),
  n: () => void canvas.current?.add('note'), p: () => void canvas.current?.add('portal'),
  t: () => void canvas.current?.add('terminal', { presetId: getState().config?.presets.find((x) => x.quickStart)?.id }),
  g: () => canvas.current?.tidy(), 0: () => canvas.current?.fit(), m: () => setState((s) => ({ minimap: !s.minimap })),
  f: () => { const id = getState().selection[0]; if (id) canvas.current?.expand(id); },
  '/': () => document.querySelector<HTMLTextAreaElement>('.composer-dock textarea')?.focus(),
};

function useShortcuts(ws?: Workspace, floorId?: string) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const s = getState();
      const typing = !!(e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable],.portal-view,.device-view,.modal');
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (!mod) {
        // single keys act on the canvas, never while something is being typed
        if (typing || e.altKey || e.repeat || s.palette || !ws) return;
        const fn = PLAIN_KEYS[key];
        if (fn) { e.preventDefault(); fn(); }
        return;
      }
      // Ctrl belongs to the program running in a terminal (Ctrl-K, Ctrl-A…); only ⌘ is ours there
      if (typing && !e.metaKey) return;
      if (key === 'k' && !e.altKey) { e.preventDefault(); setState({ palette: !s.palette }); return; }
      if (key === 'j' && !e.altKey && !e.shiftKey) { e.preventDefault(); PLAIN_KEYS['/'](); return; }
      if (key === ',') { e.preventDefault(); setState({ panel: s.panel === 'settings' ? undefined : 'settings' }); return; }
      if (key === 'a' && e.shiftKey) { e.preventDefault(); nextAttention(); return; }
      if (key === 'z' && !typing && ws) { e.preventDefault(); void undo(ws.id, e.shiftKey); return; }
      if (/^[1-9]$/.test(e.key) && !e.altKey) {
        const w = s.workspaces[Number(e.key) - 1];
        if (w) { e.preventDefault(); setState({ currentWs: w.id }); }
        return;
      }
      if (!ws || !floorId || !e.altKey) return;
      const alt: Record<string, () => void> = {
        KeyT: PLAIN_KEYS.t, KeyN: PLAIN_KEYS.n, KeyL: () => void linkSelected(ws.id),
        KeyB: () => { op('band.create', { wsId: ws.id, name: 'Banda', members: s.selection.filter((id) => ws.nodes.find((n) => n.id === id)?.type === 'terminal') }).catch(err); },
      };
      if (alt[e.code]) { e.preventDefault(); alt[e.code](); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [ws?.id, ws?.nodes, floorId]);
}

export function App() {
  const ready = useStore((s) => s.ready);
  const ws = useStore(currentWorkspace);
  const floorMap = useStore((s) => s.currentFloor);
  const floorId = useMemo(() => currentFloorId({ ...getState(), currentFloor: floorMap }, ws), [ws, floorMap]);
  useShortcuts(ws, floorId);
  useTheme();

  if (!token) {
    return (
      <div className="splash">
        <Logo size={54} /><h1>Palco</h1>
        <p>Abra pelo terminal para entrar com seu token local:</p>
        <pre>palco</pre>
      </div>
    );
  }
  if (!ready) return <div className="splash"><Logo size={54} /><h1>Palco</h1><p className="muted">Conectando ao serviço local</p></div>;
  return (
    <div className="app">
      <Sidebar ws={ws} floorId={floorId} />
      <main>
        {ws && floorId && (
          <>
            <TopBar ws={ws} floorId={floorId} />
            <div className="stage">
              <div className="stage-main">
                <ReactFlowProvider key={`${ws.id}:${floorId}`}>
                  <Canvas ws={ws} floorId={floorId} />
                </ReactFlowProvider>
                <ComputerBar />
                <Panel ws={ws} floorId={floorId} />
              </div>
              <SidePanel ws={ws} />
            </div>
            <Composer ws={ws} />
          </>
        )}
      </main>
      <Toasts />
      <Palette ws={ws} />
      <DialogHost />
    </div>
  );
}
