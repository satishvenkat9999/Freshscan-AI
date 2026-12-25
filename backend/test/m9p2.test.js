const { test, describe } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const ffmpegPath = require('ffmpeg-static');
const gemini = require('../src/geminiClient');
const { createApp } = require('../src/app');
const { openDatabase } = require('../src/db/database');
const { createScanHistory } = require('../src/db/scanHistory');
const { createUserStore } = require('../src/db/users');
const { createAuth } = require('../src/auth');

const TINY_JPEG_BASE64 =
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDX/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
    'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function startServer(appInstance) {
    return new Promise(resolve => {
        const server = appInstance.listen(0, () => resolve(server));
    });
}

function context(authOptions = { secret: 'm9p2-test-secret' }) {
    const handle = openDatabase({ dbPath: ':memory:' });
    return {
        handle,
        history: createScanHistory({ db: handle.db }),
        users: createUserStore({ db: handle.db }),
        auth: createAuth(authOptions)
    };
}

async function withApp(ctx, overrides, fn) {
    const server = await startServer(createApp({
        rateLimit: false,
        authRateLimit: false,
        historyRateLimit: false,
        dbHandle: ctx.handle,
        scanHistory: ctx.history,
        users: ctx.users,
        auth: ctx.auth,
        ...overrides
    }));
    try {
        return await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
        server.close();
    }
}

function postJson(url, value, token) {
    return fetch(url, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(value)
    });
}

function authed(url, token, options = {}) {
    return fetch(url, {
        ...options,
        headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` }
    });
}

async function register(base, email, password = 'password123') {
    const res = await postJson(`${base}/api/auth/register`, { email, password });
    assert.equal(res.status, 201);
    return res.json();
}

async function withGeminiStubs(stubs, fn) {
    const entries = Object.entries(stubs);
    const originals = entries.map(([name]) => [name, gemini[name]]);
    for (const [name, value] of entries) {
        gemini[name] = value;
    }
    try {
        return await fn();
    } finally {
        for (const [name, value] of originals) {
            gemini[name] = value;
        }
    }
}

function imageForm() {
    const form = new FormData();
    form.append('image', new Blob([Buffer.from(TINY_JPEG_BASE64, 'base64')], { type: 'image/jpeg' }), 'apple.jpg');
    return form;
}

function imageResult(item = 'apple') {
    return {
        item,
        status: 'FRESH',
        confidence: 87,
        indicators: ['firm skin'],
        shelf_life: '5-7 days',
        storage_tip: 'refrigerate'
    };
}

describe('M9 Part 2 authentication API', () => {
    test('registers a user with normalized email and returns a usable token', async () => {
        const ctx = context();
        try {
            await withApp(ctx, {}, async base => {
                const res = await postJson(`${base}/api/auth/register`, {
                    email: '  Alice@Example.COM ',
                    password: 'password123'
                });
                assert.equal(res.status, 201);
                const body = await res.json();
                assert.equal(body.user.email, 'alice@example.com');
                assert.ok(Number.isInteger(body.user.id));
                assert.ok(body.user.created_at);
                assert.equal(body.user.password_hash, undefined);
                assert.equal(typeof body.token, 'string');

                const me = await authed(`${base}/api/auth/me`, body.token);
                assert.equal(me.status, 200);
                assert.equal((await me.json()).user.email, 'alice@example.com');
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('rejects duplicate emails with 409 and invalid input with 400', async () => {
        const ctx = context();
        try {
            await withApp(ctx, {}, async base => {
                await register(base, 'dupe@example.com');

                const duplicate = await postJson(`${base}/api/auth/register`, {
                    email: 'DUPE@example.com',
                    password: 'password123'
                });
                assert.equal(duplicate.status, 409);
                assert.match((await duplicate.json()).error, /already exists/i);

                const badEmail = await postJson(`${base}/api/auth/register`, { email: 'nope', password: 'password123' });
                assert.equal(badEmail.status, 400);

                const shortPassword = await postJson(`${base}/api/auth/register`, { email: 'new@example.com', password: 'short' });
                assert.equal(shortPassword.status, 400);
                assert.match((await shortPassword.json()).error, /8 characters/i);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('logs in with the right password and rejects the wrong one with 401', async () => {
        const ctx = context();
        try {
            await withApp(ctx, {}, async base => {
                await register(base, 'login@example.com', 'correct-horse');

                const good = await postJson(`${base}/api/auth/login`, {
                    email: 'LOGIN@example.com',
                    password: 'correct-horse'
                });
                assert.equal(good.status, 200);
                assert.ok((await good.json()).token);

                const wrong = await postJson(`${base}/api/auth/login`, {
                    email: 'login@example.com',
                    password: 'wrong-password'
                });
                assert.equal(wrong.status, 401);
                assert.match((await wrong.json()).error, /invalid email or password/i);

                const missing = await postJson(`${base}/api/auth/login`, { email: 'login@example.com' });
                assert.equal(missing.status, 400);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('returns 401 for missing, tampered, and expired tokens', async () => {
        const ctx = context({ secret: 'm9p2-test-secret', ttlSeconds: 1 });
        try {
            await withApp(ctx, {}, async base => {
                const none = await fetch(`${base}/api/auth/me`);
                assert.equal(none.status, 401);

                const session = await register(base, 'token@example.com');
                const parts = session.token.split('.');
                const tampered = `${parts[0]}.${parts[1] === 'A' ? 'B' : 'A'}`;
                assert.equal((await authed(`${base}/api/auth/me`, tampered)).status, 401);

                await new Promise(resolve => setTimeout(resolve, 1100));
                const expired = await authed(`${base}/api/auth/me`, session.token);
                assert.equal(expired.status, 401);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('rate limits auth endpoints per IP', async () => {
        const ctx = context();
        try {
            await withApp(ctx, { authRateLimit: { max: 1 } }, async base => {
                const first = await postJson(`${base}/api/auth/register`, { email: 'limit@example.com', password: 'password123' });
                assert.equal(first.status, 201);
                const second = await postJson(`${base}/api/auth/register`, { email: 'limit2@example.com', password: 'password123' });
                assert.equal(second.status, 429);
                assert.match((await second.json()).error, /too many authentication attempts/i);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('rate limits history endpoints per IP', async () => {
        const ctx = context();
        try {
            await withApp(ctx, { historyRateLimit: { max: 1 } }, async base => {
                const session = await register(base, 'history-limit@example.com');
                const first = await authed(`${base}/api/history`, session.token);
                assert.equal(first.status, 200);
                const second = await authed(`${base}/api/history`, session.token);
                assert.equal(second.status, 429);
                assert.match((await second.json()).error, /too many history requests/i);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('refuses signing in production when AUTH_SECRET is unset', async () => {
        const savedEnv = process.env.NODE_ENV;
        const savedSecret = process.env.AUTH_SECRET;
        const originalWarn = console.warn;
        delete process.env.AUTH_SECRET;
        process.env.NODE_ENV = 'production';
        console.warn = () => {};
        try {
            const ctx = context({});
            assert.equal(ctx.auth.signingAvailable, false);
            await withApp(ctx, {}, async base => {
                const res = await postJson(`${base}/api/auth/register`, { email: 'prod@example.com', password: 'password123' });
                assert.equal(res.status, 503);
                assert.match((await res.json()).error, /unavailable/i);
            });
            ctx.handle.close();
        } finally {
            console.warn = originalWarn;
            if (savedEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = savedEnv;
            if (savedSecret === undefined) delete process.env.AUTH_SECRET;
            else process.env.AUTH_SECRET = savedSecret;
        }
    });
});

describe('M9 Part 2 private history and guest scanning', () => {
    test('requires authentication on all history endpoints', async () => {
        const ctx = context();
        try {
            await withApp(ctx, {}, async base => {
                assert.equal((await fetch(`${base}/api/history`)).status, 401);
                assert.equal((await fetch(`${base}/api/history/1`)).status, 401);
                assert.equal((await fetch(`${base}/api/history/1`, { method: 'DELETE' })).status, 401);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('isolates scans between two users for reading and deletion', async () => {
        const ctx = context();
        try {
            await withGeminiStubs({
                isConfigured: () => true,
                analyzeImage: async () => imageResult('apple')
            }, async () => {
                await withApp(ctx, {}, async base => {
                    const userA = await register(base, 'user-a@example.com');
                    const userB = await register(base, 'user-b@example.com');

                    const scanA = await authed(`${base}/api/analyze`, userA.token, { method: 'POST', body: imageForm() });
                    const scanB = await authed(`${base}/api/analyze`, userB.token, { method: 'POST', body: imageForm() });
                    assert.equal(scanA.status, 200);
                    assert.equal(scanB.status, 200);
                    const idA = (await scanA.json()).scanId;
                    const idB = (await scanB.json()).scanId;
                    assert.notEqual(idA, idB);

                    const listA = await (await authed(`${base}/api/history`, userA.token)).json();
                    assert.deepEqual(listA.scans.map(scan => scan.id), [idA]);
                    const listB = await (await authed(`${base}/api/history`, userB.token)).json();
                    assert.deepEqual(listB.scans.map(scan => scan.id), [idB]);

                    assert.equal((await authed(`${base}/api/history/${idB}`, userA.token)).status, 404);
                    assert.equal((await authed(`${base}/api/history/${idB}`, userA.token, { method: 'DELETE' })).status, 404);

                    const stillThere = await authed(`${base}/api/history/${idB}`, userB.token);
                    assert.equal(stillThere.status, 200);
                    assert.equal((await stillThere.json()).id, idB);

                    const deletedA = await authed(`${base}/api/history/${idA}`, userA.token, { method: 'DELETE' });
                    assert.equal(deletedA.status, 200);
                    assert.deepEqual((await (await authed(`${base}/api/history`, userA.token)).json()).scans, []);
                });
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('keeps guest scanning working and out of private history', async () => {
        const ctx = context();
        try {
            await withGeminiStubs({
                isConfigured: () => true,
                analyzeImage: async () => imageResult('banana')
            }, async () => {
                await withApp(ctx, {}, async base => {
                    const guest = await fetch(`${base}/api/analyze`, { method: 'POST', body: imageForm() });
                    assert.equal(guest.status, 200);
                    const guestBody = await guest.json();
                    assert.equal(guestBody.item, 'banana');
                    assert.equal(guestBody.scanId, undefined);

                    const ignoredToken = await fetch(`${base}/api/analyze`, {
                        method: 'POST',
                        headers: { Authorization: 'Bearer not-a-valid-token' },
                        body: imageForm()
                    });
                    assert.equal(ignoredToken.status, 200);
                    assert.equal((await ignoredToken.json()).scanId, undefined);

                    const session = await register(base, 'guest-check@example.com');
                    const list = await (await authed(`${base}/api/history`, session.token)).json();
                    assert.deepEqual(list.scans, []);

                    assert.equal(ctx.handle.db.prepare('SELECT COUNT(*) AS total FROM scans').get().total, 0);
                });
            });
        } finally {
            ctx.handle.close();
        }
    });
});
