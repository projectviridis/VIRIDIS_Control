"""Vygeneruje ikonu aplikace (resources/icon.png 1024 px a resources/icon.ico) ve stylu projectviridis.dev.

python scripts/make-icon.py   (potřebuje Pillow)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 4096  # kreslí se 4× větší a zmenší (vyhlazení)
OUT = Path(__file__).resolve().parent.parent / "resources"

INK_DEEP = (4, 16, 28)
WATER = (14, 90, 99)
SIGNAL = (75, 255, 154)
INK = (230, 240, 236)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def main() -> None:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # podklad: zaoblený čtverec, svislý přechod hladina → hloubka
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp(WATER, INK_DEEP, min(1, (y / S) ** 0.8)) + (255,))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([S * 0.04, S * 0.04, S * 0.96, S * 0.96], radius=S * 0.2, fill=255)
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)
    cx, cy = S / 2, S * 0.52

    # sonarový kruh s ryskami kompasu
    r = S * 0.33
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([cx - r, cy - r, cx + r, cy + r], outline=SIGNAL + (150,), width=round(S * 0.05))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(S * 0.02)))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=SIGNAL + (255,), width=round(S * 0.022))
    import math

    for k in range(36):
        a = math.radians(k * 10)
        r0 = r * (0.86 if k % 9 == 0 else 0.92)
        d.line(
            [(cx + math.sin(a) * r0, cy - math.cos(a) * r0), (cx + math.sin(a) * r * 0.985, cy - math.cos(a) * r * 0.985)],
            fill=SIGNAL + (255 if k % 9 == 0 else 150,),
            width=round(S * (0.014 if k % 9 == 0 else 0.007)),
        )
    # značka kurzu nad kruhem
    t = S * 0.05
    d.polygon([(cx, cy - r - t * 0.35), (cx - t * 0.75, cy - r - t * 1.6), (cx + t * 0.75, cy - r - t * 1.6)], fill=SIGNAL + (255,))

    # monogram V
    w = S * 0.17
    top, bot = cy - S * 0.15, cy + S * 0.17
    d.line([(cx - w, top), (cx, bot), (cx + w, top)], fill=INK + (255,), width=round(S * 0.06), joint="curve")

    out = img.resize((1024, 1024), Image.LANCZOS)
    OUT.mkdir(parents=True, exist_ok=True)
    out.save(OUT / "icon.png")
    out.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("ikona:", OUT / "icon.png", OUT / "icon.ico")


if __name__ == "__main__":
    main()
