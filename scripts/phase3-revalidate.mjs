// Phase 3 visual revalidation driver (CDP) — run AFTER the environment
// switch fix. Replays all five encounter definitions in the production
// Electron build and captures runtime state AND a screenshot per encounter,
// plus the environment-switch-during-encounter scenarios. HUD/diagnostics
// alone are not sufficient for visual acceptance: every encounter gets at
// least one screenshot while its character(s) are ACTIVE.
//
// Usage: node scripts/phase3-revalidate.mjs [--out docs]
// Output: docs/phase3-revalidation-log.json + docs/phase3-reval-*.png
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIST_INDEX = join(ROOT, 'dist', 'index.html');
const PORT = 9334;
const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(ROOT, 'docs');
mkdirSync(outDir, { recursive: true });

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
  writeFileSync(join(outDir, name), Buffer.from(r.data, 'base64'));
  say(`screenshot: ${name}`);
}

// --- game helpers ---------------------------------------------------------
const diag = () => ev(`JSON.stringify(window.__encounters.director.diagnostics)`);
const active = () => ev(`JSON.stringify(window.__characters.manager.getActiveCharacters())`);
const env = () => ev(`window.__game.worldManager.currentEnvironmentId`);
/** Switch via the HUD environment select — the real user path: Game.switchEnvironment -> world.switchEnvironment + director.notifyEnvironmentChanged. */
const switchEnv = async (id) => {
  await ev(`(() => { const s = document.getElementById('hud-env-select'); s.value = '${id}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  return waitFor(() => ev(`window.__game.worldManager.currentEnvironmentId === '${id}' ? true : null`), 60000, `env ${id}`);
};
const hudText = () => ev(`document.getElementById('hud').innerText`);
const activeCount = async () => (JSON.parse(await active())).length;

/** Advance director sim time while letting real frames render. */
async function ff(sec, stepSec = 0.5) {
  const n = Math.round(sec / stepSec);
  for (let i = 0; i < n; i++) {
    await ev(`window.__encounters.director.update(${stepSec})`);
    await sleep(120);
  }
}

/** Wait for a diagnostics predicate, fast-forwarding sim time meanwhile. */
async function waitDiag(pred, timeoutMs, label) {
  const t0 = Date.now();
  for (;;) {
    const d = JSON.parse(await diag());
    if (pred(d)) return d;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}; last diag=${JSON.stringify(d)}`);
    await ev(`window.__encounters.director.update(0.5)`);
    await sleep(200);
  }
}

async function waitActiveCount(n, timeoutMs, label) {
  const t0 = Date.now();
  for (;;) {
    const a = JSON.parse(await active());
    if (a.length === n) return a;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}; active=${JSON.stringify(a)}`);
    await ev(`window.__encounters.director.update(0.5)`);
    await sleep(200);
  }
}

async function waitEncounterEnd(timeoutMs, label) {
  const t0 = Date.now();
  for (;;) {
    const d = JSON.parse(await diag());
    if (d.lastOutcome && d.activeEncounterId === null) return d;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${label}; diag=${JSON.stringify(d)}`);
    await ev(`window.__encounters.director.update(0.5)`);
    await sleep(200);
  }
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
    await waitFor(() => ev(`window.__encounters && window.__characters ? true : null`), 30000, '__encounters/__characters');
    say('title: ' + await ev('document.title'));
    await ev(`document.getElementById('menu-start').click()`);
    await waitFor(() => ev(`window.__game.worldManager.worldState === 'RUNNING' ? true : null`), 90000, 'RUNNING');
    say(`entered world: RUNNING env=${await env()}`);

    // --- 1. shiba-roadside-chase (env shiba) ---
    say('--- 1. single: shiba-roadside-chase ---');
    say('requestEncounter: ' + await ev(`window.__encounters.director.requestEncounter('shiba-roadside-chase', {force: true})`));
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'shiba CHASE');
    say('single active: ' + await active());
    await sleep(1500);
    await shot('phase3-reval-shiba-encounter.png');
    const d1 = await waitEncounterEnd(60000, 'shiba end');
    say(`single ended: outcome=${d1.lastOutcome} activeCount=${await activeCount()}`);
    await shot('phase3-reval-shiba-ended.png');

    // --- 2. shiba-foodpanda-rush, 2.5 s stagger (env shiba) ---
    say('--- 2. two-character: shiba-foodpanda-rush ---');
    say('requestEncounter: ' + await ev(`window.__encounters.director.requestEncounter('shiba-foodpanda-rush', {force: true})`));
    const both = await waitActiveCount(2, 30000, 'both characters active');
    say('multi active: ' + JSON.stringify(both));
    const ids = both.map((c) => c.definitionId).sort().join('+');
    say(`multi characters present: ${ids}`);
    await sleep(1200);
    await shot('phase3-reval-multi-encounter.png');
    const d2 = await waitEncounterEnd(60000, 'multi end');
    say(`multi ended: outcome=${d2.lastOutcome} activeCount=${await activeCount()}`);

    // --- 3. ambulance-siren-warning (env foodpanda; switch first) ---
    say('--- 3. warning: ambulance-siren-warning (env foodpanda) ---');
    const exBefore3 = exceptions.length;
    say('switch shiba -> foodpanda: ' + await switchEnv('foodpanda') + ` env=${await env()} exceptions=${exceptions.length - exBefore3}`);
    say('requestEncounter: ' + await ev(`window.__encounters.director.requestEncounter('ambulance-siren-warning', {force: true})`));
    const warn = await waitDiag((d) => d.phase === 'ANTICIPATION', 30000, 'ambulance ANTICIPATION');
    say(`warning: phase=${warn.phase} hud=${await ev(`window.__encounters.director.statusText()`)} activeCount=${await activeCount()}`);
    await shot('phase3-reval-ambulance-warning.png');
    await ff(2.0);
    say(`after 2 s of the 3 s lead: activeCount=${await activeCount()} (must be 0 during the warning lead)`);
    const amb = await waitActiveCount(1, 30000, 'ambulance spawned');
    say('ambulance spawned: ' + JSON.stringify(amb));
    await sleep(1500);
    await shot('phase3-reval-ambulance-encounter.png');
    const d3 = await waitEncounterEnd(60000, 'ambulance end');
    say(`ambulance ended: outcome=${d3.lastOutcome} activeCount=${await activeCount()}`);

    // --- 4. env abort: switch while an encounter is active ---
    say('--- 4. env abort: shiba chase active, switch shiba -> foodpanda ---');
    say('switch foodpanda -> shiba: ' + await switchEnv('shiba'));
    say('requestEncounter: ' + await ev(`window.__encounters.director.requestEncounter('shiba-roadside-chase', {force: true})`));
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'abort-case CHASE');
    say(`before switch: phase=CHASE activeCount=${await activeCount()}`);
    const exBefore4 = exceptions.length;
    say('switch shiba -> foodpanda: ' + await switchEnv('foodpanda') + ` exceptions=${exceptions.length - exBefore4}`);
    await sleep(1200);
    const d4 = JSON.parse(await diag());
    say(`after incompatible switch: phase=${d4.phase} outcome=${d4.lastOutcome} activeCount=${await activeCount()}`);
    await shot('phase3-reval-env-abort.png');

    // --- 5. compatible switch: encounter continues across shiba -> bear ---
    say('--- 5. env compatible: shiba chase active, switch shiba -> bear ---');
    say('switch foodpanda -> shiba: ' + await switchEnv('shiba'));
    say('requestEncounter: ' + await ev(`window.__encounters.director.requestEncounter('shiba-roadside-chase', {force: true})`));
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'compatible-case CHASE');
    const exBefore5 = exceptions.length;
    say('switch shiba -> bear: ' + await switchEnv('bear') + ` exceptions=${exceptions.length - exBefore5}`);
    await sleep(1500);
    const d5 = JSON.parse(await diag());
    say(`after compatible switch: phase=${d5.phase} outcome=${d5.lastOutcome} activeCount=${await activeCount()}`);
    say('compatible active: ' + await active());
    await shot('phase3-reval-compatible-switch.png');
    const d5e = await waitEncounterEnd(60000, 'compatible end');
    say(`compatible-switch encounter ended: outcome=${d5e.lastOutcome} activeCount=${await activeCount()}`);

    // --- 6. recovery: grandma chase -> calm cruise (env grandma) ---
    say('--- 6. recovery: grandma chase -> calm cruise (env grandma) ---');
    say('switch bear -> grandma: ' + await switchEnv('grandma'));
    say('requestEncounter grandma-trike-chase: ' + await ev(`window.__encounters.director.requestEncounter('grandma-trike-chase', {force: true})`));
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'grandma CHASE');
    await shot('phase3-reval-grandma-chase.png');
    const d6 = await waitEncounterEnd(60000, 'grandma chase end');
    say(`grandma chase ended: outcome=${d6.lastOutcome} activeCount=${await activeCount()}`);
    say('requestEncounter grandma-calm-cruise: ' + await ev(`window.__encounters.director.requestEncounter('grandma-calm-cruise', {force: true})`));
    const rec = await waitActiveCount(1, 30000, 'grandma recovery active');
    say('recovery active: ' + JSON.stringify(rec));
    await sleep(1200);
    await shot('phase3-reval-grandma-recovery.png');
    const d6e = await waitEncounterEnd(60000, 'recovery end');
    say(`recovery ended: outcome=${d6e.lastOutcome} activeCount=${await activeCount()}`);

    // --- 7. switch during RECOVERY ---
    say('--- 7. switch during encounter recovery ---');
    say('requestEncounter grandma-trike-chase: ' + await ev(`window.__encounters.director.requestEncounter('grandma-trike-chase', {force: true})`));
    await waitEncounterEnd(60000, 'second grandma chase end');
    const recPhase = JSON.parse(await diag());
    say(`in recovery: phase=${recPhase.phase}`);
    const exBefore7 = exceptions.length;
    say('switch grandma -> jiangshi during RECOVERY: ' + await switchEnv('jiangshi') + ` exceptions=${exceptions.length - exBefore7}`);
    await sleep(1500);
    const d7 = JSON.parse(await diag());
    say(`after recovery switch: phase=${d7.phase} activeCount=${await activeCount()}`);
    await shot('phase3-reval-recovery-switch.png');

    // --- 8. switch after removing all active characters ---
    say('--- 8. switch after removing all active characters ---');
    await ev(`window.__characters.manager.removeAll()`, true);
    await sleep(800);
    say(`after removeAll: activeCount=${await activeCount()}`);
    const exBefore8 = exceptions.length;
    say('switch jiangshi -> alien: ' + await switchEnv('alien') + ` exceptions=${exceptions.length - exBefore8}`);
    await sleep(1500);
    await shot('phase3-reval-after-removeall-switch.png');
    say(`after removeAll switch: env=${await env()} activeCount=${await activeCount()}`);

    // --- exit ---
    await ev(`window.__game.worldManager.stop()`, true).catch(() => undefined);
    await sleep(1000);
    say(`after exit: worldState=${await ev(`window.__game.worldManager.worldState`)} activeCount=${await activeCount()}`);
    say(`console entries: ${errors.length + exceptions.length}, errors/exceptions: ${exceptions.length}`);
    say('REVALIDATION DONE');
    writeFileSync(join(outDir, 'phase3-revalidation-log.json'), JSON.stringify({ log, exceptions, errors }, null, 2));
    if (exceptions.length > 0) process.exitCode = 2;
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    await sleep(500);
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
