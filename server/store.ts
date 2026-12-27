import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CONFIG_FILE, PALCO_HOME, WORKSPACES_DIR, wsDir } from './paths.js';
import type { ChatEntry, Config, Floor, PalcoNode, Preset, Role, Tier, Workspace } from './types.js';

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

const COLORS = ['#e8a33d', '#4f9dde', '#5fb37a', '#c66bd1', '#e06464', '#3fb8b0', '#9a8cf0'];
export const randomColor = () => COLORS[Math.floor(Math.random() * COLORS.length)];

export function defaultPresets(): Preset[] {
  const p = (name: string, command: string, agentType: Preset['agentType'], color: string): Preset => ({
    id: uid(), name, command, agentType, chat: false, quickStart: true, maestro: false, color,
  });
  return [
    p('Claude Code', 'claude', 'claude_code', '#e8a33d'),
    p('Codex', 'codex', 'codex', '#5fb37a'),
    p('OpenCode', 'opencode', 'opencode', '#4f9dde'),
    p('Gemini', 'gemini', 'gemini', '#9a8cf0'),
    p('Shell', '', 'shell', '#8a8f98'),
  ];
}

const CRITIC_PROMPT = `Você é um revisor exigente. Parta do princípio de que o trabalho está errado até que se prove o contrário.

Como revisar:
- Abra os arquivos de verdade e rode você mesmo os testes e comandos. O resumo de quem fez não é prova.
- Procure comportamento errado, casos que faltaram, regressões, falhas de segurança e afirmações sem prova.
- Não edite nenhum arquivo, a menos que peçam.
- Não elogie.

Como responder:
- Liste os achados por gravidade (crítico, alto, médio, baixo). Em cada um: arquivo:linha, como reproduzir e a menor correção possível.
- Se não achou nada, diga isso com todas as letras.
- Diga sempre o que você NÃO verificou.
- Termine com uma linha de veredito e o motivo: "VEREDITO: aprovado" ou "VEREDITO: refazer".`;

const CONDUCTOR_PROMPT = `Você é o orquestrador deste andar do Palco. Rode \`palco list\` para ver quem está aqui e \`palco tiers\` para ver qual modelo atende cada nível.

1. Entenda o pedido. Se ele tiver mais de uma leitura e a escolha mudar o resultado, pergunte ao usuário antes.
2. Divida em partes que possam ser provadas uma a uma.
3. Escolha o nível de cada parte pela dificuldade e pelo custo de errar:
   - easy: mecânico e fácil de conferir;
   - standard: funcionalidade ou correção normal;
   - hard: arquitetura, concorrência, segurança, migração de dados ou qualquer coisa que já falhou duas vezes.
4. Mande com \`palco delegate --level <nível> "tarefa"\`. Diga o objetivo, os arquivos que são dele, os limites e como provar que terminou.
5. Dois agentes nunca editam o mesmo arquivo. Partes independentes rodam em paralelo: use \`--no-wait\` nelas e em tudo que possa passar do limite de tempo da sua ferramenta de shell; a resposta chega depois como mensagem nova. O que for pequeno, faça você mesmo.
6. Confira cada resultado nos arquivos de verdade, não no resumo.
7. Mande o trabalho pronto para \`palco review "o que revisar"\`. Se o veredito for refazer, devolva com os achados e revise de novo, até aprovar ou completar três rodadas.
8. No fim, conte ao usuário o que ficou pronto, a prova e o que falta.

Pergunte ao usuário antes de qualquer coisa irreversível ou pública: apagar dados, publicar, enviar mensagem, gastar dinheiro, dar push.`;

/** Without the MCP servers of the user's own setup: with a dozen of them, one Claude card takes 1.5 GB instead of 0.15. */
const LEAN = ' --strict-mcp-config';

/** One-time upgrades. Existing names are reused as they are, never overwritten; returns whether anything ran. */
export function applyMigrations(config: Config): boolean {
  config.migrations ??= [];
  if (config.migrations.includes('palco-2')) return false;
  const named = <T extends { name: string }>(list: T[], item: T): T => {
    const mine = list.find((x) => x.name.toLowerCase() === item.name.toLowerCase());
    if (!mine) list.push(item);
    return mine ?? item;
  };
  const role = (name: string, prompt: string) => named<Role>(config.roles, { id: uid(), name, prompt, scope: 'global' }).id;
  const preset = (name: string, command: string, color: string, over: Partial<Preset> = {}) => named<Preset>(config.presets, {
    id: uid(), name, command, agentType: 'claude_code', chat: false, quickStart: false, maestro: false, color, ...over,
  }).id;
  const critic = role('Crítico', CRITIC_PROMPT);
  const conductor = role('Orquestrador', CONDUCTOR_PROMPT);
  const review = preset('Muse', 'muse', '#e06464', { agentType: 'muse', quickStart: true, roleId: critic });
  preset('Orquestrador', `claude${LEAN}`, '#c66bd1', { quickStart: true, maestro: true, roleId: conductor });
  const tiers: Record<Tier, string> = {
    easy: preset('Claude leve', `claude --model haiku --effort low${LEAN}`, '#5fb37a'),
    standard: preset('Claude padrão', `claude --model sonnet --effort medium${LEAN}`, '#e8a33d'),
    hard: preset('Claude forte', `claude --model opus --effort high${LEAN}`, '#3fb8b0'),
    review,
  };
  config.settings.tiers = { ...tiers, ...config.settings.tiers };
  config.migrations.push('palco-2');
  return true;
}

function atomicWrite(file: string, data: string, mode?: number) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

export class Store extends EventEmitter {
  config!: Config;
  workspaces = new Map<string, Workspace>();
  private timers = new Map<string, NodeJS.Timeout>();

  load() {
    fs.mkdirSync(WORKSPACES_DIR, { recursive: true, mode: 0o700 });
    fs.chmodSync(PALCO_HOME, 0o700);
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
      this.config = JSON.parse(raw);
      const defaults: Config['settings'] = { idleMs: 2500, terminalFontSize: 13, theme: 'system', notifications: true };
      this.config.settings = Object.assign(defaults, this.config.settings);
      this.config.partituras ??= [];
      this.config.roles ??= [];
      this.config.workspaceOrder ??= [];
      if (applyMigrations(this.config)) {
        // the config exactly as it was before the first 2.0 start; an older backup is never replaced
        const backup = path.join(PALCO_HOME, 'config.before-2.json');
        if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw, { mode: 0o600, flag: 'wx' });
        this.saveConfig();
      }
    } else {
      this.config = {
        version: 1,
        token: crypto.randomBytes(32).toString('hex'),
        port: Number(process.env.PALCO_PORT) || 4747,
        presets: defaultPresets(),
        roles: [],
        partituras: [],
        workspaceOrder: [],
        settings: { idleMs: 2500, terminalFontSize: 13, theme: 'system', notifications: true },
      };
      applyMigrations(this.config);
      this.saveConfig();
    }
    for (const id of fs.readdirSync(WORKSPACES_DIR)) {
      const f = path.join(wsDir(id), 'workspace.json');
      if (!fs.existsSync(f)) continue;
      try {
        const ws = JSON.parse(fs.readFileSync(f, 'utf8')) as Workspace;
        ws.viewport ??= {};
        ws.roles ??= [];
        ws.routines ??= [];
        this.workspaces.set(ws.id, ws);
      } catch (err) {
        console.error(`[store] skipping unreadable workspace ${id}:`, err);
      }
    }
    if (this.workspaces.size === 0) {
      this.createWorkspace('Meu Workspace', process.env.HOME || '/');
    }
    this.config.workspaceOrder = [
      ...this.config.workspaceOrder.filter((id) => this.workspaces.has(id)),
      ...[...this.workspaces.keys()].filter((id) => !this.config.workspaceOrder.includes(id)),
    ];
  }

  saveConfig() {
    atomicWrite(CONFIG_FILE, JSON.stringify(this.config, null, 2), 0o600);
    this.emit('config');
  }

  /** Persist now-ish and notify listeners that the workspace changed. */
  touch(ws: Workspace) {
    this.emit('workspace', ws);
    clearTimeout(this.timers.get(ws.id));
    this.timers.set(ws.id, setTimeout(() => this.flush(ws.id), 250));
  }

  flush(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const ws = this.workspaces.get(id);
    if (ws) atomicWrite(path.join(wsDir(id), 'workspace.json'), JSON.stringify(ws, null, 2));
  }

  flushAll() {
    for (const id of [...this.timers.keys()]) this.flush(id);
  }

  orderedWorkspaces() {
    return this.config.workspaceOrder.map((id) => this.workspaces.get(id)!).filter(Boolean);
  }

  createWorkspace(name: string, dir: string): Workspace {
    const ground: Floor = { id: uid(), name: 'Térreo', dir, ground: true, git: false, createdAt: now() };
    const ws: Workspace = {
      id: uid(), name: this.uniqueWorkspaceName(name), dir, createdAt: now(), lastOpenedAt: now(),
      floors: [ground], nodes: [], edges: [], viewport: {}, roles: [], routines: [],
    };
    this.workspaces.set(ws.id, ws);
    this.config.workspaceOrder.push(ws.id);
    this.saveConfig();
    this.flush(ws.id);
    this.touch(ws);
    return ws;
  }

  deleteWorkspace(id: string) {
    this.workspaces.delete(id);
    this.config.workspaceOrder = this.config.workspaceOrder.filter((x) => x !== id);
    this.saveConfig();
    fs.rmSync(wsDir(id), { recursive: true, force: true });
    this.emit('workspace-deleted', id);
  }

  uniqueWorkspaceName(name: string) {
    const taken = new Set([...this.workspaces.values()].map((w) => w.name.toLowerCase()));
    let n = name, i = 2;
    while (taken.has(n.toLowerCase())) n = `${name} (${i++})`;
    return n;
  }

  /** Names are unique per workspace across agents, notes, portals and bands. */
  uniqueNodeName(ws: Workspace, name: string, exceptId?: string) {
    const taken = new Set(
      ws.nodes.filter((n) => n.id !== exceptId && n.type !== 'drawing')
        .map((n) => String((n.data as { name?: string }).name || '').toLowerCase()),
    );
    let out = name.trim() || 'Sem nome', i = 2;
    const base = out;
    while (taken.has(out.toLowerCase())) out = `${base} (${i++})`;
    return out;
  }

  findWorkspaceOfNode(nodeId: string): { ws: Workspace; node: PalcoNode } | undefined {
    for (const ws of this.workspaces.values()) {
      const node = ws.nodes.find((n) => n.id === nodeId);
      if (node) return { ws, node };
    }
    return undefined;
  }

  // ---- notes -------------------------------------------------------------
  notePath(wsId: string, nodeId: string) {
    return path.join(wsDir(wsId), 'notes', `${nodeId}.md`);
  }
  readNote(wsId: string, nodeId: string) {
    const f = this.notePath(wsId, nodeId);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  }
  writeNote(wsId: string, nodeId: string, content: string) {
    atomicWrite(this.notePath(wsId, nodeId), content);
    this.emit('note', wsId, nodeId, content);
  }
  deleteNoteFile(wsId: string, nodeId: string) {
    fs.rmSync(this.notePath(wsId, nodeId), { force: true });
  }

  // ---- chat --------------------------------------------------------------
  chatPath(wsId: string, nodeId: string) {
    return path.join(wsDir(wsId), 'chat', `${nodeId}.jsonl`);
  }
  appendChat(wsId: string, nodeId: string, entry: Omit<ChatEntry, 'id' | 'ts'>) {
    const full: ChatEntry = { id: uid(), ts: now(), ...entry };
    const f = this.chatPath(wsId, nodeId);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify(full) + '\n');
    this.emit('chat', wsId, nodeId, full);
    return full;
  }
  readChat(wsId: string, nodeId: string, limit = 300): ChatEntry[] {
    const f = this.chatPath(wsId, nodeId);
    if (!fs.existsSync(f)) return [];
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-limit).flatMap((l) => {
      try { return [JSON.parse(l) as ChatEntry]; } catch { return []; }
    });
  }

  scrollbackPath(wsId: string, nodeId: string) {
    return path.join(wsDir(wsId), 'scrollback', `${nodeId}.log`);
  }
}
