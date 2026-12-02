import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export default function Dialog({
    title,
    children,
    close,
    className = '',
    headingBrand
}: {
    title: string;
    children: ReactNode;
    close: () => void;
    className?: string;
    headingBrand?: ReactNode;
}) {
    const panel = useRef<HTMLDivElement>(null);
    const previousView = useRef(className);
    useLayoutEffect(() => {
        if (previousView.current !== className && panel.current) {
            panel.current.scrollTop = 0;
            panel.current.focus({ preventScroll: true });
        }
        previousView.current = className;
    }, [className]);
    const closeRef = useRef(close);
    closeRef.current = close;
    useEffect(() => {
        const previous = document.activeElement as HTMLElement | null;
        const old = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        panel.current?.focus();
        function key(e: KeyboardEvent) {
            if (e.key === 'Escape') closeRef.current();
            if (e.key === 'Tab') {
                const nodes = panel.current?.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]'
                );
                if (!nodes?.length) return;
                const first = nodes[0],
                    last = nodes[nodes.length - 1];
                if (
                    e.shiftKey &&
                    (document.activeElement === first || document.activeElement === panel.current)
                ) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        }
        document.addEventListener('keydown', key);
        return () => {
            document.body.style.overflow = old;
            document.removeEventListener('keydown', key);
            previous?.focus();
        };
    }, []);
    return (
        <div
            className="dialog-overlay"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) close();
            }}
        >
            <div
                className={'dialog ' + className}
                ref={panel}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby="dialog-title"
            >
                <div className="dialog-heading">
                    {headingBrand ? (
                        <div>
                            {headingBrand}
                            <h2 id="dialog-title">{title}</h2>
                        </div>
                    ) : (
                        <h2 id="dialog-title">{title}</h2>
                    )}
                    <button className="icon-button" aria-label="창 닫기" onClick={close}>
                        <X size={22} />
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}
