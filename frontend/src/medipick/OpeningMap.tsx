import { useEffect, useRef } from 'react';
import usePreviewEnvironment from './usePreviewEnvironment';

const mapSource = '/medipick/opening-street-map.webp';
const period = 12_000;

// Project a single street map onto a surface with two travelling swells.
// The far streets rise less than the foreground, as in the original map's perspective.
const surface = `
  attribute vec2 point;
  uniform vec2 size, cover;
  uniform float phase;
  varying mediump vec2 uv;
  varying mediump float light;
  void main() {
    const float tau = 6.2831853;
    float ridge = tau * (1.24 * point.y + .35 * point.x)
                + .72 * sin(tau * (.82 * point.x - .15 * point.y)) - phase;
    float swell = tau * (.62 * point.y - .63 * point.x) - phase + 1.6;
    vec2 edge = min(point, 1.0 - point);
    float border = smoothstep(0., .045, min(edge.x, edge.y));
    float depth = .58 + .47 * smoothstep(0., 1., point.y);
    float amplitude = clamp(min(size.x, size.y) * .058, 17., 48.) * depth * border;
    vec2 displacement = vec2(.20 * cos(ridge) - .11 * cos(swell),
                             .73 * sin(ridge) + .27 * sin(swell));
    vec2 screen = point + amplitude * displacement / size;
    gl_Position = vec4(screen * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
    uv = .5 + (point - .5) * cover;
    light = (.016 * cos(ridge) + .006 * cos(swell)) * depth * border;
  }`;
const streets = `
  precision mediump float;
  uniform sampler2D streetMap;
  varying mediump vec2 uv;
  varying mediump float light;
  void main() { gl_FragColor = vec4(texture2D(streetMap, uv).rgb + light, 1.); }`;

function mapMesh() {
    const points = [];
    const columns = 72,
        rows = 48;
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column <= columns; column++) {
            const x = (row % 2 ? columns - column : column) / columns;
            points.push(x, row / rows, x, (row + 1) / rows);
        }
    }
    return new Float32Array(points);
}

function attachWave(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
    if (!gl) return;
    const program = gl.createProgram();
    const mesh = gl.createBuffer();
    const texture = gl.createTexture();
    const release = () => {
        gl.deleteProgram(program);
        gl.deleteBuffer(mesh);
        gl.deleteTexture(texture);
    };
    if (!program || !mesh || !texture) {
        release();
        return;
    }
    for (const [type, source] of [
        [gl.VERTEX_SHADER, surface],
        [gl.FRAGMENT_SHADER, streets]
    ] as const) {
        const shader = gl.createShader(type);
        if (!shader) {
            release();
            return;
        }
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        release();
        return;
    }
    gl.useProgram(program);
    const position = gl.getAttribLocation(program, 'point');
    const size = gl.getUniformLocation(program, 'size');
    const cover = gl.getUniformLocation(program, 'cover');
    const phase = gl.getUniformLocation(program, 'phase');
    const vertices = mapMesh();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const image = new Image();
    let ready = false,
        playing = false,
        frame = 0,
        elapsed = 0,
        started = 0,
        lastPaint = -Infinity;
    function draw(time: number) {
        if (!ready) return;
        gl!.uniform1f(phase, ((time % period) * 2 * Math.PI) / period);
        gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, vertices.length / 2);
        if (!canvas.hasAttribute('data-painted')) canvas.dataset.painted = '';
    }
    function tick(now: number) {
        if (now - lastPaint >= 1000 / 30 - 1) {
            draw(elapsed + now - started);
            lastPaint = now;
        }
        frame = requestAnimationFrame(tick);
    }
    function resize() {
        if (!ready) return;
        const width = canvas.clientWidth,
            height = canvas.clientHeight;
        if (!width || !height) return;
        const density = Math.min(devicePixelRatio, 1.25, 2048 / Math.max(width, height));
        const pixelWidth = Math.max(1, Math.round(width * density));
        const pixelHeight = Math.max(1, Math.round(height * density));
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        gl!.viewport(0, 0, canvas.width, canvas.height);
        gl!.uniform2f(size, width, height);
        const aspect = width / height / (image.naturalWidth / image.naturalHeight);
        gl!.uniform2f(cover, Math.min(1, aspect), Math.min(1, 1 / aspect));
        draw(elapsed + (playing ? performance.now() - started : 0));
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    image.onload = () => {
        if (gl.isContextLost()) return;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
        ready = true;
        resize();
        if (playing) frame = requestAnimationFrame(tick);
    };
    image.src = mapSource;
    function setPlaying(value: boolean) {
        if (value === playing) return;
        playing = value;
        if (value) {
            started = performance.now();
            if (ready) frame = requestAnimationFrame(tick);
        } else {
            elapsed = (elapsed + performance.now() - started) % period;
            cancelAnimationFrame(frame);
        }
    }
    return {
        setPlaying,
        dispose() {
            cancelAnimationFrame(frame);
            observer.disconnect();
            image.onload = null;
            delete canvas.dataset.painted;
            release();
        }
    };
}

export default function OpeningMap({ visible }: { visible: boolean }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const renderer = useRef<ReturnType<typeof attachWave>>(undefined);
    const environment = usePreviewEnvironment();
    const allowMotion = environment !== 'reduced';
    const playing = visible && environment === 'visible';
    const playback = useRef(playing);
    useEffect(() => {
        playback.current = playing;
        renderer.current?.setPlaying(playing);
    }, [playing]);
    useEffect(() => {
        const element = canvas.current;
        if (!element || !allowMotion) return;
        function connect() {
            renderer.current = attachWave(element!);
            renderer.current?.setPlaying(playback.current);
        }
        function disconnect() {
            renderer.current?.dispose();
            renderer.current = undefined;
        }
        function lost(event: Event) {
            event.preventDefault();
            disconnect();
        }
        connect();
        element.addEventListener('webglcontextlost', lost);
        element.addEventListener('webglcontextrestored', connect);
        return () => {
            element.removeEventListener('webglcontextlost', lost);
            element.removeEventListener('webglcontextrestored', connect);
            disconnect();
        };
    }, [allowMotion]);
    return (
        <div className="fv-opening-ground" style={{ backgroundImage: `url(${mapSource})` }}>
            {allowMotion && <canvas className="fv-opening-wave" ref={canvas} aria-hidden="true" />}
        </div>
    );
}
