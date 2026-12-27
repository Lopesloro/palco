import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { op } from './api';
import { err, nameOf } from './actions';
import { useStore } from './store';
import { iconOf, Tile } from './icons';
import { NOTE_COLOR_NAMES, SWATCHES, noteColor } from './theme';
import type { PalcoNode, TerminalData, Workspace } from './types';

/** Saves on Enter or when the field loses focus; follows changes made elsewhere. */
function Text({ label, value, hint, placeholder, onSave }: { label: string; value: string; hint?: string; placeholder?: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="field"><span>{label}</span>
      <input value={v} placeholder={placeholder} spellCheck={false} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

const Colors = ({ value, options, onPick }: { value: string; options: { id: string; color: string; label: string }[]; onPick: (id: string) => void }) => (
  <div className="field"><span>Cor</span>
    <div className="colors">{options.map((o) => <button key={o.id} className={value === o.id ? 'on' : ''} title={o.label} aria-label={o.label} style={{ background: o.color }} onClick={() => onPick(o.id)} />)}</div>
  </div>
);

/** Settings of whatever is selected, always in the same place: nothing to open or close. */
export function Inspector({ ws }: { ws: Workspace }) {
  const selection = useStore((s) => s.selection);
  const global = useStore((s) => s.config?.roles);
  const node = ws.nodes.find((n) => n.id === selection[0] && n.type !== 'drawing');
  // what must restart the process is applied only when the human says so
  const [stale, setStale] = useState<string>();
  if (!node || selection.length !== 1) return <div className="side-empty"><b>Selecione um cartão</b><p>Nome, cor, comando, pasta e função aparecem aqui e valem na hora.</p></div>;
  const save = (data: Record<string, unknown>) => op('node.update', { wsId: ws.id, nodeId: node.id, patch: { data } }).catch(err);
  const color = node.type === 'note' ? noteColor((node.data as { color: string }).color) : (node.data as { color?: string }).color ?? '#3784f4';
  const t = node.type === 'terminal' ? (node as PalcoNode<TerminalData>).data : undefined;
  const later = (data: Record<string, unknown>) => { void save(data); setStale(node.id); };
  const roles = [...ws.roles, ...(global ?? [])];
  return (
    <div className="side-scroll inspector" key={node.id}>
      <div className="row"><Tile icon={iconOf(node)} color={color} size={28} /><b className="big">{nameOf(node)}</b></div>
      <Text label="Nome" value={nameOf(node)} onSave={(name) => name.trim() && save({ name: name.trim() })} />
      {(t || node.type === 'band') && <Colors value={color} options={SWATCHES.map((c) => ({ id: c, color: c, label: c }))} onPick={(c) => save({ color: c })} />}
      {node.type === 'note' && <Colors value={(node.data as { color: string }).color} options={Object.entries(NOTE_COLOR_NAMES).map(([id, label]) => ({ id, color: noteColor(id), label }))} onPick={(c) => save({ color: c })} />}
      {t && (
        <>
          {t.agentType !== 'shell' && <label className="field check"><span>Orquestrador<small>Enxerga e coordena todos os agentes deste andar, sem corda</small></span>
            <input type="checkbox" checked={!!t.maestro} onChange={(e) => save({ maestro: e.target.checked })} /></label>}
          <label className="field"><span>Função</span>
            <select value={t.roleId ?? ''} onChange={(e) => later({ roleId: e.target.value || null })}>
              <option value="">Nenhuma</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></label>
          <Text label="Comando" value={t.command} placeholder="vazio abre o terminal do sistema" onSave={(command) => later({ command })} />
          <Text label="Pasta" value={t.cwd} onSave={(cwd) => later({ cwd })} />
          <Text label="Emoji no lugar do ícone" value={t.icon ?? ''} onSave={(icon) => save({ icon: icon.trim() || null })} />
          {stale === node.id && (
            <div className="notice">A mudança vale quando o processo reiniciar.
              <button className="primary" onClick={() => op('node.restart', { nodeId: node.id }).then(() => setStale(undefined), err)}><RotateCw size={14} /> Reiniciar agora</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
