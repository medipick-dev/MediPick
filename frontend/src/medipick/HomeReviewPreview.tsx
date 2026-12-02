import { useEffect, useRef, useState } from 'react';
import type { User, VisitReview } from '../api';
import { PublishedReviewItem } from '../HospitalReviews';
import usePreviewEnvironment, { PREVIEW_HOLD_MS } from './usePreviewEnvironment';

type Props = {
    review: VisitReview;
    user: User | null;
    onLogin: () => void;
    onstage: boolean;
    play: boolean;
    onPlayChange: (play: boolean) => void;
};

export default function HomeReviewPreview({
    review,
    user,
    onLogin,
    onstage,
    play,
    onPlayChange
}: Props) {
    const environment = usePreviewEnvironment();
    const actions = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);
    const [step, setStep] = useState(0);
    const letters = Array.from(review.comment ?? '');
    const stamped = step > letters.length;
    const preview = play && environment !== 'reduced';
    useEffect(() => {
        if (!actions.current || !onstage) return;
        let appeared = false;
        const observer = new IntersectionObserver(
            ([entry]) => {
                if (appeared && !entry.isIntersecting) onPlayChange(true);
                appeared = entry.isIntersecting;
                setVisible(appeared);
            },
            { threshold: 0.1 }
        );
        observer.observe(actions.current);
        return () => observer.disconnect();
    }, [onstage, onPlayChange]);
    const running = play && onstage && visible && environment === 'visible';
    useEffect(() => {
        if (!onstage || !visible) {
            setStep(0);
            return;
        }
        if (!running) return;
        let delay = step === 0 ? 320 : 62;
        if (step === letters.length) delay = 700;
        if (stamped) delay = PREVIEW_HOLD_MS;
        // The next review starts typing on the same frame that the preview heart clears.
        const next = stamped ? Math.min(1, letters.length) : step + 1;
        const timer = window.setTimeout(() => setStep(next), delay);
        return () => window.clearTimeout(timer);
    }, [running, onstage, visible, stamped, step, letters.length]);

    const text =
        preview && review.comment ? (
            <>
                <span className="sr-only">{review.comment}</span>
                <span aria-hidden="true" className="vr-preview-writing">
                    {letters.slice(0, step).join('')}
                    <span className="vr-preview-unwritten">{letters.slice(step).join('')}</span>
                </span>
            </>
        ) : undefined;

    return (
        <PublishedReviewItem
            review={review}
            user={user}
            onLogin={onLogin}
            commentContent={text}
            renderLike={(button) => (
                <div className="vr-preview-actions" ref={actions}>
                    <div
                        className="vr-preview-switch"
                        data-preview={preview ? (stamped ? 'filled' : 'writing') : undefined}
                        onFocusCapture={() => onPlayChange(false)}
                        onClickCapture={() => onPlayChange(false)}
                    >
                        {button}
                    </div>
                </div>
            )}
        />
    );
}
