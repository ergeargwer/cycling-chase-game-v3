// EnvironmentConfig — data-driven environment definitions.
// The authoritative data lives in src/config/environments/environments.json;
// this module is the typed view + validator over it. WorldManager never
// hard-codes an environment id; unknown ids fall back to 'shiba' (v2 behaviour).
import environmentsData from '../config/environments/environments.json';
import type { ThemePalette } from './visual-config';

export type RoadSurfaceStyle =
  | 'asphalt_highway'
  | 'forest_trail'
  | 'urban_wet_asphalt'
  | 'cemetery_damp_lane'
  | 'rural_village_road'
  | 'farmland_lane'
  | 'gravel_work_road'
  | 'alley_pavement'
  | 'hospital_avenue'
  | 'scorched_street'
  | 'waterfront_promenade';

export type ParallaxLayerId = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L6';

export interface ParallaxLayerSpec {
  layer: ParallaxLayerId;
  speed: number;
  assetPath: string | null;
  tint?: number;
  alpha?: number;
}

export interface ParticleStyle {
  type: string;
  color: number;
  density: number;
  additive?: boolean;
}

export interface EnvironmentDefinition {
  id: string;
  displayName: string;
  roadStyle: RoadSurfaceStyle;
  fogAlpha: number;
  fogColor: number;
  palette: ThemePalette;
  layers: ParallaxLayerSpec[];
  particles: ParticleStyle[];
  ambientEffects: string[];
  artReferencePath: string | null;
}

export interface EnvironmentValidationIssue {
  environmentId: string;
  message: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validate raw (untrusted) environment data. Returns issues; empty = valid. */
export function validateEnvironmentData(data: unknown): EnvironmentValidationIssue[] {
  const issues: EnvironmentValidationIssue[] = [];
  if (!isRecord(data) || !Array.isArray(data.environments)) {
    return [{ environmentId: '', message: 'root must be an object with an environments array' }];
  }
  const seen = new Set<string>();
  for (const raw of data.environments as unknown[]) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) {
      issues.push({ environmentId: '', message: 'environment is missing a string id' });
      continue;
    }
    const id = raw.id;
    if (seen.has(id)) issues.push({ environmentId: id, message: `duplicate environment id ${id}` });
    seen.add(id);
    if (typeof raw.displayName !== 'string' || !raw.displayName) {
      issues.push({ environmentId: id, message: 'missing displayName' });
    }
    if (typeof raw.fogAlpha !== 'number' || raw.fogAlpha < 0 || raw.fogAlpha > 1) {
      issues.push({ environmentId: id, message: 'fogAlpha must be a number in [0, 1]' });
    }
    if (!Array.isArray(raw.layers) || raw.layers.length === 0) {
      issues.push({ environmentId: id, message: 'layers must be a non-empty array' });
      continue;
    }
    for (const layer of raw.layers as unknown[]) {
      if (!isRecord(layer)) {
        issues.push({ environmentId: id, message: 'layer must be an object' });
        continue;
      }
      if (typeof layer.speed !== 'number' || layer.speed < 0 || layer.speed > 2) {
        issues.push({ environmentId: id, message: `layer ${String(layer.layer)} speed out of range [0, 2]` });
      }
      if (layer.assetPath !== null && typeof layer.assetPath !== 'string') {
        issues.push({ environmentId: id, message: `layer ${String(layer.layer)} assetPath must be a string or null` });
      }
    }
    if (!isRecord(raw.palette) || !isRecord(raw.palette.environment) || !isRecord(raw.palette.focalLight)) {
      issues.push({ environmentId: id, message: 'palette.environment and palette.focalLight are required' });
    }
  }
  return issues;
}

export const ENVIRONMENTS: readonly EnvironmentDefinition[] = (
  environmentsData as unknown as { environments: EnvironmentDefinition[] }
).environments;

export const ENVIRONMENT_IDS: readonly string[] = ENVIRONMENTS.map((e) => e.id);

export function getEnvironment(id: string): EnvironmentDefinition {
  return ENVIRONMENTS.find((e) => e.id === id) ?? ENVIRONMENTS[0];
}

export function hasEnvironment(id: string): boolean {
  return ENVIRONMENTS.some((e) => e.id === id);
}

export function layerSpec(env: EnvironmentDefinition, layer: ParallaxLayerId): ParallaxLayerSpec | undefined {
  return env.layers.find((l) => l.layer === layer);
}
