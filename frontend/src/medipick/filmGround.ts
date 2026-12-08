import {
    BufferAttribute,
    BufferGeometry,
    Color,
    DoubleSide,
    Group,
    IcosahedronGeometry,
    Mesh,
    PlaneGeometry,
    ShaderMaterial,
    Vector3
} from 'three';

// The opening street map as a small white city. It is laid out like the earlier
// street-map render: curving streets, avenues every fifth street, a river and parks.
// A shared wave moves the streets and city together while the opening is idle.
export const GROUND_TILT = (58 * Math.PI) / 180;

// The sun comes from the far left, so shadows fall to the right and a little forward.
const SHADOW_DIR = [0.993, -0.119];
const SHADOW_REACH = 0.42; // shadow length per unit of height
const PIN_REACH = 0.5; // the pin's streak is drawn a little longer, as in the original film

const vertexShader = /* glsl */ `
  attribute vec3 tint;
  uniform float uWaveTime, uWaveStrength, uWaveScale, uWaveHeight, uPinScale;
  varying vec2 vPlane;
  varying vec3 vNormal;
  varying vec3 vTint;
  varying float vHeight;
  varying float vDepth;
  void main() {
    vec2 p = position.xy / uWaveScale;
    float a = dot(p, vec2(5., 3.)) - uWaveTime * .85;
    float b = dot(p, vec2(-3., 4.5)) - uWaveTime * .58;
    float wave = sin(a) + .42 * sin(b);
    vec2 gradient = (cos(a) * vec2(5., 3.) + .42 * cos(b) * vec2(-3., 4.5)) / uWaveScale;
    // Keep the pin's contact point still, with a smooth slope around its shadow.
    float quiet = max(uPinScale * 1.4, 1.);
    float calm = exp(-dot(position.xy, position.xy) / (quiet * quiet));
    vec2 envelopeGradient = 2. * position.xy * calm / (quiet * quiet);
    float strength = uWaveHeight * uWaveStrength;
    vec3 displaced = position;
    displaced.z += strength * (1. - calm) * wave;
    vec2 slope = strength * ((1. - calm) * gradient + wave * envelopeGradient);
    // Inverse-transpose of the height-field deformation keeps lighting attached.
    vNormal = normalize(vec3(normal.xy - normal.z * slope, normal.z));
    vPlane = position.xy;
    vTint = tint;
    vHeight = position.z;
    vec4 view = modelViewMatrix * vec4(displaced, 1.);
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uOpacity, uPinScale, uLift, uYaw, uFar, uWall;
  uniform vec3 uFog;
  varying vec2 vPlane;
  varying vec3 vNormal;
  varying vec3 vTint;
  varying float vHeight;
  varying float vDepth;
  void main() {
    float diffuse = max(dot(normalize(vNormal), vec3(-.3788, .0455, .9243)), 0.);
    // Soft daylight; the foot of every wall is a little darker.
    float shade = (.7 + .32 * diffuse) * mix(.87, 1., smoothstep(0., uWall, vHeight));
    vec3 color = vTint * shade;

    // The pin's shadow: its teardrop profile seen from the side, laid along the street.
    vec2 d = vPlane / uPinScale;
    vec2 dir = vec2(${SHADOW_DIR[0]}, ${SHADOW_DIR[1]});
    float along = dot(d, dir) - uLift * ${PIN_REACH};
    float across = dot(d, vec2(-dir.y, dir.x));
    float rise = along / ${PIN_REACH};
    float y = rise - 1.42;
    float profile = rise < .716 ? rise * .99 : sqrt(max(0., 1. - y * y));
    float facing = abs(sin(uYaw + .2));
    float halfWidth = mix(.24, profile, facing) * .62;
    float soft = .05 + .07 * clamp(rise / 2.4, 0., 1.) + uLift * .25;
    float body = 1. - smoothstep(halfWidth - soft, halfWidth + soft, abs(across));
    body *= smoothstep(-.06, .12, rise) * (1. - smoothstep(2.15, 2.5, rise));
    float shadow = body * mix(.5, .26, clamp(rise / 2.4, 0., 1.));
    vec2 foot = d * vec2(1., 1.7);
    shadow += exp(-dot(foot, foot) * 9.) * .34 * clamp(1. - uLift * 2.2, 0., 1.);
    color *= 1. - clamp(shadow, 0., .6) * step(vHeight, 2.);
    float ring = abs(length(d) - .5);
    color = mix(color, vec3(.86, .89, .93), (1. - smoothstep(0., .03, ring)) * .5 * step(vHeight, 2.));

    // The far city dissolves into the page.
    color = mix(color, uFog, smoothstep(uFar * .4, uFar * .78, vDepth));
    gl_FragColor = vec4(color, uOpacity * (1. - smoothstep(uFar * .6, uFar * .8, vDepth)));
    #include <colorspace_fragment>
  }
`;

export type Ground = {
    object: Group;
    uniforms: Record<string, { value: number | Vector3 | Color }>;
    resize(width: number, height: number): void;
    place(tip: Vector3, pinScale: number): void;
    dispose(): void;
};

// A small deterministic random sequence, so every resize rebuilds the same city.
function sequence(seed: number) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Streets curve together, then run on a slant across the view.
function streetSpace(u: number, v: number): [number, number] {
    const x = u + 0.33 * Math.sin(v * 0.65) + 0.18 * Math.sin(u * 0.85 + v * 0.4);
    const y = v + 0.38 * Math.sin(u * 0.47) - 0.16 * Math.cos(v * 0.75 - u * 0.24);
    return [x + 0.42 * y, y - 0.4 * x];
}
const river = (v: number) => -5.2 + 1.4 * Math.sin(0.33 * v - 0.4) + 0.66 * Math.sin(0.69 * v + 0.2);
const park = (u: number, v: number) =>
    [
        [4, -4, 2.75, 2.1],
        [-6, 3, 2.3, 1.6],
        [5, 5, 1.6, 2.3],
        [-3, -9, 3, 2]
    ].some(([x, y, w, h]) => ((u - x) / w) ** 2 + ((v - y) / h) ** 2 < 1);
const avenue = (i: number) => (((i % 5) + 5) % 5) === 1;

const linear = (hex: string) => new Color(hex);
const PALETTE = {
    road: linear('#f8f9f8'),
    lots: ['#dfe6ea', '#e2e8ec', '#e1e8e8'].map(linear),
    roofs: ['#f6f8f9', '#f1f4f6', '#eef2f5', '#e9eff4'].map(linear),
    accent: linear('#dce7f3'),
    shadow: linear('#cfd8de'),
    park: linear('#cfe0d5'),
    trees: ['#aecfba', '#b9d7c3', '#a6c9b3'].map(linear),
    bank: linear('#cde0d5'),
    water: linear('#bcd8e5')
};

// Triangles with a normal and a colour per vertex.
class Layer {
    position: number[] = [];
    normal: number[] = [];
    tint: number[] = [];
    vertex(x: number, y: number, z: number, n: number[], c: Color) {
        this.position.push(x, y, z);
        this.normal.push(n[0], n[1], n[2]);
        this.tint.push(c.r, c.g, c.b);
    }
    polygon(points: [number, number][], z: number, color: Color) {
        for (let i = 1; i < points.length - 1; i++) {
            for (const [x, y] of [points[0], points[i], points[i + 1]]) this.vertex(x, y, z, [0, 0, 1], color);
        }
    }
    geometry() {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
        geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
        geometry.setAttribute('tint', new BufferAttribute(new Float32Array(this.tint), 3));
        return geometry;
    }
}

function buildCity(width: number, height: number) {
    const block = Math.min(132, Math.max(64, Math.min(width, height) * 0.13));
    const below = height * 0.9,
        above = height * 6.5,
        across = Math.max(width, height) * 2.6;
    // The pin stands in a small square in the middle of block (0, 0).
    const [ox, oy] = streetSpace(0.5, 0.5);
    const plane = (u: number, v: number): [number, number] => {
        const [x, y] = streetSpace(u, v);
        return [(x - ox) * block, (y - oy) * block];
    };
    // Flat layers are painted in order (water, lots, then shadows), so they never
    // flicker against one another. Buildings and trees stand on top of them.
    const water = new Layer(),
        ground = new Layer(),
        shade = new Layer(),
        solid = new Layer();
    function box(foot: [number, number][], top: number, roof: Color) {
        solid.polygon(foot, top, roof);
        for (let i = 0; i < 4; i++) {
            const [ax, ay] = foot[i],
                [bx, by] = foot[(i + 1) % 4];
            const length = Math.hypot(bx - ax, by - ay) || 1;
            const n = [(by - ay) / length, -(bx - ax) / length, 0];
            solid.vertex(ax, ay, 0, n, roof);
            solid.vertex(bx, by, 0, n, roof);
            solid.vertex(bx, by, top, n, roof);
            solid.vertex(ax, ay, 0, n, roof);
            solid.vertex(bx, by, top, n, roof);
            solid.vertex(ax, ay, top, n, roof);
        }
        // Its shadow on the street: the footprint swept away from the sun.
        const reach = top * SHADOW_REACH;
        const moved = foot.map(([x, y]) => [x + SHADOW_DIR[0] * reach, y + SHADOW_DIR[1] * reach]) as [
            number,
            number
        ][];
        shade.polygon(moved, 0, PALETTE.shadow);
        for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            shade.polygon([foot[i], foot[j], moved[j], moved[i]], 0, PALETTE.shadow);
        }
    }
    const ball = new IcosahedronGeometry(1, 1).getAttribute('position');
    function tree(x: number, y: number, radius: number, color: Color) {
        for (let i = 0; i < ball.count; i++) {
            const nx = ball.getX(i),
                ny = ball.getY(i),
                nz = ball.getZ(i);
            solid.vertex(x + nx * radius, y + ny * radius, radius * 0.9 + nz * radius, [nx, ny, nz], color);
        }
    }

    const random = sequence(29);
    const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
    const inside = (x: number, y: number, margin: number) =>
        Math.abs(x) < across + margin && y > -below - margin && y < above + margin;
    for (let v = -70; v <= 70; v++) {
        for (let u = -70; u <= 70; u++) {
            const [cx, cy] = plane(u + 0.5, v + 0.5);
            if (!inside(cx, cy, block)) continue;
            if (Math.abs(u + 0.5 - river(v + 0.5)) < 0.95) continue;
            const cell = (a: number, b: number) => plane(u + a, v + b);
            // Buildings where they can be seen; beyond, only the fogged lots.
            const near =
                cy < Math.max(block * 22, height * 2.4) && Math.abs(cx) < Math.max(block * 10, width * 1.4);
            if (park(u, v)) {
                ground.polygon([cell(0.02, 0.02), cell(0.98, 0.02), cell(0.98, 0.98), cell(0.02, 0.98)], 0, PALETTE.park);
                if (near) {
                    for (let i = 0; i < 4; i++) {
                        const [x, y] = cell(0.18 + 0.64 * random(), 0.18 + 0.64 * random());
                        tree(x, y, block * (0.08 + 0.06 * random()), pick(PALETTE.trees));
                    }
                }
                continue;
            }
            // Avenues are wider than the side streets.
            const l = avenue(u) ? 0.075 : 0.034,
                r = avenue(u + 1) ? 0.925 : 0.966,
                b = avenue(v) ? 0.08 : 0.041,
                t = avenue(v + 1) ? 0.92 : 0.959;
            ground.polygon([cell(l, b), cell(r, b), cell(r, t), cell(l, t)], 0, pick(PALETTE.lots));
            const split = 0.34 + 0.3 * random();
            const square = Math.hypot(cx, cy) < block * 1.8;
            const quiet = Math.hypot(cx, cy) < block * 3.2;
            for (const [a, c] of [
                [0.12, split - 0.032],
                [split + 0.032, 0.88]
            ]) {
                for (const [s, e] of [
                    [0.13, 0.43],
                    [0.54, 0.85]
                ]) {
                    const lot = random(),
                        tall = random(),
                        tone = random();
                    if (!near || square || lot > 0.82) continue;
                    let top = block * (0.1 + 0.3 * tall ** 1.6);
                    if (tall > 0.95) top = block * (0.55 + 0.25 * random());
                    if (quiet) top = Math.min(top, block * 0.26);
                    box(
                        [cell(a, s), cell(c, s), cell(c, e), cell(a, e)],
                        top,
                        tone > 0.93 ? PALETTE.accent : pick(PALETTE.roofs)
                    );
                }
            }
        }
    }

    // The river and its green banks.
    for (const [half, color] of [
        [0.52, PALETTE.bank],
        [0.4, PALETTE.water]
    ] as const) {
        let previous: [number, number][] | null = null;
        for (let v = -70; v <= 70; v += 0.25) {
            const c = river(v);
            const edge: [number, number][] = [plane(c - half, v), plane(c + half, v)];
            if (previous && (inside(...edge[0], block * 2) || inside(...edge[1], block * 2))) {
                water.polygon([previous[0], previous[1], edge[1], edge[0]], 0, color);
            }
            previous = edge;
        }
    }

    // One buffer, painted in this order. (concat, since spreading this many values
    // into push() can overflow the call stack.)
    const flat = new Layer();
    flat.position = water.position.concat(ground.position, shade.position);
    flat.normal = water.normal.concat(ground.normal, shade.normal);
    flat.tint = water.tint.concat(ground.tint, shade.tint);

    // The streets: one sheet under everything.
    const streets = new PlaneGeometry(
        across * 2,
        below + above,
        Math.ceil((across * 2) / (block * 0.5)),
        Math.ceil((below + above) / (block * 0.5))
    );
    streets.translate(0, (above - below) / 2, 0);
    streets.deleteAttribute('uv');
    const road = new Float32Array(streets.getAttribute('position').count * 3);
    for (let i = 0; i < road.length; i += 3) road.set([PALETTE.road.r, PALETTE.road.g, PALETTE.road.b], i);
    streets.setAttribute('tint', new BufferAttribute(road, 3));
    return { streets, flat: flat.geometry(), solid: solid.geometry(), block };
}

export function createGround(): Ground {
    const uniforms = {
        uOpacity: { value: 1 },
        uPinScale: { value: 100 },
        uLift: { value: 0 },
        uYaw: { value: 0 },
        uFar: { value: 6000 },
        uWall: { value: 30 },
        uWaveTime: { value: 0 },
        uWaveStrength: { value: 0 },
        uWaveScale: { value: 800 },
        uWaveHeight: { value: 12 },
        uFog: { value: new Color('#eef2f5') }
    };
    const common = { vertexShader, uniforms, side: DoubleSide };
    // Streets, water, lots and shadows: painted in order, without depth.
    const painted = new ShaderMaterial({
        ...common,
        fragmentShader,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
    });
    // Buildings and trees: depth first, then colour where it matches, so a fading
    // city never shows the buildings behind its own front walls.
    const depth = new ShaderMaterial({
        ...common,
        fragmentShader: 'void main() { gl_FragColor = vec4(0.); }',
        colorWrite: false
    });
    const color = new ShaderMaterial({
        ...common,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        toneMapped: false
    });
    const object = new Group();
    object.rotation.x = -GROUND_TILT;
    let parts: BufferGeometry[] = [];
    function add(geometry: BufferGeometry, material: ShaderMaterial, order: number) {
        const mesh = new Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = order;
        object.add(mesh);
    }
    return {
        object,
        uniforms,
        resize(width, height) {
            for (const geometry of parts) geometry.dispose();
            object.clear();
            const { streets, flat, solid, block } = buildCity(width, height);
            parts = [streets, flat, solid];
            add(streets, painted, 0);
            add(flat, painted, 1);
            add(solid, depth, 2);
            add(solid, color, 2);
            uniforms.uFar.value = height * 9;
            uniforms.uWall.value = block * 0.3;
            uniforms.uWaveScale.value = Math.max(480, Math.min(width, height) * 1.2);
            uniforms.uWaveHeight.value = Math.min(14, Math.max(7, height * 0.016));
        },
        place(tip, pinScale) {
            object.position.copy(tip);
            uniforms.uPinScale.value = pinScale;
        },
        dispose() {
            for (const geometry of parts) geometry.dispose();
            for (const material of [painted, depth, color]) material.dispose();
        }
    };
}
