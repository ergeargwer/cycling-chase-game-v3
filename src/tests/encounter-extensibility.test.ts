// Encounter extensibility guard (Phase 3) — mirrors the Phase 2 character
// guard: no file under src/core/ (except the documented generic wiring in
// Game.ts) or src/world/ may mention encounter ids or reference the
// encounter framework in code. Adding an encounter must be a data-only
// change under src/config/encounters/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ENCOUNTER_IDS = [
  'shiba-roadside-chase',
  'grandma-trike-chase',
  'shiba-foodpanda-rush',
  'ambulance-siren-warning',
  'grandma-calm-cruise',
];

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
}

test('encounter-extensibility: no file under src/core/ or src/world/ mentions any encounter id', () => {
  const coreFiles = walkFiles(join(process.cwd(), 'src', 'core'));
  const worldFiles = walkFiles(join(process.cwd(), 'src', 'world'));
  assert.ok(coreFiles.length > 0 && worldFiles.length > 0, 'expected protected source files to exist');
  const offenders: string[] = [];
  for (const file of [...coreFiles, ...worldFiles]) {
    const text = readFileSync(file, 'utf8');
    for (const id of ENCOUNTER_IDS) {
      if (text.includes(`'${id}'`) || text.includes(`"${id}"`)) offenders.push(`${file}: mentions '${id}'`);
    }
  }
  // world/ must not reference the encounter framework in code, and neither
  // must core/ except the documented generic wiring in Game.ts (which, like
  // the Phase 2 CharacterManager wiring, is exempt).
  const stripComments = (text: string): string =>
    text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '$1');
  const FRAMEWORK_CODE = /EncounterDirector|EncounterRegistry|EncounterScheduler|EncounterDefinition|encounter-config-loader/;
  for (const file of worldFiles) {
    const code = stripComments(readFileSync(file, 'utf8'));
    if (FRAMEWORK_CODE.test(code)) offenders.push(`${file}: references the encounter framework`);
  }
  for (const file of coreFiles) {
    if (file.endsWith('Game.ts')) continue;
    const code = stripComments(readFileSync(file, 'utf8'));
    if (FRAMEWORK_CODE.test(code)) offenders.push(`${file}: references the encounter framework`);
  }
  assert.deepEqual(offenders, [], 'core/world must stay encounter-agnostic');
});
