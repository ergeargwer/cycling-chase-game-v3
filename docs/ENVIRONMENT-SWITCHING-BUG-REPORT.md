# Environment-Switching Rendering Bug — Report

- **Date:** 2026-12-11 (fix + revalidation)
- **Status: FIXED** — root cause found, minimal fix in `src/world/EnvironmentManager.ts`, all 12 environments regression-tested in Electron, Phase 3 visually revalidated.
- **History preserved:** this bug was introduced in **Phase 1** (the environment texture load/unload code) and was **not** introduced by Phase 2 or Phase 3. Phase 3's report (§7.3, §9.1) documented it as a pre-existing blocker and stayed PARTIAL because of it; this fix is what lets Phase 3 become COMPLETE. Nothing in this report rewrites that history.

## 1. Symptom (as observed)

Switching environments mid-session threw one PixiJS exception and permanently blackened the world canvas for the rest of the session:

```
TypeError: Cannot read properties of null (reading 'alphaMode')
    at Vi (dist/assets/index-*.js)              <- GlTextureSystem.updateTexture: source.alphaMode
    at Po.break (...)                            <- render-group / batch break
    at Se.break (RenderTargetSystem-*.js)
    at Uo.addRenderable (...)
    at N.collectRenderablesSimple / collectRenderables (x3, nested render groups)
```

Observed behaviour (pre-fix reproduction, `scripts/env-switch-probe.mjs`, log `docs/env-switch-repro-log.json`):

| Step | Result |
|---|---|
| Enter world, env `shiba` | Renders fine (canvas brightness 112.8 on a 0–765 scale; frame-to-frame pixel diff 35.4 = live rendering) |
| Switch `shiba → foodpanda` | **1× `alphaMode` exception**; brightness 112.8 → **33.9**; frame diff 35.4 → **0.20** (frozen) |
| Switch `foodpanda → bear` | 0 new exceptions; the new env's textures are healthy (`destroyed=false`), but brightness stays **33.9** — the canvas never renders again |

HUD (DOM), game logic, encounters and the dev panel kept working throughout — only the WebGL canvas was dead. Exactly **one** exception was ever reported, not one per frame (see §3 for why).

## 2. Root cause

The bug is a **texture-ownership error in `EnvironmentManager.switchTo`**, not a render race and not an Encounter Director issue. It is deterministic: it fires on the first environment switch, whichever environments are involved. The chain has four links:

### 2.1 All 12 environments share one L3 file

Every environment's L3 (lamp) layer points at the same file:

```
assets/environments/modern/foodpanda/l3-lamp.png   <- used by shiba, bear, godzilla, redlady,
                                                       jiangshi, alien, dumptruck, foodpanda,
                                                       grandma, ambulance, firetruck, bikini
```

(L1/L2 are per-environment files; only L3 is shared. Verified by scanning `src/config/environments/environments.json`.)

### 2.2 Pixi's Assets loader dedups by src URL, so "the new env's L3" IS "the old env's L3"

In PixiJS 8.23.0 (`node_modules/pixi.js`):

- `Loader.promiseCache` is keyed by **absolute src URL** (`Loader.mjs`, `_loadAssetWithRetry`). `Assets.load({ alias: 'modern-env-foodpanda-l3', src: '.../l3-lamp.png' })` returns the **same `Texture` instance** already loaded as `modern-env-shiba-l3`.
- `Assets.unload(alias)` resolves the alias to its src, removes only the **src** key from the cache (`Assets._unloadFromResolved` → `Cache.remove(src)`), then calls the texture parser's `unload` → `loadTextures.unload` → `texture.destroy(true)` (`loadTextures.mjs:75`).

`Texture.destroy(true)` (`Texture.mjs:145`) sets `destroyed = true` **and `this._source = null`** — the texture's GPU source is destroyed and the reference nulled.

### 2.3 `switchTo` loaded the new env first, then destroyed the texture the new env was already using

Pre-fix `EnvironmentManager.switchTo` (Phase 1 code):

```ts
const textures = await this.load(environmentId);   // foodpanda L3 === shiba L3 instance
if (!textures) return null;
await this.unloadCurrentTextures();                // destroys shiba L1/L2/L3 aliases
```

`load('foodpanda')` returned the live shared L3 instance; `unloadCurrentTextures()` then unloaded `modern-env-shiba-l3`, destroying that very instance. `SceneManager.setEnvironment` then built the new `ParallaxWorld` whose lamp sprites held a texture with `destroyed === true` and `source === null`. Reproduced in the probe:

```
same L3 texture instance as start: true
start L3 now: destroyed=true sourceNull=true
current L3: destroyed=true sourceNull=true
lamp sprite texture destroyed: true
```

A second, latent defect of the same family: `loadOne` returned any cached texture without checking it was alive, and `Assets.unload` leaves the **alias** cache key pointing at the destroyed texture — so revisiting an environment after leaving it could hand the new world a dead texture even for unshared files.

### 2.4 One throw kills the Pixi ticker, so the canvas stays black forever

The throw happens on the next rendered frame (`GlTextureSystem.updateTexture` reads `texture.source.alphaMode`; `source` is `null`). It propagates out of `Ticker.update`, and `Ticker._tick` (`Ticker.mjs:123`) only re-schedules `requestAnimationFrame` **after** `update()` returns:

```js
this._tick = (time) => {
  this._requestId = null;
  if (this.started) {
    this.update(time);   // throws -> the line below never runs
    if (this.started && this._requestId === null && this._head.next) {
      this._requestId = requestAnimationFrame(this._tick);
    }
  }
};
```

So a single render throw stops Pixi's ticker permanently: no further frames, no further exceptions (hence exactly one in every log), and no recovery — even a later switch to a fully healthy environment (bear: fresh textures, `destroyed=false`) never renders again. This also explains why the HUD and game logic survive: they run on the DOM and on the app's own `GameLoop` rAF, not on Pixi's ticker.

## 3. Why it was not caught earlier

- **Phase 1's `shiba → bear` check (§3.5 of TESTING.md) verified logic/DOM state only** (world stays `RUNNING`, elapsed preserved, rider ready, HUD label updates) and recorded no canvas-pixel or exception evidence. A control run for this fix (pre-fix code, healthy start, `shiba → bear` only) throws the identical exception and blackens the canvas (brightness 112.9 → 34.0, frame diff 37.8 → 0.29; log `docs/env-switch-repro-log.json` pattern, screenshots `/tmp/env-bearfirst/`). The mechanism applies to **every** switch because all 12 environments share the L3 file — `foodpanda` was never special.
- The Phase 3 report (§7.3) hypothesised "a render-during-rebuild race in `SceneManager.setEnvironment` / `ParallaxWorld` destroy, or a texture with a null source". The investigation ruled the race out: `switchTo` + `setEnvironment` run to completion inside microtasks with no frame interleaving (the only awaits are real texture I/O, during which the old world renders with live textures). The "texture with a null source" half of the hypothesis was correct — but the null source is produced deterministically by the unload, not by a race.

## 4. The fix (minimal, in `src/world/EnvironmentManager.ts` only)

No rendering-engine rewrite, no asset replacement, no Encounter Director change, no character-specific logic, no disabling of switching, no exception swallowing. Two changes, both in `EnvironmentManager`:

### 4.1 Never unload a texture the incoming environment uses (`switchTo` / `unloadCurrentTextures` / `load`)

`switchTo` now computes the set of src files the **newly loaded** textures actually use and passes it as a keep-set to the unload:

```ts
const textures = await this.load(environmentId);
if (!textures) return null;
const keepSrcs = new Set<string>();
for (const alias of textures.loadedAliases) {
  const src = this.aliasSrc.get(alias);
  if (src) keepSrcs.add(src);
}
await this.unloadCurrentTextures(keepSrcs);
```

`unloadAliases` skips any alias whose src is in the keep-set. The same keep-set logic protects the partial-load failure path in `load()`: if L1/L2 fail after L3 loaded, the just-loaded aliases are released except any the still-active environment is rendering. Unshared textures (L1/L2) are still unloaded on every switch, exactly as before — no leak is introduced. A private `aliasSrc: Map<string, string>` records alias → src at load time (strings only; the manager already constructed the aliases deterministically).

### 4.2 Re-validate a cached texture before reusing it (`loadOne`)

```ts
if (this.assets.cache.has(alias)) {
  const existing = this.assets.cache.get(alias) as PIXI.Texture | undefined;
  if (existing && !existing.destroyed && existing.source && !existing.source.destroyed) {
    existing.source.scaleMode = 'linear';
    return existing;
  }
  // Stale cache entry: Assets.unload removes only the src key, so the alias
  // key can still point at a destroyed texture. Drop it so the fresh load
  // below replaces it.
  this.assets.cache.remove(alias);
}
```

This closes the revisit-after-unload hole for unshared files: an alias key left over from an earlier unload can no longer hand a dead texture to a new world.

### 4.3 Testability seam (constructor injection)

`EnvironmentManager` takes an optional `EnvironmentAssetBackend` (default: the real `PIXI.Assets`), narrowed to the four members it uses (`cache.has/get/remove`, `load`, `unload`). Production behaviour is unchanged — `WorldManager` still constructs it with no arguments. The seam exists only so the regression tests can drive the real manager code against a fake that reproduces Pixi 8.23's cache semantics (see §5).

### What was deliberately NOT changed

- `SceneManager`, `ParallaxWorld`, `WorldManager`, `Game`, the Encounter Director, character code, environment data and assets are untouched. The switch sequence (load new → unload old → rebuild scene) is unchanged; only *which* aliases the unload touches changed.
- The old world stays visible during the async texture load, as before — there is no parallax-less flicker window.
- No try/catch was added around rendering, and the ticker was not made to restart after a throw: the fix prevents the throw, which is the only correct place to fix it.

## 5. Regression tests

### 5.1 Unit — `src/tests/environment-manager.test.ts` (8 new tests, 143/143 total)

The fake `FakeAssets` backend reproduces the two Pixi 8.23 behaviours from §2.2 (loader dedups by src URL; unload destroys the texture, nulls the source, and removes only the src cache key). Tests:

| Test | Pins |
|---|---|
| shared L3 survives an environment switch | foodpanda L3 **is** shiba's L3 instance and stays alive (`destroyed=false`, source non-null) |
| unshared textures are still unloaded on switch | old L1/L2 destroyed + source nulled (no leak regression) |
| sequential switches through all 12 environments | every env's L1/L2/L3 live after each switch; L3 instance stable throughout |
| repeated switching between two environments (5× shiba ↔ foodpanda) | L3 live and the same instance every round |
| revisiting an environment reloads its unloaded textures fresh | stale alias cache entry is not reused; fresh live L1/L2/L3 on return |
| partial load failure never destroys the active environment's textures | failed bear L1 → `switchTo` returns null, shiba stays fully alive, recovery switch works |
| dispose unloads the current environment textures | L1 + shared L3 destroyed, `currentEnvironmentId` null |
| switchTo with an unknown id falls back to shiba and stays live | fallback path loads live textures |

The tests were verified to **fail against the pre-fix implementation** (reverted, run, restored) — the shared-L3 and revisit tests fail on the old code, so they genuinely pin the fix.

### 5.2 Electron runtime — environment switching (`scripts/env-switch-probe.mjs`, full mode)

Driver: `node scripts/env-switch-probe.mjs full` (log `docs/env-switch-full-log.json`, screenshots `docs/probe-*.png`). 15 switches, 0 exceptions, 0 console errors:

| Scenario | Result |
|---|---|
| Initial load (`shiba`) | RUNNING, brightness 112.8, frame diff 35.9 (live) |
| `shiba → foodpanda` | ok, 0 exceptions, L3 same instance + alive, brightness 116.7, diff 32.9 |
| Return to the initial env (`bikini → shiba`) | ok, 0 exceptions, brightness 113.2, diff 30.9 |
| Sequential through all 12 (`shiba → bear → godzilla → redlady → jiangshi → alien → dumptruck → foodpanda → grandma → ambulance → firetruck → bikini`) | all ok, 0 exceptions; brightness 92.0–188.1 per env; frame diffs 26.8–61.7 (all live) |
| Repeated switching (`shiba → foodpanda → bear → foodpanda`) | all ok, 0 exceptions, L3 alive throughout |
| Switch while an encounter is active | see §6 (revalidation scenarios 4–5) |
| Switch during encounter recovery | see §6 (scenario 7) |
| Switch after removing all active characters | see §6 (scenario 8) |

Pre-fix baseline for comparison (same driver, `repro` mode): 1 exception on the first switch, brightness 33.9, frame diff 0.20; plus the `shiba → bear`-only control: 1 exception, brightness 34.0, diff 0.29.

### 5.3 Automated validation (all green, post-fix)

- `npm test` — **143/143 pass** (135 prior + 8 new; no existing test changed or removed).
- `npx tsc --noEmit -p tsconfig.json` and `-p tsconfig.electron.json` — pass.
- `npm run build` — pass (tsc + vite + electron tsc).
- Electron runtime: env-switch probe (full, §5.2) + Phase 3 revalidation (§6) — 0 exceptions, 0 console errors across both runs.
- `~/workspace/cycling-chase-game-v2-audit` untouched (read-only; never modified in this task).

## 6. Phase 3 visual revalidation (post-fix)

Driver: `node scripts/phase3-revalidate.mjs` (log `docs/phase3-revalidation-log.json`). All five encounter definitions now have **runtime state AND a screenshot with the character(s) visibly rendered** — this is what Phase 3 could not do before the fix. 0 console errors/exceptions in the whole run.

| # | Encounter | Evidence |
|---|---|---|
| 1 | `shiba-roadside-chase` (env `shiba`) | CHASE, shiba-1 ENTERING visible, ends `completed`, `activeCount` 0. Screenshot `docs/phase3-reval-shiba-encounter.png` — shiba running beside the rider, HUD `遭遇：柴犬路邊追逐 · CHASE`. |
| 2 | `shiba-foodpanda-rush` (env `shiba`, 2.5 s stagger) | Both ACTIVE at once (`foodpanda+shiba`), ends `completed`, `activeCount` 0. Screenshot `docs/phase3-reval-multi-encounter.png` — shiba beside the rider **and** the foodpanda scooter rider on the left, HUD `遭遇：柴犬與外送員夾擊 · CHASE`. |
| 3 | `ambulance-siren-warning` (env `foodpanda`) | Switch `shiba → foodpanda`: 0 exceptions. ANTICIPATION, HUD `警告：救護車鳴笛接近即將出現`, `activeCount` 0 for the 3 s lead (verified at 2 s in), then ambulance-4 ENTERING, ends `completed`. Screenshots `docs/phase3-reval-ambulance-warning.png` (warning pill, no characters — exactly as specified) and `docs/phase3-reval-ambulance-encounter.png` (ambulance rendered in the foodpanda night-market street — the environment that used to black-screen). |
| 4 | Env abort (switch while active) | `shiba-roadside-chase` CHASE, `activeCount` 1 → switch `shiba → foodpanda`: 0 exceptions → phase RECOVERY, outcome `aborted-environment`, `activeCount` 0. Screenshot `docs/phase3-reval-env-abort.png`. |
| 5 | Compatible switch (switch while active) | `shiba-roadside-chase` CHASE, `activeCount` 1 → switch `shiba → bear`: 0 exceptions → phase stays CHASE, `activeCount` 1, shiba-6 ENTERING still active, ends `completed`. Screenshot `docs/phase3-reval-compatible-switch.png` — shiba chasing the rider in the bear forest env, HUD `遭遇：柴犬路邊追逐 · CHASE`. |
| 6 | `grandma-trike-chase` → `grandma-calm-cruise` (env `grandma`) | Chase ends `completed` → recovery encounter accepted, grandma-8 ENTERING, ends `completed`, `activeCount` 0. Screenshots `docs/phase3-reval-grandma-chase.png` and `docs/phase3-reval-grandma-recovery.png` — grandma on her trike in the lantern street, HUD `遭遇：阿嬤悠閒巡航 · CHASE`. |
| 7 | Switch during encounter recovery | After a chase ends (phase RECOVERY), switch `grandma → jiangshi`: 0 exceptions, phase stays RECOVERY, `activeCount` 0. Screenshot `docs/phase3-reval-recovery-switch.png`. |
| 8 | Switch after removing all active characters | `removeAll()` → `activeCount` 0 → switch `jiangshi → alien`: 0 exceptions, env `alien`, `activeCount` 0. Screenshot `docs/phase3-reval-after-removeall-switch.png`. |

Exit to menu: world `STOPPED`, `activeCount` 0. Parallax and HUD functional throughout (tile offsets move, HUD values live in every screenshot). No missing textures, no destroyed-texture reuse, no unexpected character disappearance, no leaked/duplicated display objects observed.

## 7. Residual risks / follow-ups (not fixed here)

- **Same bug class in character texture code.** `src/characters/rig/cyclist-rig.ts` and `src/characters/CharacterFactory.ts` use the same `Assets.cache.has/get/unload` pattern. No character definition currently shares an asset file with another (checked: no duplicate `assetPath` across `src/config/characters/*.json`), so the bug cannot fire there today — but if two characters ever share a file, unloading one would destroy the other's texture the same way. Worth a shared-src guard if character assets are ever deduplicated.
- **Unload-before-destroy ordering is still microtask-fragile.** `WorldManager.stop()` unloads textures before `scene.clear()` removes the sprites that reference them; this is safe today only because no frame can interleave between the two awaits. The fix does not depend on that ordering for the reported bug, but a future refactor that inserts a real await there would reintroduce crashes for unshared textures.
- **60 FPS and real BLE remain NOT VERIFIED** (same caveats as Phases 1–3; software-rendering FPS in these runs was ~2 fps, a test-environment measurement).
