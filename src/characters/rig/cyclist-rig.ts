// CyclistRig — player rider (modern cyclist_rig, 2-Bone IK pedalling).
// Adapted from v2 characters/rig/cyclist-rig.ts.
// Phase 1 changes vs v2:
// - CharacterUpdateInput no longer carries dogState / isNervous / isDanger.
//   Visual state is cruise | sprint only (powerRatio >= 1.15 => sprint).
//   head_danger is loaded (part of the bundle) but never shown in Phase 1:
//   showing it would imply threat logic that does not exist yet.
// - No per-frame allocation: all sprites/graphics are created in the ctor.
import * as PIXI from 'pixi.js';
import type { LightingProfile } from '../../world/visual-config';
import type { CharacterUpdateInput, ModernCharacterActor, RiderVisualState } from '../CharacterActor';
import type { Vec2 } from './ik-solver';
import { solveTwoBoneIK } from './ik-solver';

export interface LoadedPartTextures {
  [key: string]: PIXI.Texture;
}

export interface ModernPartBundleSpec {
  readonly characterId: string;
  readonly parts: Readonly<Record<string, string>>;
}

export const RIDER_MODERN_PARTS: ModernPartBundleSpec = {
  characterId: 'rider',
  parts: {
    frame: 'assets/characters/modern/rider/frame.png',
    wheel: 'assets/characters/modern/rider/wheel.png',
    torso: 'assets/characters/modern/rider/torso.png',
    headCruise: 'assets/characters/modern/rider/head_cruise.png',
    headSprint: 'assets/characters/modern/rider/head_sprint.png',
    headDanger: 'assets/characters/modern/rider/head_danger.png',
    upperLeg: 'assets/characters/modern/rider/upper_leg.png',
    lowerLeg: 'assets/characters/modern/rider/lower_leg.png',
    upperArm: 'assets/characters/modern/rider/upper_arm.png',
    forearm: 'assets/characters/modern/rider/forearm.png',
  },
};

export async function loadModernPartBundle(spec: ModernPartBundleSpec): Promise<LoadedPartTextures | null> {
  const result: LoadedPartTextures = {};
  const loadedAliases: string[] = [];
  try {
    for (const [partKey, src] of Object.entries(spec.parts)) {
      const alias = `modern-rig:${spec.characterId}:${partKey}`;
      // Phase 4: never trust a cached texture blindly — an alias key can
      // still point at a texture destroyed by an earlier unload (same Pixi
      // semantics as the Phase 3 environment bug). Re-validate, drop a
      // stale entry, and reload.
      let tex = PIXI.Assets.cache.has(alias)
        ? (PIXI.Assets.get(alias) as PIXI.Texture | undefined)
        : undefined;
      if (tex && (tex.destroyed || !tex.source || tex.source.destroyed)) {
        PIXI.Assets.cache.remove(alias);
        tex = undefined;
      }
      if (!tex) {
        await PIXI.Assets.load({ alias, src });
        tex = PIXI.Assets.get(alias) as PIXI.Texture | undefined;
      }
      if (!tex || tex.destroyed || !tex.source || tex.source.destroyed) {
        throw new Error(`part bundle '${spec.characterId}': loaded texture for '${partKey}' is not live`);
      }
      if (tex.source) tex.source.scaleMode = 'linear';
      result[partKey] = tex;
      loadedAliases.push(alias);
    }
    return result;
  } catch (err) {
    console.warn(`[rider] failed to load part bundle for ${spec.characterId}`, err);
    // Phase 4: partial-load rollback — unload the parts that did load so a
    // failed bundle leaves no orphaned textures behind.
    for (const alias of loadedAliases) {
      try {
        if (PIXI.Assets.cache.has(alias)) await PIXI.Assets.unload(alias);
      } catch {
        // best effort
      }
    }
    return null;
  }
}

export async function unloadModernPartBundle(characterId: string, partKeys: readonly string[]): Promise<void> {
  for (const partKey of partKeys) {
    const alias = `modern-rig:${characterId}:${partKey}`;
    try {
      if (PIXI.Assets.cache.has(alias)) await PIXI.Assets.unload(alias);
    } catch {
      // best effort; a missing alias is not an error
    }
  }
}

export interface CyclistRigLayout {
  readonly canonicalHeight: number;
  readonly wheelRadius: number;
  readonly rearWheel: Vec2;
  readonly frontWheel: Vec2;
  readonly crankCenter: Vec2;
  readonly crankRadius: number;
  readonly handlebarGrip: Vec2;
  readonly frameCenter: Vec2;
  readonly frameTargetWidth: number;
  readonly hipJoint: Vec2;
  readonly torsoTargetHeight: number;
  readonly shoulderOffsetFromHip: Vec2;
  readonly neckOffsetFromHip: Vec2;
  readonly headTargetHeight: number;
  readonly thighLength: number;
  readonly shinLength: number;
  readonly upperArmLength: number;
  readonly forearmLength: number;
  readonly headlightPos: Vec2;
  readonly taillightPos: Vec2;
}

export const DEFAULT_RIDER_RIG_LAYOUT: CyclistRigLayout = {
  canonicalHeight: 460,
  wheelRadius: 96,
  rearWheel: { x: -134, y: -96 },
  frontWheel: { x: 144, y: -96 },
  crankCenter: { x: -18, y: -94 },
  crankRadius: 38,
  handlebarGrip: { x: 124, y: -220 },
  frameCenter: { x: -2, y: -166 },
  frameTargetWidth: 338,
  hipJoint: { x: -72, y: -246 },
  torsoTargetHeight: 152,
  shoulderOffsetFromHip: { x: 54, y: -68 },
  neckOffsetFromHip: { x: 90, y: -76 },
  headTargetHeight: 104,
  thighLength: 96,
  shinLength: 104,
  upperArmLength: 74,
  forearmLength: 78,
  headlightPos: { x: 136, y: -224 },
  taillightPos: { x: -102, y: -248 },
};

export class CyclistRig implements ModernCharacterActor {
  readonly id: string;
  readonly root = new PIXI.Container();

  private readonly layout: CyclistRigLayout;
  private readonly rigRoot = new PIXI.Container();
  private readonly shadowLayer = new PIXI.Container();
  private readonly shadowSoft = new PIXI.Graphics();
  private readonly shadowCore = new PIXI.Graphics();
  private readonly headlightCone = new PIXI.Graphics();
  private readonly taillightGlow = new PIXI.Graphics();
  private readonly rimGlow = new PIXI.Graphics();
  private readonly sprintLinesLayer = new PIXI.Container();
  private readonly sprintLines: PIXI.Graphics[] = [];
  private readonly rearWheelSprite: PIXI.Sprite;
  private readonly frontWheelSprite: PIXI.Sprite;
  private readonly frameSprite: PIXI.Sprite;
  private readonly farCrank = new PIXI.Graphics();
  private readonly nearCrank = new PIXI.Graphics();
  private readonly farThigh: PIXI.Sprite;
  private readonly farShin: PIXI.Sprite;
  private readonly farUpperArm: PIXI.Sprite;
  private readonly farForearm: PIXI.Sprite;
  private readonly torsoContainer = new PIXI.Container();
  private readonly torsoSprite: PIXI.Sprite;
  private readonly headContainer = new PIXI.Container();
  private readonly headCruise: PIXI.Sprite;
  private readonly headSprint: PIXI.Sprite;
  private readonly headDanger: PIXI.Sprite;
  private readonly nearThigh: PIXI.Sprite;
  private readonly nearShin: PIXI.Sprite;
  private readonly nearUpperArm: PIXI.Sprite;
  private readonly nearForearm: PIXI.Sprite;

  private displayHeightPx: number;
  private wheelAngle = 0;
  private crankAngle = 0.4;
  private sprintBlend = 0;
  private visualState: RiderVisualState = 'cruise';
  private rimColor = 0xffe4a0;
  private rimAlpha = 0.55;

  constructor(id: string, textures: LoadedPartTextures, initialDisplayHeight: number, layout: CyclistRigLayout = DEFAULT_RIDER_RIG_LAYOUT) {
    this.id = id;
    this.layout = layout;
    this.displayHeightPx = initialDisplayHeight;
    this.root.addChild(this.shadowLayer, this.rigRoot);

    this.shadowSoft.ellipse(2, 2, 225, 22).fill({ color: 0x05060c, alpha: 0.24 });
    this.shadowCore.ellipse(2, 1, 168, 10).fill({ color: 0x020308, alpha: 0.52 });
    this.shadowLayer.addChild(this.shadowSoft, this.shadowCore);

    for (let i = 0; i < 6; i++) {
      const g = new PIXI.Graphics();
      const len = 70 + (i % 3) * 35;
      g.moveTo(0, 0).lineTo(-len, 0).stroke({ color: 0x7dd3fc, width: 2.2, alpha: 0.55, cap: 'round' });
      g.x = -170 - (i % 2) * 30;
      g.y = -340 + i * 48;
      this.sprintLines.push(g);
      this.sprintLinesLayer.addChild(g);
    }
    this.sprintLinesLayer.alpha = 0;
    this.sprintLinesLayer.blendMode = 'add';

    const farTint = 0xbec5d4;
    this.farUpperArm = this.makeLimbSprite(textures.upperArm, layout.upperArmLength * 1.2, 0.5, 0.16, farTint);
    this.farForearm = this.makeLimbSprite(textures.forearm, layout.forearmLength * 1.2, 0.5, 0.12, farTint);
    this.farThigh = this.makeLimbSprite(textures.upperLeg, layout.thighLength * 1.24, 0.5, 0.14, farTint);
    this.farShin = this.makeLimbSprite(textures.lowerLeg, layout.shinLength * 1.2, 0.44, 0.12, farTint);
    this.drawCrank(this.farCrank, 0x334155);
    this.farCrank.position.set(layout.crankCenter.x, layout.crankCenter.y);

    this.rearWheelSprite = this.makeWheelSprite(textures.wheel, layout.wheelRadius);
    this.rearWheelSprite.position.set(layout.rearWheel.x, layout.rearWheel.y);
    this.frontWheelSprite = this.makeWheelSprite(textures.wheel, layout.wheelRadius);
    this.frontWheelSprite.position.set(layout.frontWheel.x, layout.frontWheel.y);

    this.frameSprite = new PIXI.Sprite(textures.frame);
    this.frameSprite.anchor.set(0.5, 0.5);
    this.frameSprite.scale.set(layout.frameTargetWidth / Math.max(1, textures.frame.width));
    this.frameSprite.position.set(layout.frameCenter.x, layout.frameCenter.y);

    this.torsoContainer.position.set(layout.hipJoint.x, layout.hipJoint.y);
    this.torsoSprite = new PIXI.Sprite(textures.torso);
    this.torsoSprite.anchor.set(0.3, 0.72);
    this.torsoSprite.scale.set(layout.torsoTargetHeight / Math.max(1, textures.torso.height));
    this.torsoContainer.addChild(this.torsoSprite);

    this.headContainer.position.set(layout.neckOffsetFromHip.x, layout.neckOffsetFromHip.y);
    this.headCruise = this.makeHeadSprite(textures.headCruise, layout.headTargetHeight, 0.38, 0.82);
    this.headSprint = this.makeHeadSprite(textures.headSprint, layout.headTargetHeight, 0.38, 0.82);
    this.headDanger = this.makeHeadSprite(textures.headDanger, layout.headTargetHeight, 0.58, 0.82);
    this.headSprint.visible = false;
    this.headDanger.visible = false; // Phase 1: never shown (no threat logic)
    this.headContainer.addChild(this.headCruise, this.headSprint, this.headDanger);
    this.torsoContainer.addChild(this.headContainer);

    this.drawCrank(this.nearCrank, 0x64748b);
    this.nearCrank.position.set(layout.crankCenter.x, layout.crankCenter.y);
    this.nearThigh = this.makeLimbSprite(textures.upperLeg, layout.thighLength * 1.24, 0.5, 0.14, 0xffffff);
    this.nearShin = this.makeLimbSprite(textures.lowerLeg, layout.shinLength * 1.2, 0.44, 0.12, 0xffffff);
    this.nearUpperArm = this.makeLimbSprite(textures.upperArm, layout.upperArmLength * 1.2, 0.5, 0.16, 0xffffff);
    this.nearForearm = this.makeLimbSprite(textures.forearm, layout.forearmLength * 1.2, 0.5, 0.12, 0xffffff);

    this.buildLightingOverlays();
    this.rigRoot.addChild(
      this.sprintLinesLayer, this.farUpperArm, this.farForearm, this.farCrank, this.farThigh, this.farShin,
      this.rearWheelSprite, this.frontWheelSprite, this.frameSprite, this.torsoContainer,
      this.nearCrank, this.nearThigh, this.nearShin, this.nearUpperArm, this.nearForearm,
      this.headlightCone, this.taillightGlow, this.rimGlow,
    );
    this.setDisplayHeight(initialDisplayHeight);
    this.solvePose(0);
  }

  private makeWheelSprite(tex: PIXI.Texture, radius: number): PIXI.Sprite {
    const s = new PIXI.Sprite(tex);
    s.anchor.set(0.5, 0.5);
    s.scale.set((radius * 2) / Math.max(1, Math.max(tex.width, tex.height)));
    return s;
  }

  private makeHeadSprite(tex: PIXI.Texture, targetH: number, ax: number, ay: number): PIXI.Sprite {
    const s = new PIXI.Sprite(tex);
    s.anchor.set(ax, ay);
    s.scale.set(targetH / Math.max(1, tex.height));
    return s;
  }

  private makeLimbSprite(tex: PIXI.Texture, targetH: number, ax: number, ay: number, tint: number): PIXI.Sprite {
    const s = new PIXI.Sprite(tex);
    s.anchor.set(ax, ay);
    s.scale.set(targetH / Math.max(1, tex.height));
    s.tint = tint;
    return s;
  }

  private drawCrank(g: PIXI.Graphics, color: number): void {
    const r = this.layout.crankRadius;
    g.roundRect(-4, -5, r + 8, 10, 4).fill({ color });
    g.roundRect(r - 7, -4, 16, 8, 2).fill({ color: 0x0f172a });
  }

  private buildLightingOverlays(): void {
    const hl = this.layout.headlightPos;
    this.headlightCone.position.set(hl.x, hl.y);
    this.headlightCone.poly([0, -6, 360, -48, 360, 124, 0, 8]).fill({ color: 0xe0f2fe, alpha: 0.06 });
    this.headlightCone.poly([0, -4, 240, -24, 240, 76, 0, 5]).fill({ color: 0xf8fafc, alpha: 0.09 });
    this.headlightCone.circle(0, 0, 10).fill({ color: 0xffffff, alpha: 0.45 });
    this.headlightCone.blendMode = 'add';
    const tl = this.layout.taillightPos;
    this.taillightGlow.position.set(tl.x, tl.y);
    this.taillightGlow.circle(0, 0, 18).fill({ color: 0xef4444, alpha: 0.22 });
    this.taillightGlow.circle(0, 0, 7).fill({ color: 0xfca5a5, alpha: 0.72 });
    this.taillightGlow.blendMode = 'add';
    this.rimGlow.blendMode = 'add';
    this.redrawRimGlow();
  }

  private redrawRimGlow(): void {
    this.rimGlow.clear();
    this.rimGlow.ellipse(-18, -328, 118, 26).fill({ color: this.rimColor, alpha: this.rimAlpha * 0.14 });
    this.rimGlow.ellipse(54, -390, 54, 18).fill({ color: this.rimColor, alpha: this.rimAlpha * 0.18 });
  }

  get state(): RiderVisualState {
    return this.visualState;
  }

  /** Crank angle in radians — exposed for tests (pedalling must advance). */
  get crankAngleRad(): number {
    return this.crankAngle;
  }

  setDisplayHeight(heightPx: number): void {
    this.displayHeightPx = Math.max(80, heightPx);
    const scale = this.displayHeightPx / this.layout.canonicalHeight;
    this.rigRoot.scale.set(scale);
    // GROUND_Y lock: the wheel texture content is inset (alpha bounds
    // y 4..315 of 320), so the rendered tyre bottom sits 2.7 canonical
    // units above the root origin. Shift the rig down by that amount so
    // both tyre bottoms rest exactly on the root origin (= GROUND_Y).
    this.rigRoot.y = 2.7 * scale;
    this.shadowLayer.scale.set(scale);
  }

  getVisualHeight(): number {
    return this.displayHeightPx;
  }

  applyLighting(lighting: LightingProfile): void {
    if (this.rimColor !== lighting.rimLightColor || Math.abs(this.rimAlpha - lighting.rimLightAlpha) > 0.01) {
      this.rimColor = lighting.rimLightColor;
      this.rimAlpha = lighting.rimLightAlpha;
      this.redrawRimGlow();
    }
    this.shadowCore.alpha = lighting.contactShadowCoreAlpha;
    this.shadowSoft.alpha = lighting.contactShadowSoftAlpha;
  }

  update(input: CharacterUpdateInput): void {
    const { dt, elapsed, roadSpeedPxPerSec, cadenceRpm, powerRatio, quality, lighting } = input;
    this.applyLighting(lighting);
    const nextState: RiderVisualState = powerRatio >= 1.15 ? 'sprint' : 'cruise';
    this.visualState = nextState;
    const blendRate = Math.min(1, dt * 7);
    const targetSprint = nextState === 'sprint' ? 1 : 0;
    this.sprintBlend += (targetSprint - this.sprintBlend) * blendRate;

    const scale = Math.max(0.2, this.rigRoot.scale.x);
    const worldWheelRadiusPx = this.layout.wheelRadius * scale;
    const angularVelWheel = Math.max(3.5, roadSpeedPxPerSec / Math.max(12, worldWheelRadiusPx));
    this.wheelAngle = (this.wheelAngle + angularVelWheel * dt) % (Math.PI * 2);
    this.rearWheelSprite.rotation = this.wheelAngle;
    this.frontWheelSprite.rotation = this.wheelAngle;

    const effectiveRpm = cadenceRpm > 10 ? Math.max(40, Math.min(140, cadenceRpm)) : Math.max(60, Math.min(115, 78 + (powerRatio - 1) * 32));
    const crankRadPerSec = (effectiveRpm / 60) * Math.PI * 2;
    this.crankAngle = (this.crankAngle + crankRadPerSec * dt) % (Math.PI * 2);

    this.solvePose(elapsed);
    this.headCruise.visible = nextState === 'cruise';
    this.headSprint.visible = nextState === 'sprint';
    this.headDanger.visible = false;

    this.shadowLayer.visible = quality.enableDynamicShadows;
    const showGlows = quality.tier !== 'PERFORMANCE';
    this.headlightCone.visible = showGlows;
    this.rimGlow.visible = showGlows;
    this.taillightGlow.visible = true;
    this.taillightGlow.alpha = 0.55;

    const showSprintFx = this.sprintBlend > 0.05 && quality.tier !== 'PERFORMANCE';
    this.sprintLinesLayer.visible = showSprintFx;
    if (showSprintFx) {
      this.sprintLinesLayer.alpha = this.sprintBlend * 0.7;
      for (let i = 0; i < this.sprintLines.length; i++) {
        this.sprintLines[i].x = -165 - ((elapsed * 650 + i * 73) % 160);
      }
    }
  }

  private solvePose(elapsed: number): void {
    const L = this.layout;
    const sin2 = Math.sin(this.crankAngle * 2);
    const bodyBobY = sin2 * (3.5 + this.sprintBlend * 5.0);
    const torsoLeanRad = this.sprintBlend * 0.14 + sin2 * (0.015 + this.sprintBlend * 0.03);
    const hipX = L.hipJoint.x + this.sprintBlend * 8;
    const hipY = L.hipJoint.y + bodyBobY - this.sprintBlend * 6;
    this.torsoContainer.position.set(hipX, hipY);
    this.torsoContainer.rotation = torsoLeanRad;
    this.headContainer.rotation = -torsoLeanRad * 0.55;

    const cosT = Math.cos(torsoLeanRad);
    const sinT = Math.sin(torsoLeanRad);
    const shoulderPos: Vec2 = {
      x: hipX + L.shoulderOffsetFromHip.x * cosT - L.shoulderOffsetFromHip.y * sinT,
      y: hipY + L.shoulderOffsetFromHip.x * sinT + L.shoulderOffsetFromHip.y * cosT,
    };
    const nearPedal: Vec2 = {
      x: L.crankCenter.x + Math.cos(this.crankAngle) * L.crankRadius,
      y: L.crankCenter.y + Math.sin(this.crankAngle) * L.crankRadius,
    };
    this.nearCrank.rotation = this.crankAngle;
    const nearLegIK = solveTwoBoneIK({ x: hipX, y: hipY }, nearPedal, L.thighLength, L.shinLength, 1);
    this.nearThigh.position.set(hipX, hipY);
    this.nearThigh.rotation = nearLegIK.upperAngle;
    this.nearShin.position.set(nearLegIK.joint.x, nearLegIK.joint.y);
    this.nearShin.rotation = nearLegIK.lowerAngle;

    const farAngle = this.crankAngle + Math.PI;
    const farPedal: Vec2 = {
      x: L.crankCenter.x + Math.cos(farAngle) * L.crankRadius,
      y: L.crankCenter.y + Math.sin(farAngle) * L.crankRadius,
    };
    this.farCrank.rotation = farAngle;
    const farHip: Vec2 = { x: hipX + 6, y: hipY - 3 };
    const farLegIK = solveTwoBoneIK(farHip, farPedal, L.thighLength, L.shinLength, 1);
    this.farThigh.position.set(farHip.x, farHip.y);
    this.farThigh.rotation = farLegIK.upperAngle;
    this.farShin.position.set(farLegIK.joint.x, farLegIK.joint.y);
    this.farShin.rotation = farLegIK.lowerAngle;

    const nearArmIK = solveTwoBoneIK(shoulderPos, L.handlebarGrip, L.upperArmLength, L.forearmLength, -1);
    this.nearUpperArm.position.set(shoulderPos.x, shoulderPos.y);
    this.nearUpperArm.rotation = nearArmIK.upperAngle;
    this.nearForearm.position.set(nearArmIK.joint.x, nearArmIK.joint.y);
    this.nearForearm.rotation = nearArmIK.lowerAngle;

    const farShoulder: Vec2 = { x: shoulderPos.x + 8, y: shoulderPos.y - 4 };
    const farGrip: Vec2 = { x: L.handlebarGrip.x + 6, y: L.handlebarGrip.y - 5 };
    const farArmIK = solveTwoBoneIK(farShoulder, farGrip, L.upperArmLength, L.forearmLength, -1);
    this.farUpperArm.position.set(farShoulder.x, farShoulder.y);
    this.farUpperArm.rotation = farArmIK.upperAngle;
    this.farForearm.position.set(farArmIK.joint.x, farArmIK.joint.y);
    this.farForearm.rotation = farArmIK.lowerAngle;
    void elapsed;
  }

  private destroyed = false;

  destroy(): void {
    // Phase 4: idempotent — destroying the root twice is not a guaranteed
    // no-op in Pixi, and teardown paths may call this more than once.
    if (this.destroyed) return;
    this.destroyed = true;
    this.root.destroy({ children: true });
  }
}
