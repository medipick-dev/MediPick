"""Render the home film's 48 scrubbed frames. Requires Pillow and NumPy."""

from math import cos, radians, sin
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "frontend/public/medipick"
# Eight frames fit within a 4096px sprite on mobile graphics hardware.
FRAME = (510, 330)
PAPER = (1176, 756)
PAGE_WIDTH = PAPER[0] // 3
COUNT = 48


def paper_print():
    """Illustrative contours only; the actual hospital marker belongs to Kakao."""
    w, h = PAPER
    y, x = np.mgrid[:h, :w]
    stock = np.full((h, w, 3), [243, 247, 239], dtype=float)
    knobs = [
        (0.13, 0.15, 0.21, 0.41),
        (0.33, 0.42, 0.18, 0.19),
        (0.88, 0.85, 0.26, 0.31),
        (0.78, 0.21, 0.24, 0.18),
    ]
    elevation = np.zeros((h, w))
    for cx, cy, ax, ay in knobs:
        dx = x / w - cx + 0.022 * np.sin(12 * y / h)
        dy = y / h - cy + 0.028 * np.sin(11 * x / w)
        elevation += np.exp(-((dx / ax) ** 2) - (dy / ay) ** 2)
    wet = 0.078 * np.sin(6 * x / w) + 0.035 * np.cos(8 * y / h)
    levels = elevation + wet
    woodland = np.clip((levels - 0.42) * 0.63, 0, 0.4)[:, :, None]
    stock = stock * (1 - woodland) + np.array([165, 202, 178]) * woodland
    shade = np.clip((0.018 - np.abs((levels + 0.046) % 0.092 - 0.046)) / 0.018, 0, 1)
    shade *= 0.38 * np.clip(levels / 0.5, 0.12, 1)
    stock = stock * (1 - shade[:, :, None]) + np.array([111, 148, 147]) * shade[:, :, None]
    art = Image.fromarray(stock.astype(np.uint8))
    draw = ImageDraw.Draw(art)
    xs = np.linspace(-5, w + 5, 540)
    river = [
        (px, h * (0.95 - 0.90 * px / w + 0.075 * sin(9 * px / w) + 0.033 * sin(20 * px / w)))
        for px in xs
    ]
    for width, color in [(25, "#a5c8d4"), (21, "#c4e0e8"), (8, "#bcdbe4")]:
        draw.line(river, fill=color, width=width, joint="curve")
    return [art.crop((i * PAGE_WIDTH, 0, (i + 1) * PAGE_WIDTH, h)) for i in range(3)]


def rotation(axis, degrees):
    a = radians(degrees)
    c, s = cos(a), sin(a)
    if axis == "x":
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    if axis == "y":
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def warped(texture, polygon, size):
    # Pillow samples source coordinates from each destination pixel.
    w, h = texture.size
    target = ((0, 0), (w, 0), (w, h), (0, h))
    rows, values = [], []
    for (x, y), (u, v) in zip(polygon, target):
        rows.extend([[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]])
        values.extend([u, v])
    matrix = np.linalg.solve(rows, values)
    return texture.convert("RGBA").transform(
        size, Image.Transform.PERSPECTIVE, matrix, Image.Resampling.BICUBIC
    )


def render(t, size, printed_pages):
    # World axes: X to the right, Y down the page, Z toward the viewer.
    w, h = size
    axis = rotation("z", -22 * (1 - t)) @ rotation("x", -51 * (1 - t)) @ rotation("y", 27 * (1 - t))
    eye = 840
    scale = (w / 560) * (0.74 + 0.20 * t)

    def project(points):
        points = np.array(points) @ axis.T
        xy = points[:, :2] * (eye / (eye - points[:, 2]))[:, None]
        return [tuple(v) for v in xy * scale + np.array([w * 0.50, h * (0.525 + 0.047 * (1 - t))])]

    def points_on_leaf(index, x, y, z=0.0):
        angle = [-77 * (1 - t), 0, 85 * (1 - t)][index]
        hinge = [-78, 0, 78][index]
        offset = [-78, 0, 78][index]
        local = np.column_stack([np.asarray(x) + offset, y, np.broadcast_to(z, len(x))])
        return local @ rotation("y", angle).T + np.array([hinge, 0, 0])

    surface = []
    for index in range(3):
        world = points_on_leaf(index, [-78, 78, 78, -78], [-146, -146, 146, 146])
        surface.append((index, world, project(world)))
    shadow = Image.new("L", size)
    shadow_draw = ImageDraw.Draw(shadow)
    for _, world, _ in surface:
        cast = world.copy()
        lift = world[:, 2] + 145 - 68 * t
        cast[:, 0] += lift * 0.20
        cast[:, 1] += lift * 0.32
        cast[:, 2] = -42 - 15 * (1 - t)
        shadow_draw.polygon(project(cast), fill=98)
    shadow = shadow.filter(ImageFilter.GaussianBlur(w * (0.018 + 0.012 * (1 - t))))
    frame = Image.new("RGBA", size, (40, 58, 73, 0))
    frame.putalpha(shadow)
    light = np.array([-0.55, -0.28, 0.79])
    for index, world, polygon in sorted(
        surface, key=lambda face: np.mean((face[1] @ axis.T)[:, 2])
    ):
        normal = np.cross(world[1] - world[0], world[3] - world[0])
        normal = axis @ (normal / np.linalg.norm(normal))
        illumination = 0.75 + 0.32 * max(0, float(normal @ light))
        texture = ImageEnhance.Brightness(printed_pages[index]).enhance(illumination)
        draw = ImageDraw.Draw(frame)
        for i in range(4):
            a, b = polygon[i], polygon[(i + 1) % 4]
            thickness = max(1.4, w * 0.0046)
            draw.polygon([a, b, (b[0], b[1] + thickness), (a[0], a[1] + thickness)], fill="#a5b7c3")
        frame.alpha_composite(warped(texture, polygon, size))
        draw.line([*polygon, polygon[0]], fill=(193, 206, 210), width=max(1, round(w / 670)))
    return frame


def main():
    textures = paper_print()
    sprite = Image.new("RGBA", (FRAME[0] * 8, FRAME[1] * 6))
    for index in range(COUNT):
        t = index / (COUNT - 1)
        high = render(t, (FRAME[0] * 2, FRAME[1] * 2), textures)
        frame = high.resize(FRAME, Image.Resampling.LANCZOS)
        sprite.paste(frame, ((index % 8) * FRAME[0], (index // 8) * FRAME[1]))
        if index == COUNT - 1:
            render(t, (FRAME[0] * 3, FRAME[1] * 3), textures).save(
                OUT / "map-open.webp", quality=86, method=6
            )
    sprite.save(OUT / "map-journey.webp", quality=74, method=6)


if __name__ == "__main__":
    main()
