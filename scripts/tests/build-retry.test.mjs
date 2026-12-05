import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const wrapper = fileURLToPath(new URL('../../backend/build-with-retry.sh', import.meta.url));
const shell = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'sh';

function simulate(t, responses) {
    const temporaryRoot = fs.realpathSync(os.tmpdir());
    const directory = fs.mkdtempSync(path.join(temporaryRoot, 'medipick-build-retry-'));
    t.after(() => {
        assert.equal(path.dirname(fs.realpathSync(directory)), temporaryRoot);
        fs.rmSync(directory, { recursive: true });
    });
    const countFile = path.join(directory, 'attempts');
    const command = path.join(directory, 'download.cjs');
    fs.writeFileSync(command, `
const fs = require('node:fs');
const responses = ${JSON.stringify(responses)};
const countFile = ${JSON.stringify(countFile)};
const count = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0;
fs.writeFileSync(countFile, String(count + 1));
const response = responses[Math.min(count, responses.length - 1)];
console.log(response.message);
process.exit(response.status);
`);
    const result = spawnSync(shell, [wrapper, process.execPath, command], {
        encoding: 'utf8',
        env: { ...process.env, BUILD_RETRY_BASE_SECONDS: '0' },
        timeout: 20000
    });
    assert.ifError(result.error);
    return { ...result, attempts: Number(fs.readFileSync(countFile, 'utf8')) };
}

test('a successful build executes once', (t) => {
    const result = simulate(t, [{ status: 0, message: 'BUILD SUCCESSFUL' }]);
    assert.equal(result.status, 0);
    assert.equal(result.attempts, 1);
});

test('temporary dependency responses retry and can recover', (t) => {
    const result = simulate(t, [
        { status: 1, message: 'Could not GET artifact. Received status code 429 from server' },
        { status: 1, message: 'Could not GET artifact. Received status code 503 from server' },
        { status: 0, message: 'BUILD SUCCESSFUL' }
    ]);
    assert.equal(result.status, 0);
    assert.equal(result.attempts, 3);
});

test('persistent temporary failure stops after three attempts with the failure code', (t) => {
    const result = simulate(t, [{ status: 7, message: 'Could not HEAD artifact. Received status code 502 from server' }]);
    assert.equal(result.status, 7);
    assert.equal(result.attempts, 3);
});

test('compilation and test errors are never retried', (t) => {
    const result = simulate(t, [{ status: 1, message: 'Compilation failed; 1 test failed' }]);
    assert.equal(result.status, 1);
    assert.equal(result.attempts, 1);
});

test('permanent HTTP errors are never retried', (t) => {
    const result = simulate(t, [{ status: 2, message: 'Could not GET artifact. Received status code 403 from server' }]);
    assert.equal(result.status, 2);
    assert.equal(result.attempts, 1);
});

test('an HTTP response inside a failed application test is not a dependency retry', (t) => {
    const result = simulate(t, [{ status: 1, message: '1 test failed. Received status code 503 from server' }]);
    assert.equal(result.status, 1);
    assert.equal(result.attempts, 1);
});
