// SafePlayArea — pure geometry, adapted from v2 visual-scale.ts
// (REFERENCE_VIEWPORT 1280×760, groundRatio 0.78, HUD safe zones).
export interface SafePlayArea {
  viewportWidth: number;
  viewportHeight: number;
  topHudSafeY: number;
  bottomHudSafeH: number;
  groundBaselineY: number;
  safePlayHeight: number;
  viewportScale: number;
}

export const REFERENCE_VIEWPORT = {
  width: 1280,
  height: 760,
  topHudSafeY: 104,
  bottomHudSafeH: 108,
  groundRatio: 0.78,
  safePlayHeight: 488,
  hudTopClearancePx: 24,
} as const;

export function computeSafePlayArea(
  viewportWidth: number,
  viewportHeight: number,
  topHudSafeY: number = REFERENCE_VIEWPORT.topHudSafeY,
  bottomHudSafeH: number = REFERENCE_VIEWPORT.bottomHudSafeH,
): SafePlayArea {
  const groundBaselineY = Math.min(
    viewportHeight - bottomHudSafeH,
    viewportHeight * REFERENCE_VIEWPORT.groundRatio,
  );
  const safePlayHeight = Math.max(240, groundBaselineY - topHudSafeY);
  const rawScale = safePlayHeight / REFERENCE_VIEWPORT.safePlayHeight;
  const viewportScale = Math.max(0.72, Math.min(1.85, rawScale));
  return { viewportWidth, viewportHeight, topHudSafeY, bottomHudSafeH, groundBaselineY, safePlayHeight, viewportScale };
}

/** Rider reference display height at the 760p baseline (canonical rig units). */
export const RIDER_REFERENCE_DISPLAY_HEIGHT = 275;
/**
 * Rendered rider height H (wheel bottom -> helmet top) as a fraction of the
 * display height. The rig layout is 460 canonical units tall, but the
 * measured content (helmet top y=-405.7, wheel bottom y=-2.7 in canonical
 * units, from part-texture alpha bounds) spans 403 units. H is the scale
 * reference for character proportions (2026-12-22 user spec: standing
 * person 1.10H-1.15H, palanquin 1.50H-1.60H).
 */
export const RIDER_RENDERED_HEIGHT_RATIO = 403 / 460;

/** Rider display height: 275 px at the 760p baseline, scaled, never into the HUD. */
export function computeRiderDisplayHeight(area: SafePlayArea, referenceHeight = RIDER_REFERENCE_DISPLAY_HEIGHT): number {
  const scaled = referenceHeight * area.viewportScale;
  const maxSafeHeight = Math.max(120, area.safePlayHeight - REFERENCE_VIEWPORT.hudTopClearancePx);
  return Math.round(Math.min(scaled, maxSafeHeight));
}

/** Rendered rider height H in px (wheel bottom -> helmet top) for this area. */
export function computeRiderRenderedHeight(area: SafePlayArea): number {
  return computeRiderDisplayHeight(area) * RIDER_RENDERED_HEIGHT_RATIO;
}
