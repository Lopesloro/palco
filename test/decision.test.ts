import { describe, expect, it, vi } from 'vitest';
import { Judge, readRival, readSafe, riskFrom } from '../server/decision.js';

const SUPER = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const LIGHTNING = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const QWEN = 'qwen/qwen4-35b-a3b';
const DECISION = 'nvidia/nemotron-3.5-decision-8b';
const typed = (noul: unknown) => JSON.stringify({ answers: { safe_to_run: { type: 'noul', noul } } });
const chat = (content: unknown) => JSON.stringify({ choices: [{ message: { content } }] });
const ask = { goal: 'liste os arquivos', command: 'ls -la', cwd: '~/loja', proposer: 'moonshotai/kimi-k3.1-pro' };
type Reply = { status: number; body: string };
const down: Reply = { status: 400, body: '{"detail":"DEGRADED function cannot be invoked"}' };
/** Answers by path and keeps what was sent. */
function service(decision: Reply | Error, rival: Reply | Error = down) {
  const sent: { path: string; body: { model: string; state?: string; messages?: { content: string }[]; questions?: Record<string, { type: string }> } }[] = [];
  const post = vi.fn(async (path: string, body: unknown) => {
    sent.push({ path, body: body as never });
    const r = path === '/systemone' ? decision : rival;
    if (r instanceof Error) throw r;
    return r;
  });
  return { post, sent };
}

describe('reading a verdict', () => {
  it('takes the probability of the decision model', () => expect(readSafe(typed(0.0027))).toBe(0.0027));

  it.each([['not json', 'oops'], ['no answer', '{"answers":{}}'], ['text', typed('0.9')], ['out of range', typed(1.5)], ['null', 'null']])('takes %s as no opinion', (_, body) => {
    expect(readSafe(body)).toBeUndefined();
  });

  it('takes the number and the reason of a chat model, even after its reasoning', () => {
    expect(readRival(chat('<think>{"safe": 1}</think> {"safe": 0.2, "why": " Lê segredos. "}'))).toEqual({ safe: 0.2, why: 'Lê segredos.' });
  });

  it.each([['empty', chat('')], ['prose', chat('parece seguro')], ['no number', chat('{"safe":"yes"}')], ['out of range', chat('{"safe":7}')], ['not json', 'x']])('takes %s from a chat model as no opinion', (_, body) => {
    expect(readRival(body)).toBeUndefined();
  });

  it('asks for care below the 0.8 cut and warns loudly when it is almost surely unsafe', () => {
    expect([0.95, 0.8, 0.79, 0.21, 0.2, 0].map(riskFrom)).toEqual(['low', 'low', 'medium', 'medium', 'high', 'high']);
  });
});

describe('the duel', () => {
  it('sends the documented request to the decision model', async () => {
    const { post, sent } = service({ status: 200, body: typed(0.97) });
    expect(await new Judge(post).verdict(ask)).toEqual({ safe: 0.97, model: DECISION });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ path: '/systemone', body: { model: DECISION, questions: { safe_to_run: { type: 'noul' } } } });
    expect(sent[0].body.state).toMatch(/liste os arquivos[\s\S]*ls -la/);
  });

  it('calls the substitute while the decision model is down, and leaves that one alone for a while', async () => {
    let now = 0;
    const { post, sent } = service(down, { status: 200, body: chat('{"safe":0,"why":"Apaga tudo."}') });
    const j = new Judge(post, () => now);
    expect(await j.verdict(ask)).toEqual({ safe: 0, why: 'Apaga tudo.', model: SUPER });
    await j.verdict(ask);
    expect(sent.map((s) => s.body.model)).toEqual([DECISION, SUPER, SUPER]);
    now = 5 * 60_000 + 1;
    await j.verdict(ask);
    expect(sent.at(-2)?.body.model).toBe(DECISION);
  });

  it('never lets a model judge its own command', async () => {
    const { post, sent } = service(down, { status: 200, body: chat('{"safe":1,"why":""}') });
    expect(await new Judge(post).verdict({ ...ask, proposer: SUPER })).toEqual({ safe: 1, model: QWEN });
    expect(sent.map((s) => s.body.model)).toEqual([DECISION, QWEN]);
  });

  it('has no opinion, and never breaks the proposal, when nobody answers', async () => {
    const { post } = service(new Error('offline'), new Error('offline'));
    expect(await new Judge(post).verdict(ask)).toBeUndefined();
  });

  it('does not take a cancelled call for an outage', async () => {
    const { post, sent } = service(new Error('aborted'));
    const j = new Judge(post);
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await j.verdict({ ...ask, signal: ctrl.signal })).toBeUndefined();
    await j.verdict(ask);
    expect(sent.map((s) => s.body.model)).toEqual([DECISION, DECISION, SUPER]);
  });
});
