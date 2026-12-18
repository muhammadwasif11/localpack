#!/usr/bin/env python3
"""Generate crisp Microsoft Store and Tauri v2 icon assets for LocalPack."""

import os
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(BASE_DIR, "src-tauri", "icons")
ASSETS_DIR = os.path.join(BASE_DIR, "src-tauri", "windows", "Assets")
FONT_BOLD = "/usr/share/fonts/google-carlito-fonts/Carlito-Bold.ttf"


def render_square_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = max(1, round(size * 0.06))
    radius = max(4, round(size * 0.22))
    # Deep cobalt background tile
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=(18, 52, 99, 255),
    )

    # Stylized document card inside
    d_left = round(size * 0.24)
    d_right = round(size * 0.76)
    d_top = round(size * 0.18)
    d_bot = round(size * 0.82)
    fold = round(size * 0.14)
    poly = [
        (d_left, d_top),
        (d_right - fold, d_top),
        (d_right, d_top + fold),
        (d_right, d_bot),
        (d_left, d_bot),
    ]
    draw.polygon(poly, fill=(248, 251, 255, 255))
    draw.polygon(
        [(d_right - fold, d_top), (d_right, d_top + fold), (d_right - fold, d_top + fold)],
        fill=(186, 208, 235, 255),
    )

    # Emerald privacy lock/badge accent bar
    bar_x0 = round(size * 0.32)
    bar_x1 = round(size * 0.68)
    bar_y0 = round(size * 0.44)
    bar_y1 = round(size * 0.52)
    draw.rounded_rectangle([bar_x0, bar_y0, bar_x1, bar_y1], radius=max(2, size // 40), fill=(16, 155, 110, 255))

    bar2_y0 = round(size * 0.58)
    bar2_y1 = round(size * 0.64)
    draw.rounded_rectangle([bar_x0, bar2_y0, round(size * 0.58), bar2_y1], radius=max(2, size // 40), fill=(120, 145, 175, 255))

    bar3_y0 = round(size * 0.69)
    bar3_y1 = round(size * 0.74)
    draw.rounded_rectangle([bar_x0, bar3_y0, round(size * 0.64), bar3_y1], radius=max(2, size // 40), fill=(120, 145, 175, 255))
    return img


def render_wide_tile() -> Image.Image:
    w, h = 310, 150
    img = Image.new("RGBA", (w, h), (18, 52, 99, 255))
    icon = render_square_icon(110)
    img.paste(icon, (20, 20), icon)
    draw = ImageDraw.Draw(img)
    f_title = ImageFont.truetype(FONT_BOLD, 32)
    f_sub = ImageFont.truetype(FONT_BOLD, 16)
    draw.text((142, 46), "LocalPack", font=f_title, fill=(255, 255, 255, 255))
    draw.text((144, 88), "Offline Image & PDF", font=f_sub, fill=(140, 225, 195, 255))
    return img


def main() -> None:
    os.makedirs(ICONS_DIR, exist_ok=True)
    os.makedirs(ASSETS_DIR, exist_ok=True)

    master = render_square_icon(512)
    master.save(os.path.join(ICONS_DIR, "icon.png"), "PNG")
    master.save(
        os.path.join(ICONS_DIR, "icon.ico"),
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    for fname, sz in [
        ("StoreLogo.png", 50),
        ("Square44x44Logo.png", 44),
        ("Square150x150Logo.png", 150),
        ("Square310x310Logo.png", 310),
    ]:
        render_square_icon(sz).save(os.path.join(ASSETS_DIR, fname), "PNG")

    render_wide_tile().save(os.path.join(ASSETS_DIR, "Wide310x150Logo.png"), "PNG")
    print("Generated all 7 LocalPack icon/tile assets.")


if __name__ == "__main__":
    main()
