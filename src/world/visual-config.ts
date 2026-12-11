// Modern visual config — parallax speeds moved here from v2 visual-style.ts
// (PARALLAX_SPEED, shared by modern mode; the retro half of that file is CUT
// and does not exist in v3). Quality tiers from v2 visual-performance.ts.
export type QualityTier = 'ULTRA' | 'HIGH' | 'BALANCED' | 'PERFORMANCE';
export type ModernParallaxLayerId = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L6';

/** Art Bible parallax multipliers, relative to L4 road = 1.00×. */
export const MODERN_PARALLAX_SPEED: Readonly<Record<ModernParallaxLayerId, number>> = {
  L0: 0.05,
  L1: 0.18,
  L2: 0.45,
  L3: 0.88,
  L4: 1.0,
  L6: 1.25,
} as const;

export interface QualitySettings {
  readonly tier: QualityTier;
  readonly maxResolutionDpr: number;
  readonly enableForegroundOcclusion: boolean;
  readonly maxAmbientParticles: number;
  readonly enableBlurFilters: boolean;
  readonly glowQuality: 'high' | 'medium' | 'baked_only';
  readonly enableDynamicShadows: boolean;
  readonly enableAmbientEffects: boolean;
}

export const DEFAULT_QUALITY_TIER: QualityTier = 'ULTRA';

export const QUALITY_PRESETS: Record<QualityTier, QualitySettings> = {
  ULTRA: { tier: 'ULTRA', maxResolutionDpr: 2, enableForegroundOcclusion: true, maxAmbientParticles: 160, enableBlurFilters: true, glowQuality: 'high', enableDynamicShadows: true, enableAmbientEffects: true },
  HIGH: { tier: 'HIGH', maxResolutionDpr: 2, enableForegroundOcclusion: true, maxAmbientParticles: 100, enableBlurFilters: false, glowQuality: 'medium', enableDynamicShadows: true, enableAmbientEffects: true },
  BALANCED: { tier: 'BALANCED', maxResolutionDpr: 1.5, enableForegroundOcclusion: false, maxAmbientParticles: 60, enableBlurFilters: false, glowQuality: 'baked_only', enableDynamicShadows: true, enableAmbientEffects: true },
  PERFORMANCE: { tier: 'PERFORMANCE', maxResolutionDpr: 1, enableForegroundOcclusion: false, maxAmbientParticles: 30, enableBlurFilters: false, glowQuality: 'baked_only', enableDynamicShadows: false, enableAmbientEffects: true },
};

export function getQualitySettings(tier: QualityTier = DEFAULT_QUALITY_TIER): QualitySettings {
  return QUALITY_PRESETS[tier];
}

/** Lighting profile derived from an environment palette (v2 visual-lighting.ts). */
export interface LightingProfile {
  readonly themeId: string;
  readonly keyLightAngleDeg: number;
  readonly keyLightColor: number;
  readonly keyLightIntensity: number;
  readonly rimLightColor: number;
  readonly rimLightWidthPx: number;
  readonly rimLightAlpha: number;
  readonly contactShadowCoreAlpha: number;
  readonly contactShadowSoftAlpha: number;
  readonly ambientTint: number;
  readonly ambientStrength: number;
}

export interface ThemePalette {
  readonly group: string;
  readonly environment: { skyTop: number; skyHorizon: number; farMist: number; midTone: number; roadBase: number; roadEdge: number; roadDash: number; roadside: number };
  readonly focalLight: { keyLight: number; rimLight: number; lampGlow: number; secondaryAccent: number };
}

export function createLightingProfile(themeId: string, palette: ThemePalette): LightingProfile {
  const isWarm = palette.group === 'warm_heat';
  const isNeon = palette.group === 'urban_neon';
  return {
    themeId,
    keyLightAngleDeg: 40,
    keyLightColor: palette.focalLight.keyLight,
    keyLightIntensity: isWarm ? 0.92 : isNeon ? 0.88 : 0.82,
    rimLightColor: palette.focalLight.rimLight,
    rimLightWidthPx: isNeon ? 3.5 : 3.0,
    rimLightAlpha: isNeon ? 0.72 : 0.58,
    contactShadowCoreAlpha: 0.55,
    contactShadowSoftAlpha: 0.22,
    ambientTint: palette.environment.skyHorizon,
    ambientStrength: 0.16,
  };
}

/** Pure parallax offset math (unit-testable without Pixi). */
export function parallaxOffset(currentOffset: number, roadDeltaPx: number, layerSpeed: number): number {
  return currentOffset - roadDeltaPx * layerSpeed;
}

/** Wrap a scrolling offset into [0, span) so a repeating layer never shows a gap. */
export function wrapOffset(offset: number, span: number): number {
  if (span <= 0) return offset;
  let o = offset % span;
  if (o < 0) o += span;
  return o;
}
