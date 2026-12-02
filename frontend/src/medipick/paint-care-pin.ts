// H.264 carries the pin's premultiplied color and its opacity side by side.
// Sampling both halves in one draw also works on browsers without alpha video.
export function attachCarePin(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    onFrame: (time: number) => void,
    unavailable: () => void
) {
    const gl = canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false
    });
    if (!gl || gl.isContextLost()) return null;
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!program || !buffer || !texture) return null;

    function compile(type: number, source: string) {
        const shader = gl!.createShader(type);
        if (!shader) return;
        gl!.shaderSource(shader, source);
        gl!.compileShader(shader);
        gl!.attachShader(program!, shader);
        gl!.deleteShader(shader);
    }
    compile(
        gl.VERTEX_SHADER,
        `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
      gl_Position = vec4(position, 0., 1.);
      uv = vec2(.5 + .5 * position.x, .5 - .5 * position.y);
    }`
    );
    compile(
        gl.FRAGMENT_SHADER,
        `
    precision mediump float;
    uniform sampler2D film;
    varying vec2 uv;
    void main() {
      vec2 colorUV = vec2(.5 * uv.x, uv.y);
      float alpha = texture2D(film, colorUV + vec2(.5, 0.)).r;
      if (alpha < .012) alpha = 0.;
      if (alpha > .988) alpha = 1.;
      gl_FragColor = vec4(min(texture2D(film, colorUV).rgb, vec3(alpha)), alpha);
    }`
    );
    gl.linkProgram(program);
    const release = () => {
        gl.deleteTexture(texture);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
    };
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        release();
        return null;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.viewport(0, 0, canvas.width, canvas.height);

    const nativeFrames = typeof video.requestVideoFrameCallback === 'function';
    let handle = 0;
    let time = -1;
    function stop() {
        if (nativeFrames) video.cancelVideoFrameCallback(handle);
        else cancelAnimationFrame(handle);
        handle = 0;
    }
    function fallback() {
        stop();
        delete canvas.dataset.painted;
        unavailable();
    }
    function paint(_now?: number, metadata?: VideoFrameCallbackMetadata) {
        if (video.paused || video.ended) return;
        const frameTime = metadata?.mediaTime ?? video.currentTime;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && frameTime !== time) {
            try {
                gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGB, gl!.RGB, gl!.UNSIGNED_BYTE, video);
                gl!.drawArrays(gl!.TRIANGLES, 0, 3);
                canvas.dataset.painted = 'true';
                time = frameTime;
                onFrame(time);
            } catch {
                fallback();
                return;
            }
        }
        handle = nativeFrames
            ? video.requestVideoFrameCallback(paint)
            : requestAnimationFrame(paint);
    }
    const start = () => {
        stop();
        paint();
    };
    video.addEventListener('playing', start);
    video.addEventListener('pause', stop);
    video.addEventListener('error', fallback);
    canvas.addEventListener('webglcontextlost', fallback);
    return () => {
        stop();
        video.removeEventListener('playing', start);
        video.removeEventListener('pause', stop);
        video.removeEventListener('error', fallback);
        canvas.removeEventListener('webglcontextlost', fallback);
        delete canvas.dataset.painted;
        release();
    };
}
