// VehicleCharacterActor — vehicle_rig rig (Phase 2), ONE shared class for all
// vehicle characters (grandma, foodpanda, ambulance, and future additions).
// No per-character subclasses: chassis/wheel/beacon behaviour is driven by
// the validated VehicleRigSettings from the character definition JSON.
// - chassis sprite: chase <-> aggressive swap (uniform scale to display height,
//   aspect preserved — never stretched); optional chassisAlt alternates with
//   the chase frame while moving (pedal motion, e.g. foodpanda).
// - two wheel sprites rotating from measured movement speed (derived from
//   setPosition deltas, no extra interface needed).
// - beacon overlay: procedural PIXI.Graphics lights (amber single-flash or
//   red/blue alternating) — visual only, no audio, no traffic AI.
// - gentle bob while moving. No new display objects are created per frame.
import * as PIXI from 'pixi.js';
import type { ActorPosition, ChaserActor } from './CharacterActor';
import type { VehicleRigSettings } from './CharacterDefinition';

export interface VehicleTextures {
  chassisChase: PIXI.Texture;
  chassisAggressive: PIXI.Texture;
  chassisAlt?: PIXI.Texture;
  wheel: PIXI.Texture;
}

const KNOWN_ANIMATIONS = ['chase', 'aggressive', 'siren'] as const;
type VehicleAnimation = (typeof KNOWN_ANIMATIONS)[number];

export class VehicleCharacterActor implements ChaserActor {
  readonly characterId: string;
  readonly root = new PIXI.Container();
  private readonly rig: VehicleRigSettings;
  private readonly displayHeightPx: number;
  private readonly body = new PIXI.Container();
  private readonly chassis: PIXI.Sprite;
  private readonly wheelRear: PIXI.Sprite;
  private readonly wheelFront: PIXI.Sprite;
  private readonly beaconLeft: PIXI.Graphics;
  private readonly beaconRight: PIXI.Graphics;
  private readonly wheelRadiusPx: number;
  private animation: VehicleAnimation = 'chase';
  private elapsedSec = 0;
  private speedPxPerSec = 0;
  private lastPosition: ActorPosition | null = null;
  private altTimerSec = 0;
  private altShowing = false;
  private beaconTimerSec = 0;
  private destroyed = false;
  /** Position captured at destroy time (PIXI nulls root.position on destroy). */
  private finalPosition: ActorPosition | null = null;

  constructor(characterId: string, textures: VehicleTextures, rig: VehicleRigSettings, displayHeightPx: number) {
    this.characterId = characterId;
    this.rig = rig;
    this.displayHeightPx = displayHeightPx;
    if (!textures.chassisChase || !textures.chassisAggressive || !textures.wheel) {
      throw new Error(
        `Vehicle actor for character '${characterId}': missing chassis/wheel texture — expected chassis_chase.png, chassis_aggressive.png and wheel.png under the character assetKey`,
      );
    }
    const chassisScale = displayHeightPx / textures.chassisChase.height;
    const chassisWidthPx = textures.chassisChase.width * chassisScale;
    this.chaseTexture = textures.chassisChase;
    this.aggressiveTexture = textures.chassisAggressive;
    this.altTexture = textures.chassisAlt ?? null;
    this.chassis = new PIXI.Sprite(textures.chassisChase);
    this.chassis.anchor.set(0.5, 1.0);
    this.chassis.scale.set(chassisScale);
    this.body.addChild(this.chassis);

    this.wheelRadiusPx = rig.wheelRadiusRatio * displayHeightPx;
    const wheelDiameterPx = this.wheelRadiusPx * 2;
    const makeWheel = (xRatio: number): PIXI.Sprite => {
      const wheel = new PIXI.Sprite(textures.wheel);
      wheel.anchor.set(0.5, 0.5);
      wheel.width = wheelDiameterPx;
      wheel.height = wheelDiameterPx;
      wheel.position.set((xRatio - 0.5) * chassisWidthPx, -rig.wheelYRatio * displayHeightPx);
      return wheel;
    };
    this.wheelRear = makeWheel(rig.rearWheelXRatio);
    this.wheelFront = makeWheel(rig.frontWheelXRatio);
    // Wheels sit behind the chassis art (chassis art includes its own wheel
    // wells); the rotating wheel sprite reads as the spinning wheel.
    this.body.addChild(this.wheelRear, this.wheelFront);

    this.beaconLeft = new PIXI.Graphics();
    this.beaconRight = new PIXI.Graphics();
    const beaconY = -displayHeightPx * 0.97;
    const beaconX = chassisWidthPx * 0.12;
    this.beaconLeft.position.set(-beaconX, beaconY);
    this.beaconRight.position.set(beaconX, beaconY);
    this.beaconLeft.visible = false;
    this.beaconRight.visible = false;
    this.body.addChild(this.beaconLeft, this.beaconRight);

    this.root.addChild(this.body);
    this.drawBeacon(0xef4444, 0x3b82f6);
  }

  getCurrentAnimation(): string {
    return this.animation;
  }

  getVisualHeight(): number {
    return this.displayHeightPx;
  }

  /** Whether the warning beacon is currently flashing (visual state only). */
  isBeaconActive(): boolean {
    return this.rig.beacon !== 'none' && this.animation !== 'chase';
  }

  setPosition(x: number, y: number): void {
    if (this.destroyed) {
      this.finalPosition = { x, y };
      return;
    }
    this.root.position.set(x, y);
  }

  getPosition(): ActorPosition {
    if (this.destroyed) return this.finalPosition ? { ...this.finalPosition } : { x: 0, y: 0 };
    return { x: this.root.position.x, y: this.root.position.y };
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  playAnimation(name: string): void {
    if (name !== 'chase' && name !== 'aggressive' && name !== 'siren') {
      throw new Error(
        `Vehicle actor for character '${this.characterId}': unknown animation '${name}' — expected one of: ${KNOWN_ANIMATIONS.join(', ')}`,
      );
    }
    if (this.animation === name) return;
    this.animation = name;
    this.altShowing = false;
    this.altTimerSec = 0;
    this.applyChassisTexture();
    this.updateBeaconVisibility();
  }

  update(deltaSeconds: number): void {
    if (this.destroyed) return;
    if (!(deltaSeconds >= 0)) return;
    this.elapsedSec += deltaSeconds;
    // Derive speed from actual movement since the last frame.
    const pos = this.getPosition();
    if (this.lastPosition && deltaSeconds > 0) {
      const dx = pos.x - this.lastPosition.x;
      const dy = pos.y - this.lastPosition.y;
      const measured = Math.hypot(dx, dy) / deltaSeconds;
      // Smooth: a stopped actor decays to 0 instead of snapping.
      this.speedPxPerSec = this.speedPxPerSec * 0.7 + measured * 0.3;
      if (measured === 0) this.speedPxPerSec *= 0.7;
    }
    this.lastPosition = { ...pos };
    // Wheels rotate with road speed; bob gently while moving.
    const wheelTurns = (this.speedPxPerSec * deltaSeconds) / Math.max(1, this.wheelRadiusPx);
    this.wheelRear.rotation += wheelTurns;
    this.wheelFront.rotation += wheelTurns;
    const moving = this.speedPxPerSec > 5;
    this.body.y = moving ? Math.sin(this.elapsedSec * 12) * 2 : 0;
    // Pedal alternation (chassisAlt) while moving in the chase animation.
    if (this.animation === 'chase' && moving) {
      this.altTimerSec += deltaSeconds;
      if (this.altTimerSec >= 0.12) {
        this.altTimerSec = 0;
        this.altShowing = !this.altShowing;
        this.applyChassisTexture();
      }
    }
    // Beacon flashing.
    if (this.isBeaconActive()) {
      this.beaconTimerSec += deltaSeconds;
      const phase = Math.floor(this.beaconTimerSec / 0.35) % 2 === 0;
      if (this.rig.beacon === 'red_blue') {
        this.beaconLeft.visible = phase;
        this.beaconRight.visible = !phase;
      } else {
        this.beaconLeft.visible = phase;
        this.beaconRight.visible = phase;
      }
    }
  }

  private applyChassisTexture(): void {
    // Textures are held by the factory; the actor only swaps references.
    const tex = this.currentChassisTexture();
    if (tex) this.chassis.texture = tex;
  }

  private currentChassisTexture(): PIXI.Texture | null {
    // The constructor stored the chase/aggressive textures on the sprites;
    // the alt texture (if any) is kept in the chassis texture cache below.
    return this.chassisTextureFor(this.animation, this.altShowing);
  }

  // Texture references captured at construction (kept separate so swaps never
  // lose the originals).
  private chassisTextureFor(animation: VehicleAnimation, alt: boolean): PIXI.Texture {
    if (animation === 'aggressive') return this.aggressiveTexture;
    if (animation === 'siren') return this.chaseTexture;
    if (alt && this.altTexture) return this.altTexture;
    return this.chaseTexture;
  }

  private updateBeaconVisibility(): void {
    const active = this.isBeaconActive();
    this.beaconLeft.visible = active;
    this.beaconRight.visible = active;
    this.beaconTimerSec = 0;
  }

  private drawBeacon(leftColor: number, rightColor: number): void {
    const r = Math.max(6, this.displayHeightPx * 0.035);
    this.beaconLeft.clear();
    this.beaconLeft.circle(0, 0, r).fill({ color: leftColor, alpha: 0.95 });
    this.beaconRight.clear();
    this.beaconRight.circle(0, 0, r).fill({ color: rightColor, alpha: 0.95 });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.finalPosition = { x: this.root.position.x, y: this.root.position.y };
    this.destroyed = true;
    // Destroy sprites/containers only; shared textures stay owned by PIXI.Assets.
    this.root.destroy({ children: true });
  }

  // -- texture references (assigned in the constructor) --
  private readonly chaseTexture: PIXI.Texture;
  private readonly aggressiveTexture: PIXI.Texture;
  private readonly altTexture: PIXI.Texture | null;
}
