#!/usr/bin/env python3
"""Build marathon-crowd atlas from loop video (2026-12-23).

Source: marathon-loop-sync-take2-final.mp4 1280x720 24fps 6s.
Cycle: period 20 frames (0.833s, ~144 steps/min), start frame 40,
loop seam diff 4.53 = 41% of mean adjacent-frame diff 10.95
(relative seam standard for high-dynamic characters, user-approved
2026-12-23; slow characters keep absolute <=3.0).
Extract frames 40..58 step 2 -> 10 frames at 12 fps.
Crop x16..1248, y128..608 -> cell 1232x480; feet baseline y=468
in cell (video y596), baselineRatio 0.975. Content (balloon top
y144 to feet y596) 452px, contentHeightRatio 452/480=0.942.
Person height (head to foot, running pose) ~350px video scale.

Matting v1.1 (area+position classification, as Baishatun):
  - border component -> background
  - area >= 340 -> background pocket (between legs/arms)
  - small enclosed near-white -> protected (bibs, shoe whites,
    balloon highlight)
  - ground shadow: wide low-saturation gray near baseline removed
Edge: soft alpha + white unmultiply despill + alpha-bleed.
Residual: strong near-white opaque px excluding protected components.
"""
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path.home() / "workspace/cycling-chase-game-v3"
VIDEO = (Path.home() / "workspace/video-projects"
         / "e3c2717d-4491-50fc-9be1-6664ff733abc"
         / "marathon-loop-sync-take2-final.mp4")
ASSETS = ROOT / "public/assets/marathon-crowd"
SHEET_DIR = ROOT / "public/assets/characters/modern/marathon-crowd"
CELL_W, CELL_H, COLS, FRAMES = 1232, 480, 4, 10
CROP_X, CROP_Y = 16, 128
SRC_FRAMES = list(range(40, 60, 2))  # 40..58 step 2


def extract_frames(tmp: Path):
    sel = "+".join(rf"eq(n\,{n})" for n in SRC_FRAMES)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(VIDEO),
         "-vf", f"select='{sel}',crop={CELL_W}:{CELL_H}:{CROP_X}:{CROP_Y}",
         "-fps_mode", "vfr", str(tmp / "frame-%02d.png")],
        check=True)
    return [tmp / f"frame-{i + 1:02d}.png" for i in range(FRAMES)]


def classify(rgb):
    a = rgb.astype(int)
    mn, sat = a.min(2), a.max(2) - a.min(2)
    cand = (mn > 200) & (sat < 42)
    lab, _ = ndi.label(cand, structure=np.ones((3, 3)))
    removed = np.zeros(cand.shape, bool)
    protected = np.zeros(cand.shape, bool)
    n_pocket = 0
    for j, sl in enumerate(ndi.find_objects(lab), 1):
        area = int((lab[sl] == j).sum())
        x0, y0 = sl[1].start, sl[0].start
        border = (x0 == 0 or y0 == 0 or sl[1].stop == CELL_W
                  or sl[0].stop == CELL_H)
        if border or area >= 340:
            removed[lab == j] = True
            if not border:
                n_pocket += 1
        else:
            protected[lab == j] = True
    yy = np.arange(CELL_H)[:, None]
    shadow_cand = (yy >= 455) & (sat < 22) & (mn > 130) & (mn < 240)
    slab, _ = ndi.label(shadow_cand, structure=np.ones((3, 3)))
    shadow_px = 0
    for j, sl in enumerate(ndi.find_objects(slab), 1):
        area = int((slab[sl] == j).sum())
        w = sl[1].stop - sl[1].start
        if w >= 35 or area >= 100:
            removed[slab == j] = True
            shadow_px += area
    hard = (yy >= 472) & (sat < 25) & (mn > 145)
    shadow_px += int((hard & ~removed).sum())
    removed |= hard
    removed &= ~protected
    return removed, protected, {"pockets_removed": n_pocket,
                                 "shadow_px": shadow_px}


def matte(rgb):
    removed, protected, stats = classify(rgb)
    a = rgb.astype(float)
    mn, sat = a.min(2), a.max(2) - a.min(2)
    soft = ndi.gaussian_filter(removed.astype(float), 0.7)
    alpha = 1.0 - np.clip(soft * 1.6 - 0.3, 0, 1)
    dist = ndi.distance_transform_edt(~removed)
    fringe = (dist <= 2.0) & ~removed & ~ndi.binary_dilation(protected)
    white = np.clip((mn - 150) / 105, 0, 1) * np.clip(1 - sat / 60, 0, 1)
    alpha = np.where(fringe, np.minimum(alpha, 1 - 0.9 * white), alpha)
    alpha[removed] = 0
    out = a.copy()
    semi = (alpha > 0.03) & (alpha < 0.97)
    if semi.any():
        al = alpha[semi][:, None]
        out[semi] = np.clip((a[semi] - (1 - al) * 255) / al, 0, 255)
    fg = alpha > 0.03
    _, inds = ndi.distance_transform_edt(~fg, return_indices=True)
    out[~fg] = out[tuple(inds[:, ~fg])]
    rgba = np.dstack([np.clip(out, 0, 255),
                      np.clip(alpha * 255, 0, 255)]).astype(np.uint8)
    return rgba, protected, stats


def residual_stats(rgba, protected):
    a = rgba.astype(int)
    rgb, al = a[..., :3], a[..., 3]
    strong = (al > 128) & (rgb.min(2) > 230) & ((rgb.max(2) - rgb.min(2)) < 25)
    legit = ndi.binary_dilation(protected, iterations=2)
    return int(strong.sum()), int((strong & ~legit).sum())


def main():
    tmp = Path("/tmp/marathon-build/src")
    tmp.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    SHEET_DIR.mkdir(parents=True, exist_ok=True)
    paths = extract_frames(tmp)
    rows = (FRAMES + COLS - 1) // COLS
    atlas = Image.new("RGBA", (CELL_W * COLS, CELL_H * rows), (0, 0, 0, 0))
    frames = []
    residuals = []
    for i, p in enumerate(paths):
        rgb = np.array(Image.open(p).convert("RGB"))
        rgba, protected, stats = matte(rgb)
        strong, residual = residual_stats(rgba, protected)
        residuals.append(residual)
        print(f"frame {i:02d}: pockets={stats['pockets_removed']} "
              f"shadow_px={stats['shadow_px']} strong_white={strong} "
              f"residual_est={residual}")
        img = Image.fromarray(rgba)
        frames.append(img)
        atlas.paste(img, ((i % COLS) * CELL_W, (i // COLS) * CELL_H))
    print(f"residual mean={np.mean(residuals):.1f} max={max(residuals)}")
    atlas.save(ASSETS / "marathon-crowd.png", optimize=True)
    meta = {"frames": {
        f"run_{i:02d}": {"frame": {"x": (i % COLS) * CELL_W,
                                   "y": (i // COLS) * CELL_H,
                                   "w": CELL_W, "h": CELL_H},
                         "rotated": False, "trimmed": False,
                         "spriteSourceSize": {"x": 0, "y": 0,
                                              "w": CELL_W, "h": CELL_H},
                         "sourceSize": {"w": CELL_W, "h": CELL_H},
                         "pivot": {"x": 0.5, "y": 0.975}}
        for i in range(FRAMES)},
        "meta": {"image": "marathon-crowd.png",
                 "size": {"w": CELL_W * COLS, "h": CELL_H * rows},
                 "scale": "1"}}
    (ASSETS / "marathon-crowd.json").write_text(json.dumps(meta, indent=1))
    # game sheet at 0.75 scale (cell 924x360), run + attack identical
    sheet = atlas.resize((int(CELL_W * COLS * 0.75),
                          int(CELL_H * rows * 0.75)), Image.LANCZOS)
    sheet.save(SHEET_DIR / "run-sheet.png", optimize=True)
    sheet.save(SHEET_DIR / "attack-sheet.png", optimize=True)
    # preview loop on dark background
    preview = []
    for f in frames:
        bg = Image.new("RGBA", f.size, (38, 44, 54, 255))
        bg.alpha_composite(f)
        preview.append(bg.convert("RGB"))
    preview[0].save(ASSETS / "preview-loop.gif", save_all=True,
                    append_images=preview[1:], duration=83, loop=0)
    # three-background checks (frame 0 + frame 5)
    for name, color in [("magenta", (255, 0, 255, 255)),
                        ("dark", (38, 44, 54, 255))]:
        canvas = Image.new("RGBA", (CELL_W, CELL_H * 2), color)
        canvas.alpha_composite(frames[0], (0, 0))
        canvas.alpha_composite(frames[5], (0, CELL_H))
        canvas.convert("RGB").save(ASSETS / f"check-{name}.png")
    checker = Image.new("RGBA", (CELL_W, CELL_H * 2), (255, 255, 255, 255))
    px = np.array(checker)
    yy, xx = np.mgrid[0:CELL_H * 2, 0:CELL_W]
    px[((xx // 24) + (yy // 24)) % 2 == 0] = (190, 190, 190, 255)
    checker = Image.fromarray(px)
    checker.alpha_composite(frames[0], (0, 0))
    checker.alpha_composite(frames[5], (0, CELL_H))
    checker.convert("RGB").save(ASSETS / "check-checker.png")
    print("atlas + sheets + checks written")


if __name__ == "__main__":
    main()
