// Environment-switch probe / regression driver (CDP).
// Launches the production Electron build under Xvfb, drives the game through
// window.__game, switches environments, and records console exceptions (with
// full stacks), canvas screenshots, and render liveness.
//
// Usage:
//   node scripts/env-switch-probe.mjs repro   # shiba -> foodpanda -> bear
//   node scripts/env-switch-probe.mjs full    # all 12 envs + repeat switches
//   node scripts/env-switch-probe.mjs <file>  # JSON scenario (reserved)
// Output: JSON log + PNG screenshots under --out (default docs/).
// Requires: xvfb-run, electron, node >= 22 (global WebSocket), python3+PIL
// for brightness analysis (see scripts/png-brightness.py).
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIST_INDEX = join(ROOT, 'dist', 'index.html');
const PORT = 9333;
const args = process.argv.slice(2);
const mode = args[0] ?? 'repro';
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(ROOT, 'docs');
mkdirSync(outDir, { recursive: true });

const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];

const log = [];
const exceptions = [];
const errors = [];
const say = (s) => { log.push(s); console.log(s); };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await sleep(250);
  }
}

function launchElectron() {
  const child = spawn('xvfb-run', ['-a', join(ROOT, 'node_modules', '.bin', 'electron'), '.', '--no-sandbox', `--remote-debugging-port=${PORT}`], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  child.stdout.on('data', (d) => process.stdout.write(`[electron] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[electron:err] ${d}`));
  return child;
}

async function getPageTarget() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const targets = await res.json();
  return targets.find((t) => t.type === 'page');
}

let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolvePromise, reject) => {
    const id = ++msgId;
    pending.set(id, { resolvePromise, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function ev(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`evaluate failed: ${JSON.stringify(r.exceptionDetails)}`);
  return r.result?.value;
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const p = join(outDir, name);
  writeFileSync(p, Buffer.from(r.data, 'base64'));
  say(`screenshot: ${name}`);
  return p;
}

async function main() {
  const child = launchElectron();
  try {
    const target = await waitFor(getPageTarget, 30000, 'devtools page target');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolvePromise, reject) => { ws.onopen = resolvePromise; ws.onerror = reject; });
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolvePromise, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolvePromise(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        const desc = d.exception?.description ?? d.text;
        exceptions.push(desc);
        say(`EXCEPTION: ${desc}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: `file://${DIST_INDEX}?chardev=1` });
    await waitFor(() => ev(`window.__game ? true : null`), 30000, '__game');
    say('title: ' + await ev('document.title'));
    await ev(`document.getElementById('menu-start').click()`);
    await waitFor(() => ev(`window.__game.worldManager && window.__game.worldManager.worldState === 'RUNNING' ? true : null`), 90000, 'RUNNING');
    say('worldState after enter: RUNNING, env=' + await ev(`window.__game.worldManager.currentEnvironmentId`));

    // Record the identity + liveness of the starting env's L3 texture.
    await ev(`window.__probe = { l3: window.__game.worldManager.environmentManager.currentTextures.l3Lamp }; 'probe-set'`);
    say('start l3 texture: destroyed=' + await ev(`window.__probe.l3.destroyed`) + ' sourceNull=' + await ev(`window.__probe.l3.source === null`));

    await shot('probe-shiba-before-switch.png');
    await sleep(1500);
    await shot('probe-shiba-before-switch-2.png');

    const steps = process.env.STEPS
      ? process.env.STEPS.split(',').map((s) => s.trim()).filter(Boolean)
      : mode === 'full'
        ? [...ENV_IDS.filter((id) => id !== 'shiba'), 'shiba', 'foodpanda', 'bear', 'foodpanda']
        : ['foodpanda', 'bear'];
    for (const id of steps) {
      const before = exceptions.length;
      say(`--- switch -> ${id} ---`);
      const ok = await ev(`window.__game.worldManager.switchEnvironment('${id}')`, true);
      say(`switch ok=${ok} env now=${await ev(`window.__game.worldManager.currentEnvironmentId`)}`);
      say(`same L3 texture instance as start: ${await ev(`window.__probe.l3 === window.__game.worldManager.environmentManager.currentTextures.l3Lamp`)}`);
      say(`start L3 now: destroyed=${await ev(`window.__probe.l3.destroyed`)} sourceNull=${await ev(`window.__probe.l3.source === null`)}`);
      say(`current L3: destroyed=${await ev(`window.__game.worldManager.environmentManager.currentTextures.l3Lamp.destroyed`)} sourceNull=${await ev(`window.__game.worldManager.environmentManager.currentTextures.l3Lamp.source === null`)}`);
      // Lamp sprites in the live world: do they hold a destroyed texture?
      say(`lamp sprite texture destroyed: ${await ev(`(() => { const pw = window.__game.worldManager.scene.parallaxWorld; const sp = pw.lamps?.[0]?.container?.children?.[1]; return sp ? sp.texture.destroyed : 'no-lamp-sprite'; })()`)}`);
      await sleep(2000);
      say(`exceptions during this switch: ${exceptions.length - before}`);
      await shot(`probe-${id}-after-switch.png`);
      await sleep(1500);
      await shot(`probe-${id}-after-switch-2.png`);
    }

    say(`exceptions total: ${exceptions.length}, console errors: ${errors.length}`);
    say('PROBE DONE');
    const out = { mode, log, exceptions, errors };
    writeFileSync(join(outDir, mode === 'full' ? 'env-switch-full-log.json' : 'env-switch-repro-log.json'), JSON.stringify(out, null, 2));
    if (exceptions.length > 0) process.exitCode = 2;
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    await sleep(500);
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
