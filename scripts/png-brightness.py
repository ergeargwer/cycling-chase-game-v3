#!/usr/bin/env python3
"""Brightness + frame-diff analysis for probe screenshots (PIL)."""
import sys, json
from PIL import Image
import os

def stats(path):
    im = Image.open(path).convert('RGB')
    px = list(im.getdata())
    n = len(px)
    mean = sum(r + g + b for r, g, b in px) / n  # 0..765 scale
    return mean

def diff(a, b):
    ia = Image.open(a).convert('RGB')
    ib = Image.open(b).convert('RGB')
    if ia.size != ib.size:
        return None
    pa, pb = list(ia.getdata()), list(ib.getdata())
    return sum(abs(x[0]-y[0]) + abs(x[1]-y[1]) + abs(x[2]-y[2]) for x, y in zip(pa, pb)) / len(pa)

if __name__ == '__main__':
    for p in sys.argv[1:]:
        print(f'{os.path.basename(p)}: brightness={stats(p):.1f}')
    # frame-diff pairs: <name>.png vs <name>-2.png
    for p in sys.argv[1:]:
        if p.endswith('-2.png'):
            base = p[:-6] + '.png'
            if os.path.exists(base):
                print(f'diff {os.path.basename(base)} vs -2: {diff(base, p):.2f} (0 = frozen/dead render)')
