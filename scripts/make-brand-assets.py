#!/usr/bin/env python3
"""Regenerate the checkdocket brand PNG assets from the geometry in docs/brand.md.

Dev-only tool (not part of the shipped CLI). Requires Pillow. The SVG files in
assets/ are the editable design sources; this script renders the PNGs that
GitHub needs for the social preview and for contexts that cannot use SVG.

Usage:  python3 scripts/make-brand-assets.py   (run from the repository root)
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"

SLATE = (15, 23, 42)        # #0F172A
SLATE_CARD = (248, 250, 252)  # #F8FAFC
LINE = (203, 213, 225)      # #CBD5E1
EMERALD = (16, 185, 129)    # #10B981
MUTED = (148, 163, 184)     # #94A3B8
WHITE = (255, 255, 255)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


def draw_mark(draw: ImageDraw.ImageDraw, x: int, y: int, s: float) -> None:
    """The mark at (x, y) with scale s, where s=1 means the 512px design size."""

    def r(v: float) -> int:
        return int(round(v * s))

    def box(x1, y1, x2, y2):
        return [r(x + x1), r(y + y1), r(x + x2), r(y + y2)]

    # rounded dark tile
    draw.rounded_rectangle(box(32, 32, 480, 480), radius=r(96), fill=SLATE)
    # receipt card
    draw.rounded_rectangle(box(136, 112, 376, 400), radius=r(16), fill=SLATE_CARD)
    # receipt lines
    for ly in (176, 224, 272):
        draw.rounded_rectangle(box(176, ly, 336, ly + 16), radius=r(8), fill=LINE)
    # emerald check (thick polyline with round joints)
    pts = [(224, 336), (272, 384), (384, 272)]
    draw.line([(r(x + px), r(y + py)) for px, py in pts], fill=EMERALD, width=r(40), joint="curve")
    rad = r(20)
    for px, py in pts:
        cx, cy = r(x + px), r(y + py)
        draw.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=EMERALD)


def make_logo() -> None:
    img = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    draw_mark(d, 0, 0, 1.0)
    img.save(ASSETS / "logo.png")


def make_social_preview() -> None:
    W, H = 1280, 640
    img = Image.new("RGBA", (W, H), SLATE)
    d = ImageDraw.Draw(img)
    # subtle accent rule
    d.rectangle([0, H - 12, W, H], fill=EMERALD)
    draw_mark(d, 120, 160, 0.62)  # 512 * 0.62 ≈ 318 px mark
    d.text((480, 205), "checkdocket", font=font(FONT_BOLD, 96), fill=WHITE)
    # Tagline is wrapped on purpose: one line at 34 px is ~1030 px wide and
    # clips at the right edge of the 1280 px canvas.
    d.text((484, 330), "Turn a software change into a", font=font(FONT_REG, 34), fill=MUTED)
    d.text((484, 374), "reviewable verification receipt", font=font(FONT_REG, 34), fill=MUTED)
    d.text(
        (484, 436),
        "Early alpha · no sandbox · receipts, not promises",
        font=font(FONT_REG, 26),
        fill=MUTED,
    )
    img.convert("RGB").save(ASSETS / "social-preview.png")


def main() -> None:
    ASSETS.mkdir(exist_ok=True)
    make_logo()
    make_social_preview()
    print("wrote assets/logo.png (512x512) and assets/social-preview.png (1280x640)")


if __name__ == "__main__":
    main()
