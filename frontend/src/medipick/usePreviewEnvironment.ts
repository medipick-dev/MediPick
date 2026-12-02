import { useSyncExternalStore } from 'react';

export const PREVIEW_HOLD_MS = 3000;

function playbackEnvironment() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced';
    return document.hidden ? 'background' : 'visible';
}

function subscribeToPlayback(callback: () => void) {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    media.addEventListener('change', callback);
    document.addEventListener('visibilitychange', callback);
    return () => {
        media.removeEventListener('change', callback);
        document.removeEventListener('visibilitychange', callback);
    };
}

export default function usePreviewEnvironment() {
    return useSyncExternalStore(subscribeToPlayback, playbackEnvironment, () => 'reduced');
}
