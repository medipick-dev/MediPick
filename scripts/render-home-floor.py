"""Draw the continuous, unlabeled street map beneath the opening film."""

from math import cos, sin
from pathlib import Path
from random import Random

from PIL import Image, ImageDraw

OUTPUT = Path(__file__).resolve().parents[1] / "frontend/public/medipick/opening-street-map.webp"
SIZE = (2400, 1500)
image = Image.new("RGB", SIZE, "#e4e9eb")
draw = ImageDraw.Draw(image)
random = Random(29)


def project(u, v):
    # Streets curve together before being projected into the receding ground.
    x = u + 0.33 * sin(v * 0.65) + 0.18 * sin(u * 0.85 + v * 0.4)
    y = v + 0.38 * sin(u * 0.47) - 0.16 * cos(v * 0.75 - u * 0.24)
    lateral, depth = x + 0.42 * y, y - 0.40 * x
    scale = 1 / max(0.48, 1 - depth * 0.029)
    return (SIZE[0] * 0.5 + 125 * lateral * scale, SIZE[1] * 0.51 + 77 * depth * scale)


def lot(u, v, left, top, right, bottom, color):
    corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
    draw.polygon([project(u + x, v + y) for x, y in corners], fill=color)


def curve(points, color, width):
    draw.line([project(u, v) for u, v in points], fill=color, width=width, joint="curve")


def river(v):
    return -5.2 + 1.4 * sin(0.33 * v - 0.4) + 0.66 * sin(0.69 * v + 0.2)


def park(u, v):
    return any(
        ((u - x) / w) ** 2 + ((v - y) / h) ** 2 < 1
        for x, y, w, h in [(4, -4, 2.75, 2.1), (-6, 3, 2.3, 1.6), (5, 5, 1.6, 2.3), (-3, -9, 3, 2)]
    )


# Each block shares its street edges with the adjacent blocks.
for row in range(-26, 25):
    for col in range(-21, 22):
        if park(col, row):
            lot(
                col,
                row,
                0.018,
                0.022,
                0.982,
                0.978,
                random.choice(["#c3d7cd", "#cadbd0", "#c6d9ce"]),
            )
            continue
        lot(col, row, 0.034, 0.041, 0.966, 0.959, random.choice(["#d4dfe3", "#d7e1e5", "#d8e2e3"]))
        split = random.uniform(0.34, 0.64)
        for a, b in [(0.12, split - 0.032), (split + 0.032, 0.88)]:
            for t, h in [(0.13, 0.43), (0.54, 0.85)]:
                if random.random() < 0.82:
                    lot(col, row, a, t, b, h, random.choice(["#c5d2da", "#cbd7dc", "#cedae0"]))

samples = [i / 8 for i in range(-208, 209)]
for i in range(-21, 22):
    vertical = [(i, t) for t in samples]
    horizontal = [(t, i) for t in samples]
    for line in [vertical, horizontal]:
        if i % 5 == 1:
            curve(line, "#b6c8d1", 15)
            curve(line, "#fcfdfb", 11)
        else:
            curve(line, "#f9faf7", 5)

# Continuous banks, water, then a few crossings which reconnect the streets.
for extra, color in [(0.52, "#c4d9cd"), (0.40, "#c8dde1"), (0.33, "#bed9e5")]:
    left = [project(river(v) - extra, v) for v in samples]
    right = [project(river(v) + extra, v) for v in reversed(samples)]
    draw.polygon(left + right, fill=color)
for crossing in range(-17, 18, 4):
    x = river(crossing)
    span = [(x + i / 30, crossing) for i in range(-22, 23)]
    curve(span, "#aebfc9", 13)
    curve(span, "#f7f9f7", 8)

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
image.resize((1800, 1125), Image.Resampling.LANCZOS).save(OUTPUT, quality=87, method=6)
