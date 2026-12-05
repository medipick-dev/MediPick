import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getToken, setToken } from './api.ts';
import { restoreStoredSession } from './sessionRecovery.ts';

async function fixture(run) {
    const original = { storage: globalThis.sessionStorage, fetch: globalThis.fetch };
    const values = new Map();
    globalThis.sessionStorage = {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: (key) => values.delete(key)
    };
    setToken('stored-session');
    try {
        await run();
    } finally {
        globalThis.sessionStorage = original.storage;
        globalThis.fetch = original.fetch;
    }
}

test('a temporary gateway error retries and recovers the existing session', () =>
    fixture(async () => {
        let requests = 0;
        globalThis.fetch = async () =>
            ++requests < 3
                ? new Response('Unavailable', { status: 503 })
                : Response.json({ id: 'member', name: '회원', role: 'USER' });
        const result = await restoreStoredSession(
            'stored-session',
            new AbortController().signal,
            [0, 0]
        );
        assert.equal(requests, 3);
        assert.equal(result.kind, 'authenticated');
        assert.equal(result.user.id, 'member');
        assert.equal(getToken(), 'stored-session');
    }));

test('exhausted network retries preserve the token and allow a later manual retry', () =>
    fixture(async () => {
        let requests = 0;
        globalThis.fetch = async () => {
            requests++;
            throw new TypeError('offline');
        };
        const signal = new AbortController().signal;
        assert.equal(
            (await restoreStoredSession('stored-session', signal, [0, 0])).kind,
            'unavailable'
        );
        assert.equal(requests, 3);
        assert.equal(getToken(), 'stored-session');
        globalThis.fetch = async () => Response.json({ id: 'member' });
        assert.equal(
            (await restoreStoredSession('stored-session', signal, [])).kind,
            'authenticated'
        );
    }));

test('only unauthorized responses expire a session, without retrying', () =>
    fixture(async () => {
        for (const [status, kind] of [
            [401, 'expired'],
            [403, 'unavailable'],
            [429, 'unavailable']
        ]) {
            let requests = 0;
            globalThis.fetch = async () => {
                requests++;
                return Response.json({ message: 'error' }, { status });
            };
            assert.equal(
                (await restoreStoredSession('stored-session', new AbortController().signal, [0, 0]))
                    .kind,
                kind
            );
            assert.equal(requests, 1);
        }
    }));

test('late success and unauthorized responses cannot replace a newer login', () =>
    fixture(async () => {
        for (const status of [200, 401]) {
            setToken('stored-session');
            let respond;
            globalThis.fetch = () =>
                new Promise((resolve) => {
                    respond = resolve;
                });
            const restoring = restoreStoredSession(
                'stored-session',
                new AbortController().signal,
                []
            );
            setToken('new-session');
            respond(Response.json({ id: 'previous-member' }, { status }));
            assert.equal((await restoring).kind, 'superseded');
            assert.equal(getToken(), 'new-session');
        }
    }));

test('an aborted effect ignores its response and request timeouts are bounded', () =>
    fixture(async () => {
        let requests = 0;
        globalThis.fetch = (_, options) =>
            new Promise((resolve, reject) => {
                requests++;
                options.signal.addEventListener('abort', () => reject(new Error('aborted')), {
                    once: true
                });
            });
        const controller = new AbortController();
        const restoring = restoreStoredSession('stored-session', controller.signal, [0, 0], 20);
        controller.abort();
        assert.equal((await restoring).kind, 'superseded');
        requests = 0;
        const result = await restoreStoredSession(
            'stored-session',
            new AbortController().signal,
            [0],
            5
        );
        assert.equal(result.kind, 'unavailable');
        assert.equal(requests, 2);
        assert.equal(getToken(), 'stored-session');
    }));
