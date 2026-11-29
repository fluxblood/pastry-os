"""Генерация иконок PWA для Pastry OS (без внешних ассетов)."""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

TOP = (243, 224, 216)      # молочный
BOTTOM = (225, 170, 178)   # пастельный розовый
CREAM = (255, 251, 246)
SPONGE = (240, 214, 189)
FILLING = (233, 178, 184)
CHERRY = (198, 96, 104)
INK = (70, 58, 52)


def gradient(size: int) -> Image.Image:
    image = Image.new("RGB", (size, size), TOP)
    draw = ImageDraw.Draw(image)
    for y in range(size):
        t = y / max(size - 1, 1)
        color = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
        draw.line([(0, y), (size, y)], fill=color)
    return image


def draw_cake(image: Image.Image, scale: float = 1.0) -> Image.Image:
    size = image.size[0]
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    cx = size / 2
    unit = size / 100 * scale
    base_y = size * 0.70

    def rounded(x0: float, y0: float, x1: float, y1: float, radius: float, fill, outline=None):
        draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=fill, outline=outline)

    # тарелка
    plate_w = 60 * unit
    plate_h = 11 * unit
    draw.ellipse(
        [cx - plate_w / 2, base_y - plate_h / 2, cx + plate_w / 2, base_y + plate_h / 2],
        fill=CREAM,
    )

    # три коржа с прослойками
    layers = [
        (0.0, 9.5 * unit, SPONGE),
        (9.5 * unit, 4.5 * unit, FILLING),
        (14 * unit, 10.5 * unit, SPONGE),
        (24.5 * unit, 4.5 * unit, FILLING),
        (29 * unit, 11 * unit, SPONGE),
    ]
    width = 50 * unit
    y_cursor = base_y - 6 * unit
    for offset, height, color in layers:
        top = y_cursor - offset - height
        rounded(cx - width / 2, top, cx + width / 2, top + height, 3.2 * unit, color)

    # глазурь
    glaze_h = 12 * unit
    glaze_top = base_y - 6 * unit - 40 * unit - glaze_h
    rounded(cx - width / 2 - 1.6 * unit, glaze_top, cx + width / 2 + 1.6 * unit, glaze_top + glaze_h, 5 * unit, CREAM)
    draw.ellipse(
        [cx - width / 2 - 1.6 * unit, glaze_top - 2.4 * unit, cx + width / 2 + 1.6 * unit, glaze_top + 2.4 * unit],
        fill=CREAM,
    )

    # вишня
    cherry_r = 5.2 * unit
    cherry_cy = glaze_top - 1.5 * unit
    draw.ellipse([cx - cherry_r, cherry_cy - cherry_r, cx + cherry_r, cherry_cy + cherry_r], fill=CHERRY)
    draw.arc(
        [cx - 1.5 * unit, cherry_cy - cherry_r - 4.6 * unit, cx + 5.5 * unit, cherry_cy - cherry_r + 1.4 * unit],
        start=210,
        end=330,
        fill=INK,
        width=max(1, round(0.9 * unit)),
    )

    # блик
    draw.ellipse(
        [cx - width / 2 + 3 * unit, glaze_top + 2 * unit, cx - width / 2 + 9 * unit, glaze_top + 4.4 * unit],
        fill=(255, 255, 255, 170),
    )

    return Image.alpha_composite(image.convert("RGBA"), layer).convert("RGB")


def rounded_mask(size: int, radius: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def main() -> None:
    for size, name, scale in [
        (180, "icon-180.png", 0.92),
        (192, "icon-192.png", 0.92),
        (512, "icon-512.png", 0.92),
        (512, "icon-maskable-512.png", 0.70),
        (32, "favicon-32.png", 0.98),
    ]:
        image = draw_cake(gradient(size), scale)
        if "maskable" in name:
            image.save(OUT / name)
        else:
            image = image.convert("RGBA")
            image.putalpha(rounded_mask(size, size * 0.22))
            image.save(OUT / name)
        print(f"{name}: {image.size}")


if __name__ == "__main__":
    main()
