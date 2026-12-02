// Interpolate the visual position, leaving native page scrolling and its distance unchanged.
// Elapsed time keeps the response consistent on 60 Hz and high-refresh-rate screens.
export function advanceFilmPosition(
    current: number,
    target: number,
    elapsedMs: number,
    responseMs: number
) {
    if (responseMs <= 0) return target;
    const next = current + (target - current) * -Math.expm1(-Math.max(0, elapsedMs) / responseMs);
    return Math.abs(target - next) < 0.1 ? target : next;
}

// Sample cubic-bezier(.42, 0, 0, 1) at wall-clock time to keep the native glide.
function menuScrollProgress(time: number) {
    let low = 0,
        high = 1;
    for (let i = 0; i < 14; i++) {
        const t = (low + high) / 2;
        const x = 3 * 0.42 * (1 - t) ** 2 * t + t ** 3;
        if (x < time) low = t;
        else high = t;
    }
    const t = (low + high) / 2;
    return t * t * (3 - 2 * t);
}

export function scrollFromFilmMenu(anchor: HTMLElement) {
    const start = window.scrollY;
    const distance = anchor.getBoundingClientRect().top;
    const duration = 2 * Math.min(1500, (Math.sqrt(Math.abs(distance)) * 1000) / 60);
    const started = performance.now();
    const inputs = new AbortController();
    let frame = 0;
    function stop() {
        cancelAnimationFrame(frame);
        inputs.abort();
    }
    function step(now: number) {
        const time = (now - started) / duration;
        window.scrollTo({
            top: start + distance * (time >= 1 ? 1 : menuScrollProgress(time)),
            behavior: 'instant'
        });
        if (time < 1) frame = requestAnimationFrame(step);
        else stop();
    }
    if (Math.abs(distance) >= 1) {
        for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'resize']) {
            window.addEventListener(event, stop, {
                capture: true,
                passive: true,
                signal: inputs.signal
            });
        }
        frame = requestAnimationFrame(step);
    }
    return stop;
}
