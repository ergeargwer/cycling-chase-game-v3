// Shared fixtures for Phase 3 encounter tests. Real CharacterRegistry +
// real CharacterManager with the Phase 2 fake texture loader (headless Pixi,
// no GPU/canvas); the real PIXI.Assets path is exercised by the Electron
// runtime check, not by unit tests.
import * as PIXI from 'pixi.js';
import { CharacterManager } from '../characters/CharacterManager';
import { CharacterRegistry, type RegistryEntryInput } from '../characters/CharacterRegistry';
import { CharacterFactory } from '../characters/CharacterFactory';
import { EncounterRegistry, type EncounterRegistryEntryInput } from '../encounter/EncounterRegistry';
import { EncounterDirector } from '../encounter/EncounterDirector';
import type { FitnessSnapshot } from '../fitness/FitnessState';
import shibaDef from '../config/characters/shiba.json';
import shibaProfile from '../config/characters/behaviors/shiba.json';
import grandmaDef from '../config/characters/grandma.json';
import grandmaProfile from '../config/characters/behaviors/grandma.json';
import foodpandaDef from '../config/characters/foodpanda.json';
import foodpandaProfile from '../config/characters/behaviors/foodpanda.json';
import ambulanceDef from '../config/characters/ambulance.json';
import ambulanceProfile from '../config/characters/behaviors/ambulance.json';
import assetManifest from '../config/characters/asset-manifest.json';
import shibaChase from '../config/encounters/shiba-roadside-chase.json';
import grandmaChase from '../config/encounters/grandma-trike-chase.json';
import multiRush from '../config/encounters/shiba-foodpanda-rush.json';
import ambulanceWarning from '../config/encounters/ambulance-siren-warning.json';
import grandmaRecovery from '../config/encounters/grandma-calm-cruise.json';

export const ENV_IDS = ['shiba', 'bear', 'godzilla', 'redlady', 'jiangshi', 'alien', 'dumptruck', 'foodpanda', 'grandma', 'ambulance', 'firetruck', 'bikini'];
const manifestFiles = new Set<string>((assetManifest as { files: string[] }).files);

export const CHARACTER_ENTRIES: RegistryEntryInput[] = [
  { source: 'shiba.json', definition: shibaDef, behaviorProfile: shibaProfile, behaviorProfileSource: 'behaviors/shiba.json' },
  { source: 'grandma.json', definition: grandmaDef, behaviorProfile: grandmaProfile, behaviorProfileSource: 'behaviors/grandma.json' },
  { source: 'foodpanda.json', definition: foodpandaDef, behaviorProfile: foodpandaProfile, behaviorProfileSource: 'behaviors/foodpanda.json' },
  { source: 'ambulance.json', definition: ambulanceDef, behaviorProfile: ambulanceProfile, behaviorProfileSource: 'behaviors/ambulance.json' },
];

export const ENCOUNTER_ENTRIES: EncounterRegistryEntryInput[] = [
  { source: 'shiba-roadside-chase.json', definition: shibaChase },
  { source: 'grandma-trike-chase.json', definition: grandmaChase },
  { source: 'shiba-foodpanda-rush.json', definition: multiRush },
  { source: 'ambulance-siren-warning.json', definition: ambulanceWarning },
  { source: 'grandma-calm-cruise.json', definition: grandmaRecovery },
];

export function characterRegistry(): CharacterRegistry {
  return CharacterRegistry.fromEntries(CHARACTER_ENTRIES, {
    knownEnvironmentIds: ENV_IDS,
    assetExists: (p) => manifestFiles.has(p),
  });
}

export function encounterRegistry(charReg?: CharacterRegistry): EncounterRegistry {
  return EncounterRegistry.fromEntries(ENCOUNTER_ENTRIES, {
    characterRegistry: charReg ?? characterRegistry(),
    knownEnvironmentIds: ENV_IDS,
  });
}

const fakeLoader = async (): Promise<PIXI.Texture> => PIXI.Texture.EMPTY;

export function makeManager(charReg?: CharacterRegistry): { manager: CharacterManager; host: PIXI.Container } {
  const host = new PIXI.Container();
  const manager = new CharacterManager({
    registry: charReg ?? characterRegistry(),
    host,
    factory: new CharacterFactory(fakeLoader),
  });
  return { manager, host };
}

export function makeSnapshot(overrides: Partial<FitnessSnapshot> = {}): FitnessSnapshot {
  return {
    power: 120,
    cadence: 85,
    heartRate: 120,
    targetPower: 120,
    speedKmh: 20.16,
    isConnected: true,
    isSimulated: true,
    isStale: false,
    source: 'sim',
    lastUpdateTimestamp: Date.now(),
    ...overrides,
  };
}

export interface DirectorHarness {
  director: EncounterDirector;
  manager: CharacterManager;
  host: PIXI.Container;
  charReg: CharacterRegistry;
  encReg: EncounterRegistry;
  /** Current snapshot returned by the provider (mutate to change fitness). */
  snapshot: FitnessSnapshot;
  /** Current environment id returned by the provider. */
  environmentId: string;
  events: { type: string; [key: string]: unknown }[];
}

/** Build a director wired to controllable providers. */
export function makeDirector(seed = 12345, snapshotOverrides: Partial<FitnessSnapshot> = {}): DirectorHarness {
  const charReg = characterRegistry();
  const encReg = encounterRegistry(charReg);
  const { manager, host } = makeManager(charReg);
  const harness: DirectorHarness = {
    director: null as unknown as EncounterDirector,
    manager,
    host,
    charReg,
    encReg,
    snapshot: makeSnapshot(snapshotOverrides),
    environmentId: 'shiba',
    events: [],
  };
  harness.director = new EncounterDirector({
    registry: encReg,
    characterRegistry: charReg,
    characters: manager,
    getFitnessSnapshot: () => harness.snapshot,
    getEnvironmentId: () => harness.environmentId,
    resolvePosition: (position) => {
      switch (position) {
        case 'FRONT_FAR':
          return { x: 150, y: 600 };
        case 'FRONT_SIDE':
          return { x: 400, y: 600 };
        case 'REAR':
          return { x: 1000, y: 600 };
        case 'RIGHT_ROADSIDE':
          return { x: 900, y: 600 };
        default:
          return { x: 900, y: 600 };
      }
    },
    seed,
    onEvent: (e) => {
      harness.events.push(e as unknown as { type: string; [key: string]: unknown });
    },
  });
  return harness;
}

/** Let async CharacterManager.spawn promises resolve (microtasks + a macrotask). */
export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

/** Drive director + manager updates for `seconds` of sim time. Yields to the
 *  event loop every 2 s of sim time so async CharacterManager.spawn promises
 *  resolve mid-run (as they do between frames in production). */
export async function stepFor(harness: DirectorHarness, seconds: number, dt = 0.5): Promise<void> {
  const steps = Math.ceil(seconds / dt);
  for (let i = 0; i < steps; i++) {
    harness.director.update(dt);
    harness.manager.update(dt);
    if (i % 4 === 3) await flush();
  }
  await flush();
}

/** Drive until `predicate` is true or `maxSeconds` of sim time elapse. Returns sim seconds driven. */
export async function stepUntil(
  harness: DirectorHarness,
  predicate: () => boolean,
  maxSeconds: number,
  dt = 0.5,
): Promise<number> {
  let driven = 0;
  while (driven < maxSeconds) {
    if (predicate()) return driven;
    harness.director.update(dt);
    harness.manager.update(dt);
    driven += dt;
    if (Math.round(driven * 2) % 4 === 0) await flush();
  }
  await flush();
  return driven;
}
