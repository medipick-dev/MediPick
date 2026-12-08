import { BufferGeometry, ExtrudeGeometry, Path, Shape, Vector2 } from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Outlines are drawn in unit space. Each mesh is scaled to its measured screen size.

type Outline = Shape | Path;

// Round every corner of a polygon, including the inner corners of a cross or a speech tail.
function roundedPolygon<T extends Outline>(target: T, points: number[][], radius: number): T {
    const count = points.length;
    const corner = (index: number) => {
        const [x, y] = points[(index + count) % count];
        const [px, py] = points[(index - 1 + count) % count];
        const [nx, ny] = points[(index + 1) % count];
        const toPrevious = new Vector2(px - x, py - y);
        const toNext = new Vector2(nx - x, ny - y);
        const r = Math.min(radius, toPrevious.length() / 2, toNext.length() / 2);
        return {
            x,
            y,
            start: new Vector2(x, y).addScaledVector(toPrevious.normalize(), r),
            end: new Vector2(x, y).addScaledVector(toNext.normalize(), r)
        };
    };
    const first = corner(0);
    target.moveTo(first.end.x, first.end.y);
    for (let i = 1; i <= count; i++) {
        const c = corner(i);
        target.lineTo(c.start.x, c.start.y);
        target.quadraticCurveTo(c.x, c.y, c.end.x, c.end.y);
    }
    return target;
}

function plusPoints(cx: number, cy: number, arm: number, half: number) {
    return [
        [cx - half, cy + arm],
        [cx + half, cy + arm],
        [cx + half, cy + half],
        [cx + arm, cy + half],
        [cx + arm, cy - half],
        [cx + half, cy - half],
        [cx + half, cy - arm],
        [cx - half, cy - arm],
        [cx - half, cy - half],
        [cx - arm, cy - half],
        [cx - arm, cy + half],
        [cx - half, cy + half]
    ];
}

// Extrude with a soft bevel, then keep smooth shading on the rounded edges.
export function extrudeSoft(
    shape: Shape,
    depth: number,
    bevel: number,
    bevelSegments = 7,
    curveSegments = 36
): BufferGeometry {
    const geometry = new ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments,
        curveSegments
    });
    geometry.translate(0, 0, -depth / 2);
    geometry.deleteAttribute('uv');
    const soft = toCreasedNormals(geometry, Math.PI / 3.2);
    // Smoothing also bends the large cap triangles toward the bevel, which streaks the
    // flat faces. Keep the caps (the first group) facing straight out.
    const caps = soft.groups.find((group) => group.materialIndex === 0);
    if (caps) {
        const position = soft.getAttribute('position');
        const normal = soft.getAttribute('normal');
        for (let i = caps.start; i < caps.start + caps.count; i++) {
            normal.setXYZ(i, 0, 0, Math.sign(position.getZ(i)) || 1);
        }
    }
    return soft;
}

// The MediPick care pin: a teardrop with a cross cut through it.
// Circle radius is 1, its center is the origin and the tip sits at y = -PIN_TIP.
export const PIN_TIP = 1.42;
export const PIN_HOLE_Y = 0.05;

export function carePinGeometry() {
    const shape = new Shape();
    const beta = Math.acos(1 / PIN_TIP);
    const right = -Math.PI / 2 + beta;
    const left = -Math.PI / 2 - beta;
    const rx = Math.cos(right),
        ry = Math.sin(right);
    const near = 0.2;
    const ax = rx * near,
        ay = -PIN_TIP + (ry + PIN_TIP) * near;
    shape.moveTo(ax, ay);
    shape.lineTo(rx, ry);
    shape.absarc(0, 0, 1, right, left + Math.PI * 2, false);
    shape.lineTo(-ax, ay);
    shape.quadraticCurveTo(0, -PIN_TIP - 0.02, ax, ay);
    shape.holes.push(roundedPolygon(new Path(), plusPoints(0, PIN_HOLE_Y, 0.64, 0.25), 0.07));
    return extrudeSoft(shape, 0.26, 0.11, 8, 64);
}

export function plusGeometry() {
    const shape = roundedPolygon(new Shape(), plusPoints(0, 0, 1, 0.36), 0.14);
    return extrudeSoft(shape, 0.34, 0.14, 6, 12);
}

export function starGeometry() {
    const points = [];
    for (let i = 0; i < 10; i++) {
        const angle = Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 0.5 : 1;
        points.push([Math.cos(angle) * r, Math.sin(angle) * r]);
    }
    return extrudeSoft(roundedPolygon(new Shape(), points, 0.24), 0.32, 0.17, 8, 12);
}

export function heartGeometry() {
    const shape = new Shape();
    shape.moveTo(0, -0.92);
    shape.bezierCurveTo(-0.22, -0.72, -1.04, -0.22, -1.02, 0.28);
    shape.bezierCurveTo(-1, 0.78, -0.42, 1.02, 0, 0.56);
    shape.bezierCurveTo(0.42, 1.02, 1, 0.78, 1.02, 0.28);
    shape.bezierCurveTo(1.04, -0.22, 0.22, -0.72, 0, -0.92);
    return extrudeSoft(shape, 0.36, 0.18, 8, 48);
}

// A chat bubble one unit tall with its tail in the lower left.
export function bubbleGeometry() {
    const points = [
        [-1, 0.5],
        [1, 0.5],
        [1, -0.5],
        [-0.28, -0.5],
        [-0.7, -0.88],
        [-0.58, -0.5],
        [-1, -0.5]
    ];
    return extrudeSoft(roundedPolygon(new Shape(), points, 0.42), 0.3, 0.14, 7, 16);
}

// An open clinic doorway: two posts joined by an arch, two units wide.
export function archGeometry(thickness = 0.16) {
    const inner = 1 - thickness;
    const shape = new Shape();
    shape.moveTo(-1, -1.6);
    shape.lineTo(-1, 0.3);
    shape.absarc(0, 0.3, 1, Math.PI, 0, true);
    shape.lineTo(1, -1.6);
    shape.lineTo(inner, -1.6);
    shape.lineTo(inner, 0.3);
    shape.absarc(0, 0.3, inner, 0, Math.PI, false);
    shape.lineTo(-inner, -1.6);
    shape.closePath();
    return extrudeSoft(shape, 0.06, 0.03, 4, 72);
}
