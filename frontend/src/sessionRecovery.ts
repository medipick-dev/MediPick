import { api, ApiError, getToken } from './api.ts';
import type { User } from './api';

type SessionRecovery =
    | { kind: 'authenticated'; user: User }
    | { kind: 'expired' }
    | { kind: 'unavailable'; message: string }
    | { kind: 'superseded' };

function waitForRetry(delay: number, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        };
        const timer = setTimeout(finish, delay);
        signal.addEventListener('abort', finish, { once: true });
    });
}

export async function restoreStoredSession(
    token: string,
    signal: AbortSignal,
    retryDelays: readonly number[] = [500, 1500],
    requestTimeout = 10_000
): Promise<SessionRecovery> {
    const current = () => !signal.aborted && getToken() === token;
    const unavailable: SessionRecovery = {
        kind: 'unavailable',
        message: '로그인 정보를 확인하지 못했어요. 연결 상태를 확인한 뒤 다시 시도해 주세요.'
    };
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        if (!current()) return { kind: 'superseded' };
        const request = new AbortController();
        const abort = () => request.abort();
        signal.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, requestTimeout);
        try {
            const user = await api<User>('/auth/me', { signal: request.signal });
            if (!current()) return { kind: 'superseded' };
            return { kind: 'authenticated', user };
        } catch (error) {
            if (!current()) return { kind: 'superseded' };
            if (error instanceof ApiError && error.status === 401) return { kind: 'expired' };
            const retryable =
                error instanceof ApiError &&
                (error.status === 0 || error.status === 408 || error.status >= 500);
            if (!retryable || attempt === retryDelays.length) return unavailable;
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
        }
        await waitForRetry(retryDelays[attempt], signal);
    }
    return unavailable;
}
