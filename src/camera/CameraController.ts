// CameraController — cinematic camera for the Phase 1 world.
// Adapted from v2 visual/modern/camera-controller.ts.
// Kept: intro settle (1.04 → 1.00 over 0.75 s), sprint look-ahead
// (powerRatio >= 1.15 → zoom 1.012, offset -12 px × scale).
// Removed: danger push-in and trauma shake — both depend on threat state
// that does not exist in Phase 1.
// Extension points (Phase 6, NOT implemented): `CameraExtensionHooks` —
// encounter focus / threat push-in / special zoom. The type exists so later
// phases have a defined seam; no such behaviour runs in Phase 1.
import * as PIXI from 'pixi.js';
import type { SafePlayArea } from '../world/SafePlayArea';

export interface CameraWorldTargets {
  readonly bgLayer: PIXI.Container;
  readonly midLayer: PIXI.Container;
  readonly roadLayer: PIXI.Container;
  readonly gameLayer: PIXI.Container;
  readonly fxLayer: PIXI.Container;
}

export interface CameraGameplaySnapshot {
  readonly isRunning: boolean;
  readonly isPaused: boolean;
  readonly isFinished: boolean;
  readonly powerRatio: number;
}

/**
 * Phase 6 extension seam. A later phase may supply these hooks; the
 * controller will call them when the corresponding encounter event occurs.
 * Phase 1 supplies none and the controller never invokes them.
 */
export interface CameraExtensionHooks {
  /** Focus the camera on a world point (e.g. an encounter spawn). */
  requestFocus?: (x: number, y: number, zoom: number) => void;
  /** Brief push-in toward a threat. */
  requestThreatPushIn?: (amount: number) => void;
  /** One-off special zoom for a special encounter. */
  requestSpecialZoom?: (zoom: number, durationSec: number) => void;
}

export class CameraController {
  readonly id = 'modern-camera-controller';
  private readonly targets: CameraWorldTargets;
  private area: SafePlayArea;
  private zoom = 1.04;
  private offsetX = 0;
  private offsetY = 0;
  private introTimer = 0.75;
  private hooks: CameraExtensionHooks | null = null;
  private snap: CameraGameplaySnapshot = { isRunning: true, isPaused: false, isFinished: false, powerRatio: 1 };

  constructor(targets: CameraWorldTargets, area: SafePlayArea) {
    this.targets = targets;
    this.area = area;
  }

  get currentZoom(): number {
    return this.zoom;
  }

  /** Register Phase 6 camera hooks. No-op in Phase 1 (no hooks supplied). */
  registerExtensionHooks(hooks: CameraExtensionHooks): void {
    this.hooks = hooks;
  }

  get extensionHooks(): CameraExtensionHooks | null {
    return this.hooks;
  }

  syncGameplayState(snapshot: CameraGameplaySnapshot): void {
    this.snap = snapshot;
  }

  update(dt: number, _roadDeltaPx: number): void {
    if (this.introTimer > 0) this.introTimer = Math.max(0, this.introTimer - dt);
    const active = this.snap.isRunning && !this.snap.isPaused && !this.snap.isFinished;
    let targetZoom = 1.0;
    let targetOffsetX = 0;
    if (this.introTimer > 0) {
      const t = this.introTimer / 0.75;
      targetZoom = 1.0 + 0.035 * t * t;
    } else if (active && this.snap.powerRatio >= 1.15) {
      targetZoom = 1.012;
      targetOffsetX = -12 * this.area.viewportScale;
    }
    const lerp = Math.min(1, dt * 4.2);
    this.zoom += (targetZoom - this.zoom) * lerp;
    this.offsetX += (targetOffsetX - this.offsetX) * lerp;
    this.applyToWorld(0, 0);
  }

  private applyToWorld(shakeX: number, shakeY: number): void {
    const W = this.area.viewportWidth;
    const H = this.area.viewportHeight;
    const pivotX = W * 0.55;
    const pivotY = H * 0.72;
    const z = this.zoom;
    const baseDx = pivotX * (1 - z) + this.offsetX;
    const baseDy = pivotY * (1 - z) + this.offsetY;
    for (const layer of [this.targets.roadLayer, this.targets.gameLayer, this.targets.fxLayer]) {
      layer.scale.set(z, z);
      layer.x = baseDx + shakeX;
      layer.y = baseDy + shakeY;
    }
    for (const layer of [this.targets.bgLayer, this.targets.midLayer]) {
      layer.scale.set(z, z);
      layer.x = baseDx + shakeX * 0.35;
      layer.y = baseDy + shakeY * 0.35;
    }
  }

  resize(area: SafePlayArea): void {
    this.area = area;
    this.applyToWorld(0, 0);
  }

  resetTransforms(): void {
    this.zoom = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.introTimer = 0;
    for (const layer of [this.targets.bgLayer, this.targets.midLayer, this.targets.roadLayer, this.targets.gameLayer, this.targets.fxLayer]) {
      layer.scale.set(1, 1);
      layer.x = 0;
      layer.y = 0;
    }
  }

  destroy(): void {
    this.resetTransforms();
  }
}
