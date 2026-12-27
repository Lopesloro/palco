import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// paths.ts reads PALCO_HOME when it loads, so the server is imported after this
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'palco-portals-')));
process.env.PALCO_HOME = HOME;
const { Portals, findChrome } = await import('../server/portals.js');

const moving = `data:text/html,${encodeURIComponent('<title>Anima</title><style>div{width:90px;height:90px;background:red;animation:a 1s linear infinite}@keyframes a{to{transform:translateX(400px)}}</style><div></div>')}`;
const IDLE = 1500;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!findChrome())('embedded browser spends little', () => {
  const node = { id: 'p1', type: 'portal', data: { name: 'Site', url: moving, viewport: { width: 640, height: 400 } } };
  const core = { store: Object.assign(new EventEmitter(), { findWorkspaceOfNode: () => ({ node, ws: {} }), touch: () => {} }), locate: () => ({ node, ws: {} }) };
  let portals: InstanceType<typeof Portals>;
  let frames = 0;
  beforeAll(() => { portals = new Portals(core as never, IDLE); portals.on('frame', () => frames++); });
  afterAll(async () => { await portals.shutdown(); fs.rmSync(HOME, { recursive: true, force: true }); });

  it('sends a moving page at a modest rate', async () => {
    await portals.watch('p1');
    await wait(500);
    frames = 0;
    await wait(2000);
    expect(frames).toBeGreaterThan(8);
    expect(frames).toBeLessThan(40); // 60 a second would be 120
  }, 20_000);

  it('stays open while someone looks, and closes Chrome after nobody has for a while', async () => {
    await wait(IDLE + 800);
    expect(portals.running()).toBe(true);
    await portals.unwatch('p1');
    await wait(IDLE + 2500);
    expect(portals.running()).toBe(false);
  }, 20_000);

  it('opens again by itself when an agent needs it', async () => {
    expect(await portals.command('p1', 'info', [])).toContain('título: Anima');
    expect(portals.running()).toBe(true);
  }, 20_000);

  it('says at once that an item is gone, instead of waiting for it', async () => {
    const start = Date.now();
    await expect(portals.command('p1', 'click', ['@e999'])).rejects.toThrow(/@e999.*snapshot/s);
    expect(Date.now() - start).toBeLessThan(2000);
  }, 20_000);

  it('does not keep a viewer who left while the page was still opening', async () => {
    await portals.close('p1');
    const opening = portals.watch('p1');
    await portals.unwatch('p1');
    await opening;
    frames = 0;
    await wait(700);
    expect(frames).toBe(0);
  }, 20_000);
});
