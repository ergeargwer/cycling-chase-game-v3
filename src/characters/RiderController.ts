// RiderController — owns the single player-rider actor for a world session.
// The rider is created once per session and never recreated per frame;
// dispose() destroys it exactly once. No chaser characters are referenced
// here (or anywhere in the Phase 1 world code).
import { computeRiderDisplayHeight, type SafePlayArea } from '../world/SafePlayArea';
import { createLightingProfile, getQualitySettings, type LightingProfile, type QualitySettings, type QualityTier } from '../world/visual-config';
import type { EnvironmentDefinition } from '../world/EnvironmentConfig';
import type { CharacterUpdateInput } from './CharacterActor';
import { CyclistRig, loadModernPartBundle, RIDER_MODERN_PARTS, unloadModernPartBundle } from './rig/cyclist-rig';

export class RiderController {
  private rig: CyclistRig | null = null;
  private disposed = false;
  private quality: QualitySettings;
  private lighting: LightingProfile | null = null;

  constructor(qualityTier: QualityTier = 'ULTRA') {
    this.quality = getQualitySettings(qualityTier);
  }

  get isReady(): boolean {
    return this.rig !== null;
  }

  get actor(): CyclistRig | null {
    return this.rig;
  }

  get visualState(): string {
    return this.rig?.state ?? 'none';
  }

  get displayHeight(): number {
    return this.rig?.getVisualHeight() ?? 0;
  }

  /** Create the rider once. Returns false if the part bundle failed to load. */
  async create(environment: EnvironmentDefinition, area: SafePlayArea): Promise<boolean> {
    if (this.rig) return true;
    const textures = await loadModernPartBundle(RIDER_MODERN_PARTS);
    if (!textures) return false;
    this.lighting = createLightingProfile(environment.id, environment.palette);
    const height = computeRiderDisplayHeight(area);
    this.rig = new CyclistRig('rider', textures, height);
    this.rig.applyLighting(this.lighting);
    this.disposed = false;
    return true;
  }

  applyEnvironment(environment: EnvironmentDefinition): void {
    this.lighting = createLightingProfile(environment.id, environment.palette);
    this.rig?.applyLighting(this.lighting);
  }

  resize(area: SafePlayArea): void {
    if (this.rig) this.rig.setDisplayHeight(computeRiderDisplayHeight(area));
  }

  update(input: Omit<CharacterUpdateInput, 'quality' | 'lighting'>): void {
    if (!this.rig || !this.lighting) return;
    this.rig.update({ ...input, quality: this.quality, lighting: this.lighting });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.rig?.destroy();
    this.rig = null;
    await unloadModernPartBundle('rider', Object.keys(RIDER_MODERN_PARTS.parts));
  }
}
