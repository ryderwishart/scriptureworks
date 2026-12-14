#!/usr/bin/env python3
"""Generate deterministic 1x, 2x, and multi-resolution Retina TIFF DMG backgrounds for ScriptureWorks."""

from __future__ import annotations

import math
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "apps" / "desktop" / "src-tauri" / "dmg"

WIDTH_1X = 660
HEIGHT_1X = 400
SCALE = 2
WIDTH = WIDTH_1X * SCALE
HEIGHT = HEIGHT_1X * SCALE

APP_CENTER = (175, 198)
APPS_CENTER = (485, 198)
ARROW_CENTER = (330, 198)


def load_font(paths: list[tuple[str, int]], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path, index in paths:
        p = Path(path)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size, index=index)
            except OSError:
                continue
    return ImageFont.load_default()


def draw_vertical_gradient(img: Image.Image, top_rgb: tuple[int, int, int], bottom_rgb: tuple[int, int, int]) -> None:
    pixels = img.load()
    for y in range(img.height):
        t = y / max(1, img.height - 1)
        r = int(round(top_rgb[0] + (bottom_rgb[0] - top_rgb[0]) * t))
        g = int(round(top_rgb[1] + (bottom_rgb[1] - top_rgb[1]) * t))
        b = int(round(top_rgb[2] + (bottom_rgb[2] - top_rgb[2]) * t))
        for x in range(img.width):
            pixels[x, y] = (r, g, b, 255)


def draw_horizontal_gradient_rect(
    base: Image.Image,
    box: tuple[int, int, int, int],
    left_rgb: tuple[int, int, int],
    right_rgb: tuple[int, int, int],
) -> None:
    x0, y0, x1, y1 = box
    w = max(1, x1 - x0)
    overlay = Image.new("RGBA", (w, y1 - y0), (0, 0, 0, 0))
    px = overlay.load()
    for x in range(w):
        t = x / max(1, w - 1)
        r = int(round(left_rgb[0] + (right_rgb[0] - left_rgb[0]) * t))
        g = int(round(left_rgb[1] + (right_rgb[1] - left_rgb[1]) * t))
        b = int(round(left_rgb[2] + (right_rgb[2] - left_rgb[2]) * t))
        for y in range(y1 - y0):
            px[x, y] = (r, g, b, 255)
    base.alpha_composite(overlay, (x0, y0))


def draw_dashed_rounded_rect(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    radius: int,
    color: tuple[int, int, int, int],
    width: int,
    dash_len: int,
    gap_len: int,
) -> None:
    x0, y0, x1, y1 = box
    # Build polyline of the rounded rectangle perimeter at 1px step and stroke dashes along arc length.
    pts: list[tuple[float, float]] = []

    def arc(cx: float, cy: float, r: float, start_deg: float, end_deg: float, steps: int = 24) -> None:
        for i in range(steps + 1):
            ang = math.radians(start_deg + (end_deg - start_deg) * (i / steps))
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))

    # Top edge -> top-right -> right -> bottom-right -> bottom -> bottom-left -> left -> top-left
    pts.append((x0 + radius, y0))
    pts.append((x1 - radius, y0))
    arc(x1 - radius, y0 + radius, radius, -90, 0)
    pts.append((x1, y1 - radius))
    arc(x1 - radius, y1 - radius, radius, 0, 90)
    pts.append((x0 + radius, y1))
    arc(x0 + radius, y1 - radius, radius, 90, 180)
    pts.append((x0, y0 + radius))
    arc(x0 + radius, y0 + radius, radius, 180, 270)

    # Resample perimeter uniformly every 1.5px so dashes are even around curves.
    dense: list[tuple[float, float]] = []
    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        seg_len = math.hypot(bx - ax, by - ay)
        steps = max(1, int(math.ceil(seg_len / 1.5)))
        for s in range(steps):
            t = s / steps
            dense.append((ax + (bx - ax) * t, ay + (by - ay) * t))
    dense.append(pts[-1])

    period = dash_len + gap_len
    acc = 0.0
    for i in range(len(dense) - 1):
        ax, ay = dense[i]
        bx, by = dense[i + 1]
        seg = math.hypot(bx - ax, by - ay)
        if (acc % period) < dash_len:
            draw.line([(ax, ay), (bx, by)], fill=color, width=width)
        acc += seg


def draw_centered_text(
    draw: ImageDraw.ImageDraw,
    center_x: int,
    y: int,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    fill: tuple[int, int, int, int],
) -> None:
    bbox = draw.textbbox((0, 0), text, font=font)
    text_w = bbox[2] - bbox[0]
    draw.text((center_x - text_w / 2 - bbox[0], y - bbox[1]), text, font=font, fill=fill)


def build_background() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    canvas = Image.new("RGBA", (WIDTH, HEIGHT), (245, 248, 252, 255))
    draw_vertical_gradient(canvas, (245, 248, 252), (228, 236, 246))

    # Subtle radial sapphire glow in the upper center
    glow = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.ellipse(
        [WIDTH // 2 - 420, -240, WIDTH // 2 + 420, 340],
        fill=(73, 113, 179, 24),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=90))
    canvas.alpha_composite(glow)

    # Top sapphire accent bar (matches ScriptureWorks book icon #2B497D -> #4368A6)
    draw_horizontal_gradient_rect(canvas, (0, 0, WIDTH, 10), (43, 73, 125), (73, 113, 179))

    # Delicate inset frame
    frame_overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    frame_draw = ImageDraw.Draw(frame_overlay)
    frame_draw.rounded_rectangle(
        [24, 24, WIDTH - 24, HEIGHT - 24],
        radius=28,
        outline=(203, 215, 232, 190),
        width=2,
    )
    canvas.alpha_composite(frame_overlay)

    # Stage cards centered horizontally on APP_CENTER / APPS_CENTER and tall enough to enclose icon + label cleanly
    card_w = 172 * SCALE
    card_h = 192 * SCALE
    card_top = 114 * SCALE
    card_bottom = card_top + card_h

    left_x0 = APP_CENTER[0] * SCALE - card_w // 2
    left_x1 = APP_CENTER[0] * SCALE + card_w // 2
    right_x0 = APPS_CENTER[0] * SCALE - card_w // 2
    right_x1 = APPS_CENTER[0] * SCALE + card_w // 2

    # Soft shadow under left card
    shadow = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.rounded_rectangle(
        [left_x0, card_top + 6, left_x1, card_bottom + 6],
        radius=44,
        fill=(27, 50, 88, 22),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=14))
    canvas.alpha_composite(shadow)

    cards = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    cards_draw = ImageDraw.Draw(cards)

    # Left card: ScriptureWorks.app stage
    cards_draw.rounded_rectangle(
        [left_x0, card_top, left_x1, card_bottom],
        radius=44,
        fill=(255, 255, 255, 210),
        outline=(202, 214, 232, 235),
        width=3,
    )

    # Right card: Applications drop-zone stage
    cards_draw.rounded_rectangle(
        [right_x0, card_top, right_x1, card_bottom],
        radius=44,
        fill=(237, 243, 252, 190),
    )
    draw_dashed_rounded_rect(
        cards_draw,
        (right_x0, card_top, right_x1, card_bottom),
        radius=44,
        color=(111, 145, 196, 220),
        width=4,
        dash_len=18,
        gap_len=14,
    )
    canvas.alpha_composite(cards)

    # Install arrow centered at (330, 198) in 1x pts
    ax = ARROW_CENTER[0] * SCALE
    ay = ARROW_CENTER[1] * SCALE
    arrow_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    ad = ImageDraw.Draw(arrow_layer)

    # Soft pill backdrop behind arrow
    ad.rounded_rectangle(
        [ax - 118, ay - 52, ax + 118, ay + 52],
        radius=52,
        fill=(255, 255, 255, 175),
        outline=(198, 213, 235, 210),
        width=2,
    )

    # Crisp geometric arrow spanning x = -66..+66 around ax
    arrow_color = (47, 85, 145, 255)
    shaft_left = ax - 64
    shaft_right = ax + 34
    shaft_half_h = 9
    ad.rounded_rectangle(
        [shaft_left, ay - shaft_half_h, shaft_right, ay + shaft_half_h],
        radius=shaft_half_h,
        fill=arrow_color,
    )
    # Smooth arrowhead polygon
    head_tip_x = ax + 68
    head_back_x = ax + 16
    head_half_h = 30
    ad.polygon(
        [
            (head_tip_x, ay),
            (head_back_x, ay - head_half_h),
            (head_back_x + 10, ay),
            (head_back_x, ay + head_half_h),
        ],
        fill=arrow_color,
    )
    canvas.alpha_composite(arrow_layer)

    # Typography
    title_font = load_font(
        [
            ("/System/Library/Fonts/HelveticaNeue.ttc", 1),  # Bold
            ("/System/Library/Fonts/Supplemental/Georgia Bold.ttf", 0),
            ("/System/Library/Fonts/SFNS.ttf", 0),
        ],
        size=28 * SCALE,
    )
    subtitle_font = load_font(
        [
            ("/System/Library/Fonts/HelveticaNeue.ttc", 0),  # Regular
            ("/System/Library/Fonts/SFNS.ttf", 0),
        ],
        size=14 * SCALE,
    )
    footer_font = load_font(
        [
            ("/System/Library/Fonts/HelveticaNeue.ttc", 0),
            ("/System/Library/Fonts/SFNS.ttf", 0),
        ],
        size=11 * SCALE,
    )

    text_draw = ImageDraw.Draw(canvas)
    draw_centered_text(text_draw, WIDTH // 2, 34 * SCALE, "ScriptureWorks", title_font, (27, 50, 88, 255))
    draw_centered_text(
        text_draw,
        WIDTH // 2,
        72 * SCALE,
        "Drag ScriptureWorks into Applications to install",
        subtitle_font,
        (78, 98, 128, 255),
    )
    draw_centered_text(
        text_draw,
        WIDTH // 2,
        358 * SCALE,
        "Greek NT  ·  Hebrew OT  ·  Septuagint  ·  100% Offline",
        footer_font,
        (106, 125, 153, 255),
    )

    bg_2x_path = OUT_DIR / "background@2x.png"
    bg_1x_path = OUT_DIR / "background.png"
    bg_tiff_path = OUT_DIR / "background.tiff"

    # Flatten onto RGB for maximum compatibility with Finder DMG background rendering
    rgb_2x = canvas.convert("RGB")
    rgb_2x.save(bg_2x_path, format="PNG", dpi=(144, 144))

    rgb_1x = rgb_2x.resize((WIDTH_1X, HEIGHT_1X), resample=Image.Resampling.LANCZOS)
    rgb_1x.save(bg_1x_path, format="PNG", dpi=(72, 72))

    subprocess.run(
        [
            "/usr/bin/tiffutil",
            "-cathidpicheck",
            str(bg_1x_path),
            str(bg_2x_path),
            "-out",
            str(bg_tiff_path),
        ],
        check=True,
    )

    print(f"Generated:\n  {bg_1x_path}\n  {bg_2x_path}\n  {bg_tiff_path}")


if __name__ == "__main__":
    build_background()
