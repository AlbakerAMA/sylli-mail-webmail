#!/usr/bin/env python3
"""Regenerate the PWA install pictures in ../ (only needed to change them).

Browsers show these in the "Install Sylli Mail" dialog. Bulwark's own are
pictures of a demo mailbox with a made-up person in it, so we ship plain
branded ones instead: the Sylli Mail logo on our colours above an empty,
text-free outline of a mail window. No mailbox, no names, no sign-in needed
to make them.

The PNGs in branding/ are committed; the build only copies them.

Needs: fonttools, brotli and Pillow (pip install fonttools brotli pillow), and
Lexend (SIL Open Font License 1.1), which Bulwark ships as
app/fonts/lexend-latin-wght-normal.woff2.

    python make-screenshots.py <path to lexend-latin-wght-normal.woff2>
"""
import io
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageFont

BRAND = "#2453C7"
INK = "#172033"
WHITE = "#FFFFFF"
PAGE = "#EEF2FB"      # background
LINE = "#D5DDEE"      # outline of the mail window
BAR = "#E3E9F5"       # placeholder rows
BAR_DARK = "#C9D4EA"
WEIGHT = 600
SS = 2                # draw at 2x, then scale down for smooth edges

OUT = Path(__file__).resolve().parent.parent


def lexend(path, size):
    font = TTFont(path)
    if "fvar" in font:
        font = instantiateVariableFont(font, {"wght": WEIGHT})
    font.flavor = None
    buf = io.BytesIO()
    font.save(buf)
    buf.seek(0)
    return ImageFont.truetype(buf, size)


def draw_logo(img, draw, font_path, cx, top, scale):
    """Icon (blue rounded square, white S) and "Sylli Mail", centred on cx."""
    icon = int(72 * scale)
    text_size = int(64 * scale)
    gap = int(20 * scale)
    word = lexend(font_path, text_size)
    w_sylli = draw.textlength("Sylli ", font=word)
    w_mail = draw.textlength("Mail", font=word)
    total = icon + gap + w_sylli + w_mail
    x = cx - total / 2
    draw.rounded_rectangle([x, top, x + icon, top + icon], radius=icon * 0.22, fill=BRAND)
    s_font = lexend(font_path, int(icon * 0.86))
    draw.text((x + icon / 2, top + icon / 2), "S", font=s_font, fill=WHITE, anchor="mm")
    ty = top + icon / 2
    tx = x + icon + gap
    draw.text((tx, ty), "Sylli ", font=word, fill=INK, anchor="lm")
    draw.text((tx + w_sylli, ty), "Mail", font=word, fill=BRAND, anchor="lm")
    return top + icon


def draw_window(draw, box, scale, wide):
    """An empty mail window: side bar (wide only), list rows, no text."""
    x0, y0, x1, y1 = box
    r = 18 * scale
    draw.rounded_rectangle(box, radius=r, fill=WHITE, outline=LINE, width=max(2, int(2 * scale)))
    pad = 24 * scale
    top_bar = 56 * scale
    draw.line([x0, y0 + top_bar, x1, y0 + top_bar], fill=LINE, width=max(2, int(2 * scale)))
    # A blue "write" button and a search field in the top bar.
    bh = 28 * scale
    by = y0 + (top_bar - bh) / 2
    draw.rounded_rectangle([x0 + pad, by, x0 + pad + 96 * scale, by + bh], radius=bh / 2, fill=BRAND)
    sx = x0 + pad + 120 * scale
    draw.rounded_rectangle([sx, by, min(x1 - pad, sx + 420 * scale), by + bh], radius=bh / 2, fill=BAR)
    list_x = x0
    if wide:
        side = 220 * scale
        draw.line([x0 + side, y0 + top_bar, x0 + side, y1], fill=LINE, width=max(2, int(2 * scale)))
        for i in range(5):
            yy = y0 + top_bar + pad + i * 40 * scale
            fill = BAR_DARK if i == 0 else BAR
            draw.rounded_rectangle([x0 + pad, yy, x0 + side - pad, yy + 18 * scale], radius=9 * scale, fill=fill)
        list_x = x0 + side
    row = 64 * scale
    y = y0 + top_bar + 12 * scale
    i = 0
    while y + row <= y1 - 12 * scale:
        dot = 36 * scale
        cy = y + row / 2
        draw.ellipse([list_x + pad, cy - dot / 2, list_x + pad + dot, cy + dot / 2], fill=BAR_DARK)
        tx = list_x + pad + dot + 16 * scale
        width = x1 - pad - tx
        draw.rounded_rectangle([tx, cy - 14 * scale, tx + width * (0.42 if i % 2 else 0.55), cy - 2 * scale],
                               radius=6 * scale, fill=BAR_DARK)
        draw.rounded_rectangle([tx, cy + 6 * scale, tx + width * (0.88 if i % 3 else 0.74), cy + 16 * scale],
                               radius=5 * scale, fill=BAR)
        draw.line([list_x + pad, y + row, x1 - pad, y + row], fill=BAR, width=max(1, int(scale)))
        y += row
        i += 1


def picture(font_path, width, height, wide):
    W, H = width * SS, height * SS
    img = Image.new("RGB", (W, H), PAGE)
    draw = ImageDraw.Draw(img)
    scale = SS * (1.0 if wide else 0.9)
    logo_top = 64 * SS
    logo_bottom = draw_logo(img, draw, font_path, W / 2, logo_top, scale)
    margin = (120 if wide else 36) * SS
    box = [margin, logo_bottom + 56 * SS, W - margin, H + 40 * SS]  # runs off the bottom edge
    draw_window(draw, box, SS, wide)
    return img.resize((width, height), Image.LANCZOS)


def main():
    font_path = sys.argv[1]
    files = {
        "sylli-mail-screenshot-1280x720.png": picture(font_path, 1280, 720, wide=True),
        "sylli-mail-screenshot-540x720.png": picture(font_path, 540, 720, wide=False),
    }
    for name, img in files.items():
        img.save(OUT / name, "PNG", optimize=True)
        print(f"wrote {OUT / name} ({(OUT / name).stat().st_size} bytes)")


if __name__ == "__main__":
    main()
