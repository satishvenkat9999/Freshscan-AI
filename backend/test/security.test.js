const { test, describe } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');

function startServer(appInstance) {
    return new Promise(resolve => {
        const server = appInstance.listen(0, () => resolve(server));
    });
}

function baseUrl(server) {
    return `http://127.0.0.1:${server.address().port}`;
}

function postJson(url, value) {
    return fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value)
    });
}

async function withEnv(values, fn) {
    const saved = new Map();
    for (const [key, value] of Object.entries(values)) {
        saved.set(key, process.env[key]);
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }
    try {
        return await fn();
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
}

describe('M6 security controls', () => {
    test('rate limits an expensive endpoint with a JSON 429 response', async () => {
        const server = await startServer(createApp({ rateLimit: { max: 1, windowMs: 60000 } }));
        try {
            const url = `${baseUrl(server)}/api/guided-capture/next`;
            const first = await postJson(url, { all: [] });
            assert.equal(first.status, 200);

            const second = await postJson(url, { all: [] });
            assert.equal(second.status, 429);
            assert.equal(second.headers.get('ratelimit-limit'), '1');
            assert.ok(second.headers.get('retry-after'));
            const body = await second.json();
            assert.match(body.error, /too many/i);
        } finally {
            server.close();
        }
    });

    test('rejects oversized and malformed JSON payloads with clean JSON errors', async () => {
        const server = await startServer(createApp({ rateLimit: false }));
        try {
            const url = `${baseUrl(server)}/api/guided-capture/next`;

            const oversized = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ all: [{ note: 'x'.repeat(1024 * 1024 + 10) }] })
            });
            assert.equal(oversized.status, 400);
            const oversizedBody = await oversized.json();
            assert.match(oversizedBody.error, /exceeds/i);

            const malformed = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{not json'
            });
            assert.equal(malformed.status, 400);
            const malformedBody = await malformed.json();
            assert.match(malformedBody.error, /invalid json/i);
        } finally {
            server.close();
        }
    });

    test('allows configured HTTP and HTTPS origins and denies unknown origins', async () => {
        await withEnv({ ALLOWED_ORIGINS: 'http://localhost:5173,https://localhost:5173' }, async () => {
            const server = await startServer(createApp({ rateLimit: false }));
            try {
                const url = `${baseUrl(server)}/api/health`;

                const allowed = await fetch(url, { headers: { Origin: 'https://localhost:5173' } });
                assert.equal(allowed.status, 200);
                assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://localhost:5173');

                const denied = await fetch(url, { headers: { Origin: 'https://evil.example' } });
                assert.equal(denied.status, 403);
                const body = await denied.json();
                assert.match(body.error, /origin not allowed/i);
            } finally {
                server.close();
            }
        });
    });

    test('ignores wildcard CORS origins in production', async () => {
        await withEnv({ NODE_ENV: 'production', ALLOWED_ORIGINS: '*' }, async () => {
            const server = await startServer(createApp({ rateLimit: false }));
            try {
                const denied = await fetch(`${baseUrl(server)}/api/health`, {
                    headers: { Origin: 'https://evil.example' }
                });
                assert.equal(denied.status, 403);
                const body = await denied.json();
                assert.match(body.error, /origin not allowed/i);
            } finally {
                server.close();
            }
        });
    });
});
