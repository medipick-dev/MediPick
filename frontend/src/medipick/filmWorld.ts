import {
    BufferGeometry,
    CanvasTexture,
    CapsuleGeometry,
    CircleGeometry,
    Color,
    CylinderGeometry,
    DirectionalLight,
    DoubleSide,
    Euler,
    Group,
    HemisphereLight,
    LineBasicMaterial,
    LineLoop,
    Matrix4,
    Mesh,
    MeshBasicMaterial,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    NeutralToneMapping,
    PerspectiveCamera,
    Plane,
    PlaneGeometry,
    PMREMGenerator,
    Quaternion,
    RingGeometry,
    Scene,
    ShaderMaterial,
    SphereGeometry,
    SRGBColorSpace,
    TorusGeometry,
    Vector2,
    Vector3,
    WebGLRenderer
} from 'three';
import type { Material, MeshPhysicalMaterialParameters, Object3D } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createGround } from './filmGround';
import {
    archGeometry,
    bubbleGeometry,
    carePinGeometry,
    heartGeometry,
    PIN_HOLE_Y,
    PIN_TIP,
    plusGeometry,
    starGeometry
} from './filmShapes';

export type FilmState = {
    opening: number;
    progress: number;
    consultTravel: number;
    // The address pin in the recommendation card, as a fraction of the film.
    origin: { x: number; y: number; diameter: number };
};
export type FilmWorld = {
    update(state: FilmState): void;
    setPlaying(playing: boolean): void;
    dispose(): void;
};
type Box = { x: number; y: number; w: number; h: number };

// One world unit is one CSS pixel on the z = 0 plane of the stage camera.
const FOV = 30;
// Where the opening poster drew the pin inside its 3:2 film: hole column and tip. The
// poster pin is 0.3633 of the film wide; the model is 2.22 radii wide with its bevel.
const POSTER = { holeX: 0.5323, tipY: 0.7375, radius: 0.3633 / 2 / 1.11 };
// Lit by the room environment this lands near the interface accent (#365f96).
const ACCENT = '#2a5196';
const PIN_ROOM_TILT = -0.42;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (a: number, b: number, value: number) => {
    const t = clamp01((value - a) / (b - a));
    return t * t * (3 - 2 * t);
};
const ease = (value: number) => smooth(0, 1, value);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function glossy(color: string, extra: MeshPhysicalMaterialParameters = {}) {
    return new MeshPhysicalMaterial({
        color,
        roughness: 0.3,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.14,
        transparent: true,
        ...extra
    });
}

// Fade a whole set piece while each material keeps its own resting opacity.
function fade(root: Object3D, amount: number) {
    root.visible = amount > 0.002;
    if (!root.visible) return 0;
    root.traverse((node) => {
        const material = (node as Mesh).material as Material | undefined;
        if (!material || Array.isArray(material)) return;
        material.userData.base ??= material.opacity;
        material.opacity = material.userData.base * amount;
    });
    return amount;
}

function radialTexture(stops: [number, string][]) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const g = canvas.getContext('2d')!;
    const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 128, 128);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

// Thin sound rings expanding under the consultation console.
function rippleMaterial(color: string) {
    return new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
            uTime: { value: 0 },
            uColor: { value: new Color(color) },
            uOpacity: { value: 1 }
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uOpacity;
          uniform vec3 uColor;
          varying vec2 vUv;
          void main() {
            float r = length(vUv * 2. - 1.);
            float w = fwidth(r) * 1.4;
            float a = 0.;
            for (int i = 0; i < 6; i++) {
              float k = fract(uTime * .065 + float(i) / 6.);
              float line = 1. - smoothstep(0., w, abs(r - (.14 + k * .86)));
              a += line * (1. - k) * smoothstep(0., .12, k);
            }
            a += (1. - smoothstep(0., w, abs(r - .1))) * .6;
            gl_FragColor = vec4(uColor, a * uOpacity * smoothstep(1., .82, r));
            #include <colorspace_fragment>
          }`
    });
}

// CSS linear-gradient(148deg, #fff 12%, tint 92%) on a square, as the sheets were painted.
function sheetTexture(tint: string) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(8.7, -5.3, 55.3, 69.3);
    gradient.addColorStop(0.12, '#ffffff');
    gradient.addColorStop(0.92, tint);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 64, 64);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

// A soft rectangular shadow; its core covers the middle 84% of the texture.
function shadowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const g = canvas.getContext('2d')!;
    g.shadowColor = 'rgba(65, 89, 117, 0.5)';
    g.shadowBlur = 7;
    g.shadowOffsetX = 256;
    g.fillRect(10 - 256, 10, 108, 108);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

function circleLine(radius: number, material: LineBasicMaterial) {
    const points = [];
    for (let i = 0; i < 180; i++) {
        const angle = (i / 180) * Math.PI * 2;
        points.push(new Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0));
    }
    return new LineLoop(new BufferGeometry().setFromPoints(points), material);
}

// Layout boxes ignore the depth transforms the scenes apply while they move.
function pageOffset(element: HTMLElement) {
    let x = 0,
        y = 0;
    for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) {
        x += node.offsetLeft;
        y += node.offsetTop;
    }
    return { x, y };
}
function layoutBox(host: HTMLElement, scope: HTMLElement, selector: string) {
    const element = scope.querySelector<HTMLElement>(selector);
    if (!element || !element.offsetWidth) return null;
    const at = pageOffset(element),
        origin = pageOffset(host);
    return {
        element,
        box: { x: at.x - origin.x, y: at.y - origin.y, w: element.offsetWidth, h: element.offsetHeight }
    };
}

export function createFilmWorld({
    host,
    back,
    front,
    onReady,
    onFail
}: {
    host: HTMLElement;
    back: HTMLCanvasElement;
    front: HTMLCanvasElement;
    onReady: () => void;
    onFail: () => void;
}): FilmWorld | null {
    let backRenderer: WebGLRenderer;
    let frontRenderer: WebGLRenderer;
    try {
        backRenderer = new WebGLRenderer({ canvas: back, alpha: true, antialias: true });
    } catch {
        return null;
    }
    try {
        frontRenderer = new WebGLRenderer({ canvas: front, alpha: true, antialias: true });
    } catch {
        backRenderer.dispose();
        return null;
    }
    const resources = new Set<{ dispose(): void }>();
    function keep<T extends { dispose(): void }>(item: T) {
        resources.add(item);
        return item;
    }
    for (const renderer of [backRenderer, frontRenderer]) {
        renderer.setClearColor(0x000000, 0);
        renderer.toneMapping = NeutralToneMapping;
        renderer.autoClear = false;
    }
    backRenderer.localClippingEnabled = true;
    function environment(renderer: WebGLRenderer) {
        const generator = new PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        const target = keep(generator.fromScene(room, 0.035));
        room.dispose();
        generator.dispose();
        return target.texture;
    }
    function light(scene: Scene) {
        const key = new DirectionalLight('#ffffff', 1.5);
        key.position.set(-0.6, 1, 0.9);
        scene.add(key, new HemisphereLight('#ffffff', '#c9d3df', 0.55));
    }

    const flyCam = new PerspectiveCamera(FOV, 1, 1, 40000);
    // The city's own camera never moves in; its picture is zoomed instead. The city never
    // comes close to it, and a farther near plane keeps its streets, lots and shadows
    // apart in the depth buffer.
    const groundCam = new PerspectiveCamera(FOV, 1, 20, 40000);
    const stageCam = new PerspectiveCamera(FOV, 1, 1, 40000);
    const groundScene = new Scene();
    const stageScene = new Scene();
    const heroScene = new Scene();
    const transferScene = new Scene();
    stageScene.environment = environment(backRenderer);
    heroScene.environment = transferScene.environment = environment(frontRenderer);
    for (const scene of [stageScene, heroScene, transferScene]) light(scene);
    // The room's front light sits just above the camera. Tip the room back so the pins'
    // flat faces, as they turn and nod, never mirror it into a white blank.
    heroScene.environmentRotation.set(PIN_ROOM_TILT, 0, 0);
    transferScene.environmentRotation.set(PIN_ROOM_TILT, 0, 0);

    // ----- Opening: the care pin above a breathing little city --------------------------
    const ground = keep(createGround());
    ground.object.visible = false;
    groundScene.add(ground.object);

    const pinGeometry = keep(carePinGeometry());
    const heroPin = new Mesh(
        pinGeometry,
        keep(glossy(ACCENT, { transparent: false, roughness: 0.26, clearcoatRoughness: 0.1 }))
    );
    heroScene.add(heroPin);
    const transferPin = new Mesh(pinGeometry, keep(glossy(ACCENT)));
    transferScene.add(transferPin);

    // ----- Map: once the map has opened, a pin drops onto the hospital -----------------
    const markerScene = new Scene();
    markerScene.environment = transferScene.environment;
    markerScene.environmentRotation.set(PIN_ROOM_TILT, 0, 0);
    light(markerScene);
    const markerPin = new Mesh(pinGeometry, keep(glossy(ACCENT)));
    const flat = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    const markerShadow = new Mesh(
        keep(new CircleGeometry(1, 48)),
        keep(
            new MeshBasicMaterial({
                ...flat,
                map: keep(
                    radialTexture([
                        [0, 'rgba(22, 42, 72, 0.5)'],
                        [0.5, 'rgba(22, 42, 72, 0.2)'],
                        [1, 'rgba(22, 42, 72, 0)']
                    ])
                )
            })
        )
    );
    const ringGeometry = keep(new RingGeometry(0.92, 1, 72));
    const markerRings = [0, 1].map(
        () => new Mesh(ringGeometry, keep(new MeshBasicMaterial({ ...flat, color: '#3a68b5' })))
    );
    markerScene.add(markerShadow, ...markerRings, markerPin);
    // When the pin was let go (or -1).
    let dropAt = -1;
    let markerBusy = false;
    let pinFrame: HTMLElement | null = null;
    const handledMaps = new WeakSet<Element>();

    function claimMapPin(frame: HTMLElement | null) {
        if (frame === pinFrame) return;
        pinFrame?.removeAttribute('data-film-pin');
        pinFrame = frame;
        pinFrame?.setAttribute('data-film-pin', 'true');
    }

    // ----- Chapter set pieces ----------------------------------------------------------
    const piece = () => {
        const group = new Group();
        stageScene.add(group);
        return group;
    };
    const bubble = keep(bubbleGeometry());
    const plus = keep(plusGeometry());
    const star = keep(starGeometry());
    const heart = keep(heartGeometry());
    const sphere = keep(new SphereGeometry(1, 32, 20));
    const plane = keep(new PlaneGeometry(1, 1));

    // AI consultation: sound rings and two chat bubbles around the console.
    const chat = piece();
    const ripple = new Mesh(plane, keep(rippleMaterial('#8fa4c2')));
    const askBubble = new Group();
    const askBody = new Group();
    askBody.add(new Mesh(bubble, keep(glossy('#3a68b5'))));
    const typing = [0, 1, 2].map((i) => {
        const dot = new Mesh(sphere, keep(glossy('#ffffff', { roughness: 0.2 })));
        dot.position.set((i - 1) * 0.46, 0, 0.34);
        dot.scale.setScalar(0.13);
        askBody.add(dot);
        return dot;
    });
    askBubble.add(askBody);
    const answerBubble = new Group();
    const answerBody = new Group();
    const answerMark = new Mesh(plus, keep(glossy('#3a68b5')));
    answerMark.scale.setScalar(0.27);
    answerMark.position.z = 0.3;
    answerBody.add(new Mesh(bubble, keep(glossy('#e9f0fa', { roughness: 0.22 }))), answerMark);
    answerBubble.add(answerBody);
    chat.add(ripple, askBubble, answerBubble);

    // Recommendation reasons: a magnifier over the card sending out scan pulses.
    const reasons = piece();
    const lens = new Group();
    const rim = new Mesh(keep(new TorusGeometry(1, 0.13, 24, 72)), keep(glossy('#4a78c2')));
    const glass = new Mesh(
        keep(new CircleGeometry(0.93, 64)),
        keep(
            glossy('#dfeafa', {
                opacity: 0.34,
                roughness: 0.05,
                iridescence: 0.8,
                side: DoubleSide,
                depthWrite: false
            })
        )
    );
    const handle = new Mesh(keep(new CapsuleGeometry(0.16, 1.1, 8, 20)), keep(glossy('#2c4f86')));
    handle.position.set(0.95, -0.95, 0);
    handle.rotation.z = Math.PI / 4;
    lens.add(rim, glass, handle);
    const scan = new Group();
    const scanRings = [0, 1, 2].map(() => {
        const ring = circleLine(
            1,
            keep(new LineBasicMaterial({ color: '#6d8fc4', transparent: true, opacity: 0.55 }))
        );
        keep(ring.geometry);
        scan.add(ring);
        return ring;
    });
    reasons.add(scan, lens);

    // Doctors: an open clinic doorway with daylight and floating crosses.
    const doctors = piece();
    const doorway = new Mesh(
        keep(archGeometry(0.1)),
        keep(new MeshStandardMaterial({ color: '#fbfcfe', roughness: 0.48, transparent: true }))
    );
    const daylight = new Mesh(
        keep(new CircleGeometry(1, 64)),
        keep(
            new MeshBasicMaterial({
                map: keep(
                    radialTexture([
                        [0, 'rgba(255,255,255,0.95)'],
                        [0.55, 'rgba(236,243,251,0.5)'],
                        [1, 'rgba(236,243,251,0)']
                    ])
                ),
                transparent: true,
                depthWrite: false,
                toneMapped: false
            })
        )
    );
    doctors.add(daylight, doorway);
    const crosses = ['#3a68b5', '#c9d8ef', '#7fa3d9'].map((color) => {
        const mesh = new Mesh(plus, keep(glossy(color)));
        doctors.add(mesh);
        return mesh;
    });

    // Booking: calendar sheets fanning out behind the ticket and a small clock.
    const booking = piece();
    const shadow = keep(shadowTexture());
    const paperClip = new Plane(new Vector3(0, 1, 0), 1e9);
    const clipped = { clippingPlanes: [paperClip] };
    const edgeMaterial = keep(
        new MeshBasicMaterial({ color: '#bdc9d6', transparent: true, ...clipped })
    );
    const sheets = ['#dce5f0', '#e5ecf4', '#f0f3f7'].map((tint) => {
        const pivot = new Group();
        const paper = new Group();
        const face = new Mesh(
            new RoundedBoxGeometry(1, 1, 1, 3, 0.1),
            keep(
                new MeshStandardMaterial({
                    map: keep(sheetTexture(tint)),
                    roughness: 0.7,
                    envMapIntensity: 0.55,
                    transparent: true,
                    ...clipped
                })
            )
        );
        // A one-pixel rim and a soft shadow, like the CSS sheets had.
        const edge = new Mesh(new RoundedBoxGeometry(1, 1, 1, 3, 0.1), edgeMaterial);
        edge.position.z = -2.5;
        const drop = new Mesh(
            plane,
            keep(
                new MeshBasicMaterial({
                    map: shadow,
                    transparent: true,
                    depthWrite: false,
                    opacity: 0.6,
                    ...clipped
                })
            )
        );
        paper.add(drop, edge, face);
        pivot.add(paper);
        booking.add(pivot);
        return { pivot, paper, face, edge, drop, base: new Vector3(), size: new Vector2() };
    });
    const clock = new Group();
    const clockFace = new Mesh(keep(new CylinderGeometry(1, 1, 0.34, 64)), keep(glossy('#ffffff')));
    clockFace.rotation.x = Math.PI / 2;
    const clockRim = new Mesh(keep(new TorusGeometry(1, 0.16, 24, 80)), keep(glossy('#3a68b5')));
    const handMaterial = keep(glossy('#20364f'));
    const handGeometry = keep(new CapsuleGeometry(0.06, 1, 4, 12));
    const hands = [0.72, 0.48].map((length) => {
        const hand = new Group();
        const mesh = new Mesh(handGeometry, handMaterial);
        mesh.scale.set(1, length, 1);
        mesh.position.set(0, length / 2, 0.22);
        hand.add(mesh);
        clock.add(hand);
        return hand;
    });
    for (const side of [-1, 1]) {
        const bell = new Mesh(sphere, keep(glossy('#3a68b5')));
        bell.scale.set(0.34, 0.22, 0.22);
        bell.position.set(side * 0.62, 0.92, -0.05);
        bell.rotation.z = -side * 0.6;
        clock.add(bell);
    }
    clock.add(clockFace, clockRim);
    booking.add(clock);

    // Reviews and likes: in place of a scatter, one puffy object in the blue of the rating
    // and like icons and a small pale one, tucked behind opposite corners of the cards.
    // Offsets are in object sizes from a corner of the anchor box.
    type Accent = { x: number; y: number; dx: number; dy: number; size: number; turn: number };
    const accents = (geometry: BufferGeometry, group: Group) => (_spot: Accent, i: number) => {
        const mesh = new Mesh(geometry, keep(glossy(i ? '#c9d8ef' : '#3a68b5', { roughness: 0.26 })));
        group.add(mesh);
        return mesh;
    };
    const reviews = piece();
    const starSpots: Accent[] = [
        { x: 1, y: 0, dx: 0.12, dy: -0.08, size: 1, turn: 0.3 },
        { x: 0, y: 0.72, dx: -0.55, dy: 0, size: 0.48, turn: -0.45 }
    ];
    const stars = starSpots.map(accents(star, reviews));
    const likes = piece();
    const heartSpots: Accent[] = [
        { x: 1, y: 0, dx: 0.1, dy: -0.02, size: 1, turn: -0.35 },
        { x: 0, y: 0.78, dx: -0.6, dy: 0, size: 0.46, turn: 0.5 }
    ];
    const hearts = heartSpots.map(accents(heart, likes));

    // ----- Layout ----------------------------------------------------------------------
    let width = 0,
        height = 0,
        distance = 1;
    let cityWidth = 0,
        cityHeight = 0;
    let layoutDirty = true;
    const anchors: Record<string, Box | undefined> = {};
    const anchorSelectors: Record<string, string> = {
        chat: '.ls-chat',
        reasons: '.sc-reason-sheet',
        doctors: '.ls-staff',
        booking: '.ls-ticket',
        reviews: '.sc-reviews-stage .vr-stage',
        likes: '.sc-likes-stage .vr-stage',
        bookCaption: ".film-word-frame[data-pane='book']"
    };
    const scope = host.closest<HTMLElement>('.film-screen') ?? host;
    const observed = new Set<Element>();
    const resizeObserver = new ResizeObserver(() => {
        layoutDirty = true;
        schedule();
    });
    const toWorld = (x: number, y: number, z = 0) => new Vector3(x - width / 2, height / 2 - y, z);
    // Where a point at depth z must stand to cover the screen point (x, y), and how much
    // larger it must be there.
    const depthScale = (z: number) => (distance - z) / distance;
    const toDepth = (x: number, y: number, z: number) =>
        toWorld(x, y).multiplyScalar(depthScale(z)).setZ(z);

    // The hospital on the live map: the map keeps its marker at the centre of the tiles.
    // While the map cannot load, the pin icon of its status message stands in its place.
    function hospitalPoint() {
        const frame = scope.querySelector<HTMLElement>('.sc-map-stage .hospital-map-frame');
        if (!frame) return null;
        const canvas = frame.querySelector('.hospital-map-canvas');
        // A moved map keeps its own marker, including after revisiting this chapter.
        if (canvas && handledMaps.has(canvas)) return null;
        const area = host.getBoundingClientRect();
        const status = frame.querySelector('.hospital-map-status');
        if (status) {
            const icon = status.querySelector(':scope > svg.lucide-map-pin')?.getBoundingClientRect();
            if (!icon?.width) return null;
            return toWorld(icon.x + icon.width / 2 - area.x, icon.bottom - icon.height * 0.08 - area.y);
        }
        const tiles = frame.querySelector('.hospital-map-canvas')?.getBoundingClientRect();
        if (!tiles?.width) return null;
        return toWorld(tiles.x + tiles.width / 2 - area.x, tiles.y + tiles.height / 2 - area.y);
    }

    function resize() {
        const nextWidth = Math.max(1, host.clientWidth);
        const nextHeight = Math.max(1, host.clientHeight);
        if (nextWidth === width && nextHeight === height) return;
        width = nextWidth;
        height = nextHeight;
        const density = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(3.2e6 / (width * height)));
        for (const renderer of [backRenderer, frontRenderer]) {
            renderer.setPixelRatio(density);
            renderer.setSize(width, height, false);
        }
        distance = height / 2 / Math.tan((FOV * Math.PI) / 360);
        for (const camera of [flyCam, stageCam, groundCam]) {
            camera.aspect = width / height;
            camera.far = distance * 30;
            camera.updateProjectionMatrix();
        }
        stageCam.position.set(0, 0, distance);
        stageCam.lookAt(0, 0, 0);
        stageCam.updateMatrixWorld();
        // The city is laid out for the window, not for the film, which grows while the
        // opening poster opens. Rebuilding it then would reshuffle its blocks under the
        // pin on every frame, so only a real change of window size rebuilds it.
        const roomWidth = Math.max(width, innerWidth),
            roomHeight = Math.max(height, innerHeight);
        if (
            !cityWidth ||
            Math.abs(roomWidth / cityWidth - 1) > 0.2 ||
            Math.abs(roomHeight / cityHeight - 1) > 0.2
        ) {
            cityWidth = roomWidth;
            cityHeight = roomHeight;
            ground.resize(cityWidth, cityHeight);
        }
    }

    function layout() {
        layoutDirty = false;
        resize();
        const seen = new Set<Element>();
        for (const [name, selector] of Object.entries(anchorSelectors)) {
            const found = layoutBox(host, scope, selector);
            anchors[name] = found?.box;
            if (found) {
                seen.add(found.element);
                if (!observed.has(found.element)) resizeObserver.observe(found.element);
            }
        }
        for (const element of observed) if (!seen.has(element)) resizeObserver.unobserve(element);
        observed.clear();
        for (const element of seen) observed.add(element);
        const unit = Math.min(width, height);
        const portrait = width <= 760 && height > width;
        const inside = (x: number, margin: number) => Math.min(width - margin, Math.max(margin, x));

        const console = anchors.chat;
        if (console) {
            const size = Math.max(150, console.w * 1.25);
            ripple.scale.set(size * 2, size * 2, 1);
            ripple.position.copy(toWorld(console.x + console.w / 2, console.y + console.h * 0.92, -40));
            ripple.rotation.x = -1.18;
            const bubbleSize = Math.min(64, Math.max(30, console.w * 0.075));
            askBubble.scale.setScalar(bubbleSize);
            askBubble.position.copy(
                toWorld(
                    inside(console.x + bubbleSize * 0.15, bubbleSize * 1.45),
                    console.y + bubbleSize * 0.15,
                    70
                )
            );
            answerBubble.scale.set(-bubbleSize * 0.82, bubbleSize * 0.82, bubbleSize * 0.82);
            const roomRight = console.x + console.w + bubbleSize * 1.6 <= width;
            answerBubble.position.copy(
                roomRight
                    ? toWorld(console.x + console.w + bubbleSize * 0.75, console.y + console.h * 0.56, 60)
                    : toWorld(
                          inside(console.x + console.w - bubbleSize * 0.9, bubbleSize),
                          console.y + console.h + bubbleSize * 0.8,
                          60
                      )
            );
        }

        const sheet = anchors.reasons;
        if (sheet) {
            // On a phone the card fills the width, so a smaller lens sits on its corner,
            // below the caption.
            const radius = portrait ? 24 : Math.min(78, Math.max(34, sheet.w * 0.085));
            lens.scale.setScalar(radius);
            scan.userData.reach = portrait ? 0.7 : 1.5;
            lens.position.copy(
                toWorld(
                    inside(sheet.x + sheet.w + radius * 0.05, radius * 1.5),
                    sheet.y + radius * (portrait ? -0.1 : 0.45),
                    90
                )
            );
            scan.scale.setScalar(radius);
            scan.position.copy(lens.position).add(new Vector3(0, 0, -50));
        }

        const staff = anchors.doctors;
        if (staff) {
            const half = Math.min(520, Math.max(220, width * 0.29));
            // Both edges of the arch stay in the gap above the staff heading.
            const apex = staff.y - Math.min(66, height * 0.07);
            const grow = depthScale(-320);
            doorway.scale.setScalar(half * grow);
            doorway.position.copy(toDepth(staff.x + staff.w / 2, apex + half * 1.3, -320));
            daylight.scale.setScalar(half * 1.05 * grow);
            daylight.position.copy(doorway.position).add(new Vector3(0, half * 0.12 * grow, -10));
            const size = Math.min(38, Math.max(20, unit * 0.034));
            const spots = [
                [staff.x - size * 1.2, staff.y + size * 0.6, 60, 1],
                [staff.x + staff.w + size * 0.9, staff.y - size * 0.2, 30, 0.8],
                [staff.x + staff.w + size * 1.6, staff.y + staff.h * 0.72, 90, 0.6]
            ];
            crosses.forEach((mesh, i) => {
                const [x, y, z, scale] = spots[i];
                mesh.scale.setScalar(size * scale);
                mesh.userData.rest = toWorld(inside(x, size * 1.1), y, z);
            });
        }

        const ticket = anchors.booking;
        if (ticket) {
            const w = ticket.w * 1.11,
                h = ticket.h * 1.15;
            sheets.forEach((sheet, i) => {
                if (sheet.size.x !== w || sheet.size.y !== h) {
                    sheet.face.geometry.dispose();
                    sheet.face.geometry = new RoundedBoxGeometry(w, h, 4, 3, 14);
                    sheet.edge.geometry.dispose();
                    sheet.edge.geometry = new RoundedBoxGeometry(w + 2.4, h + 2.4, 2, 3, 15.2);
                    sheet.drop.scale.set(w / 0.84, h / 0.84, 1);
                    sheet.drop.position.set(0, -9, -8);
                    sheet.size.set(w, h);
                }
                // CSS turned each sheet around 30% 70% of its own box.
                sheet.base.copy(toWorld(ticket.x + ticket.w * 0.253, ticket.y + ticket.h * 0.745));
                sheet.paper.position.set(w * 0.2, h * 0.2, -30 - i * 26);
            });
            const radius = portrait ? 32 : Math.min(62, Math.max(30, ticket.h * 0.12));
            clock.scale.setScalar(radius);
            clock.position.copy(
                portrait
                    ? toWorld(
                          inside(ticket.x + ticket.w - radius * 0.6, radius * 1.3),
                          ticket.y + ticket.h + radius * 0.2,
                          110
                      )
                    : toWorld(ticket.x + ticket.w - radius * 0.1, ticket.y + radius * 0.05, 110)
            );
            // Keep the fanned sheets off the copy, as the CSS mask did: below the caption
            // on a phone, left of it elsewhere.
            const caption = anchors.bookCaption;
            if (!caption) paperClip.set(new Vector3(0, 1, 0), 1e9);
            else if (portrait) {
                const line = toWorld(0, caption.y + caption.h + 13);
                paperClip.normal.set(0, -distance, -line.y).normalize();
                paperClip.constant = -paperClip.normal.dot(line.setX(0));
            } else {
                const line = toWorld(caption.x - 4, 0);
                paperClip.normal.set(-distance, 0, -line.x).normalize();
                paperClip.constant = -paperClip.normal.dot(line.setY(0));
            }
        }

        const placeAccents = (meshes: Mesh[], spots: Accent[], box: Box | undefined, size: number) => {
            if (!box) return;
            meshes.forEach((mesh, i) => {
                const spot = spots[i];
                const own = size * spot.size;
                mesh.userData.size = own;
                mesh.userData.rest = toWorld(
                    inside(box.x + box.w * spot.x + own * spot.dx, own * 1.5),
                    box.y + box.h * spot.y + own * spot.dy,
                    i ? 30 : -20
                );
            });
        };
        const ratings = anchors.reviews,
            reader = anchors.likes;
        // On a narrow screen the accents follow its width, so they never crowd the cards.
        const accentCap = Math.max(36, width * 0.11);
        if (ratings) placeAccents(stars, starSpots, ratings, Math.min(64, accentCap, Math.max(30, ratings.h * 0.17)));
        if (reader) placeAccents(hearts, heartSpots, reader, Math.min(58, accentCap, Math.max(28, reader.h * 0.2)));
    }

    // ----- Frame -----------------------------------------------------------------------
    let state: FilmState = {
        opening: 0,
        progress: 0,
        consultTravel: 0,
        origin: { x: 0.53, y: 0.66, diameter: 17 }
    };
    let time = 0;
    let yaw = 0;
    // Where a mouse is over the film, from -1 to 1 on each axis.
    const lean = new Vector2();
    const leanTarget = new Vector2();
    let sway = 1;
    let lastPhase = -1;
    let announced = false;
    let disposed = false;

    function stageMotion(group: Group, enter: number, exit: number) {
        group.position.set(
            0,
            (1 - enter) * -0.16 * height + exit * 0.14 * height,
            (1 - enter) * -180 + exit * 120
        );
        group.rotation.x = (1 - enter) * 0.22 - exit * 0.18;
        return fade(group, enter * (1 - exit));
    }

    // The pin stands where the opening poster drew it; the camera then flies through its cross.
    function placeHero(progress: number, opening: number) {
        const stage = host.querySelector<HTMLElement>('.fv-sculpture-stage');
        const film = progress < 0.86 ? stage?.getBoundingClientRect() : undefined;
        if (!film || !film.width) {
            heroPin.visible = ground.object.visible = false;
            return;
        }
        const area = host.getBoundingClientRect();
        const radius = POSTER.radius * film.width;
        const tip = toWorld(
            film.x - area.x + POSTER.holeX * film.width,
            film.y - area.y + POSTER.tipY * film.height
        );
        ground.place(tip, radius);
        // The pin hovers a little above its tip.
        const hover = radius * (0.08 + 0.05 * Math.sin(time * 1.25));
        heroPin.position.copy(tip).add(new Vector3(0, hover + PIN_TIP * radius, 0));
        heroPin.scale.setScalar(radius);
        // Like the original film it turns back and forth on a seven-second loop and
        // nods a little, glancing toward a mouse; it settles facing the camera before
        // the fly-through.
        const turn = (time * Math.PI * 2) / 7;
        heroPin.rotation.set(
            0.04 + sway * (0.09 * Math.sin(turn + 1.2) + 0.12 * lean.y),
            yaw + sway * 0.3 * lean.x,
            0.05 * sway * Math.sin(turn * 0.5 + 0.3)
        );
        heroPin.visible = progress < 0.83;
        const uniforms = ground.uniforms;
        uniforms.uLift.value = hover / radius;
        uniforms.uYaw.value = yaw;
        uniforms.uOpacity.value = (1 - 0.12 * ease(opening)) * (1 - smooth(0.55, 0.73, progress));
        ground.object.visible = progress < 0.73;

        // Move along the line through the hole so it keeps its place, then aim at it.
        const hole = heroPin.position.clone().add(new Vector3(0, PIN_HOLE_Y * radius, 0));
        const scale = (1 + 0.11 * ease(opening)) * 160 ** ease(progress / 0.83);
        const aim = ease(progress / 0.34);
        flyCam.position.copy(hole).addScaledVector(new Vector3(0, 0, distance).sub(hole), 1 / scale);
        const toward = hole.clone().sub(flyCam.position).normalize();
        const look = new Vector3(0, 0, -1).lerp(toward, aim).normalize();
        flyCam.up.set(0, 1, 0);
        flyCam.lookAt(flyCam.position.clone().add(look));
        flyCam.rotateZ(((-5 * Math.PI) / 180) * ease(opening) * (1 - aim));
        flyCam.updateMatrixWorld();

        // The city is zoomed like a picture about the hole, as the original poster was:
        // flying a camera into a tilted city would stretch its near blocks and twist it.
        // Seen from where the flying camera started, points at the pin's depth (its tip
        // among them) only grow about the hole, so the zoomed picture, turned the way the
        // flying camera turns, puts them where that camera does and the pin keeps
        // standing on its tip. A mouse leans the city by turning its camera about the tip.
        groundCam.position.set(0, 0, distance);
        groundCam.quaternion.identity();
        if (lean.lengthSq() > 1e-6) {
            const tilt = new Quaternion().setFromEuler(
                new Euler(-lean.y * 0.05, -lean.x * 0.08, 0, 'YXZ')
            );
            groundCam.position.sub(tip).applyQuaternion(tilt).add(tip);
            groundCam.quaternion.copy(tilt);
        }
        groundCam.updateMatrixWorld();
        groundCam.updateProjectionMatrix();
        const lens = groundCam.projectionMatrix.clone();
        const still = hole.clone().project(stageCam);
        // prettier-ignore
        const zoom = new Matrix4().set(
            scale, 0, 0, (1 - scale) * still.x,
            0, scale, 0, (1 - scale) * still.y,
            0, 0, 1, 0,
            0, 0, 0, 1
        );
        const aimTurn = new Matrix4().makeRotationFromQuaternion(flyCam.quaternion.clone().invert());
        groundCam.projectionMatrix
            .copy(lens)
            .multiply(aimTurn)
            .multiply(lens.clone().invert())
            .multiply(zoom)
            .multiply(lens);
        groundCam.projectionMatrixInverse.copy(groundCam.projectionMatrix).invert();

        // Publish the opening so the conversation shows through the cross. Until the
        // first frame is on screen, the poster keeps its own opening.
        if (!announced) return;
        const center = hole.clone().project(flyCam);
        const right = new Vector3(1, 0, 0).applyQuaternion(flyCam.quaternion);
        const edge = hole.clone().addScaledVector(right, radius * 0.67).project(flyCam);
        const r = Math.hypot(((edge.x - center.x) / 2) * width, ((edge.y - center.y) / 2) * height);
        host.style.setProperty('--portal-x', (((center.x + 1) / 2) * width).toFixed(1) + 'px');
        host.style.setProperty('--portal-y', (((1 - center.y) / 2) * height).toFixed(1) + 'px');
        host.style.setProperty('--portal-r', (center.z < 1 ? r : 1e5).toFixed(1) + 'px');
    }

    function render(delta: number) {
        const { opening, progress, consultTravel, origin } = state;
        const phase = Math.round(progress);
        if (phase !== lastPhase) {
            lastPhase = phase;
            layoutDirty = true;
        }
        if (layoutDirty) layout();
        const entering = consultTravel >= 0.24;
        const turn = (time * Math.PI * 2) / 7;
        const target = entering ? 0 : 0.56 * Math.sin(turn) + 0.08 * Math.sin(turn * 2 + 0.6);
        const settle = 1 - Math.exp(-delta * (entering ? 5 : 3));
        yaw += (target - yaw) * settle;
        sway += ((entering ? 0 : 1) - sway) * settle;
        // The mouse leans the opening shot only; once the camera starts toward the
        // cross, the city keeps the lean it has instead of turning back while it zooms.
        if (progress < 0.001) lean.lerp(leanTarget, 1 - Math.exp(-delta * 3.5));
        placeHero(progress, opening);

        // AI consultation.
        if (stageMotion(chat, smooth(0.62, 0.95, progress), smooth(1.32, 1.8, progress))) {
            const uniforms = (ripple.material as ShaderMaterial).uniforms;
            uniforms.uTime.value = time;
            uniforms.uOpacity.value = (ripple.material as ShaderMaterial).opacity;
            askBubble.rotation.set(0.1, 0.35 + 0.18 * Math.sin(time * 0.7), 0.06);
            answerBubble.rotation.set(0.12, -0.3 + 0.16 * Math.sin(time * 0.6 + 1), -0.05);
            askBody.position.y = 0.06 * Math.sin(time * 1.3);
            answerBody.position.y = 0.06 * Math.sin(time * 1.1 + 2);
            typing.forEach((dot, i) => {
                dot.position.y = Math.max(0, Math.sin(time * 5 - i * 0.8)) * 0.12;
            });
        }

        // Recommendation reasons.
        if (stageMotion(reasons, smooth(1.3, 1.92, progress), smooth(2.05, 2.42, progress))) {
            lens.rotation.set(
                0.25 + 0.08 * Math.sin(time * 0.8),
                -0.45 + 0.2 * Math.sin(time * 0.5),
                0.1
            );
            scan.rotation.copy(lens.rotation);
            scanRings.forEach((ring, i) => {
                const pulse = (time * 0.32 + i / 3) % 1;
                ring.scale.setScalar(1.1 + (scan.userData.reach as number) * pulse);
                (ring.material as Material).opacity *= (1 - pulse) * smooth(0, 0.15, pulse);
            });
        }

        // Doctors.
        if (stageMotion(doctors, smooth(3.25, 3.92, progress), smooth(4.3, 4.85, progress))) {
            doorway.rotation.y = 0.12 * Math.sin(time * 0.25);
            crosses.forEach((mesh, i) => {
                const rest = mesh.userData.rest as Vector3 | undefined;
                if (rest) mesh.position.set(rest.x, rest.y + 7 * Math.sin(time * 1.1 + i * 2), rest.z);
                mesh.rotation.set(0.3 * Math.sin(time * 0.5 + i), time * (0.35 + 0.1 * i), 0.2 * i);
            });
        }

        // Booking.
        if (stageMotion(booking, smooth(4.22, 4.9, progress), smooth(5.17, 5.6, progress))) {
            const reveal = smooth(-0.66, -0.025, progress - 5);
            const opens = [ease((progress - 4.24) / 0.54), reveal, clamp01((reveal - 0.2) / 0.8)];
            const rests = [
                [-0.06, -0.04, -18],
                [-0.01, 0.01, -5],
                [0.03, 0.08, 9]
            ];
            sheets.forEach((sheet, i) => {
                const open = opens[i];
                const [x, y, angle] = rests[i];
                sheet.pivot.rotation.set(
                    0.25 * (1 - open),
                    -0.35 * (1 - open),
                    (-(24 * (1 - open) + angle * open) * Math.PI) / 180
                );
                sheet.pivot.position.set(
                    sheet.base.x + sheet.size.x * lerp(-0.34, x, open),
                    sheet.base.y - sheet.size.y * lerp(0.32, y, open),
                    0
                );
            });
            hands[0].rotation.z = -time * 0.9;
            hands[1].rotation.z = -time * 0.075 - 1.2;
            clock.rotation.set(
                0.12,
                -0.35 + 0.15 * Math.sin(time * 0.6),
                0.12 * Math.sin(time * 3.2) * Math.max(0, Math.sin(time * 0.7))
            );
        }

        // Visit reviews and likes: each object turns in from its side, settles facing the
        // reader, then only drifts. The blue heart gives a small beat now and then.
        const settleAccents = (meshes: Mesh[], spots: Accent[], chapter: number) => {
            meshes.forEach((mesh, i) => {
                const settle = ease(smooth(-0.75 + i * 0.1, -0.12 + i * 0.1, progress - chapter));
                const rest = mesh.userData.rest as Vector3 | undefined;
                const size = (mesh.userData.size as number) || 40;
                if (rest) mesh.position.set(rest.x, rest.y + size * 0.08 * Math.sin(time * 0.8 + i * 2.2), rest.z);
                const beat = meshes === hearts && !i ? 0.045 * Math.max(0, Math.sin(time * 2.2)) ** 12 : 0;
                mesh.scale.setScalar(size * (0.72 + 0.28 * settle + beat));
                mesh.rotation.set(
                    0.18 * Math.sin(time * 0.45 + i),
                    spots[i].turn + (1 - settle) * 1.4 + 0.22 * Math.sin(time * 0.38 + i * 1.7),
                    -0.12 + 0.06 * Math.sin(time * 0.5 + i)
                );
            });
        };
        if (stageMotion(reviews, smooth(5.25, 5.95, progress), smooth(6.17, 6.55, progress))) {
            settleAccents(stars, starSpots, 6);
        }
        if (stageMotion(likes, smooth(6.25, 6.95, progress), 0)) settleAccents(hearts, heartSpots, 7);

        // The small pin flies from the card to the middle of the unfolding map.
        const travel = ease((progress - 2) / 0.83);
        const pinFlight = progress > 2.001 && progress < 2.65;
        transferPin.visible = pinFlight;
        if (pinFlight) {
            const size = (origin.diameter / 2) * (1 + 1.6 * Math.sin(Math.PI * travel) + 0.48 * travel);
            transferPin.position
                .copy(toWorld(origin.x * width, origin.y * height))
                .lerp(new Vector3(), travel)
                .add(new Vector3(0, size * 0.4, 120 * Math.sin(Math.PI * travel)));
            transferPin.scale.setScalar(size * 0.55);
            transferPin.rotation.set(0.1, travel * Math.PI * 2, 0);
            (transferPin.material as Material).opacity = 1 - smooth(2.15, 2.53, progress);
        }

        // Once the map has opened, a pin drops onto the hospital with a ripple. It steps
        // aside when the visitor takes hold of the map, since the map's own marker moves.
        const point = progress > 2.88 && progress < 3.6 ? hospitalPoint() : null;
        if (!point) dropAt = -1;
        // It drops only while the map is fully in view, also when coming back up to it.
        else if (dropAt < 0 && progress < 3.2) dropAt = time;
        let markerShown = false;
        markerBusy = false;
        if (point && dropAt >= 0) {
            const t = animating() ? time - dropAt : 9;
            const r = Math.min(29, Math.max(19, Math.min(width, height) * 0.029));
            const fall = clamp01(t / 0.42);
            const landed = Math.max(0, t - 0.42);
            const bounce = t < 0.42 ? 0 : 12 * Math.exp(-7 * landed) * Math.abs(Math.sin(9 * landed));
            const squash = t < 0.42 ? 0 : 0.17 * Math.exp(-8 * landed) * Math.cos(15 * landed);
            const leave = smooth(3.22, 3.5, progress);
            const shown = (1 - leave) * smooth(0, 0.06, t);
            markerShown = shown > 0.002;
            markerBusy = markerShown && t < 2.2;
            const lift = (1 - fall * fall) * Math.min(260, height * 0.32) + bounce + 46 * leave;
            // Squashing about its middle would lift the tip; keep the tip on the map.
            markerPin.position.copy(point).add(new Vector3(0, PIN_TIP * r * (1 - squash) + lift, 0));
            markerPin.scale.set(r * (1 + squash * 0.6), r * (1 - squash), r * (1 + squash * 0.6));
            const idle = smooth(1, 1.8, t);
            // It comes to rest turned a little, so its bevel shows it standing up.
            markerPin.rotation.set(0.06, (1 - fall) * 2.4 - 0.22 + idle * 0.3 * Math.sin(time * 0.9), 0);
            (markerPin.material as Material).opacity = shown;
            const near = 0.35 + 0.65 * fall * fall;
            markerShadow.position.copy(point);
            markerShadow.scale.set(r * 1.3 * (0.55 + 0.45 * near), r * 0.44 * (0.55 + 0.45 * near), 1);
            (markerShadow.material as Material).opacity = shown * near * (1 - 0.6 * leave);
            for (const [i, ring] of markerRings.entries()) {
                const age = landed - i * 0.17;
                const spread = clamp01(age / 1.1);
                const grow = 1 - (1 - spread) ** 3;
                ring.visible = t >= 0.42 && age > 0 && spread < 1;
                ring.position.copy(point);
                ring.scale.set(r * (0.6 + 3.6 * grow), r * (0.6 + 3.6 * grow) * 0.46, 1);
                (ring.material as Material).opacity = shown * 0.55 * (1 - spread) ** 1.5;
            }
        }

        backRenderer.clear();
        if (ground.object.visible) backRenderer.render(groundScene, groundCam);
        backRenderer.clearDepth();
        backRenderer.render(stageScene, stageCam);
        frontRenderer.clear();
        if (heroPin.visible) frontRenderer.render(heroScene, flyCam);
        if (pinFlight) {
            frontRenderer.clearDepth();
            frontRenderer.render(transferScene, stageCam);
        }
        if (markerShown) {
            frontRenderer.clearDepth();
            frontRenderer.render(markerScene, stageCam);
        }
        claimMapPin(
            markerShown
                ? scope.querySelector<HTMLElement>('.sc-map-stage .hospital-map-frame')
                : null
        );
        if (!announced) {
            announced = true;
            onReady();
        }
    }

    // ----- Scheduling ------------------------------------------------------------------
    let frame = 0;
    let playing = true;
    let onScreen = true;
    let dirty = true;
    let previous = 0;
    const animating = () => playing && onScreen && !document.hidden;
    function tick(now: number) {
        frame = 0;
        if (disposed) return;
        // The opening pin and a landing pin move at full rate; other scenes idle at 30 fps.
        const interval = state.progress < 0.9 || markerBusy ? 0 : 1000 / 30 - 2;
        if (dirty || (animating() && now - previous >= interval)) {
            const elapsed = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
            if (animating()) time += elapsed;
            previous = now;
            dirty = false;
            render(elapsed);
        }
        if (animating() || dirty) frame = requestAnimationFrame(tick);
    }
    function schedule() {
        dirty = true;
        if (!frame && !disposed) frame = requestAnimationFrame(tick);
    }
    function wake() {
        previous = 0;
        schedule();
    }

    resizeObserver.observe(host);
    const visibility = new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        wake();
    });
    visibility.observe(host);
    document.addEventListener('visibilitychange', wake);
    function lost(event: Event) {
        event.preventDefault();
        onFail();
    }
    back.addEventListener('webglcontextlost', lost);
    front.addEventListener('webglcontextlost', lost);

    // Taking hold of the live map moves its marker, so the 3D pin steps aside.
    function grab(event: Event) {
        const target = event.target as Element | null;
        const canvas = target?.closest?.('.hospital-map-canvas');
        if (!canvas) return;
        handledMaps.add(canvas);
        schedule();
    }
    host.addEventListener('pointerdown', grab, true);
    host.addEventListener('wheel', grab, { capture: true, passive: true });
    // Only a mouse leans the opening; touch keeps it still.
    const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
    function pointer(event: PointerEvent) {
        if (event.pointerType !== 'mouse' || !finePointer.matches) return;
        const area = host.getBoundingClientRect();
        if (!area.width || !area.height) return;
        const x = ((event.clientX - area.x) / area.width) * 2 - 1;
        const y = ((event.clientY - area.y) / area.height) * 2 - 1;
        leanTarget.set(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
    }
    function release() {
        leanTarget.set(0, 0);
    }
    window.addEventListener('pointermove', pointer, { passive: true });
    document.documentElement.addEventListener('mouseleave', release);
    window.addEventListener('blur', release);

    schedule();

    return {
        update(next) {
            state = next;
            schedule();
        },
        setPlaying(value) {
            playing = value;
            wake();
        },
        dispose() {
            disposed = true;
            claimMapPin(null);
            cancelAnimationFrame(frame);
            resizeObserver.disconnect();
            visibility.disconnect();
            document.removeEventListener('visibilitychange', wake);
            back.removeEventListener('webglcontextlost', lost);
            front.removeEventListener('webglcontextlost', lost);
            host.removeEventListener('pointerdown', grab, true);
            host.removeEventListener('wheel', grab, true);
            window.removeEventListener('pointermove', pointer);
            document.documentElement.removeEventListener('mouseleave', release);
            window.removeEventListener('blur', release);
            for (const property of ['--portal-x', '--portal-y', '--portal-r']) {
                host.style.removeProperty(property);
            }
            for (const sheet of sheets) {
                sheet.face.geometry.dispose();
                sheet.edge.geometry.dispose();
            }
            for (const item of resources) item.dispose();
            backRenderer.dispose();
            frontRenderer.dispose();
        }
    };
}
