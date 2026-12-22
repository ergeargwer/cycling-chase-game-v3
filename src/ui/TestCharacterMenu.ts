// TestCharacterMenu — TEST-ONLY character spawn dropdown (2026-12-22).
//
// Purpose: let the user pick any registered character from a dropdown in
// the bottom HUD bar (next to the environment selector, same styling) and
// spawn it immediately for visual testing — no ?chardev=1 panel needed.
// Selecting the same character again spawns another instance (the select
// resets to its placeholder after every pick, so repeat picks always fire).
//
// REMOVAL (when testing is done): delete this file, delete
// src/tests/test-character-menu.test.ts, and remove the marked
// "TEST-ONLY character menu" wiring block + import in src/core/Game.ts.
// Nothing else depends on this module; core logic is untouched and no
// character ids are hard-coded here (the list comes from the registry).
import type { SpawnPosition } from '../characters/CharacterDefinition';

export interface TestCharacterEntry {
  id: string;
  name: string;
  allowedPositions: readonly SpawnPosition[];
}

export interface TestCharacterMenuCallbacks {
  listCharacters(): readonly TestCharacterEntry[];
  spawn(characterId: string, position: SpawnPosition): Promise<string>;
}

/**
 * Pick a visible spawn position for testing: prefer FRONT_SIDE (clearly
 * on screen, left of the rider), then other on-screen spots, and fall
 * back to the first position the character allows.
 */
const POSITION_PREFERENCE: readonly SpawnPosition[] = [
  'FRONT_SIDE',
  'FRONT_FAR',
  'RIGHT_ROADSIDE',
  'REAR',
  'LEFT_ROADSIDE',
  'BACKGROUND',
  'SPECIAL_ENTRY',
  'SKY',
];

export function pickTestSpawnPosition(
  allowedPositions: readonly SpawnPosition[],
): SpawnPosition | null {
  for (const preferred of POSITION_PREFERENCE) {
    if (allowedPositions.includes(preferred)) return preferred;
  }
  return allowedPositions[0] ?? null;
}

/** Option label: display name plus id, so similar names stay distinct. */
export function testCharacterOptionLabel(entry: TestCharacterEntry): string {
  return `${entry.name}（${entry.id}）`;
}

/**
 * Mount the dropdown into the HUD bottom bar. Returns a destroy function
 * that removes the element. Spawn failures are reported to the console
 * only — a test menu must never break the game.
 */
export function installTestCharacterMenu(
  hudBottom: HTMLElement,
  callbacks: TestCharacterMenuCallbacks,
): () => void {
  const label = document.createElement('label');
  label.className = 'hud-env-label';
  label.textContent = '測試角色';

  const select = document.createElement('select');
  select.id = 'hud-test-character-select';
  select.setAttribute('aria-label', '測試角色登場（測試用）');

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '選擇角色登場';
  select.appendChild(placeholder);

  const entries = callbacks.listCharacters();
  for (const entry of entries) {
    const opt = document.createElement('option');
    opt.value = entry.id;
    opt.textContent = testCharacterOptionLabel(entry);
    select.appendChild(opt);
  }

  select.addEventListener('change', () => {
    const characterId = select.value;
    // Reset immediately so picking the same character again re-fires change.
    select.value = '';
    if (!characterId) return;
    const entry = entries.find((e) => e.id === characterId);
    const position = entry ? pickTestSpawnPosition(entry.allowedPositions) : null;
    if (!position) {
      console.warn(`[test-menu] character '${characterId}' has no allowed spawn position`);
      return;
    }
    callbacks.spawn(characterId, position).catch((err: unknown) => {
      console.warn(`[test-menu] spawn '${characterId}' failed`, err);
    });
  });

  label.appendChild(select);
  // Sit right before the pause button, mirroring the environment selector.
  const pauseBtn = hudBottom.querySelector('#hud-pause');
  if (pauseBtn) hudBottom.insertBefore(label, pauseBtn);
  else hudBottom.appendChild(label);

  return () => label.remove();
}
