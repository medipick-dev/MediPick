"""Rebuild the MediPick pin poster and loop with Pillow, SciPy, Numba and ffmpeg.

Run python scripts/render-home-mark.py [--ffmpeg PATH] from any directory.
"""

import argparse
import json
import math
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from numba import get_num_threads, njit, prange, set_num_threads
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import distance_transform_edt, gaussian_filter, label

ASSETS = Path(__file__).resolve().parents[1] / "frontend/public/medipick"
GRID = 820
EXTENT = 1.5
FPS = 25
FRAME_COUNT = 7 * FPS
VIDEO_SIZE = (960, 640)
WEB_BLUE = (41 / 255, 99 / 255, 202 / 255)


def pixel(point, grid):
    x, y = point
    return ((1 + x / EXTENT) * (grid - 1) / 2, (1 - y / EXTENT) * (grid - 1) / 2)


def pin_outline(grid=GRID):
    mask = Image.new("L", (grid, grid))
    draw = ImageDraw.Draw(mask)
    points = [np.array((0, 1.055))]
    curves = [
        ((0.51, 1.055), (0.873, 0.703), (0.873, 0.252)),
        ((0.873, -0.18), (0.6, -0.48), (0.26, -0.806)),
        ((0.14, -0.918), (0.085, -1.012), (-0.006, -1.012)),
        ((-0.11, -1.012), (-0.17, -0.91), (-0.31, -0.78)),
        ((-0.62, -0.49), (-0.873, -0.19), (-0.873, 0.252)),
        ((-0.873, 0.704), (-0.51, 1.055), (0, 1.055)),
    ]
    for control_a, control_b, end in curves:
        start = points[-1]
        a, b, end = np.asarray(control_a), np.asarray(control_b), np.asarray(end)
        for t in np.arange(1, 49) / 48:
            points.append(
                (1 - t) ** 3 * start
                + 3 * (1 - t) ** 2 * t * a
                + 3 * (1 - t) * t * t * b
                + t**3 * end
            )
    draw.polygon([pixel(p, grid) for p in points], fill=255)
    cross_y, radius = 0.265, 0.073 * (grid - 1) / (2 * EXTENT)
    for half_width, half_height in [(0.154, 0.472), (0.472, 0.154)]:
        corners = [
            pixel((-half_width, cross_y + half_height), grid),
            pixel((half_width, cross_y - half_height), grid),
        ]
        draw.rounded_rectangle(corners, radius=radius, fill=0)
    inside = np.asarray(mask) > 127
    signed = (distance_transform_edt(~inside) - distance_transform_edt(inside)) * (
        2 * EXTENT / grid
    )
    return gaussian_filter(signed.astype(np.float32), 2 * grid / GRID)


@njit(fastmath=True)
def distance(field, x, y, z):
    grid = field.shape[0]
    u = (x / EXTENT + 1) * (grid - 1) / 2
    v = (1 - y / EXTENT) * (grid - 1) / 2
    i, j = int(u), int(v)
    edge = 0.6
    if 0 <= i < grid - 1 and 0 <= j < grid - 1:
        fx, fy = u - i, v - j
        top = (1 - fx) * field[j, i] + fx * field[j, i + 1]
        bottom = (1 - fx) * field[j + 1, i] + fx * field[j + 1, i + 1]
        edge = (1 - fy) * top + fy * bottom
    bevel = 0.113
    thickness = 0.197 + 0.058 * max(0.0, 1 - 0.62 * x * x - 0.62 * y * y)
    side, face = edge + bevel, abs(z) - thickness + bevel
    return min(max(side, face), 0.0) + math.hypot(max(0.0, side), max(0.0, face)) - bevel


@njit(fastmath=True)
def unit(x, y, z):
    length = math.sqrt(x * x + y * y + z * z)
    if length < 1.0e-8:
        return 0.0, 0.0, 1.0
    return x / length, y / length, z / length


@njit(fastmath=True)
def softbox(rx, ry, rz, x, y, z, width, skew):
    return math.exp(-width * (((rx - x) * skew) ** 2 + ((ry - y) / skew) ** 2 + (rz - z) ** 2))


@njit(fastmath=True)
def render_row(field, rotation, size, rgba, row):
    for column in range(size):
        vx, vy, vz = unit(
            ((column + 0.5) / size - 0.5) * 2.92, (0.5 - (row + 0.5) / size) * 2.92, -5.0
        )
        dx = rotation[0, 0] * vx + rotation[1, 0] * vy + rotation[2, 0] * vz
        dy = rotation[0, 1] * vx + rotation[1, 1] * vy + rotation[2, 1] * vz
        dz = rotation[0, 2] * vx + rotation[1, 2] * vy + rotation[2, 2] * vz
        ox, oy, oz = rotation[2, 0] * 5.0, rotation[2, 1] * 5.0, rotation[2, 2] * 5.0
        t = 3.57
        for _ in range(110):
            x, y, z = ox + t * dx, oy + t * dy, oz + t * dz
            d = distance(field, x, y, z)
            if d < 0.00024 or t > 6.55:
                break
            t += max(0.0001, d * 0.84)
        if d >= 0.00024 or t > 6.55:
            continue
        e = 0.009
        a, b, c = unit(
            distance(field, x + e, y, z) - distance(field, x - e, y, z),
            distance(field, x, y + e, z) - distance(field, x, y - e, z),
            distance(field, x, y, z + e) - distance(field, x, y, z - e),
        )
        nx = rotation[0, 0] * a + rotation[0, 1] * b + rotation[0, 2] * c
        ny = rotation[1, 0] * a + rotation[1, 1] * b + rotation[1, 2] * c
        nz = rotation[2, 0] * a + rotation[2, 1] * b + rotation[2, 2] * c
        view = max(0.0, -vx * nx - vy * ny - vz * nz)
        rx, ry, rz = vx + 2 * view * nx, vy + 2 * view * ny, vz + 2 * view * nz
        key = max(0.0, -0.47 * nx + 0.69 * ny + 0.54 * nz)
        fill = max(0.0, 0.85 * nx + 0.18 * ny + 0.47 * nz)
        bright = 0.38 + 0.42 * key + 0.15 * fill + 0.24 * max(0.0, c)
        gloss = softbox(rx, ry, rz, -0.58, 0.64, 0.49, 3.6, 1.3)
        strip = softbox(rx, ry, rz, -0.56, 0.78, 0.28, 18.0, 0.76)
        side = softbox(rx, ry, rz, 0.79, 0.40, -0.38, 12.0, 1.56)
        lower = softbox(rx, ry, rz, 0.85, -0.42, 0.21, 5.0, 0.73)
        # Render the blue lacquer with neutral studio reflections. The opening
        # applies the same brand color grade to the film, poster and zoom stills.
        spec = 0.47 * strip + 0.21 * side + 0.12 * (1 - view) ** 3
        diffuse = bright * (1.0 + 0.017 * y - 0.009 * x)
        color = (
            WEB_BLUE[0] * diffuse + 0.034 * gloss + 0.025 * lower + spec,
            WEB_BLUE[1] * diffuse + 0.039 * gloss + 0.040 * lower + spec,
            WEB_BLUE[2] * diffuse + 0.045 * gloss + 0.052 * lower + spec,
        )
        for k in range(3):
            rgba[row, column, k] = min(255, int(max(0.0, color[k]) * 255 + 0.5))
        rgba[row, column, 3] = 255


@njit(parallel=True)
def render(field, rotation, size):
    rgba = np.zeros((size, size, 4), np.uint8)
    for row in prange(size):
        render_row(field, rotation, size, rgba, row)
    return rgba


def pose(progress):
    wave = math.sin(2 * math.pi * progress)
    counter = math.sin(4 * math.pi * progress)
    pitch, yaw, roll = np.radians((-10 + 7 * wave, -19 + 17 * wave, -7 + 4 * counter))
    cx, cy, cz = np.cos([pitch, yaw, roll])
    sx, sy, sz = np.sin([pitch, yaw, roll])
    return (
        np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
        @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
        @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    )


def warp(image, size, corners):
    """Project an image onto four screen points without twisting its corners."""
    w, h = image.size
    equations, targets = [], []
    for (x, y), (u, v) in zip(corners, [(0, 0), (w, 0), (w, h), (0, h)]):
        equations.extend([[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]])
        targets.extend([u, v])
    coefficients = np.linalg.solve(equations, targets)
    return image.transform(
        size, Image.Transform.PERSPECTIVE, coefficients, Image.Resampling.BICUBIC
    )


def tinted_layer(canvas, mask, color, strength, blur=0):
    if blur:
        mask = mask.filter(ImageFilter.GaussianBlur(blur))
    layer = Image.new("RGBA", canvas.size, color)
    layer.putalpha(mask.point(lambda v: round(v * strength)))
    canvas.alpha_composite(layer)


def frame(field, progress, render_size, size, crop):
    w, h = size
    light = math.cos(2 * math.pi * progress)
    wave = math.sin(2 * math.pi * progress)
    tip_x, tip_y = round(0.5 * w), round(0.74 * h)
    pin = Image.fromarray(render(field, pose(progress), render_size))
    pin = pin.crop(tuple(round(v * render_size) for v in crop))
    pin_size = round(0.83 * h)
    pin = pin.resize((pin_size, pin_size), Image.Resampling.LANCZOS)
    alpha = pin.getchannel("A")
    # Orbit around the physical tip. Its contact point stays fixed while the
    # shoulders move with the camera and the light travels across the bevel.
    shape = np.asarray(alpha) > 128
    ink_y, ink_x = np.nonzero(shape)
    bottom = ink_y.max()
    pivot_x = ink_x[ink_y >= bottom - 1].mean()
    pivot_y = bottom + 0.5
    px, py = pivot_x / pin_size, pivot_y / pin_size

    # The street map is visible through the cutout and the translucent shadow.
    stage = Image.new("RGBA", size)
    locator = Image.new("L", size)
    pen = ImageDraw.Draw(locator)
    radius = 0.056 * w
    pen.ellipse(
        (tip_x - radius, tip_y - 0.018 * h, tip_x + radius, tip_y + 0.018 * h),
        outline=190,
        width=max(1, round(0.0026 * h)),
    )
    tinted_layer(stage, locator, "#A0B4CD", 0.75, 0.0008 * h)

    # Project the same silhouette onto the floor along the studio light.
    corners = [
        (
            tip_x + w * ((u - px) * 0.22 + (py - v) * (0.19 + 0.013 * light)),
            tip_y + h * ((u - px) * 0.015 + (py - v) * (0.071 + 0.006 * wave)),
        )
        for u, v in [(0, 0), (1, 0), (1, 1), (0, 1)]
    ]
    cast = warp(alpha, size, corners)
    tinted_layer(stage, cast, "#637997", 0.46, 0.009 * h)
    contact = Image.new("L", size)
    pen = ImageDraw.Draw(contact)
    pen.ellipse(
        (tip_x - 0.035 * w, tip_y - 0.009 * h, tip_x + 0.046 * w, tip_y + 0.012 * h), fill=255
    )
    tinted_layer(stage, contact, "#4C637D", 0.65, 0.005 * h)
    stage.alpha_composite(pin, (round(tip_x - pivot_x), round(tip_y - pivot_y)))
    return stage


def pack_frame(stage):
    # The silhouette and shadow occupy the middle half of the stage. Store
    # premultiplied color on the left of an H.264 frame, opacity on the right.
    w, h = stage.size
    crop = stage.crop((w // 4, 0, 3 * w // 4, h))
    opacity = crop.getchannel("A")
    packed = Image.new("RGB", stage.size)
    packed.paste(crop.convert("RGB"), (0, 0), opacity)
    packed.paste(opacity.convert("RGB"), (w // 2, 0))
    return packed


def aperture_center(stage):
    # Largest enclosed transparent shape is the medical cross. The centering
    # track follows the silhouette as the inside wall turns towards the camera.
    regions, _ = label(np.asarray(stage.getchannel("A")) < 25)
    areas = np.bincount(regions.ravel())
    areas[[0, regions[0, 0]]] = 0
    y, x = np.nonzero(regions == areas.argmax())
    return [round(x.mean() / stage.width * 100, 3), round(y.mean() / stage.height * 100, 3)]


def zoom_frames(crop):
    # Render from the studio geometry at the zoom resolution. Each still uses
    # the same pose as one decoded video frame. Only the selected pose is sent.
    size = (6144, 4096)
    field = pin_outline(2050)
    directory = ASSETS / "pin-zoom"
    directory.mkdir(exist_ok=True)
    step = 7
    centers = []
    for index in range(0, FRAME_COUNT, step):
        scene = frame(field, index / FRAME_COUNT, 4200, size, crop)
        # All non-transparent pixels, including the floor contact shadow, fall
        # inside the middle half of the stage and its central seven eighths.
        trimmed = scene.crop((size[0] // 4, size[1] // 16, 3 * size[0] // 4, 15 * size[1] // 16))
        centers.append(aperture_center(scene.resize((1536, 1024), Image.Resampling.LANCZOS)))
        trimmed.save(directory / f"{index}.webp", quality=91, alpha_quality=100, method=4)
        print(f"Zoom frame {index + 1}/{FRAME_COUNT}", flush=True)
    track = {"step": step, "centers": centers}
    (ASSETS.parents[1] / "src/medipick/care-pin-zoom.json").write_text(
        json.dumps(track, separators=(",", ":")) + "\n", encoding="utf-8"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg executable with libx264")
    parser.add_argument("--poster-only", action="store_true")
    parser.add_argument(
        "--zoom-only", action="store_true", help="rebuild just the high-resolution portal poses"
    )
    options = parser.parse_args()
    set_num_threads(min(12 if options.zoom_only else 6, get_num_threads()))
    field = pin_outline()
    sample_size = 1300
    sample = Image.fromarray(render(field, pose(0), sample_size))
    left, top, right, bottom = sample.getchannel("A").getbbox()
    # Keep the approved square icon's framing fixed as the solid turns.
    span = max((right - left) * 1024 / 796, (bottom - top) * 1024 / 798)
    cx, cy = (right + left) / 2, (top + bottom) / 2
    crop = [
        (cx - span / 2) / sample_size,
        (cy - span / 2) / sample_size,
        (cx + span / 2) / sample_size,
        (cy + span / 2) / sample_size,
    ]
    if options.zoom_only:
        zoom_frames(crop)
        return
    poster = frame(field, 0, sample_size, (1200, 800), crop)
    poster.save(ASSETS / "medipick-care-pin.webp", quality=93, method=6)
    if options.poster_only:
        return
    with tempfile.TemporaryDirectory() as temporary:
        centers = []
        movie = Path(temporary) / "medipick-care-pin-alpha.mp4"
        command = [
            options.ffmpeg,
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{VIDEO_SIZE[0]}x{VIDEO_SIZE[1]}",
            "-r",
            str(FPS),
            "-i",
            "-",
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(movie),
        ]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
            for i in range(FRAME_COUNT):
                stage = frame(field, i / FRAME_COUNT, 840, VIDEO_SIZE, crop)
                centers.append(aperture_center(stage))
                encoder.stdin.write(pack_frame(stage).tobytes())
            encoder.stdin.close()
            if encoder.wait():
                raise RuntimeError("ffmpeg could not encode the pin loop")
        (ASSETS / movie.name).write_bytes(movie.read_bytes())
        track = {"fps": FPS, "poster": aperture_center(poster), "frames": centers}
        path = ASSETS.parents[1] / "src/medipick/care-pin-aperture.json"
        path.write_text(json.dumps(track, separators=(",", ":")) + "\n", encoding="utf-8")
    zoom_frames(crop)


if __name__ == "__main__":
    main()
