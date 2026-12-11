// ParallaxWorld — modern six-layer parallax environment renderer.
// Adapted from v2 visual/environments/modern-parallax-world.ts.
// Layers: L0 sky gradient + stars + moon (procedural), L1 far + L2 mid
// (TilingSprite, wrap without gaps via tilePosition), L3 lamps (texture +
// procedural glow), L4 road (drawn by SceneManager), L6 foreground bokeh.
// No retro code. Textures are owned by EnvironmentManager; this class only
// owns the display objects it creates and destroys them in destroy().
import * as PIXI from 'pixi.js';
import type { SafePlayArea } from './SafePlayArea';
import type { EnvironmentDefinition } from './EnvironmentConfig';
import { layerSpec } from './EnvironmentConfig';
import type { QualitySettings } from './visual-config';

export interface EnvironmentTextures {
  readonly environmentId: string;
  readonly l1Far: PIXI.Texture;
  readonly l2Mid: PIXI.Texture;
  readonly l3Lamp: PIXI.Texture | null;
  readonly loadedAliases: readonly string[];
}

interface LampInstance {
  readonly container: PIXI.Container;
  readonly glow: PIXI.Graphics;
  x: number;
}

interface ForeItem {
  readonly gfx: PIXI.Graphics;
  x: number;
  baseYRatio: number;
}

function lerpRgb(c1: number, c2: number, t: number): number {
  const r = Math.round(((c1 >> 16) & 0xff) + ((((c2 >> 16) & 0xff) - ((c1 >> 16) & 0xff)) * t));
  const g = Math.round(((c1 >> 8) & 0xff) + ((((c2 >> 8) & 0xff) - ((c1 >> 8) & 0xff)) * t));
  const b = Math.round((c1 & 0xff) + (((c2 & 0xff) - (c1 & 0xff)) * t));
  return (r << 16) | (g << 8) | b;
}

export class ParallaxWorld {
  readonly id = 'modern-parallax-world';
  readonly backContainer = new PIXI.Container();
  readonly foreContainer = new PIXI.Container();

  private readonly env: EnvironmentDefinition;
  private readonly textures: EnvironmentTextures;
  private readonly quality: QualitySettings;
  private readonly getGroundYAt: (screenX: number) => number;
  private area: SafePlayArea;
  private skyGfx = new PIXI.Graphics();
  private starGfx = new PIXI.Graphics();
  private moonContainer = new PIXI.Container();
  private l1Tile!: PIXI.TilingSprite;
  private l2Tile!: PIXI.TilingSprite;
  private fogBandGfx = new PIXI.Graphics();
  private lampLayer = new PIXI.Container();
  private lamps: LampInstance[] = [];
  private foreItems: ForeItem[] = [];
  private l1Speed: number;
  private l2Speed: number;
  private l3Speed: number;
  private l6Speed: number;
  private elapsed = 0;
  private lampSpacing = 540;
  private destroyed = false;

  constructor(env: EnvironmentDefinition, textures: EnvironmentTextures, area: SafePlayArea, quality: QualitySettings, getGroundYAt: (screenX: number) => number) {
    this.env = env;
    this.textures = textures;
    this.area = area;
    this.quality = quality;
    this.getGroundYAt = getGroundYAt;
    this.l1Speed = layerSpec(env, 'L1')?.speed ?? 0.18;
    this.l2Speed = layerSpec(env, 'L2')?.speed ?? 0.45;
    this.l3Speed = layerSpec(env, 'L3')?.speed ?? 0.88;
    this.l6Speed = layerSpec(env, 'L6')?.speed ?? 1.25;

    this.backContainer.addChild(this.skyGfx, this.starGfx, this.moonContainer);
    this.l1Tile = new PIXI.TilingSprite({ texture: textures.l1Far, width: area.viewportWidth, height: textures.l1Far.height });
    this.l2Tile = new PIXI.TilingSprite({ texture: textures.l2Mid, width: area.viewportWidth, height: textures.l2Mid.height });
    this.backContainer.addChild(this.l1Tile, this.fogBandGfx, this.l2Tile, this.lampLayer);
    this.buildStarsAndMoon();
    this.buildLamps();
    this.buildForeground();
    this.layout(area);
  }

  get environmentId(): string {
    return this.env.id;
  }

  /** Current L1/L2 tile offsets — exposed for tests/diagnostics. */
  get tileOffsets(): { l1: number; l2: number } {
    return { l1: this.l1Tile.tilePosition.x, l2: this.l2Tile.tilePosition.x };
  }

  private buildStarsAndMoon(): void {
    const W = this.area.viewportWidth;
    const horizonY = this.area.groundBaselineY * 0.62;
    this.starGfx.clear();
    const count = this.quality.tier === 'PERFORMANCE' ? 24 : 52;
    for (let i = 0; i < count; i++) {
      const sx = (((i * 2654435761) % 1000) / 1000) * W;
      const sy = (((i * 1597334677) % 1000) / 1000) * horizonY;
      const r = 0.6 + (i % 3) * 0.45;
      const alpha = 0.25 + (i % 5) * 0.13;
      this.starGfx.circle(sx, sy, r).fill({ color: 0xfff8e7, alpha });
    }
    this.moonContainer.removeChildren();
    const accent = this.env.palette.focalLight.rimLight;
    const glow = new PIXI.Graphics();
    for (let r = 46; r >= 22; r -= 8) glow.circle(0, 0, r).fill({ color: accent, alpha: ((50 - r) / 50) * 0.09 });
    glow.circle(0, 0, 18).fill({ color: 0xfff1c9, alpha: 0.96 });
    const cutout = new PIXI.Graphics();
    cutout.circle(10, -4, 15).fill({ color: this.env.palette.environment.skyTop });
    this.moonContainer.addChild(glow, cutout);
  }

  private buildLamps(): void {
    this.lampLayer.removeChildren();
    this.lamps = [];
    const W = this.area.viewportWidth;
    const spacing = Math.max(420, Math.round(540 * this.area.viewportScale));
    this.lampSpacing = spacing;
    const count = Math.ceil((W + spacing * 2) / spacing);
    for (let i = 0; i < count; i++) {
      const container = new PIXI.Container();
      const glow = new PIXI.Graphics();
      glow.blendMode = 'add';
      container.addChild(glow);
      if (this.textures.l3Lamp) {
        const sp = new PIXI.Sprite(this.textures.l3Lamp);
        sp.anchor.set(0.35, 0.962);
        container.addChild(sp);
      }
      const x = i * spacing;
      container.x = x;
      container.y = this.getGroundYAt(x);
      this.lampLayer.addChild(container);
      this.lamps.push({ container, glow, x });
    }
    this.redrawLampGlows(this.env.palette.focalLight.keyLight);
  }

  private redrawLampGlows(lampColor: number): void {
    const lampH = Math.round(320 * this.area.viewportScale);
    const lampW = Math.round(lampH * (160 / 420));
    const bulbX = lampW * 0.41;
    const bulbY = -lampH * 0.855;
    const coneAlpha = this.quality.glowQuality === 'high' ? 0.14 : this.quality.glowQuality === 'medium' ? 0.1 : 0.07;
    for (const item of this.lamps) {
      if (item.container.children.length > 1) {
        const sp = item.container.children[1] as PIXI.Sprite;
        sp.width = lampW;
        sp.height = lampH;
      }
      const g = item.glow;
      g.clear();
      g.circle(bulbX, bulbY, 34 * this.area.viewportScale).fill({ color: lampColor, alpha: coneAlpha * 0.7 });
      g.circle(bulbX, bulbY, 18 * this.area.viewportScale).fill({ color: 0xfff5d6, alpha: coneAlpha * 1.4 });
      g.poly([bulbX - 10 * this.area.viewportScale, bulbY + 4, bulbX + 10 * this.area.viewportScale, bulbY + 4, bulbX + 135 * this.area.viewportScale, 26, bulbX - 115 * this.area.viewportScale, 26]).fill({ color: lampColor, alpha: coneAlpha });
      g.ellipse(bulbX, 18, 110 * this.area.viewportScale, 18 * this.area.viewportScale).fill({ color: lampColor, alpha: coneAlpha * 0.95 });
    }
  }

  private buildForeground(): void {
    this.foreContainer.removeChildren();
    this.foreItems = [];
    this.foreContainer.visible = this.quality.enableForegroundOcclusion;
    if (!this.quality.enableForegroundOcclusion) return;
    const W = this.area.viewportWidth;
    const accent = this.env.palette.focalLight.rimLight;
    const count = this.quality.tier === 'ULTRA' ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const gfx = new PIXI.Graphics();
      const r = 16 + (i % 3) * 10;
      gfx.circle(0, 0, r).fill({ color: accent, alpha: 0.08 });
      gfx.circle(0, 0, r * 0.5).fill({ color: 0xffe4a0, alpha: 0.06 });
      gfx.blendMode = 'add';
      const x = (i / count) * (W + 400);
      const baseYRatio = 0.84 + (i % 3) * 0.04;
      gfx.x = x;
      gfx.y = this.area.viewportHeight * baseYRatio;
      this.foreContainer.addChild(gfx);
      this.foreItems.push({ gfx, x, baseYRatio });
    }
  }

  private layout(area: SafePlayArea): void {
    this.area = area;
    const W = area.viewportWidth;
    const H = area.viewportHeight;
    const gY = area.groundBaselineY;
    this.skyGfx.clear();
    const topC = this.env.palette.environment.skyTop;
    const horC = this.env.palette.environment.skyHorizon;
    const bands = 12;
    const skyH = gY + 60;
    const bandH = Math.ceil(skyH / bands) + 1;
    for (let i = 0; i < bands; i++) {
      const col = lerpRgb(topC, horC, i / (bands - 1));
      this.skyGfx.rect(0, i * (skyH / bands), W, bandH).fill({ color: col });
    }
    this.moonContainer.x = W * 0.7;
    this.moonContainer.y = Math.max(area.topHudSafeY + 42, H * 0.19);
    const l1Scale = (H * 0.56) / this.textures.l1Far.height;
    this.l1Tile.width = W;
    this.l1Tile.height = this.textures.l1Far.height * l1Scale;
    this.l1Tile.tileScale.set(l1Scale, l1Scale);
    this.l1Tile.x = 0;
    this.l1Tile.y = gY - this.l1Tile.height + 64;
    this.fogBandGfx.clear();
    this.fogBandGfx.rect(0, gY - H * 0.34, W, H * 0.24).fill({ color: this.env.fogColor, alpha: this.env.fogAlpha * 0.6 });
    const l2Scale = (H * 0.52) / this.textures.l2Mid.height;
    this.l2Tile.width = W;
    this.l2Tile.height = this.textures.l2Mid.height * l2Scale;
    this.l2Tile.tileScale.set(l2Scale, l2Scale);
    this.l2Tile.x = 0;
    this.l2Tile.y = gY - this.l2Tile.height * 0.865;
    this.redrawLampGlows(this.env.palette.focalLight.keyLight);
    for (const item of this.lamps) item.container.y = this.getGroundYAt(item.x) + 6;
    for (const f of this.foreItems) f.gfx.y = H * f.baseYRatio;
  }

  /** Reset scroll offsets (used on environment switch). */
  resetOffsets(): void {
    this.l1Tile.tilePosition.x = 0;
    this.l2Tile.tilePosition.x = 0;
    this.elapsed = 0;
  }

  update(dt: number, roadDeltaPx: number): void {
    if (this.destroyed) return;
    this.elapsed += dt;
    const W = this.area.viewportWidth;
    this.starGfx.alpha = 0.78 + Math.sin(this.elapsed * 1.4) * 0.14;
    this.l1Tile.tilePosition.x -= roadDeltaPx * this.l1Speed;
    this.l2Tile.tilePosition.x -= roadDeltaPx * this.l2Speed;
    const totalSpan = this.lamps.length * this.lampSpacing;
    for (const item of this.lamps) {
      item.x -= roadDeltaPx * this.l3Speed;
      if (item.x < -this.lampSpacing * 0.6) item.x += totalSpan;
      item.container.x = item.x;
      item.container.y = this.getGroundYAt(item.x) + 6;
    }
    if (this.foreContainer.visible) {
      for (const f of this.foreItems) {
        f.x -= roadDeltaPx * this.l6Speed;
        if (f.x < -80) f.x += W + 260;
        f.gfx.x = f.x;
      }
    }
  }

  resize(area: SafePlayArea): void {
    this.layout(area);
    this.buildStarsAndMoon();
  }

  destroy(): void {
    this.destroyed = true;
    this.backContainer.destroy({ children: true });
    this.foreContainer.destroy({ children: true });
    this.lamps = [];
    this.foreItems = [];
  }
}
