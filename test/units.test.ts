import { describe, expect, it } from 'vitest';
import { parseArgs, parseDuration } from '../server/commands.js';
import { decodeRaw, shellQuote } from '../server/sessions.js';
import { parseEvery } from '../server/routines.js';
import { normalizeUrl } from '../server/portals.js';
import { guessAgentType } from '../server/core.js';

describe('parseArgs', () => {
  it('splits positionals and flags, honouring boolean flags', () => {
    expect(parseArgs(['ask', 'Beta', '--raw', 'x\\n'])).toEqual({ pos: ['ask', 'Beta', 'x\\n'], flags: { raw: true } });
    expect(parseArgs(['recruit', 'A', '--preset', 'Codex', '--role=Rev'])).toEqual({ pos: ['recruit', 'A'], flags: { preset: 'Codex', role: 'Rev' } });
    expect(parseArgs(['floor', 'delete', 'X', '--force'])).toEqual({ pos: ['floor', 'delete', 'X'], flags: { force: true } });
    expect(parseArgs(['delegate', '--level', 'easy', '--no-wait', 'tarefa'])).toEqual({ pos: ['delegate', 'tarefa'], flags: { level: 'easy', 'no-wait': true } });
    expect(parseArgs(['a', '--', '--not-a-flag'])).toEqual({ pos: ['a', '--not-a-flag'], flags: {} });
    expect(parseArgs(['note', 'create', 'x', '--stack', 'Sprint'])).toEqual({ pos: ['note', 'create', 'x'], flags: { stack: 'Sprint' } });
  });
});

describe('helpers', () => {
  it('decodes raw escapes', () => {
    expect(decodeRaw('2\\n')).toBe('2\r');
    expect(decodeRaw('\\x03')).toBe('\x03');
    expect(decodeRaw('\\e[A')).toBe('\x1b[A');
  });
  it('quotes for the shell', () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
  it('parses durations and intervals', () => {
    expect(parseDuration('90s')).toBe(90_000);
    expect(parseDuration('10m')).toBe(600_000);
    expect(parseEvery('2h')).toBe(7200);
    expect(() => parseEvery('5s')).toThrow(/mínimo/);
    expect(() => parseEvery('abc')).toThrow();
  });
  it('normalizes portal urls', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeUrl('example.com')).toBe('https://example.com');
    expect(normalizeUrl('http://x.y')).toBe('http://x.y');
  });
  it('guesses agent type from command', () => {
    expect(guessAgentType('claude --model opus')).toBe('claude_code');
    expect(guessAgentType('FOO=1 /opt/bin/codex --yolo')).toBe('codex');
    expect(guessAgentType('')).toBe('shell');
    expect(guessAgentType('htop')).toBe('custom');
    expect(guessAgentType('muse --provider echo')).toBe('muse');
    expect(guessAgentType('claude --model haiku --effort low')).toBe('claude_code');
  });
});

import { attentionReason, extractReply, stillWorking } from '../server/sessions.js';

const CLAUDE_TRUST = ` Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source
 project, or work from your team). If not, take a moment to review what's in this folder first.

 Claude Code'll be able to read, edit, and execute files here.

 ❯ No, exit
   Yes, I trust this folder

 Enter to confirm · Esc to cancel`;

const CODEX_UPDATE = `  ✨  Update available! 0.147.0 -> 0.172.0
  Release notes: https://github.com/openai/codex/releases/latest
› 1. Update now (runs \`brew upgrade --cask codex\`)
  2. Skip
  3. Skip until next version
  Press enter to continue`;

const CLAUDE_IDLE = `⏺ No Palco você aparece como Claude. Você pode aprovar o plano depois, se quiser.
✻ Sautéed for 24s · done 3:27 PM
────────────────────────────────────────────────────────────────────────────────────────────────
❯ Try "fix typecheck errors"
────────────────────────────────────────────────────────────────────────────────────────────────
  Opus 5.5 | med | Downloads | (main) | Quality --
  ⏵⏵ auto mode on (shift+tab to cycle) · ← 2 agents`;

const CLAUDE_PERMISSION = ` Bash command
   rm -rf build
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again
   3. No, and tell Claude what to do differently (esc)`;

describe('attention detection', () => {
  it('flags prompts that only the human may answer', () => {
    expect(attentionReason(CLAUDE_TRUST)).toMatch(/confia/);
    expect(attentionReason(CODEX_UPDATE)).toBeTruthy();
    expect(attentionReason(CLAUDE_PERMISSION)).toBeTruthy();
    expect(attentionReason('Overwrite file? (y/n)')).toBeTruthy();
  });
  it('does not flag an idle agent whose reply mentions approvals or updates', () => {
    expect(attentionReason(CLAUDE_IDLE)).toBeUndefined();
    expect(attentionReason('user@mac ~ % echo update available\nupdate available\nuser@mac ~ %')).toBeUndefined();
  });
});

describe('reply extraction', () => {
  it('keeps the answer and drops the echoed prompt and the input box', () => {
    const screen = `❯ Rode palco list e me diga com quem
  você está conectado.
  Ran 1 shell command
${CLAUDE_IDLE}`;
    const r = extractReply(screen, 'Rode palco list e me diga com quem\nvocê está conectado.');
    expect(r).toContain('No Palco você aparece como Claude');
    expect(r).not.toContain('Opus 5.5');
    expect(r).not.toContain('Try "fix typecheck errors"');
    expect(r).not.toContain('Rode palco list');
  });
  it('keeps only the last real message after tool calls', () => {
    const screen = `❯ Peça ao Codex quanto é 3 + 4
  Did not run 1 call
  ⎿  $ palco ask "Codex" "3+4"
⏺ 1. Pedido: perguntar ao Codex.
  Ran 4 shell commands
⏺ Bash(palco note edit "Placar")
⏺ feito. O Codex respondeu 7.

✻ Crunched for 2m 37s · done 4:02 PM
${'─'.repeat(40)}
❯
${'─'.repeat(40)}
  Opus 5.5 | med`;
    expect(extractReply(screen, 'Peça ao Codex quanto é 3 + 4')).toBe('feito. O Codex respondeu 7.');
  });
  it('does not mistake a sentence with a parenthesis for a tool call', () => {
    expect(extractReply('❯ atualize\n⏺ Bash(npm test)\n⏺ README(s) atualizados e testes verdes.', 'atualize')).toBe('README(s) atualizados e testes verdes.');
  });
  it('strips the Codex input line and model footer', () => {
    const r = extractReply('› Responda só com o número\n\n• 42\n\n \n› Find and fix a bug in @filename\n \n  gemma default · ~/x', 'Responda só com o número');
    expect(r).toBe('42');
  });
  it('returns shell output after the command', () => {
    const r = extractReply('user ~ % ls\nold\nuser ~ % echo palco-42\npalco-42\nuser ~ %', 'echo palco-42');
    expect(r).toBe('palco-42\nuser ~ %');
  });
});

import { Session } from '../server/sessions.js';

describe('screen tail', () => {
  it('counts the last lines from the last line with text', async () => {
    const s = new Session('w', 'n');
    await new Promise<void>((r) => s.term.write('um\r\ndois\r\ntres\r\n', r));
    expect(s.tail(2)).toBe('dois\ntres');
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, vi } from 'vitest';
import { applyMigrations, defaultPresets } from '../server/store.js';
import type { Config } from '../server/types.js';

const freshConfig = (over: Partial<Config> = {}): Config => ({
  version: 1, token: 't', port: 1, presets: defaultPresets(), roles: [], partituras: [], workspaceOrder: [],
  settings: { idleMs: 2500, terminalFontSize: 13, theme: 'system', notifications: true }, ...over,
});

describe('config migration palco-2', () => {
  it('adds the critic, the orchestrator, the presets and the levels once', () => {
    const c = freshConfig();
    expect(applyMigrations(c)).toBe(true);
    const preset = (n: string) => c.presets.find((p) => p.name === n)!;
    const role = (n: string) => c.roles.find((r) => r.name === n)!;
    expect(role('Crítico')).toMatchObject({ scope: 'global' });
    expect(role('Crítico').prompt).toContain('VEREDITO: aprovado');
    expect(role('Orquestrador').prompt).toContain('palco delegate');
    expect(preset('Muse')).toMatchObject({ command: 'muse', agentType: 'muse', quickStart: true, maestro: false, roleId: role('Crítico').id });
    expect(preset('Orquestrador')).toMatchObject({ command: 'claude --strict-mcp-config', agentType: 'claude_code', quickStart: true, maestro: true, roleId: role('Orquestrador').id });
    expect(preset('Claude leve')).toMatchObject({ command: 'claude --model haiku --effort low --strict-mcp-config', agentType: 'claude_code', quickStart: false });
    expect(preset('Claude padrão')).toMatchObject({ command: 'claude --model sonnet --effort medium --strict-mcp-config', quickStart: false });
    expect(preset('Claude forte')).toMatchObject({ command: 'claude --model opus --effort high --strict-mcp-config', quickStart: false });
    expect(c.settings.tiers).toEqual({ easy: preset('Claude leve').id, standard: preset('Claude padrão').id, hard: preset('Claude forte').id, review: preset('Muse').id });
    expect(c.migrations).toEqual(['palco-2']);
    const before = JSON.stringify(c);
    expect(applyMigrations(c)).toBe(false);
    expect(JSON.stringify(c)).toBe(before);
  });

  it('never touches what the user already has, and never brings back what they deleted', () => {
    const mine = { id: 'meu', name: 'muse', command: 'muse --yolo', agentType: 'custom' as const, chat: false, quickStart: false, maestro: false, color: '#000' };
    const role = { id: 'r1', name: 'crítico', prompt: 'o meu', scope: 'global' as const };
    const c = freshConfig({ presets: [mine], roles: [role] });
    c.settings.tiers = { easy: 'escolhido' };
    applyMigrations(c);
    expect(c.presets.filter((p) => p.name.toLowerCase() === 'muse')).toEqual([mine]);
    expect(c.roles.filter((r) => r.name.toLowerCase() === 'crítico')).toEqual([role]);
    expect(c.settings.tiers).toMatchObject({ easy: 'escolhido', review: 'meu' });
    c.presets = []; c.roles = [];
    expect(applyMigrations(c)).toBe(false);
    expect(c.presets).toEqual([]);
  });
});

describe('config migration on disk', () => {
  const home = process.env.PALCO_HOME;
  afterEach(() => { if (home === undefined) delete process.env.PALCO_HOME; else process.env.PALCO_HOME = home; });

  /** Loads a Store from a throwaway home; never the user's real one. */
  async function loadStore(dir: string) {
    process.env.PALCO_HOME = dir;
    vi.resetModules();
    const { Store } = await import('../server/store.js');
    const st = new Store();
    st.load();
    st.flushAll();
    return st;
  }

  it('backs the old config up once, privately, before saving the new one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-mig-'));
    const raw = JSON.stringify(freshConfig({ token: 'antigo' }));
    fs.writeFileSync(path.join(dir, 'config.json'), raw);
    const st = await loadStore(dir);
    const bak = path.join(dir, 'config.before-2.json');
    expect(fs.readFileSync(bak, 'utf8')).toBe(raw);
    expect(fs.statSync(bak).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    expect(saved.token).toBe('antigo');
    expect(saved.migrations).toEqual(['palco-2']);
    st.config.presets = st.config.presets.filter((p) => p.name !== 'Muse');
    st.saveConfig();
    const again = await loadStore(dir);
    expect(again.config.presets.some((p) => p.name === 'Muse')).toBe(false);
    expect(fs.readFileSync(bak, 'utf8')).toBe(raw);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('gives a new install the same presets, with nothing to back up', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-new-'));
    const st = await loadStore(dir);
    expect(st.config.presets.map((p) => p.name)).toContain('Orquestrador');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).migrations).toEqual(['palco-2']);
    expect(fs.existsSync(path.join(dir, 'config.before-2.json'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

import { SessionManager, PALCO_PREAMBLE } from '../server/sessions.js';

describe('claude command line', () => {
  it('keeps the preset flags and still adds the Palco preamble and the role', () => {
    const role = { id: 'r', name: 'Orquestrador', prompt: 'divida o trabalho', scope: 'global' };
    const m = new SessionManager({ config: { roles: [role], settings: { idleMs: 1 } } } as never, () => '');
    const { args } = m.buildCommand({ roles: [] } as never, { command: 'claude --model haiku --effort low', agentType: 'claude_code', roleId: 'r' } as never);
    const line = args.at(-1)!;
    expect(line.startsWith("claude --model haiku --effort low --append-system-prompt '")).toBe(true);
    expect(line).toContain(PALCO_PREAMBLE.split('\n')[0]);
    expect(line).toContain('divida o trabalho');
  });
});

// Screens captured from Muse Code 1.5.5 (`--provider echo`, isolated home). The approval card is the
// exception: its wording comes from the program's texts, it was never seen on screen.
const MUSE_TRUST = `Do you trust this workspace?
Workspace: /tmp/w

Trusting allows project-local skills, rules, hooks, MCP servers, and plugin config to load and run before the model
runs.
Only trust this workspace when you trust its contents.
⟩ 1  Trust and continue
  2  Quit

Use Up/Down or 1/2, then Enter. Esc quits.`;

const MUSE_TOUR = `
  Muse Code 1.5.5

── Voice input (⌥ + v to start) ${'─'.repeat(88)}
  Enter   send a message
  Esc     stop the model while it works
  /       open commands
  Ctrl+O  show tool output in full

  Colors for your terminal's background
  ⟩ Match my terminal
    Dark
    Light

  ↑↓ choose · Enter save · Esc skip
${'─'.repeat(120)}
  echo · /tmp/w · Auto-review`;

const MUSE_LOGIN = `
  Muse Code 1.5.5

  Log in with browser · Enter to choose
  Set an API key

  ↓↑ to select · Esc to quit`;

const MUSE_PERMISSIONS = `${'─'.repeat(120)}
❯
${'─'.repeat(120)}
  Permissions
  Selections are saved as your default for new sessions and exec runs.
  1. Read only              Reads files only.
⟩ 3. Auto-review (current)  Same access as Ask me; AI reviews eligible actions.
  4. Unrestricted           No filesystem sandbox or approval prompts.`;

const MUSE_BOX = `── Voice input (⌥ + v to start) ${'─'.repeat(88)}
❯ Type @ to search and insert workspace file paths
${'─'.repeat(120)}
  echo · /tmp/w · Auto-review`;

const MUSE_REPLY = `  Muse Code 1.5.5

❯ [Palco] Mensagem de "Maestro". Se for uma tarefa, ao terminar responda com: palco ask "Maestro" "<resultado>"

  Revise o arquivo soma.ts
  e diga o veredito

◆ ! npm test · exit 0 · 59ms
  └ 12 passed

◆ Achei um erro em soma.ts:3.

  VEREDITO: refazer

${MUSE_BOX}`;

describe('Muse screens', () => {
  it('waits for the human on trust, first-run tour, menus, approvals and login', () => {
    expect(attentionReason(MUSE_TRUST)).toMatch(/confia/);
    expect(attentionReason(MUSE_TOUR)).toMatch(/menu/);
    expect(attentionReason(MUSE_PERMISSIONS)).toMatch(/menu/);
    expect(attentionReason(MUSE_LOGIN)).toMatch(/login/);
    expect(attentionReason('Not logged in. Run muse again to log in.\nMacBook-3%')).toMatch(/login/);
    expect(attentionReason('  Would you like to run the following command?\n  rm -rf build')).toMatch(/permissão/);
  });
  it('leaves an idle Muse alone, even right after a login in the same terminal', () => {
    expect(attentionReason(MUSE_BOX)).toBeUndefined();
    expect(attentionReason(MUSE_REPLY)).toBeUndefined();
    expect(attentionReason(`Not logged in. Run muse again to log in.\nMac% muse\n\n  Muse Code 1.5.5\n\n${MUSE_BOX}`)).toBeUndefined();
    expect(attentionReason('⏺ Would you like to run the tests now?')).toBeUndefined();
  });
  it('extracts the last message without the echo, tool lines or the titled input box', () => {
    const prompt = '[Palco] Mensagem de "Maestro". Se for uma tarefa, ao terminar responda com: palco ask "Maestro" "<resultado>"\n\nRevise o arquivo soma.ts\ne diga o veredito';
    expect(extractReply(MUSE_REPLY, prompt)).toBe('Achei um erro em soma.ts:3.\n\n  VEREDITO: refazer');
  });
  it('a still "Thinking" line above the input box means busy, however quiet the screen is', () => {
    const thinking = MUSE_REPLY.replace(MUSE_BOX, `◆ Thinking (esc to interrupt)\n\n${MUSE_BOX}`);
    expect(stillWorking(thinking)).toBe(true);
    expect(stillWorking(MUSE_REPLY)).toBe(false);
    expect(stillWorking(CLAUDE_IDLE)).toBe(false);
    expect(stillWorking('◆ Thinking (esc to interrupt)\nMac%')).toBe(false); // it quit: only the shell is left
    expect(stillWorking(`◆ Thinking (esc to interrupt)\n${MUSE_PERMISSIONS}`)).toBe(false); // the human is up
  });
  it('does not take the status line for an answer', () => {
    const busy = MUSE_REPLY.replace(MUSE_BOX, `◆ Double checking (4s · esc to interrupt)\n└ Checking that the task is finished · send a message to skip\n\n${MUSE_BOX}`);
    const done = MUSE_REPLY.replace(MUSE_BOX, `◆ Worked for 1m 15s · 2:51 AM · 27/Dec\n\n${MUSE_BOX}`);
    expect(extractReply(done, 'Revise o arquivo soma.ts\ne diga o veredito')).toBe('Achei um erro em soma.ts:3.\n\n  VEREDITO: refazer');
    expect(extractReply(busy, 'Revise o arquivo soma.ts\ne diga o veredito')).toBe('Achei um erro em soma.ts:3.\n\n  VEREDITO: refazer');
  });
});
