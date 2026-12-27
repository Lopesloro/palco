import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-test-'));
process.env.PALCO_HOME = HOME;
process.env.SHELL = '/bin/sh';
const PORT = 47000 + Math.floor(Math.random() * 1000);

type Srv = Awaited<ReturnType<typeof import('../server/index.js')['startServer']>>;
let srv: Srv;
let token = '';
let wsId = '';
let floorId = '';

async function op<T = any>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${srv.url}/api/op`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: name, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j.result as T;
}

async function cli(callerId: string | undefined, ...argv: string[]) {
  const r = await fetch(`${srv.url}/api/cli`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ argv, callerId }),
  });
  return (await r.json()) as { out: string; code: number };
}

function rawRequest(headers: Record<string, string>, pathName = '/api/health'): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: pathName, headers, method: 'GET' }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

const nameOfNode = (n: { data: unknown }) => (n.data as { name: string }).name;

const until = async (fn: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

beforeAll(async () => {
  const { startServer } = await import('../server/index.js');
  srv = await startServer({ port: PORT });
  token = srv.store.config.token;
  srv.store.config.settings.idleMs = 700;
  const ws = srv.store.orderedWorkspaces()[0];
  wsId = ws.id;
  floorId = ws.floors[0].id;
});

afterAll(async () => {
  await srv?.close();
  fs.rmSync(HOME, { recursive: true, force: true });
});

describe('security', () => {
  it('rejects API calls without the token', async () => {
    const r = await fetch(`${srv.url}/api/op`, { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
  });

  it('rejects non-loopback Host headers (DNS rebinding)', async () => {
    expect(await rawRequest({ Host: 'evil.example.com' })).toBe(403);
  });

  it('rejects cross-site Origin', async () => {
    expect(await rawRequest({ Host: `127.0.0.1:${srv.port}`, Origin: 'https://evil.example.com' })).toBe(403);
    expect(await rawRequest({ Host: `127.0.0.1:${srv.port}`, Origin: `http://localhost:${srv.port}` })).toBe(200);
  });

  it('survives a malformed URL escape instead of crashing', async () => {
    expect(await rawRequest({ Host: `127.0.0.1:${srv.port}` }, '/%E0%A4%A')).toBe(400);
    expect((await fetch(`${srv.url}/api/health`)).status).toBe(200);
  });

  it('keeps the config private', () => {
    const mode = fs.statSync(path.join(HOME, 'config.json')).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('agents', () => {
  let alpha = '';
  let beta = '';
  let gamma = '';

  beforeAll(async () => {
    const mk = async (name: string, x: number) => (await op('node.add', { wsId, type: 'terminal', floorId, x, y: 0, data: { name, command: '' } })).id as string;
    alpha = await mk('Alpha', 0);
    beta = await mk('Beta', 800);
    gamma = await mk('Gamma', 1600);
    await op('edge.add', { wsId, a: alpha, b: beta });
    await until(() => srv.core.sessions.get(beta)?.status === 'idle', 10000);
  });

  it('lists only connected agents', async () => {
    const r = await cli(alpha, 'list');
    expect(r.code).toBe(0);
    expect(r.out).toContain('You: Alpha');
    expect(r.out).toContain('Beta');
    expect(r.out).not.toContain('Gamma');
  });

  it('refuses to ask an agent that is not connected', async () => {
    const r = await cli(alpha, 'ask', 'Gamma', 'echo oi');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/não está conectado/);
  });

  it('asks a connected agent and returns its screen when it goes idle', async () => {
    const r = await cli(alpha, 'ask', 'Beta', 'echo palco-$((40+2))');
    expect(r.code).toBe(0);
    expect(r.out).toContain('palco-42');
  });

  it('check reads the screen without sending anything', async () => {
    const r = await cli(alpha, 'check', 'Beta');
    expect(r.out).toContain('palco-42');
  });

  it('raw input decodes escapes', async () => {
    await cli(alpha, 'ask', 'Beta', '--raw', 'echo raw-ok\\n');
    expect(await until(async () => (await cli(alpha, 'check', 'Beta')).out.includes('raw-ok'))).toBe(true);
  });

  it('ask back resolves the pending ask in full', async () => {
    // Beta is a shell: the prompt we "ask" makes Beta itself call palco ask back to Alpha.
    const pending = cli(alpha, 'ask', 'Beta', `palco ask "Alpha" "resultado-final"`);
    const r = await pending;
    expect(r.out).toContain('Resposta de Beta:\nresultado-final');
  });

  it('batch asks run in parallel and return JSON', async () => {
    await op('edge.add', { wsId, a: alpha, b: gamma });
    const r = await cli(alpha, 'ask', '--batch', JSON.stringify({ Beta: 'echo b-$((1+1))', Gamma: 'echo g-$((2+2))' }));
    const arr = JSON.parse(r.out) as { name: string; output: string }[];
    expect(arr.find((x) => x.name === 'Beta')?.output).toContain('b-2');
    expect(arr.find((x) => x.name === 'Gamma')?.output).toContain('g-4');
  });

  it('notes: create, read with lines, edit, lock', async () => {
    const c = await cli(alpha, 'note', 'create', '# Plano\nlinha dois', '--name', 'Plano', '--stack', 'Sprint');
    expect((await cli(alpha, 'list')).out).toContain('fichário: Sprint');
    expect(c.out).toContain('"Plano"');
    const read = await cli(alpha, 'note', 'read', 'Plano');
    expect(read.out).toMatch(/1\s+# Plano/);
    expect(read.out).toMatch(/2\s+linha dois/);
    expect((await cli(alpha, 'note', 'edit', 'Plano', 'linha dois', 'linha 2')).code).toBe(0);
    expect((await cli(alpha, 'note', 'read', 'Plano', '2', '1')).out).toMatch(/2\s+linha 2/);
    const ws = srv.store.workspaces.get(wsId)!;
    const note = ws.nodes.find((n) => n.type === 'note')!;
    await op('node.update', { wsId, nodeId: note.id, patch: { data: { locked: true } } });
    expect((await cli(alpha, 'note', 'write', 'Plano', 'x')).out).toMatch(/trancada/);
    // Beta is not connected to the note
    expect((await cli(beta, 'note', 'read', 'Plano')).code).toBe(1);
  });

  it('recruit spawns a connected terminal, dismiss removes it', async () => {
    const r = await cli(alpha, 'recruit', 'Coruja', '--command', '');
    expect(r.out).toContain('Coruja');
    expect((await cli(alpha, 'list')).out).toContain('Coruja');
    expect((await cli(alpha, 'dismiss', 'Coruja')).out).toContain('dispensado');
    expect((await cli(alpha, 'list')).out).not.toContain('Coruja');
  });

  it('bands connect every member to each other', async () => {
    const r = await cli(alpha, 'band', 'create', 'Trio');
    expect(r.code).toBe(0);
    // Beta and Gamma were never roped together, but the band links them
    expect((await cli(beta, 'list')).out).toContain('Gamma');
    expect((await cli(alpha, 'band', 'dissolve', 'Trio')).code).toBe(0);
    expect((await cli(beta, 'list')).out).not.toContain('Gamma');
  });

  it('roles: create, list, assign', async () => {
    expect((await cli(alpha, 'role', 'create', 'Revisor', 'Revise com cuidado.', '--scope', 'global')).code).toBe(0);
    expect((await cli(alpha, 'role', 'list')).out).toContain('Revisor');
    expect((await cli(alpha, 'role', 'assign', 'Beta', 'Revisor')).out).toContain('Revisor');
  });

  it('routines: create, run, delete', async () => {
    await until(() => srv.core.sessions.get(beta)?.status === 'idle', 10000);
    const c = await cli(alpha, 'routine', 'create', 'Pulso', '--command', 'echo pulso-ok', '--every', '1h', '--target', 'Beta');
    expect(c.code).toBe(0);
    expect((await cli(alpha, 'routine', 'run', 'Pulso')).out).toContain('Beta');
    expect(await until(async () => (await cli(alpha, 'check', 'Beta')).out.includes('pulso-ok'))).toBe(true);
    expect((await cli(alpha, 'routine', 'delete', 'Pulso')).code).toBe(0);
  });

  it('refuses to type into a menu that only the human may answer', async () => {
    const r0 = await cli(alpha, 'recruit', 'Menu', '--command', '');
    expect(r0.code).toBe(0);
    await until(() => [...srv.core.sessions.sessions.values()].some((s) => s.status === 'idle'), 10000);
    const menu = srv.core.byName('Menu').node.id;
    await until(() => srv.core.sessions.get(menu)?.status === 'idle', 10000);
    srv.core.sessions.get(menu)!.write(`printf '› 1. Update now\\n  2. Skip\\nPress enter to continue\\n'; read x\r`);
    expect(await until(() => srv.core.sessions.get(menu)?.status === 'attention', 10000)).toBe(true);
    const r = await cli(alpha, 'ask', 'Menu', 'echo nao-deveria-rodar');
    expect(r.code).toBe(3);
    await expect(op('compose.send', { targets: [menu], text: 'echo via-compositor' })).rejects.toThrow(/esperando você/);
    await expect(op('chat.send', { nodeId: menu, text: 'echo via-chat' })).rejects.toThrow(/esperando você/);
    expect(r.out).toMatch(/esperando o usuário/);
    const after = (await cli(alpha, 'check', 'Menu')).out;
    expect(after).not.toContain('nao-deveria-rodar');
    expect(after).not.toContain('via-compositor');
    expect(after).not.toContain('via-chat');
    await cli(alpha, 'dismiss', 'Menu');
  });

  it('identifies agents by their own terminal token, which only opens the CLI', async () => {
    const betaToken = srv.core.sessions.get(beta)!.token;
    expect(betaToken).not.toBe(token);
    const post = (pathName: string, body: unknown) => fetch(`${srv.url}${pathName}`, {
      method: 'POST', headers: { Authorization: `Bearer ${betaToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    // claiming to be Alpha does not work: the token says Beta
    const r = await (await post('/api/cli', { argv: ['list'], callerId: alpha })).json();
    expect(r.out).toContain('You: Beta');
    expect((await post('/api/op', { op: 'computer.list' })).status).toBe(401);
  });

  it('answers sandboxed agents through the file mailbox', async () => {
    const { mailboxDir } = await import('../server/mailbox.js');
    const dir = mailboxDir();
    expect(dir).toContain('palco-mailbox-');
    const id = 'teste-mailbox';
    fs.writeFileSync(path.join(dir, `${id}.req.json`), JSON.stringify({ id, token, argv: ['list'], callerId: alpha }));
    expect(await until(() => fs.existsSync(path.join(dir, `${id}.res.json`)), 5000)).toBe(true);
    const res = JSON.parse(fs.readFileSync(path.join(dir, `${id}.res.json`), 'utf8'));
    expect(res.code).toBe(0);
    expect(res.out).toContain('You: Alpha');
    fs.writeFileSync(path.join(dir, 'x.req.json'), JSON.stringify({ id: 'x', token: 'errado', argv: ['list'] }));
    expect(await until(() => fs.existsSync(path.join(dir, 'x.res.json')), 5000)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'x.res.json'), 'utf8')).code).toBe(2);
  });

  it('chat: say lands in the chat log', async () => {
    expect((await cli(alpha, 'say', 'olá do agente')).code).toBe(0);
    const log = await op<{ from: string; text: string }[]>('chat.read', { nodeId: alpha });
    expect(log.at(-1)).toMatchObject({ from: 'agent', text: 'olá do agente' });
  });
});

describe('portals', () => {
  it('drives a headless browser page by @refs', async () => {
    const { findChrome } = await import('../server/portals.js');
    if (!findChrome()) return; // no browser on this machine: nothing to drive
    const ws = srv.store.workspaces.get(wsId)!;
    const me = ws.nodes.find((n) => (n.data as { name: string }).name === 'Alpha')!;
    const html = '<title>Teste</title><input placeholder="nome"><button onclick="document.title=document.querySelector(\'input\').value">Salvar</button>';
    const made = await cli(me.id, 'portal', 'create', 'Navegador', `data:text/html,${encodeURIComponent(html)}`);
    expect(made.code).toBe(0);
    const snap = (await cli(me.id, 'portal', 'snapshot', 'Navegador')).out;
    const input = snap.match(/textbox "nome".*@(e\d+)/)?.[1];
    const button = snap.match(/button "Salvar".*@(e\d+)/)?.[1];
    expect(input && button).toBeTruthy();
    expect((await cli(me.id, 'portal', 'fill', 'Navegador', `@${input}`, 'Palco')).code).toBe(0);
    expect((await cli(me.id, 'portal', 'click', 'Navegador', `@${button}`)).code).toBe(0);
    expect((await cli(me.id, 'portal', 'info', 'Navegador')).out).toContain('título: Palco');
    const shot = (await cli(me.id, 'portal', 'screenshot', 'Navegador')).out.trim();
    expect(fs.existsSync(shot)).toBe(true);
    expect((await cli(me.id, 'portal', 'click', 'Navegador', 'nada')).out).toMatch(/Referência inválida/);
  }, 60000);
});

describe('floors', () => {
  it('creates a git worktree floor, lands it and cleans up', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-repo-'));
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' }).toString();
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 't@t');
    g('config', 'user.name', 't');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'um\n');
    g('add', '.');
    g('commit', '-qm', 'init');
    const ws = await op('ws.create', { name: 'Repo', dir: repo });
    const created = await op<{ floor: { dir: string; branch: string } }>('floor.create', { wsId: ws.id, name: 'Experimento' });
    expect(created.floor.branch).toBe('palco/experimento');
    expect(fs.existsSync(path.join(created.floor.dir, 'a.txt'))).toBe(true);
    fs.writeFileSync(path.join(created.floor.dir, 'b.txt'), 'dois\n');
    execFileSync('git', ['add', '.'], { cwd: created.floor.dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'b'], { cwd: created.floor.dir });
    const landed = await op<string>('floor.land', { wsId: ws.id, name: 'Experimento', opts: { deleteBranch: true } });
    expect(landed).toContain('integrado');
    expect(fs.existsSync(path.join(repo, 'b.txt'))).toBe(true);
    expect(fs.existsSync(created.floor.dir)).toBe(false);
    expect(g('branch', '--list', 'palco/experimento').trim()).toBe('');
    expect(fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('.palco/');
    fs.rmSync(repo, { recursive: true, force: true });
  });
});

describe('floors without git', () => {
  it('copies the project without recursing into its own floors folder', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-plain-'));
    fs.writeFileSync(path.join(dir, 'a.txt'), 'um');
    const ws = await op('ws.create', { name: 'Plain', dir });
    const first = await op<{ floor: { dir: string } }>('floor.create', { wsId: ws.id, name: 'Um', opts: { noGit: true } });
    const second = await op<{ floor: { dir: string } }>('floor.create', { wsId: ws.id, name: 'Dois', opts: { noGit: true } });
    expect(fs.readFileSync(path.join(first.floor.dir, 'a.txt'), 'utf8')).toBe('um');
    expect(fs.existsSync(path.join(second.floor.dir, '.palco'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('refuses to clone the home directory', async () => {
    const ws = await op('ws.create', { name: 'Casa', dir: os.homedir() });
    await expect(op('floor.create', { wsId: ws.id, name: 'X', opts: { noGit: true } })).rejects.toThrow(/pasta pessoal/);
  });
});

/** A workspace of its own, so nothing here disturbs the terminals of the other suites. */
async function scratch(name: string) {
  const w = await op('ws.create', { name, dir: HOME });
  const floor = w.floors[0].id as string;
  const live = () => srv.store.workspaces.get(w.id)!;
  let x = 0;
  const add = async (type: string, nodeName: string, extra: Record<string, unknown> = {}) =>
    (await op('node.add', { wsId: w.id, type, floorId: floor, x: (x += 1000), y: 0, data: { name: nodeName }, ...extra })).id as string;
  return {
    id: w.id as string, floor, live, add,
    node: (id: string) => live().nodes.find((n) => n.id === id) as any,
    edges: () => live().edges,
    undo: () => op<{ label: string; undo: number; redo: number }>('history.undo', { wsId: w.id }),
    redo: () => op<{ label: string; undo: number; redo: number }>('history.redo', { wsId: w.id }),
  };
}

describe('rope anchors', () => {
  it('stores clamped anchors and ignores nonsense', async () => {
    const s = await scratch('Cordas');
    const [a, b, c] = [await s.add('note', 'A'), await s.add('note', 'B'), await s.add('note', 'C')];
    const e = await op('edge.add', { wsId: s.id, a, b, anchorA: { side: 'r', at: 7, extra: 1 }, anchorB: { side: 'x', at: 0.5 } });
    expect(e.anchorA).toEqual({ side: 'r', at: 1 });
    expect(e.anchorB).toBeUndefined();
    const f = await op('edge.add', { wsId: s.id, a, b: c, anchorA: { side: 't', at: 'meio' } });
    expect(f.anchorA).toBeUndefined();
  });

  it('tying the same pair again moves the ends of the rope it already has, whatever the direction', async () => {
    const s = await scratch('Cordas 2');
    const [a, b] = [await s.add('note', 'A'), await s.add('note', 'B')];
    const e = await op('edge.add', { wsId: s.id, a, b, anchorA: { side: 't', at: 0.1 }, anchorB: { side: 'l', at: 0.2 } });
    const again = await op('edge.add', { wsId: s.id, a: b, b: a, anchorA: { side: 'b', at: 0.9 } });
    expect(again).toMatchObject({ id: e.id, a, b, anchorA: { side: 't', at: 0.1 }, anchorB: { side: 'b', at: 0.9 } });
    expect((await op('edge.add', { wsId: s.id, a, b })).anchorA).toEqual({ side: 't', at: 0.1 });
    expect(s.edges()).toHaveLength(1);
  });

  it('touches the workspace that holds the rope, not the one that asked', async () => {
    const [s, other] = [await scratch('Dona'), await scratch('Visita')];
    const [a, b] = [await s.add('note', 'A'), await s.add('note', 'B')];
    await op('edge.add', { wsId: s.id, a, b });
    const touched: string[] = [];
    const on = (w: { id: string }) => touched.push(w.id);
    srv.store.on('workspace', on);
    await op('edge.add', { wsId: other.id, a, b, anchorA: { side: 'r', at: 0.5 } });
    srv.store.off('workspace', on);
    expect(touched).toEqual([s.id]);
  });

  it('edge.anchor sets one end and null lets it float again', async () => {
    const s = await scratch('Cordas 3');
    const [a, b] = [await s.add('note', 'A'), await s.add('note', 'B')];
    const e = await op('edge.add', { wsId: s.id, a, b, anchorA: { side: 't', at: 0.1 } });
    expect(await op('edge.anchor', { edgeId: e.id, anchorB: { side: 'l', at: -3 } })).toMatchObject({ anchorA: { side: 't', at: 0.1 }, anchorB: { side: 'l', at: 0 } });
    expect((await op('edge.anchor', { edgeId: e.id, anchorA: null })).anchorA).toBeUndefined();
    await expect(op('edge.anchor', { edgeId: 'nada', anchorA: null })).rejects.toThrow(/Corda não encontrada/);
  });

  it('edge.reconnect moves one end under the same rules and changes nothing when refused', async () => {
    const s = await scratch('Cordas 4');
    const [a, b, c] = [await s.add('note', 'A'), await s.add('note', 'B'), await s.add('note', 'C')];
    const portal = await s.add('portal', 'P');
    const e = await op('edge.add', { wsId: s.id, a, b, anchorA: { side: 't', at: 0.1 }, anchorB: { side: 'l', at: 0.2 } });
    expect(await op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: c })).toEqual({ ...e, b: c, anchorB: undefined });
    await op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: b, anchor: { side: 'r', at: 0.4 } });
    await op('edge.add', { wsId: s.id, a, b: c });
    const before = JSON.stringify(s.edges());
    await expect(op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: c })).rejects.toThrow(/já existe uma corda/i);
    await expect(op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: a })).rejects.toThrow(/ele mesmo/);
    await expect(op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: portal })).rejects.toThrow(/Notas não se conectam/);
    await expect(op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: 'sumiu' })).rejects.toThrow(/não encontrado/);
    await expect(op('edge.reconnect', { edgeId: e.id, end: 'z', nodeId: b })).rejects.toThrow(/ponta/i);
    expect(JSON.stringify(s.edges())).toBe(before);
  });
});

describe('removed terminals', () => {
  it('ignore anything still on its way to be typed', async () => {
    const s = await scratch('Tarde');
    const id = await s.add('terminal', 'T');
    const session = srv.core.sessions.get(id)!;
    let writes = 0;
    session.pty!.write = () => { writes++; };
    await op('node.remove', { wsId: s.id, nodeId: id });
    session.write('\r'); // the Enter that follows a pasted prompt 150ms later
    expect(writes).toBe(0);
  });
});

describe('undo and redo', () => {
  it('says so when there is nothing to undo or redo', async () => {
    const s = await scratch('Vazio');
    await expect(s.undo()).rejects.toThrow(/Nada para desfazer/);
    await expect(s.redo()).rejects.toThrow(/Nada para refazer/);
  });

  it('undoes and redoes a new note with the text it had at that moment', async () => {
    const s = await scratch('Notas');
    const id = await s.add('note', 'Ideia', { content: 'um' });
    srv.store.writeNote(s.id, id, 'dois');
    expect(await s.undo()).toMatchObject({ undo: 0, redo: 1, label: expect.stringContaining('Ideia') });
    expect(s.node(id)).toBeUndefined();
    expect(await s.redo()).toMatchObject({ undo: 1, redo: 0 });
    expect(s.node(id).data.name).toBe('Ideia');
    expect(srv.store.readNote(s.id, id)).toBe('dois');
  });

  it('reverts only the fields the step changed, so an agent edit to another field survives', async () => {
    const s = await scratch('Campos');
    const id = await s.add('note', 'Meta');
    await op('node.update', { wsId: s.id, nodeId: id, patch: { x: 50, data: { color: 'blue' } } });
    srv.core.updateNode(s.live(), id, { y: 777, data: { locked: true } }); // an agent, not an op
    await s.undo();
    expect(s.node(id)).toMatchObject({ x: 1000, y: 777, data: { color: 'yellow', locked: true } });
    await s.redo();
    expect(s.node(id)).toMatchObject({ x: 50, y: 777, data: { color: 'blue', locked: true } });
  });

  it('merges a quick run of updates to the same field, but not across an undo', async () => {
    const s = await scratch('Arrasto');
    const id = await s.add('note', 'N');
    for (const x of [10, 20, 30]) await op('node.update', { wsId: s.id, nodeId: id, patch: { x } });
    const other = await op('node.update', { wsId: s.id, nodeId: id, patch: { data: { color: 'pink' } } });
    expect(other.data.color).toBe('pink');
    expect(await s.undo()).toMatchObject({ undo: 2 });
    await op('node.update', { wsId: s.id, nodeId: id, patch: { x: 40 } });
    expect(await s.undo()).toMatchObject({ undo: 2 });
    expect(s.node(id).x).toBe(30);
    await s.undo();
    expect(s.node(id).x).toBe(1000);
  });

  it('keeps slow updates apart and undoes a group move in one step', async () => {
    const s = await scratch('Grupo');
    const [a, b] = [await s.add('note', 'A'), await s.add('note', 'B')];
    await op('node.update', { wsId: s.id, nodeId: a, patch: { x: 1 } });
    await new Promise((r) => setTimeout(r, 900));
    await op('node.update', { wsId: s.id, nodeId: a, patch: { x: 2 } });
    await op('node.updateMany', { wsId: s.id, items: [{ nodeId: a, patch: { x: 5 } }, { nodeId: b, patch: { x: 6 } }] });
    await s.undo();
    expect([s.node(a).x, s.node(b).x]).toEqual([2, 2000]);
    await s.undo();
    expect(s.node(a).x).toBe(1);
  });

  it('brings back everything one removal took: cards, ropes, note text, band and its members', async () => {
    const s = await scratch('Remocao');
    const [t1, t2, t3] = [await s.add('terminal', 'T1'), await s.add('terminal', 'T2'), await s.add('terminal', 'T3')];
    const note = await s.add('note', 'Texto', { content: 'guardado' });
    const band = (await op('band.create', { wsId: s.id, name: 'Dupla', members: [t1, t2] })).id;
    const rope = await op('edge.add', { wsId: s.id, a: t1, b: note, anchorA: { side: 'r', at: 0.3 } });
    const bandRope = await op('edge.add', { wsId: s.id, a: t3, b: band });
    const pid = srv.core.sessions.get(t1)!.pty!.pid;
    await op('node.remove', { wsId: s.id, nodeId: [t1, note] });
    expect(s.live().nodes.map((n) => n.id)).toEqual([t2, t3]);
    expect(srv.core.sessions.get(t1)).toBeUndefined();

    const r = await s.undo();
    expect(r.label).toMatch(/processo novo/);
    expect(s.node(t1).data.name).toBe('T1');
    expect(srv.core.sessions.get(t1)!.pty!.pid).not.toBe(pid);
    expect(srv.store.readNote(s.id, note)).toBe('guardado');
    expect(s.node(band).data.members).toEqual([t1, t2]);
    expect(s.edges().find((e) => e.id === rope.id)).toEqual(rope);
    expect(s.edges().find((e) => e.id === bandRope.id)).toBeTruthy();

    await s.redo();
    expect(s.live().nodes.map((n) => n.id)).toEqual([t2, t3]);
    expect(s.edges()).toEqual([]);
  });

  it('puts a terminal back in a band that lived on without erasing who joined later', async () => {
    const s = await scratch('Banda');
    const ids = [await s.add('terminal', 'T1'), await s.add('terminal', 'T2'), await s.add('terminal', 'T3'), await s.add('terminal', 'T4')];
    const band = (await op('band.create', { wsId: s.id, name: 'Trio', members: ids.slice(0, 3) })).id;
    await op('node.remove', { wsId: s.id, nodeId: ids[0] });
    s.node(band).data.members.push(ids[3]); // `palco band add`
    await s.undo();
    expect([...s.node(band).data.members].sort()).toEqual([...ids].sort());
    await op('band.setMembers', { wsId: s.id, bandId: band, members: ids.slice(0, 2) });
    await s.undo();
    expect([...s.node(band).data.members].sort()).toEqual([...ids].sort());
  });

  it('skips what no longer exists instead of failing', async () => {
    const s = await scratch('Sumiu');
    const [a, b] = [await s.add('note', 'A'), await s.add('note', 'B')];
    await op('node.updateMany', { wsId: s.id, items: [{ nodeId: a, patch: { x: 5 } }, { nodeId: b, patch: { x: 6 } }] });
    await op('edge.add', { wsId: s.id, a, b });
    const edge = s.edges()[0].id;
    await op('edge.remove', { edgeId: edge });
    srv.core.removeNode(s.live(), b); // an agent deleted it
    await s.undo(); // the rope cannot come back, so this lands on the previous useful step
    expect(s.edges()).toEqual([]);
    expect(s.node(a).x).toBe(1000);
  });

  it('removing a rope that is already gone is not an error, and not a step', async () => {
    const s = await scratch('Corda sumida');
    expect(await op('edge.remove', { edgeId: 'ja-foi' })).toBe(true);
    await expect(s.undo()).rejects.toThrow(/Nada para desfazer/);
  });

  it('undoes rope moves', async () => {
    const s = await scratch('Pontas');
    const [a, b, c] = [await s.add('note', 'A'), await s.add('note', 'B'), await s.add('note', 'C')];
    const e = await op('edge.add', { wsId: s.id, a, b, anchorB: { side: 'l', at: 0.2 } });
    await op('edge.anchor', { edgeId: e.id, anchorA: { side: 'b', at: 0.5 } });
    await op('edge.reconnect', { edgeId: e.id, end: 'b', nodeId: c });
    await op('edge.add', { wsId: s.id, a, b: c, anchorB: { side: 't', at: 0 } });
    await s.undo();
    expect(s.edges()[0]).toEqual({ ...e, b: c, anchorB: undefined, anchorA: { side: 'b', at: 0.5 } });
    await s.undo();
    await s.undo();
    expect(s.edges()).toEqual([e]);
    await s.undo();
    expect(s.edges()).toEqual([]);
  });

  it('does not record what agents do, forgets redo after a new change and keeps 50 steps', async () => {
    const s = await scratch('Limite');
    const id = await s.add('note', 'N');
    srv.core.updateNode(s.live(), id, { x: 9 });
    expect(await s.undo()).toMatchObject({ undo: 0, redo: 1 });
    const last = await s.add('note', 'Outra');
    await expect(s.redo()).rejects.toThrow(/Nada para refazer/);
    for (let i = 0; i < 60; i++) await op('node.update', { wsId: s.id, nodeId: last, patch: i % 2 ? { x: i } : { y: i } });
    expect((await s.undo()).undo).toBe(49);
  });

  it('tells the browsers how many steps there are', async () => {
    const s = await scratch('Aviso');
    const { WebSocket } = await import('ws');
    const sock = new WebSocket(`${srv.url.replace('http', 'ws')}/ws?token=${token}`);
    const seen: any[] = [];
    sock.on('message', (d) => seen.push(JSON.parse(String(d))));
    await until(() => seen.some((m) => m.t === 'hello'));
    const hello = seen.find((m) => m.t === 'hello');
    expect(hello.history[s.id]).toEqual({ undo: 0, redo: 0 });
    expect(hello.nvidia).toMatchObject({ hasKey: expect.any(Boolean), model: expect.any(String) });
    expect(hello.proposals).toEqual([]);
    await s.add('note', 'N');
    expect(await until(() => seen.some((m) => m.t === 'history' && m.wsId === s.id && m.undo === 1 && m.redo === 0))).toBe(true);
    await s.undo();
    expect(await until(() => seen.some((m) => m.t === 'history' && m.wsId === s.id && m.undo === 0 && m.redo === 1))).toBe(true);
    sock.close();
  });
});

describe('preset role', () => {
  it('starts with the preset role unless the caller picks one', async () => {
    const s = await scratch('Papeis');
    const [critic, conductor] = ['Crítico', 'Orquestrador'].map((n) => srv.store.config.roles.find((r) => r.name === n)!.id);
    const preset = await op('preset.save', { preset: { name: 'Fala', command: 'sleep 60', agentType: 'custom', chat: false, quickStart: false, maestro: false, color: '#fff', roleId: critic } });
    const add = async (data: Record<string, unknown>) => (await op('node.add', { wsId: s.id, type: 'terminal', floorId: s.floor, x: 0, y: 0, presetId: preset.id, data })).data.roleId;
    expect(await add({ name: 'A' })).toBe(critic);
    expect(await add({ name: 'B', roleId: conductor })).toBe(conductor);
    expect(await add({ name: 'C', roleId: null })).toBeUndefined();
    const boss = await s.add('terminal', 'Chefe');
    expect((await cli(boss, 'recruit', 'D', '--preset', 'Fala')).out).toContain('role Crítico');
    const id = srv.core.byName('D', s.live()).node.id;
    expect(s.node(id).data.roleId).toBe(critic);
  });
});

/** A stand-in for an agent TUI: says it is ready, then answers each line it gets. */
const FAKE = path.join(HOME, 'agente.mjs');
const fakeAgent = `node ${FAKE}`;
beforeAll(() => {
  fs.writeFileSync(FAKE, `
import readline from 'node:readline';
console.log('pronto ' + process.argv.slice(2).join(' '));
let buf = '';
const rule = '─'.repeat(40);
const slow = process.argv[2] === 'lento';
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  buf += l + '\\n';
  if (!l.includes('\\x1b[201~') && !buf.includes('\\x1b[201~')) return;
  const text = buf.replace(/\\x1b\\[20[01]~/g, ''); buf = '';
  if (slow) console.log('◆ Thinking (esc to interrupt)\\n\\n' + rule + '\\n❯\\n' + rule);
  setTimeout(() => console.log((slow ? '\\x1b[2J\\x1b[H' : '') + '⏺ recebi: ' + text.trim().split('\\n').at(-1) + (text.includes('assigned_role') ? ' [com role]' : '')), slow ? 3000 : 200);
});
`);
});

describe('orchestrator', () => {
  const agent = async (s: Awaited<ReturnType<typeof scratch>>, name: string, data: Record<string, unknown> = {}) => {
    const id = await s.add('terminal', name, { data: { name, command: 'sleep 600' } });
    if (Object.keys(data).length) srv.core.updateNode(s.live(), id, { data });
    return id;
  };

  it('reaches its whole floor without ropes, except shells, and everyone can answer back', async () => {
    const s = await scratch('Maestro');
    const boss = await agent(s, 'Regente', { maestro: true });
    const [ana, bia] = [await agent(s, 'Ana'), await agent(s, 'Bia')];
    const shell = await s.add('terminal', 'Concha');
    await s.add('note', 'Pauta');
    await s.add('portal', 'Site');
    const hidden = await s.add('terminal', 'Concha2');
    await op('band.create', { wsId: s.id, name: 'Par', members: [bia, hidden] });

    const list = (await cli(boss, 'list')).out;
    expect(list).toMatch(/maestro deste andar/);
    for (const n of ['Ana', 'Bia', 'Pauta', 'Site']) expect(list).toMatch(new RegExp(`- ${n}.*sem corda`));
    expect(list).toMatch(/- Par.*:/);
    expect(list).not.toMatch(/- Concha/);
    expect((await cli(boss, 'check', 'Concha')).code).toBe(1);
    expect((await cli(boss, 'check', 'Concha2')).code).toBe(1);

    const back = (await cli(ana, 'list')).out;
    expect(back).toMatch(/- Regente.*maestro.*sem corda/);
    expect(back).not.toMatch(/- Bia/);
    expect((await cli(ana, 'check', 'Regente')).code).toBe(0);
    expect((await cli(shell, 'check', 'Regente')).code).toBe(1);

    await op('edge.add', { wsId: s.id, a: boss, b: shell });
    expect((await cli(boss, 'list')).out).toMatch(/- Concha /);
    expect((await cli(shell, 'check', 'Regente')).code).toBe(0);
  });

  it('stays on its own floor and changes nothing where there is no maestro', async () => {
    const s = await scratch('Andares');
    const dir = fs.mkdtempSync(path.join(HOME, 'outro-'));
    const up = (await op('floor.create', { wsId: s.id, name: 'Cima', opts: { dir } })).floor.id;
    const boss = await agent(s, 'Regente', { maestro: true });
    const far = await agent(s, 'Longe', { });
    srv.core.updateNode(s.live(), far, { floorId: up });
    expect((await cli(boss, 'check', 'Longe')).code).toBe(1);
    expect((await cli(far, 'check', 'Regente')).code).toBe(1);
    srv.core.updateNode(s.live(), far, { floorId: s.floor });
    expect((await cli(boss, 'check', 'Longe')).code).toBe(0);
    await op('node.update', { wsId: s.id, nodeId: boss, patch: { data: { maestro: false } } });
    expect((await cli(boss, 'check', 'Longe')).code).toBe(1);
    expect((await cli(boss, 'list')).out).not.toMatch(/maestro|sem corda/);
  });

  it('a shell marked as maestro gets nothing for free', async () => {
    const s = await scratch('Shell maestro');
    const shell = await s.add('terminal', 'Concha');
    srv.core.updateNode(s.live(), shell, { data: { maestro: true } });
    await agent(s, 'Ana');
    expect((await cli(shell, 'check', 'Ana')).code).toBe(1);
  });

  it('a bare recruit copies the command of the maestro, not its baton', async () => {
    const s = await scratch('Copia');
    const preset = await op('preset.save', { preset: { name: 'Regencia', command: 'sleep 600', agentType: 'custom', chat: false, quickStart: false, maestro: true, color: '#fff', roleId: srv.store.config.roles.find((r) => r.name === 'Orquestrador')!.id } });
    const boss = (await op('node.add', { wsId: s.id, type: 'terminal', floorId: s.floor, x: 0, y: 0, presetId: preset.id, data: {} })).id;
    expect(s.node(boss).data.maestro).toBe(true);
    await cli(boss, 'recruit', 'Ajudante');
    const d = srv.core.byName('Ajudante', s.live()).node.data as any;
    expect(d).toMatchObject({ command: 'sleep 600', maestro: false });
    expect(d.roleId).toBeUndefined();
  });

  it('an unnamed band takes only who is roped, not the whole floor', async () => {
    const s = await scratch('Banda do maestro');
    const boss = await agent(s, 'Regente', { maestro: true });
    const [ana, bia] = [await agent(s, 'Ana'), await agent(s, 'Bia')];
    await op('edge.add', { wsId: s.id, a: boss, b: ana });
    expect((await cli(boss, 'band', 'create', 'Nos')).out).not.toContain('Bia');
    void bia;
  });
});

describe('difficulty levels', () => {
  const role = () => srv.store.config.roles.find((r) => r.name === 'Crítico')!.id;
  const mkPreset = (name: string, command: string, over: Record<string, unknown> = {}) =>
    op('preset.save', { preset: { name, command, agentType: 'custom', chat: false, quickStart: false, maestro: false, color: '#fff', ...over } });
  const tiers = (t: Record<string, string>) => op('settings.update', { settings: { tiers: t } });
  let original: Record<string, string>;
  beforeAll(() => { original = { ...srv.store.config.settings.tiers } as Record<string, string>; });
  afterAll(() => { srv.store.config.settings.tiers = original; });

  /** A floor with a maestro and one level wired to a preset. */
  async function stage(name: string, command = fakeAgent, over: Record<string, unknown> = {}) {
    const s = await scratch(name);
    const preset = await mkPreset(`Operario ${name}`, command, over);
    await tiers({ easy: preset.id });
    const boss = await s.add('terminal', 'Regente', { data: { name: 'Regente', command: 'sleep 600' } });
    srv.core.updateNode(s.live(), boss, { data: { maestro: true } });
    const workers = () => s.live().nodes.filter((n) => (n.data as any).presetId === preset.id);
    return { ...s, preset, boss, workers };
  }

  it('palco tiers shows level, preset and command, and which are empty', async () => {
    await tiers(original);
    const out = (await cli(undefined, 'tiers')).out;
    expect(out).toMatch(/easy.*Claude leve.*claude --model haiku --effort low/);
    expect(out).toMatch(/review.*Muse.*muse/);
    await tiers({ easy: original.easy, hard: 'apagado' });
    expect((await cli(undefined, 'tiers')).out).toMatch(/hard.*sem preset/);
    const r = await cli(undefined, 'delegate', '--level', 'hard', 'x');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/nível "hard".*Configurações/);
  });

  it('refuses bad levels, empty tasks, shells and agents that are not the maestro', async () => {
    const s = await stage('Recusas');
    expect((await cli(s.boss, 'delegate', '--level', 'toString', 'x')).out).toMatch(/Uso: palco delegate/);
    expect((await cli(s.boss, 'delegate', '--level', 'easy')).out).toMatch(/Uso: palco delegate/);
    const worker = await s.add('terminal', 'Peao', { data: { name: 'Peao', command: 'sleep 600' } });
    for (const argv of [['delegate', '--level', 'easy', 'x'], ['review', 'x']]) expect((await cli(worker, ...argv)).out).toMatch(/Só o maestro/);
    await tiers({ easy: srv.store.config.presets.find((p) => p.agentType === 'shell')!.id });
    expect((await cli(s.boss, 'delegate', '--level', 'easy', 'x')).out).toMatch(/shell/);
    expect(s.workers()).toHaveLength(0);
  });

  it('recruits with the preset role, returns the reply and reuses the same agent next time', async () => {
    const s = await stage('Reuso', fakeAgent, { roleId: role(), maestro: true });
    const a = await cli(s.boss, 'delegate', '--level', 'easy', 'tarefa um');
    expect(a).toMatchObject({ code: 0, out: expect.stringContaining('recebi: tarefa um [com role]') });
    expect(s.workers()).toHaveLength(1);
    expect(s.workers()[0].data).toMatchObject({ maestro: false, roleId: role() });
    await until(() => srv.core.sessions.get(s.workers()[0].id)?.status === 'idle');
    const b = await cli(s.boss, 'delegate', '--level', 'easy', 'tarefa dois');
    expect(b.out).toMatch(/recebi: tarefa dois$/);
    expect(s.workers()).toHaveLength(1);
    const log = srv.core.activity.filter((x) => x.wsId === s.id);
    expect(log.map((x) => x.kind)).toEqual(expect.arrayContaining(['recruit', 'ask', 'done']));
    expect(log.find((x) => x.kind === 'ask')!.text).toBe('[nível easy] tarefa um');
  });

  it('works for the human too, from a shell card or from outside', async () => {
    const s = await stage('Humano');
    const shell = await s.add('terminal', 'Concha');
    expect((await cli(shell, 'delegate', '--level', 'easy', '--name', 'Zeca', 'oi')).out).toContain('recebi: oi');
    expect(s.workers()[0].data).toMatchObject({ name: 'Zeca' });
  });

  it('runs parallel work on different agents and stops at eight per floor', async () => {
    const s = await stage('Oito');
    const all = await Promise.all(Array.from({ length: 9 }, (_, i) => cli(s.boss, 'delegate', '--level', 'easy', `parte ${i}`)));
    expect(s.workers()).toHaveLength(8);
    expect(all.filter((r) => r.code === 0)).toHaveLength(8);
    expect(all.find((r) => r.code !== 0)!.out).toMatch(/8 agentes/);
  }, 60000);

  it('--no-wait returns at once and the answer arrives later as a message', async () => {
    const s = await stage('Solto');
    const r = await cli(s.boss, 'delegate', '--level', 'easy', '--no-wait', 'demorada');
    expect(r).toMatchObject({ code: 0, out: expect.stringMatching(/entregue/i) });
    const worker = s.workers()[0];
    expect(await until(async () => (await cli(s.boss, 'check', nameOfNode(worker))).out.includes('recebi: demorada'))).toBe(true);
    expect((await cli(worker.id, 'ask', 'Regente', 'resultado-solto')).out).not.toMatch(/que estava esperando/);
    expect(srv.core.sessions.get(s.boss)!.tail()).toContain('resultado-solto');
  });

  it('never types the task into the shell left behind by a command that did not open', async () => {
    const s = await stage('Ausente', 'comando-que-nao-existe-xyz');
    const typed: string[] = [];
    const watch = (_w: string, _id: string, d: string) => typed.push(d);
    srv.core.sessions.on('data', watch);
    const r = await cli(s.boss, 'delegate', '--level', 'easy', 'echo PERIGO');
    srv.core.sessions.off('data', watch);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/não abriu/);
    expect(r.out).toContain('comando-que-nao-existe-xyz');
    expect(typed.join('')).not.toContain('PERIGO');
    expect(s.workers()).toHaveLength(0);
  }, 40000);

  it('stops at a prompt for the human, once, without piling up agents', async () => {
    const s = await stage('Confia', `printf 'Do you trust this workspace?\\n'; read x; printf '\\033[2J\\033[H'; ${fakeAgent}`, { roleId: role() });
    const first = await cli(s.boss, 'delegate', '--level', 'easy', 'x');
    expect(first).toMatchObject({ code: 3, out: expect.stringMatching(/confia/) });
    const id = s.workers()[0].id;
    srv.core.sessions.get(id)!.attention = 'pede login'; // it moved on to another prompt since
    const again = await cli(s.boss, 'delegate', '--level', 'easy', 'x');
    expect(again).toMatchObject({ code: 3, out: expect.stringContaining('pede login') });
    expect(s.workers()).toHaveLength(1);
    // the human answers: the role goes in on its own and the agent becomes usable
    srv.core.sessions.get(id)!.write('\r');
    expect(await until(() => srv.core.sessions.get(id)!.screen().includes('[com role]'), 15000)).toBe(true);
    await until(() => srv.core.sessions.get(id)?.status === 'idle');
    expect((await cli(s.boss, 'delegate', '--level', 'easy', 'agora sim')).out).toContain('recebi: agora sim');
    expect(s.workers()).toHaveLength(1);
  }, 60000);

  it('waits for an agent that thinks in silence', async () => {
    const s = await stage('Lento', `${fakeAgent} lento`);
    expect((await cli(s.boss, 'delegate', '--level', 'easy', 'pense bem')).out).toContain('recebi: pense bem');
  });

  it('never tells an agent to answer into a shell, where the answer would run as a command', async () => {
    const s = await stage('Volta');
    const shell = await s.add('terminal', 'Concha');
    const typed: string[] = [];
    const watch = (_w: string, _id: string, d: string) => typed.push(d);
    srv.core.sessions.on('data', watch);
    await cli(shell, 'delegate', '--level', 'easy', '--no-wait', 'algo');
    expect(await until(() => typed.join('').includes('recebi: algo'))).toBe(true);
    srv.core.sessions.off('data', watch);
    expect(typed.join('')).toContain('Mensagem de "Concha"');
    expect(typed.join('')).not.toContain('palco ask');
  });

  it('one agent waiting for the human does not hide another that is free', async () => {
    const flag = path.join(HOME, 'pergunte');
    const s = await stage('Livre', `test -f ${flag} && { printf 'Do you trust this workspace?\\n'; read x; }; ${fakeAgent}`);
    expect((await cli(s.boss, 'delegate', '--level', 'easy', '--name', 'Ana', 'um')).code).toBe(0);
    fs.writeFileSync(flag, '');
    expect((await cli(s.boss, 'delegate', '--level', 'easy', '--name', 'Bia', 'dois')).code).toBe(3);
    await until(() => srv.core.sessions.get(s.workers()[0].id)?.status === 'idle');
    expect(await cli(s.boss, 'delegate', '--level', 'easy', 'tres')).toMatchObject({ code: 0, out: expect.stringMatching(/^\[Ana.*recebi: tres/s) });
    expect((await cli(s.boss, 'delegate', '--level', 'easy', '--name', 'Bia', 'quatro')).code).toBe(3);
    expect(s.workers()).toHaveLength(2);
  }, 40000);

  it('palco review goes to the review level', async () => {
    const s = await stage('Revisao');
    await tiers({ review: s.preset.id });
    expect((await cli(s.boss, 'review', 'o diff')).out).toContain('recebi: o diff');
  });
});

describe('persistence', () => {
  it('writes workspaces to disk', async () => {
    srv.store.flushAll();
    const f = path.join(HOME, 'workspaces', wsId, 'workspace.json');
    const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
    expect(saved.nodes.some((n: { data: { name: string } }) => n.data.name === 'Alpha')).toBe(true);
  });
});
