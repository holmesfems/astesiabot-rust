"""黒地に白い線の挿絵（src/*.png）を、金の線＋半透明の夜空色の体の webp にする。
使い方: python assets/home_figures/make_figures.py（numpy・scipy・Pillow が要る）
体の内側を塗るのは、後ろの星や目盛りが線の間に透けて絵が濁るのを防ぐため。"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ni

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "src/api/home/static/story/figures"
DIM, GOLD, IVORY = (np.array(c, float) for c in ((150, 122, 66), (227, 198, 123), (255, 244, 214)))
BODY = np.array((9, 13, 38), float)

# 名前: 白く塗りつぶされた面（白地に黒い線）を、反転して黒地に白い線へ直すか
FIGURES = {"fencer": 0, "bearer": 0, "crier": 0, "watchman": 0, "librarian": 1, "alchemist": 0,
           "pirate": 0, "orator": 0, "petter": 0, "mackerel": 0, "astrologer": 0, "scribe": 0}

for name, invert in FIGURES.items():
    lum = np.asarray(Image.open(HERE / "src" / f"{name}.png").convert("L").resize((1024, 1024), Image.LANCZOS), float) / 255
    line = np.clip((lum - 0.07) / 0.83, 0, 1) ** 0.8
    solid = ni.binary_closing(np.pad(line > 0.2, 20), iterations=7)
    body = ni.binary_erosion(ni.binary_fill_holes(solid), iterations=2)[20:-20, 20:-20]
    lab, n = ni.label(body)
    if n:
        size = ni.sum(body, lab, range(1, n + 1))
        body = np.isin(lab, 1 + np.flatnonzero(size > 400))
    if invert:
        area = ni.binary_opening(ni.binary_closing(lum > 0.6, iterations=2), iterations=5)
        edge = area & ~ni.binary_erosion(area, iterations=2)
        soft = ni.gaussian_filter(area.astype(float), 0.8)
        flipped = np.maximum(np.clip((0.8 - lum) / 0.7, 0, 1) ** 1.1 * 0.85, ni.gaussian_filter(edge.astype(float), 0.6))
        line = line * (1 - soft) + flipped * soft
    fill = ni.gaussian_filter(body.astype(float), 1.2) * 0.78
    l3 = line[..., None]
    tone = np.where(l3 < 0.6, DIM + (GOLD - DIM) * (l3 / 0.6), GOLD + (IVORY - GOLD) * ((l3 - 0.6) / 0.4))
    alpha = line + fill * (1 - line)
    rgb = (tone * l3 + BODY * (fill * (1 - line))[..., None]) / np.maximum(alpha, 1e-3)[..., None]
    out = np.dstack([rgb, alpha * 255]).clip(0, 255).astype(np.uint8)
    Image.fromarray(out).save(OUT / f"{name}.webp", quality=82, method=6)
    ys, xs = np.nonzero(line > 0.3)
    print(name, "bbox", xs.min(), ys.min(), xs.max(), ys.max(), "mean", round(float(line.mean()), 4),
          (OUT / f"{name}.webp").stat().st_size // 1024, "KB")
