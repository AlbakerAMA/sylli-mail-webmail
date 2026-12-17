#!/usr/bin/env python3
"""Regenerate the Sylli Mail logo SVGs in ../ (only needed to change the logo).

The SVGs in branding/ are committed; the build only copies them. This script
turns the text into outlines so the logo looks the same everywhere, including
server-side renders (link previews, home-screen icons) where no font is
installed.

Needs: fonttools and brotli (pip install fonttools brotli), and Lexend
(SIL Open Font License 1.1), which Bulwark ships as
app/fonts/lexend-latin-wght-normal.woff2.

    python make-logo.py <path to lexend-latin-wght-normal.woff2>
"""
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

BRAND = "#2453C7"      # icon background, "Mail" on light backgrounds
BRAND_LIGHT = "#8EAEFF"  # "Mail" on dark backgrounds
INK = "#172033"        # "Sylli" on light backgrounds
WHITE = "#FFFFFF"
WEIGHT = 600

OUT = Path(__file__).resolve().parent.parent


def load_font(path):
    font = TTFont(path)
    if "fvar" in font:
        font = instantiateVariableFont(font, {"wght": WEIGHT})
    return font


def text_path(font, text, x0, baseline, size):
    """SVG path data for `text` at font `size` px, starting at x0 on baseline."""
    upm = font["head"].unitsPerEm
    scale = size / upm
    cmap = font.getBestCmap()
    gs = font.getGlyphSet()
    hmtx = font["hmtx"]
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
    x = 0
    for ch in text:
        name = cmap[ord(ch)]
        # y flipped: font units go up, SVG goes down.
        tp = TransformPen(pen, (scale, 0, 0, -scale, x0 + x * scale, baseline))
        gs[name].draw(tp)
        x += hmtx[name][0]
    return pen.getCommands(), x * scale


def text_bounds(font, text):
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    bp = BoundsPen(gs)
    x = 0
    for ch in text:
        name = cmap[ord(ch)]
        tp = TransformPen(bp, (1, 0, 0, 1, x, 0))
        gs[name].draw(tp)
        x += hmtx[name][0]
    return bp.bounds  # xMin, yMin, xMax, yMax in font units


def icon_group(font, x, y, size):
    """Rounded square in brand blue with a white "S"."""
    r = size * 0.22
    upm = font["head"].unitsPerEm
    xmin, ymin, xmax, ymax = text_bounds(font, "S")
    glyph_h = (ymax - ymin)
    fs = size * 0.62 / (glyph_h / upm)  # S fills 62 % of the square's height
    sc = fs / upm
    gw = (xmax - xmin) * sc
    gx = x + (size - gw) / 2 - xmin * sc
    baseline = y + (size + glyph_h * sc) / 2 + ymin * sc
    d, _ = text_path(font, "S", gx, baseline, fs)
    return (f'<rect x="{x:.2f}" y="{y:.2f}" width="{size:.2f}" height="{size:.2f}" '
            f'rx="{r:.2f}" fill="{BRAND}"/>'
            f'<path d="{d}" fill="{WHITE}"/>')


def wordmark(font, sylli_fill, mail_fill, title):
    size = 64            # text size
    h = 96               # canvas height
    icon = 72
    pad = (h - icon) / 2
    upm = font["head"].unitsPerEm
    _, ymin, _, ymax = text_bounds(font, "Sylli Mail")
    cap = (ymax - ymin) * size / upm
    baseline = (h + cap) / 2 + ymin * size / upm
    x = pad + icon + 20
    d1, w1 = text_path(font, "Sylli ", x, baseline, size)
    d2, w2 = text_path(font, "Mail", x + w1, baseline, size)
    width = x + w1 + w2 + pad
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {h}" '
            f'width="{width:.0f}" height="{h}" role="img" aria-label="{title}">'
            f'<title>{title}</title>'
            f'{icon_group(font, pad, pad, icon)}'
            f'<path d="{d1}" fill="{sylli_fill}"/>'
            f'<path d="{d2}" fill="{mail_fill}"/>'
            f'</svg>\n')


def icon_svg(font, title):
    s = 512
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" '
            f'width="{s}" height="{s}" role="img" aria-label="{title}">'
            f'<title>{title}</title>'
            f'{icon_group(font, 0, 0, s)}'
            f'</svg>\n')


def main():
    font = load_font(sys.argv[1])
    files = {
        "sylli-mail-logo-light.svg": wordmark(font, INK, BRAND, "Sylli Mail"),
        "sylli-mail-logo-dark.svg": wordmark(font, WHITE, BRAND_LIGHT, "Sylli Mail"),
        "sylli-mail-icon.svg": icon_svg(font, "Sylli Mail"),
    }
    for name, svg in files.items():
        (OUT / name).write_text(svg, encoding="utf-8", newline="\n")
        print(f"wrote {OUT / name} ({len(svg)} bytes)")


if __name__ == "__main__":
    main()
