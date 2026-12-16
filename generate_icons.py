#!/usr/bin/env python3
"""Generate PWA icons (PNG) with Pillow.

The repository keeps only text files, so the GitHub Pages workflow runs
this script before deploying to produce icons/*.png.
"""
import os

from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icons")


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw_icon(size, maskable=False):
    scale = 4
    s = size * scale
    img = Image.new("RGB", (s, s))
    px = img.load()
    top, bottom = (13, 92, 86), (7, 46, 44)
    for y in range(s):
        color = lerp(top, bottom, y / max(s - 1, 1))
        for x in range(s):
            px[x, y] = color
    d = ImageDraw.Draw(img, "RGBA")
    pad = s * (0.20 if maskable else 0.13)
    # Wallet body
    d.rounded_rectangle(
        [pad, s * 0.30, s - pad, s * 0.74],
        radius=s * 0.07,
        fill=(245, 248, 247, 255),
    )
    # Wallet flap stripe
    d.rounded_rectangle(
        [pad, s * 0.30, s - pad, s * 0.42],
        radius=s * 0.07,
        fill=(20, 160, 140, 255),
    )
    d.rectangle([pad, s * 0.38, s - pad, s * 0.42], fill=(20, 160, 140, 255))
    # Rising chart line
    pts = [
        (s * 0.30, s * 0.64),
        (s * 0.44, s * 0.55),
        (s * 0.56, s * 0.60),
        (s * 0.72, s * 0.48),
    ]
    d.line(pts, fill=(11, 59, 57, 255), width=int(s * 0.035), joint="curve")
    for x, y in pts:
        r = s * 0.028
        d.ellipse([x - r, y - r, x + r, y + r], fill=(245, 176, 65, 255))
    # Coin with Z
    cx, cy, r = s * 0.74, s * 0.30, s * 0.13
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(245, 176, 65, 255))
    d.ellipse(
        [cx - r * 0.82, cy - r * 0.82, cx + r * 0.82, cy + r * 0.82],
        outline=(180, 120, 20, 255),
        width=int(s * 0.012),
    )
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", int(r * 1.1))
    except OSError:
        font = ImageFont.load_default()
    d.text((cx, cy), "Z", font=font, fill=(120, 75, 10, 255), anchor="mm")
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    draw_icon(192).save(os.path.join(OUT, "icon-192.png"))
    draw_icon(512).save(os.path.join(OUT, "icon-512.png"))
    draw_icon(512, maskable=True).save(os.path.join(OUT, "icon-maskable-512.png"))
    draw_icon(180).save(os.path.join(OUT, "apple-touch-icon.png"))
    print("icons generated in", OUT)


if __name__ == "__main__":
    main()
