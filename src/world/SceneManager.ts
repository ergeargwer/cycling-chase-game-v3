// SceneManager — owns the Pixi layer stack and the road for one world session.
// Layers (back → front): bg → mid → road → game (rider) → fx → (DOM HUD).
// The road is procedural Graphics (terrain-shaped surface + moving dashes),
// adapted from v2 chase-scene.ts _buildRoad/_redrawRoadSurface.
// SceneManager knows environments and the rider's anchor — never chasers.
import * as PIXI from 'pixi.js';
import { computeSafePlayArea, type SafePlayArea } from './SafePlayArea';
import { getTerrainGrade, getTerrainHeight, progressAtScreenX, TERRAIN_MAX_ELEV_PX } from './terrain-model';
import { ParallaxWorld, type EnvironmentTextures } from './ParallaxWorld';
import type { EnvironmentDefinition } from './EnvironmentConfig';
import { getQualitySettings } from './visual-config';

export const ROAD_TOP_RATIO = 0.6;
export const GROUND_IN_ROAD = 0.5;
export const RIDER_X_RATIO = 0.78;

export class SceneManager {
  readonly bgLayer = new PIXI.Container();
  readonly midLayer = new PIXI.Container();
  readonly roadLayer = new PIXI.Container();
  readonly gameLayer = new PIXI.Container();
  readonly fxLayer = new PIXI.Container();

  private readonly app: PIXI.Application;
  private readonly getProgress: () => number;
  private area: SafePlayArea;
  private parallax: ParallaxWorld | null = null;
  private roadBody = new PIXI.Graphics();
  private roadEdge = new PIXI.Graphics();
  private roadShade = new PIXI.Graphics();
  private roadDashes: PIXI.Graphics[] = [];
  private roadOffset = 0;
  private lastRoadKey = '';
  private roadPalette: { roadBase: number; roadEdge: number; roadside: number } = { roadBase: 0x1c1e26, roadEdge: 0x4b5563, roadside: 0x101c12 };
  private destroyed = false;

  constructor(app: PIXI.Application, getProgress: () => number) {
    this.app = app;
    this.getProgress = getProgress;
    this.area = computeSafePlayArea(app.screen.width, app.screen.height);
    this.app.stage.addChild(this.bgLayer, this.midLayer, this.roadLayer, this.gameLayer, this.fxLayer);
  }

  get safeArea(): SafePlayArea {
    return this.area;
  }

  get parallaxWorld(): ParallaxWorld | null {
    return this.parallax;
  }

  get roadOffsetPx(): number {
    return this.roadOffset;
  }

  riderX(): number {
    return this.app.screen.width * RIDER_X_RATIO;
  }

  baseGroundY(): number {
    const H = this.app.screen.height;
    return H * ROAD_TOP_RATIO + H * (1 - ROAD_TOP_RATIO) * GROUND_IN_ROAD;
  }

  /**
   * GROUND_Y: the single road-surface baseline. The rider's tyre bottoms,
   * character feet and spawn anchors all lock to groundYAt(x) at their own
   * x, so nothing floats or sinks (terrain slope included).
   */
  groundYAt(screenX: number): number {
    const progress = progressAtScreenX(screenX, this.app.screen.width, this.riderX(), this.getProgress());
    return this.baseGroundY() - getTerrainHeight(progress) * TERRAIN_MAX_ELEV_PX;
  }

  groundY(): number {
    return this.groundYAt(this.riderX());
  }

  terrainGradeAtRider(): number {
    return getTerrainGrade(this.getProgress());
  }

  /** Build (or rebuild) the environment visuals. Destroys the old parallax world first. */
  async setEnvironment(environment: EnvironmentDefinition, textures: EnvironmentTextures): Promise<void> {
    this.parallax?.destroy();
    this.parallax = null;
    this.bgLayer.removeChildren();
    this.fxLayer.removeChildren();
    this.roadPalette = environment.palette.environment;
    const world = new ParallaxWorld(environment, textures, this.area, this.quality(), (x) => this.groundYAt(x));
    this.parallax = world;
    this.bgLayer.addChild(world.backContainer);
    this.fxLayer.addChild(world.foreContainer);
    this.buildRoad(environment);
    this.redrawRoadSurface(this.getProgress());
  }

  private quality() {
    return getQualitySettings('ULTRA');
  }

  private buildRoad(environment: EnvironmentDefinition): void {
    // Phase 4: destroy the previous road graphics before replacing them —
    // the old code created fresh Graphics per environment switch and only
    // detached the old ones, orphaning one Graphics set per switch.
    this.destroyRoadGraphics(false);
    this.roadLayer.removeChildren();
    this.roadDashes = [];
    this.roadBody = new PIXI.Graphics();
    this.roadEdge = new PIXI.Graphics();
    this.roadShade = new PIXI.Graphics();
    this.roadLayer.addChild(this.roadBody, this.roadEdge, this.roadShade);
    const dashColor = environment.palette.environment.roadDash;
    const W = this.app.screen.width;
    for (let x = 0; x < W + 160; x += 160) {
      const dash = new PIXI.Graphics();
      dash.roundRect(0, 0, 60, 3, 1.5).fill({ color: dashColor, alpha: 0.65 });
      this.roadLayer.addChild(dash);
      this.roadDashes.push(dash);
    }
    this.lastRoadKey = '';
  }

  private redrawRoadSurface(progress: number): void {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const roadKey = `${W}x${H}:${Math.round(progress * 10000)}`;
    if (roadKey === this.lastRoadKey) return;
    this.lastRoadKey = roadKey;
    const palette = this.roadPalette;
    const samples = Math.max(24, Math.ceil(W / 40));
    const topPts: number[] = [];
    for (let i = 0; i <= samples; i++) {
      const x = (i / samples) * W;
      const localP = Math.max(0, Math.min(1, progress + ((x - this.riderX()) / Math.max(1, W)) * 0.1));
      const y = this.baseGroundY() - getTerrainHeight(localP) * TERRAIN_MAX_ELEV_PX;
      topPts.push(x, y - 6);
    }
    this.roadBody.clear();
    this.roadBody.poly([...topPts, W, H, 0, H]).fill({ color: palette.roadBase });
    this.roadEdge.clear();
    this.roadEdge.poly(topPts).stroke({ color: palette.roadEdge, width: 3 });
    this.roadShade.clear();
    this.roadShade.poly([...topPts, W, this.baseGroundY() + 90, 0, this.baseGroundY() + 90]).fill({ color: palette.roadside, alpha: 0.35 });
  }

  /** Called by WorldManager when the environment changes (updates road colours). */
  setRoadPalette(palette: { roadBase: number; roadEdge: number; roadside: number }): void {
    this.roadPalette = palette;
    this.lastRoadKey = '';
    this.redrawRoadSurface(this.getProgress());
  }

  /** Per-frame road scroll. Called only while RUNNING. */
  update(roadDeltaPx: number): void {
    if (this.destroyed) return;
    this.roadOffset = (this.roadOffset + roadDeltaPx) % 160;
    const progress = this.getProgress();
    this.redrawRoadSurface(progress);
    this.roadDashes.forEach((d, i) => {
      d.x = ((i * 160 - this.roadOffset + 160 * 10) % (this.roadDashes.length * 160)) - 160;
      d.y = this.groundYAt(d.x + 30) + 14;
    });
  }

  resize(): void {
    this.area = computeSafePlayArea(this.app.screen.width, this.app.screen.height);
    this.parallax?.resize(this.area);
    this.lastRoadKey = '';
    this.redrawRoadSurface(this.getProgress());
  }

  /** Destroy the road Graphics set (body/edge/shade/dashes). With
   *  `replace`, the fields are replaced with fresh, unparented Graphics so
   *  a later resize/redraw after clear() still has live objects to draw
   *  into (harmlessly, off screen) until the next buildRoad() replaces
   *  them. */
  private destroyRoadGraphics(replace: boolean): void {
    for (const dash of this.roadDashes) dash.destroy();
    this.roadDashes = [];
    this.roadBody.destroy();
    this.roadEdge.destroy();
    this.roadShade.destroy();
    if (replace) {
      this.roadBody = new PIXI.Graphics();
      this.roadEdge = new PIXI.Graphics();
      this.roadShade = new PIXI.Graphics();
    }
  }

  clear(): void {
    this.parallax?.destroy();
    this.parallax = null;
    for (const layer of [this.bgLayer, this.midLayer, this.roadLayer, this.gameLayer, this.fxLayer]) layer.removeChildren();
    // Phase 4: road graphics are destroyed, not just detached (see
    // buildRoad). Fresh instances keep later redraws safe.
    this.destroyRoadGraphics(true);
    this.lastRoadKey = '';
  }

  destroy(): void {
    this.destroyed = true;
    this.clear();
    for (const layer of [this.bgLayer, this.midLayer, this.roadLayer, this.gameLayer, this.fxLayer]) {
      this.app.stage.removeChild(layer);
      layer.destroy({ children: true });
    }
  }
}
