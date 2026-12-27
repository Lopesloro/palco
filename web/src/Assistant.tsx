import { useEffect, useRef, useState } from 'react';
import { Check, CornerDownLeft, KeyRound, LoaderCircle, Sparkles, Swords, X } from 'lucide-react';
import { op } from './api';
import { setState, toast, useStore } from './store';
import { Icon } from './ui';
import type { Proposal } from './types';

const RISK = { low: 'só leitura ou inofensivo', medium: 'altera alguma coisa', high: 'arriscado' } as const;
const fail = (e: unknown) => toast((e as Error).message, 'NVIDIA');

/** What the second model said. It is advice about the proposed text, so it goes stale when the human edits it. */
function Duel({ duel, edited }: { duel: NonNullable<Proposal['duel']> | null; edited: boolean }) {
  if (!duel) return <p className="duel muted"><Swords size={14} /> <span>Sem segunda opinião agora: vale só a checagem deste Mac.</span></p>;
  const name = duel.model.split('/').at(-1);
  if (edited) return <p className="duel muted"><Swords size={14} /> <span>Você mudou o comando; a opinião de {name} era sobre o texto anterior.</span></p>;
  return <p className="duel"><Swords size={14} /> <span><b>{Math.round(duel.safe * 100)}% seguro</b> para {name}{duel.why ? `: ${duel.why}` : '.'}</span></p>;
}

/** Ask in plain words, read the command a model suggests, and only then let it run. */
export function Assistant({ nodeId }: { nodeId: string }) {
  const { hasKey } = useStore((s) => s.nvidia);
  const p = useStore((s) => s.proposals[nodeId]) as Proposal | undefined;
  const [goal, setGoal] = useState('');
  const [follow, setFollow] = useState(() => localStorage.getItem('palco.follow') === '1');
  const [cmd, setCmd] = useState('');
  const [hidden, setHidden] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setCmd(p?.command ?? ''); if (p?.status === 'pending') box.current?.focus(); }, [p?.id, p?.status, p?.command]);
  useEffect(() => { localStorage.setItem('palco.follow', follow ? '1' : ''); }, [follow]);

  if (!hasKey) {
    return (
      <div className="assist nodrag">
        <button className="assist-off" onClick={() => setState({ panel: 'settings' })}><KeyRound size={14} /> Peça comandos em português: cole sua chave grátis da NVIDIA nas Configurações</button>
      </div>
    );
  }
  const ask = () => {
    const g = goal.trim();
    if (!g) return;
    op('nvidia.propose', { nodeId, goal: g, follow }).then(() => setGoal(''), fail);
  };
  const approve = () => p && op('nvidia.approve', { id: p.id, command: cmd }).catch(fail);
  const reject = () => p && op('nvidia.reject', { id: p.id }).catch(fail);
  const show = p && p.id !== hidden && p.status !== 'rejected' && (p.status !== 'done' || p.message);

  return (
    <div className="assist nodrag nowheel nopan" onKeyDown={(e) => e.stopPropagation()}>
      {show && (
        <div className={`proposal risk-${p.risk} is-${p.status}`}>
          <div className="proposal-head">
            <span className="muted">{p.goal}{p.step > 1 ? ` · passo ${p.step}` : ''}</span>
            <span className="spacer" />
            {p.status === 'pending' && <span className={`risk ${p.risk}`} title={p.riskNote}>{RISK[p.risk]}</span>}
            {(p.status === 'done' || p.status === 'failed') && <Icon title="Fechar" onClick={() => setHidden(p.id)}><X size={13} /></Icon>}
          </div>
          {p.status === 'thinking' && <div className="row"><LoaderCircle className="spin" size={14} /> {p.command ? 'Outro modelo está contestando o comando…' : 'Pensando no comando…'} <span className="spacer" /><button onClick={() => op('nvidia.cancel', { id: p.id }).catch(fail)}>Cancelar</button></div>}
          {p.status === 'pending' && (
            <>
              <textarea ref={box} className="cmd" rows={Math.min(4, Math.ceil(cmd.length / 80) || 1)} value={cmd} spellCheck={false} aria-label="Comando proposto, pode editar" onChange={(e) => setCmd(e.target.value.replace(/\n/g, ' '))}
                onKeyDown={(e) => { if (e.key === 'Enter' && p.risk !== 'high') { e.preventDefault(); void approve(); } else if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Escape') void reject(); }} />
              <p>{p.explain}{p.riskNote && p.risk !== 'low' && <b> {p.riskNote}</b>}</p>
              {p.duel !== undefined && <Duel duel={p.duel} edited={cmd.trim() !== p.command} />}
              <div className="row">
                <button className={p.risk === 'high' ? 'danger' : 'primary'} disabled={!cmd.trim()} onClick={() => void approve()}><Check size={14} /> {p.risk === 'high' ? 'Aprovar mesmo assim' : 'Aprovar'}</button>
                <button onClick={() => void reject()}>Recusar</button>
                <span className="muted small">{p.risk === 'high' ? 'Arriscado: só com o clique' : 'Enter aprova, Esc recusa'}</span>
              </div>
            </>
          )}
          {p.status === 'running' && <div className="row"><LoaderCircle className="spin" size={14} /> <code>{p.command}</code></div>}
          {(p.status === 'done' || p.status === 'failed') && <p>{p.message}</p>}
        </div>
      )}
      <form className="assist-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <Sparkles size={15} />
        <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Peça em português: ache os arquivos maiores que 1 GB" />
        <label title="Depois de cada comando aprovado, as últimas linhas do terminal vão para a NVIDIA e ela propõe o próximo. Você aprova um por um."><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> seguir até terminar</label>
        <button className="icon-btn" aria-label="Pedir comando" disabled={!goal.trim()}><CornerDownLeft size={15} /></button>
      </form>
    </div>
  );
}
