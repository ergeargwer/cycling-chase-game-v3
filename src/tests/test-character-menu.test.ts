// TestCharacterMenu pure-logic tests (DOM mounting is verified via build +
// manual iPad test; the spawn-position choice and labels are unit-tested).
// Delete together with src/ui/TestCharacterMenu.ts when testing is done.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTestSpawnPosition, testCharacterOptionLabel } from '../ui/TestCharacterMenu';

test('test menu: prefers FRONT_SIDE when allowed (baishatun-procession)', () => {
  assert.equal(pickTestSpawnPosition(['FRONT_SIDE', 'BACKGROUND']), 'FRONT_SIDE');
});

test('test menu: falls through preference order to an allowed position', () => {
  assert.equal(pickTestSpawnPosition(['RIGHT_ROADSIDE', 'REAR']), 'RIGHT_ROADSIDE');
  assert.equal(pickTestSpawnPosition(['BACKGROUND']), 'BACKGROUND');
  assert.equal(pickTestSpawnPosition(['SKY', 'REAR']), 'REAR');
});

test('test menu: no allowed positions returns null', () => {
  assert.equal(pickTestSpawnPosition([]), null);
});

test('test menu: option label shows name and id', () => {
  assert.equal(
    testCharacterOptionLabel({ id: 'baishatun-procession', name: '白沙屯媽祖繞境隊伍', allowedPositions: [] }),
    '白沙屯媽祖繞境隊伍（baishatun-procession）',
  );
});
