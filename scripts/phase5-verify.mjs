// Phase 5 Electron verification driver (CDP) — Phase 4 journey plus audio,
// BLE-bridge unsubscribe, performance instrumentation and menu-copy checks.
//
// Journey: menu -> session 1 (encounter, pause/resume, env switch,
// stop mid-encounter via the real HUD exit button) -> menu (session
// summary shown) -> session 2 (warning encounter) -> pause -> Esc
// exit-to-menu WHILE PAUSED (the D1 regression: the next session must
// NOT be frozen) -> session 3 (must be live: elapsed + parallax advance)
// -> recovery encounter -> exit -> menu. Plus a double-click-start guard
// check and FPS / memory measurements.
//
// Usage: node scripts/phase4-verify.mjs [--out docs]
// Output: docs/phase-5-runtime-log.json + docs/phase-5-*.png
// Exit code 2 when any console exception/error or assertion fails.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIST_INDEX = join(ROOT, 'dist', 'index.html');
const PORT = 9335;
const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(ROOT, 'docs');
mkdirSync(outDir, { recursive: true });

const log = [];
const exceptions = [];
const errors = [];
const failures = [];
const say = (s) => { log.push(s); console.log(s); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(label, cond, detail = '') {
  if (cond) say(`PASS: ${label}${detail ? ` — ${detail}` : ''}`);
  else {
    const msg = `FAIL: ${label}${detail ? ` — ${detail}` : ''}`;
    failures.push(msg);
    say(msg);
  }
  return cond;
}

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
const activeCount = async () => (JSON.parse(await active())).length;
const env = () => ev(`window.__game.worldManager.currentEnvironmentId`);
const worldState = () => ev(`window.__game.worldManager.worldState`);
const elapsed = () => ev(`window.__game.worldManager.elapsedSec`);
const gameLayerChildren = () => ev(`window.__game.worldManager.scene.gameLayer.children.length`);
const menuVisible = () => ev(`!document.getElementById('menu').classList.contains('hidden')`);
const pauseVisible = () => ev(`!document.getElementById('pause').classList.contains('hidden')`);
const hudVisible = () => ev(`!document.getElementById('hud').classList.contains('hidden')`);
const loopPaused = () => ev(`window.__game.isLoopPaused`);
const summaryText = () => ev(`document.getElementById('menu-summary')?.textContent ?? ''`);
const tileOffsets = () => ev(`JSON.stringify(window.__game.worldManager.scene.parallaxWorld?.tileOffsets ?? null)`);
const audioDiag = () => ev(`JSON.stringify(window.__game.audioManager.diagnostics)`);
const perfSnap = () => ev(`JSON.stringify(window.__game.performanceSnapshot)`);
const menuSub = () => ev(`document.querySelector('.menu-sub')?.textContent ?? ''`);
const switchEnv = async (id) => {
  await ev(`(() => { const s = document.getElementById('hud-env-select'); s.value = '${id}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  return waitFor(() => ev(`window.__game.worldManager.currentEnvironmentId === '${id}' ? true : null`), 60000, `env ${id}`);
};
const key = async (code) => ev(`window.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', bubbles: true }))`);
const startSession = async () => {
  await ev(`document.getElementById('menu-start').click()`);
  await waitFor(() => ev(`window.__game.worldManager.worldState === 'RUNNING' ? true : null`), 90000, 'RUNNING');
};
const exitViaHud = async () => {
  await ev(`document.getElementById('hud-exit').click()`);
  await waitFor(() => ev(`window.__game.worldManager.worldState === 'STOPPED' ? true : null`), 30000, 'STOPPED after HUD exit');
  await waitFor(() => ev(`!document.getElementById('menu').classList.contains('hidden') ? true : null`), 10000, 'menu visible');
};

/** Advance director sim time while letting real frames render. */
async function ff(sec, stepSec = 0.5) {
  const n = Math.round(sec / stepSec);
  for (let i = 0; i < n; i++) {
    await ev(`window.__encounters.director.update(${stepSec})`);
    await sleep(120);
  }
}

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

/** Count rAF frames over `seconds` of real time; returns fps. */
async function measureFps(seconds) {
  return ev(
    `new Promise((resolve) => { let n = 0; const t0 = performance.now(); const tick = () => { n++; if (performance.now() - t0 < ${seconds * 1000}) requestAnimationFrame(tick); else resolve(n / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(tick); })`,
    true,
  );
}

const heapMB = () => ev(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1`);

async function assertCleanStop(label) {
  const s = await worldState();
  const ac = await activeCount();
  const gl = await gameLayerChildren();
  const mv = await menuVisible();
  check(`${label}: world STOPPED`, s === 'STOPPED', `state=${s}`);
  check(`${label}: no active characters`, ac === 0, `activeCount=${ac}`);
  check(`${label}: game layer empty`, gl === 0, `gameLayer children=${gl}`);
  check(`${label}: menu visible`, mv === true);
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
    const sub = await menuSub();
    check('menu subtitle has no phase number', !/Phase \d/.test(sub), sub);
    check('menu subtitle describes the game', sub.includes('動態遭遇'), sub);
    check('menu mute button present', (await ev(`!!document.getElementById('menu-mute')`)) === true);
    // BLE bridge unsubscribe (preload): onData must return a function and calling it must not throw.
    check('bleBridge.onData returns an unsubscribe function', (await ev(`typeof window.bleBridge.onData(() => {}) === 'function'`)) === true);
    await ev(`(() => { const u = window.bleBridge.onData(() => {}); u(); u(); return true; })()`);
    check('bleBridge unsubscribe is idempotent', true);
    const heapBefore = await heapMB();
    say(`heap before sessions: ${heapBefore} MB`);

    // --- Session 1: enter, encounter, pause/resume, env switch ---
    say('--- S1: enter world ---');
    await startSession();
    say(`S1 RUNNING env=${await env()} elapsed=${await elapsed()}`);
    const a0 = JSON.parse(await audioDiag());
    say(`audio diagnostics at S1 start: ${JSON.stringify(a0)}`);
    check('audio backend is web-audio in Electron', a0.backendKind === 'web-audio', `backend=${a0.backendKind}`);
    check('audio ambience started for session env', a0.currentAmbience === 'ambience-night', `ambience=${a0.currentAmbience}`);
    check('audio has no backend errors at start', a0.errorCount === 0, `errors=${a0.errorCount}`);
    await shot('phase-5-s1-running.png');

    say('--- S1: shiba encounter ---');
    await ev(`window.__encounters.director.requestEncounter('shiba-roadside-chase', {force: true})`);
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'shiba CHASE');
    await sleep(1200);
    await shot('phase-5-s1-shiba-encounter.png');
    const s1end = await waitEncounterEnd(60000, 'shiba end');
    check('S1: shiba encounter ended with 0 active', (await activeCount()) === 0, `outcome=${s1end.lastOutcome}`);

    say('--- S1: pause/resume (D1: loop must keep running, overlay must show) ---');
    await key('Space');
    await sleep(800);
    check('S1: Space pauses world', (await worldState()) === 'PAUSED', `state=${await worldState()}`);
    check('S1: pause overlay visible', (await pauseVisible()) === true);
    check('S1: GameLoop NOT paused while world paused', (await loopPaused()) === false);
    check('S1: audio paused while world paused', JSON.parse(await audioDiag()).paused === true);
    check('S1: audio ambience still current while paused', JSON.parse(await audioDiag()).currentAmbience === 'ambience-night');
    const pausedElapsed = await elapsed();
    await sleep(2000);
    check('S1: elapsed frozen while paused', Math.abs((await elapsed()) - pausedElapsed) < 0.01, `elapsed=${await elapsed()} was ${pausedElapsed}`);
    await key('Space');
    await sleep(800);
    check('S1: Space resumes world', (await worldState()) === 'RUNNING');
    check('S1: audio resumed after world resume', JSON.parse(await audioDiag()).paused === false);
    check('S1: pause overlay hidden after resume', (await pauseVisible()) === false);
    const e0 = await elapsed();
    await sleep(4000);
    check('S1: elapsed advances after resume', (await elapsed()) > e0, `elapsed ${e0} -> ${await elapsed()}`);

    say('--- S1: env switch shiba -> bear ---');
    await switchEnv('bear');
    check('S1: still RUNNING after env switch', (await worldState()) === 'RUNNING');
    check('S1: env is bear', (await env()) === 'bear');
    check('S1: ambience still night for bear env', JSON.parse(await audioDiag()).currentAmbience === 'ambience-night');

    say('--- S1: two-character encounter, then stop MID-ENCOUNTER via HUD exit ---');
    await switchEnv('shiba');
    await ev(`window.__encounters.director.requestEncounter('shiba-foodpanda-rush', {force: true})`);
    const both = await waitActiveCount(2, 30000, 'both characters active');
    say(`S1 multi active: ${JSON.stringify(both.map((c) => c.definitionId))}`);
    await sleep(1000);
    await shot('phase-5-s1-multi-encounter.png');
    await exitViaHud();
    await assertCleanStop('S1 stop mid-encounter');
    check('S1: audio stopped after session end (no ambience)', JSON.parse(await audioDiag()).currentAmbience === null);
    check('S1: audio not paused after session end', JSON.parse(await audioDiag()).paused === false);
    check('S1: HUD hidden in menu', (await hudVisible()) === false);
    const sum1 = await summaryText();
    check('S1: session summary shown in menu', sum1.length > 0, sum1);
    await shot('phase-5-menu-after-s1.png');

    // --- Session 2: warning encounter, then paused-exit (D1 regression) ---
    say('--- S2: enter world again ---');
    await startSession();
    check('S2: fresh session, no leftover characters', (await activeCount()) === 0);
    check('S2: director reset to CALM/D2', JSON.parse(await diag()).phase === 'CALM');
    await switchEnv('foodpanda');
    await ev(`window.__encounters.director.requestEncounter('ambulance-siren-warning', {force: true})`);
    await waitDiag((d) => d.phase === 'ANTICIPATION', 30000, 'ambulance ANTICIPATION');
    check('S2: no characters during warning lead', (await activeCount()) === 0);
    await shot('phase-5-s2-ambulance-warning.png');
    const amb = await waitActiveCount(1, 30000, 'ambulance spawned');
    say(`S2 ambulance: ${JSON.stringify(amb.map((c) => c.definitionId))}`);
    await sleep(1200);
    await shot('phase-5-s2-ambulance-encounter.png');
    const s2end = await waitEncounterEnd(60000, 'ambulance end');
    check('S2: ambulance encounter ended clean', (await activeCount()) === 0, `outcome=${s2end.lastOutcome}`);

    say('--- S2: pause, then Esc exit-to-menu WHILE PAUSED (D1 regression) ---');
    await key('Space');
    await sleep(800);
    check('S2: paused before Esc exit', (await worldState()) === 'PAUSED');
    await key('Escape');
    await waitFor(() => ev(`window.__game.worldManager.worldState === 'STOPPED' ? true : null`), 30000, 'STOPPED after paused Esc exit');
    await assertCleanStop('S2 paused Esc exit');
    check('S2: loop not paused after paused exit', (await loopPaused()) === false);

    // --- Session 3: must be LIVE (the D1 proof), perf measurement ---
    say('--- S3: enter world after paused exit — must NOT be frozen ---');
    await startSession();
    const s3e0 = await elapsed();
    const s3t0 = await tileOffsets();
    await sleep(6000);
    const s3e1 = await elapsed();
    const s3t1 = await tileOffsets();
    check('S3: elapsed advances (not frozen)', s3e1 > s3e0, `elapsed ${s3e0} -> ${s3e1}`);
    check('S3: parallax advances (not frozen)', JSON.stringify(s3t0) !== JSON.stringify(s3t1), `${s3t0} -> ${s3t1}`);
    check('S3: loop running', (await loopPaused()) === false);
    await shot('phase-5-s3-running.png');

    say('--- S3: performance measurement (Xvfb software rendering) ---');
    const ps = JSON.parse(await perfSnap());
    say(`S3: performance snapshot: ${JSON.stringify(ps)} (Xvfb software rendering — NOT a hardware claim)`);
    check('S3: perf monitor has frame samples', ps.sampleCount > 0, `samples=${ps.sampleCount}`);
    check('S3: perf fps is a finite number', Number.isFinite(ps.fps) && ps.fps >= 0, `fps=${ps.fps}`);
    check('S3: perf p95/p99 are finite and ordered', ps.frameTimeP95Ms <= ps.frameTimeP99Ms && ps.frameTimeP99Ms <= ps.frameTimeWorstMs, `p95=${ps.frameTimeP95Ms} p99=${ps.frameTimeP99Ms} worst=${ps.frameTimeWorstMs}`);
    check('S3: perf heap reported in Electron', ps.heapUsedMB !== null && ps.heapUsedMB > 0, `heapMB=${ps.heapUsedMB}`);
    const fps = await measureFps(5);
    say(`S3: measured fps over 5 s real time: ${typeof fps === 'number' ? fps.toFixed(2) : fps} (Xvfb software rendering — NOT a hardware claim)`);
    const heapAfter = await heapMB();
    say(`heap after sessions: ${heapAfter} MB (before: ${heapBefore} MB)`);

    say('--- S3: recovery encounter, then exit ---');
    await switchEnv('grandma');
    await ev(`window.__encounters.director.requestEncounter('grandma-trike-chase', {force: true})`);
    await waitDiag((d) => d.phase === 'CHASE' && d.activeInstanceIds.length === 1, 30000, 'grandma CHASE');
    const s3end = await waitEncounterEnd(60000, 'grandma chase end');
    say(`S3 grandma chase ended: outcome=${s3end.lastOutcome}`);
    await ev(`window.__encounters.director.requestEncounter('grandma-calm-cruise', {force: true})`);
    await waitActiveCount(1, 30000, 'grandma recovery active');
    await sleep(1200);
    await shot('phase-5-s3-grandma-recovery.png');
    const s3rec = await waitEncounterEnd(60000, 'recovery end');
    say(`S3 recovery ended: outcome=${s3rec.lastOutcome} activeCount=${await activeCount()}`);
    await exitViaHud();
    await assertCleanStop('S3 exit');
    await ev(`document.getElementById('menu-mute').click()`);
    check('S3: mute toggle flips audio muted state', JSON.parse(await audioDiag()).muted === true);
    await ev(`document.getElementById('menu-mute').click()`);
    check('S3: mute toggle flips back', JSON.parse(await audioDiag()).muted === false);
    const sum3 = await summaryText();
    check('S3: session summary updated', sum3.length > 0, sum3);

    // --- Double-click start guard ---
    say('--- Double-click start guard ---');
    await ev(`document.getElementById('menu-start').click(); document.getElementById('menu-start').click()`);
    await waitFor(() => ev(`window.__game.worldManager.worldState === 'RUNNING' ? true : null`), 90000, 'RUNNING after double-click');
    check('double-click: single RUNNING session, menu hidden', (await menuVisible()) === false);
    await exitViaHud();
    await assertCleanStop('double-click session exit');

    say(`console errors: ${errors.length}, exceptions: ${exceptions.length}, check failures: ${failures.length}`);
    say('PHASE-5 VERIFICATION DONE');
    writeFileSync(join(outDir, 'phase-5-runtime-log.json'), JSON.stringify({ log, exceptions, errors, failures, fps: typeof fps === 'number' ? fps : null, heapBeforeMB: heapBefore, heapAfterMB: heapAfter }, null, 2));
    if (exceptions.length > 0 || errors.length > 0 || failures.length > 0) process.exitCode = 2;
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    await sleep(500);
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
