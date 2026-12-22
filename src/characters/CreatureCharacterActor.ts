// CreatureCharacterActor — creature_sheet rig (Phase 2).
// Slices run/attack sprite sheets into per-cell frame textures once at
// construction (no new textures per frame) and advances frames manually in
// update() using the shared delta time — no AnimatedSprite, no ticker
// dependency, deterministic and headless-testable.
// Scaling: display height (Art Bible target) maps to the visible body height
// inside a cell (contentHeightRatio); the feet stay on the ground line via
// baselineRatio. Assets are never stretched: uniform scale only.
import * as PIXI from 'pixi.js';
import type { ActorPosition, ChaserActor } from './CharacterActor';
import type { CreatureRigSettings } from './CharacterDefinition';

export interface CreatureTextures {
  run: PIXI.Texture;
  attack: PIXI.Texture;
}

const KNOWN_ANIMATIONS = ['run', 'attack'] as const;
type CreatureAnimation = (typeof KNOWN_ANIMATIONS)[number];

function sliceSheet(sheet: PIXI.Texture, cellWidth: number, cellHeight: number, cols: number, frames: number): PIXI.Texture[] {
  const out: PIXI.Texture[] = [];
  for (let i = 0; i < frames; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    out.push(
      new PIXI.Texture({
        source: sheet.source,
        frame: new PIXI.Rectangle(col * cellWidth, row * cellHeight, cellWidth, cellHeight),
      }),
    );
  }
  return out;
}

export class CreatureCharacterActor implements ChaserActor {
  readonly characterId: string;
  readonly root = new PIXI.Container();
  private readonly rig: CreatureRigSettings;
  private readonly displayHeightPx: number;
  private readonly runFrames: PIXI.Texture[];
  private readonly attackFrames: PIXI.Texture[];
  private readonly sprite: PIXI.Sprite;
  private animation: CreatureAnimation = 'run';
  private animTimeSec = 0;
  private frameIndex = -1;
  private destroyed = false;
  /** Last set position (survives destroy: PIXI nulls root.position on destroy). */
  private lastPosition: ActorPosition = { x: 0, y: 0 };

  constructor(characterId: string, textures: CreatureTextures, rig: CreatureRigSettings, displayHeightPx: number) {
    this.characterId = characterId;
    this.rig = rig;
    this.displayHeightPx = displayHeightPx;
    if (!textures.run || !textures.attack) {
      throw new Error(
        `Creature actor for character '${characterId}': missing run/attack sheet texture — expected run-sheet.png and attack-sheet.png under the character assetKey`,
      );
    }
    this.runFrames = sliceSheet(textures.run, rig.cellWidth, rig.cellHeight, rig.cols, rig.runFrames);
    this.attackFrames = sliceSheet(textures.attack, rig.cellWidth, rig.cellHeight, rig.cols, rig.attackFrames);
    this.sprite = new PIXI.Sprite(this.runFrames[0]);
    this.sprite.anchor.set(0.5, rig.baselineRatio);
    const scale = displayHeightPx / (rig.cellHeight * rig.contentHeightRatio);
    this.sprite.scale.set(scale);
    this.root.addChild(this.sprite);
    this.applyFrame(0);
  }

  getCurrentAnimation(): string {
    return this.animation;
  }

  getVisualHeight(): number {
    return this.displayHeightPx;
  }

  getVisualWidth(): number {
    const scale = this.displayHeightPx / (this.rig.cellHeight * this.rig.contentHeightRatio);
    return this.rig.cellWidth * scale;
  }

  setPosition(x: number, y: number): void {
    this.lastPosition = { x, y };
    if (!this.destroyed) this.root.position.set(x, y);
  }

  getPosition(): ActorPosition {
    return { ...this.lastPosition };
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  playAnimation(name: string): void {
    if (name !== 'run' && name !== 'attack') {
      throw new Error(
        `Creature actor for character '${this.characterId}': unknown animation '${name}' — expected one of: ${KNOWN_ANIMATIONS.join(', ')}`,
      );
    }
    if (this.animation !== name) {
      this.animation = name;
      this.animTimeSec = 0;
      this.frameIndex = -1;
      this.applyFrame(0);
    }
  }

  update(deltaSeconds: number): void {
    if (this.destroyed) return;
    if (!(deltaSeconds >= 0)) return;
    const frames = this.animation === 'run' ? this.runFrames : this.attackFrames;
    const fps = this.animation === 'run' ? this.rig.runFps : this.rig.attackFps;
    this.animTimeSec += deltaSeconds;
    const index = Math.floor(this.animTimeSec * fps) % frames.length;
    if (index !== this.frameIndex) this.applyFrame(index);
  }

  private applyFrame(index: number): void {
    const frames = this.animation === 'run' ? this.runFrames : this.attackFrames;
    this.frameIndex = index;
    this.sprite.texture = frames[index];
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // Destroy sprites/containers only; shared sheet textures stay owned by
    // PIXI.Assets (the factory unloads them when no instance remains).
    this.root.destroy({ children: true });
  }
}
