// Each independently animated layer publishes its layout height, even when a hospital change remounts it.
export function observeFilmHeight(element: HTMLElement | null) {
    const stage = element?.closest<HTMLElement>('.film-stage');
    const name = element?.dataset.filmMeasure;
    if (!element || !stage || !name) return;
    const property = '--' + name + '-height';
    const observer = new ResizeObserver(([entry]) => {
        stage.style.setProperty(property, entry.borderBoxSize[0].blockSize + 'px');
    });
    observer.observe(element, { box: 'border-box' });
    return () => {
        observer.disconnect();
        stage.style.removeProperty(property);
    };
}
