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

function context() {
    const handle = openDatabase({ dbPath: ':memory:' });
    return {
        handle,
        history: createScanHistory({ db: handle.db }),
        users: createUserStore({ db: handle.db }),
        auth: createAuth({ secret: 'm9-part1-test-secret' })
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

function account(ctx, email = 'm9@example.com') {
    const user = ctx.users.createUser({ email, passwordHash: ctx.auth.hashPassword('password123') });
    return { user, token: ctx.auth.signToken(user) };
}

function authed(url, token, options = {}) {
    return fetch(url, {
        ...options,
        headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` }
    });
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

function videoForm(buffer) {
    const form = new FormData();
    form.append('video', new Blob([buffer], { type: 'video/webm' }), 'inspection.webm');
    return form;
}

function makeVideo() {
    const result = spawnSync(ffmpegPath, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=320x240:d=1.2',
        '-r',
        '4',
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'matroska',
        'pipe:1'
    ], { maxBuffer: 20 * 1024 * 1024 });
    assert.equal(result.status, 0, result.error?.message || result.stderr.toString());
    assert.ok(result.stdout.length > 0);
    return result.stdout;
}

function imageResult(overrides = {}) {
    return {
        item: 'apple',
        status: 'FRESH',
        confidence: 91,
        indicators: ['firm skin'],
        shelf_life: '5-7 days',
        storage_tip: 'refrigerate',
        ...overrides
    };
}

function frameResult(overrides = {}) {
    return {
        item: 'banana',
        status: 'FRESH',
        confidence: 88,
        indicators: ['firm'],
        shelf_life: '4 days',
        storage_tip: 'cool place',
        frames_analyzed: 3,
        same_item_across_frames: true,
        coverage_assessment: 'ADEQUATE',
        unseen_areas: [],
        frame_observations: [
            { frame_number: 1, item_visible: true, condition: 'FRESH', notes: 'top visible' },
            { frame_number: 2, item_visible: true, condition: 'FRESH', notes: 'side visible' },
            { frame_number: 3, item_visible: true, condition: 'FRESH', notes: 'bottom visible' }
        ],
        ...overrides
    };
}

describe('M9 scan history storage', () => {
    test('creates an in-memory schema and supports create, list, get, and delete', () => {
        const history = createScanHistory({ dbPath: ':memory:' });
        try {
            const created = history.createScan({ mode: 'image', result: imageResult() });
            assert.ok(Number.isInteger(created.id));
            assert.equal(created.mode, 'image');
            assert.equal(created.item, 'apple');
            assert.equal(created.status, 'FRESH');
            assert.equal(created.confidence, 91);
            assert.equal(created.result.item, 'apple');
            assert.ok(!('result_json' in created));
            assert.ok(!Number.isNaN(Date.parse(created.created_at)));

            assert.equal(history.listScans().length, 1);
            assert.equal(history.getScan(created.id).id, created.id);
            assert.equal(history.deleteScan(created.id), true);
            assert.equal(history.getScan(created.id), null);
            assert.equal(history.deleteScan(created.id), false);
        } finally {
            history.close();
        }
    });

    test('filters scans by item, status, and limit', () => {
        const history = createScanHistory({ dbPath: ':memory:' });
        try {
            history.createScan({ mode: 'image', result: imageResult({ item: 'apple', status: 'FRESH' }) });
            history.createScan({ mode: 'image', result: imageResult({ item: 'banana', status: 'ROTTEN', confidence: 70 }) });
            history.createScan({ mode: 'video', result: imageResult({ item: 'green apple', status: 'FRESH', confidence: 80 }) });

            assert.equal(history.listScans({ q: 'apple' }).length, 2);
            assert.equal(history.listScans({ status: 'FRESH' }).length, 2);
            assert.equal(history.listScans({ q: 'banana', status: 'ROTTEN' }).length, 1);
            assert.equal(history.listScans({ q: 'banana', status: 'FRESH' }).length, 0);
            assert.equal(history.listScans({ limit: 2 }).length, 2);
            assert.equal(history.listScans({ limit: 0 }).length, 3);
        } finally {
            history.close();
        }
    });

    test('rejects unsupported scan modes', () => {
        const history = createScanHistory({ dbPath: ':memory:' });
        try {
            assert.throws(() => history.createScan({ mode: 'audio', result: imageResult() }), /image or video/i);
            assert.equal(history.getScan('abc'), null);
            assert.equal(history.deleteScan('-1'), false);
        } finally {
            history.close();
        }
    });

    test('migrates an existing scans table without user_id', () => {
        const sqlite = require('node:sqlite');
        const Database = sqlite.Database || sqlite.DatabaseSync;
        const db = new Database(':memory:');
        db.exec(`
            CREATE TABLE scans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                mode TEXT NOT NULL CHECK (mode IN ('image', 'video')),
                item TEXT,
                status TEXT,
                confidence REAL,
                result_json TEXT NOT NULL
            )
        `);
        db.exec(`INSERT INTO scans (created_at, mode, item, status, confidence, result_json)
                 VALUES ('2026-01-01T00:00:00.000Z', 'image', 'apple', 'FRESH', 90, '{}')`);
        const handle = { db, close() {} };
        const migrated = createScanHistory({ db });
        const owner = { id: 7 };
        try {
            const created = migrated.createScan({ mode: 'image', result: imageResult(), userId: owner.id });
            assert.equal(created.user_id, 7);
            assert.equal(migrated.getScan(created.id, owner.id).id, created.id);
            assert.equal(migrated.getScan(created.id, 8), null);
            assert.equal(handle.db.prepare('SELECT COUNT(*) AS total FROM scans').get().total, 2);
        } finally {
            migrated.close();
            db.close();
        }
    });
});

describe('M9 scan history auto-save', () => {
    test('saves successful image analysis under the signed-in user and adds scanId', async () => {
        const ctx = context();
        const { user, token } = account(ctx);
        try {
            await withGeminiStubs({
                isConfigured: () => true,
                analyzeImage: async () => imageResult()
            }, async () => {
                await withApp(ctx, {}, async base => {
                    const res = await authed(`${base}/api/analyze`, token, { method: 'POST', body: imageForm() });
                    assert.equal(res.status, 200);
                    const body = await res.json();
                    assert.equal(body.item, 'apple');
                    assert.equal(body.status, 'FRESH');
                    assert.equal(body.confidence, 91);
                    assert.deepEqual(body.indicators, ['firm skin']);
                    assert.equal(body.storage_tip, 'refrigerate');
                    assert.ok(Number.isInteger(body.scanId));

                    const listed = await (await authed(`${base}/api/history`, token)).json();
                    assert.equal(listed.scans.length, 1);
                    assert.equal(listed.scans[0].id, body.scanId);
                    assert.equal(listed.scans[0].mode, 'image');

                    const detail = await (await authed(`${base}/api/history/${body.scanId}`, token)).json();
                    assert.equal(detail.user_id, user.id);
                    assert.equal(detail.result.shelf_life, '5-7 days');
                });
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('saves successful video scan under the signed-in user and adds scanId', async () => {
        const ctx = context();
        const { token } = account(ctx);
        const video = makeVideo();
        try {
            await withGeminiStubs({
                isConfigured: () => true,
                analyzeFrames: async () => frameResult()
            }, async () => {
                await withApp(ctx, {}, async base => {
                    const res = await authed(`${base}/api/video-scan`, token, { method: 'POST', body: videoForm(video) });
                    assert.equal(res.status, 200);
                    const body = await res.json();
                    assert.equal(body.item, 'banana');
                    assert.equal(body.status, 'FRESH');
                    assert.equal(body.frames_extracted, 3);
                    assert.equal(body.frames_selected, 3);
                    assert.ok(body.reasoning);
                    assert.ok(Number.isInteger(body.scanId));

                    const detail = await (await authed(`${base}/api/history/${body.scanId}`, token)).json();
                    assert.equal(detail.mode, 'video');
                    assert.equal(detail.item, 'banana');
                    assert.equal(detail.result.frames_selected, 3);
                });
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('keeps the scan response intact when saving fails', async () => {
        const ctx = context();
        const failingHistory = {
            createScan() { throw new Error('database unavailable'); },
            listScans() { return []; },
            getScan() { return null; },
            deleteScan() { return false; },
            close() {}
        };
        const originalWarn = console.warn;
        const warnings = [];
        console.warn = message => warnings.push(message);
        const session = account(ctx, 'save-fail@example.com');
        try {
            await withGeminiStubs({
                isConfigured: () => true,
                analyzeImage: async () => imageResult()
            }, async () => {
                await withApp(ctx, { scanHistory: failingHistory }, async base => {
                    const res = await authed(`${base}/api/analyze`, session.token, { method: 'POST', body: imageForm() });
                    assert.equal(res.status, 200);
                    const body = await res.json();
                    assert.equal(body.item, 'apple');
                    assert.equal(body.scanId, undefined);
                });
            });
            assert.ok(warnings.some(message => /failed to save image scan/i.test(message)));
        } finally {
            console.warn = originalWarn;
            ctx.handle.close();
        }
    });
});

describe('M9 scan history API', () => {
    test('lists, filters, and limits scans owned by the signed-in user', async () => {
        const ctx = context();
        const { user, token } = account(ctx);
        try {
            ctx.history.createScan({ mode: 'image', result: imageResult({ item: 'apple', status: 'FRESH' }), userId: user.id });
            ctx.history.createScan({ mode: 'image', result: imageResult({ item: 'banana', status: 'ROTTEN', confidence: 70 }), userId: user.id });
            ctx.history.createScan({ mode: 'video', result: imageResult({ item: 'green apple', status: 'FRESH', confidence: 80 }), userId: user.id });

            await withApp(ctx, {}, async base => {
                const all = await (await authed(`${base}/api/history`, token)).json();
                assert.equal(all.scans.length, 3);

                const searched = await (await authed(`${base}/api/history?q=apple`, token)).json();
                assert.equal(searched.scans.length, 2);

                const filtered = await (await authed(`${base}/api/history?status=ROTTEN`, token)).json();
                assert.equal(filtered.scans.length, 1);
                assert.equal(filtered.scans[0].item, 'banana');

                const combined = await (await authed(`${base}/api/history?q=apple&status=FRESH&limit=1`, token)).json();
                assert.equal(combined.scans.length, 1);
                assert.equal(combined.scans[0].item, 'green apple');
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('returns a saved scan by id and deletes it', async () => {
        const ctx = context();
        const { user, token } = account(ctx);
        try {
            const created = ctx.history.createScan({ mode: 'image', result: imageResult(), userId: user.id });
            await withApp(ctx, {}, async base => {
                const detailRes = await authed(`${base}/api/history/${created.id}`, token);
                assert.equal(detailRes.status, 200);
                const detail = await detailRes.json();
                assert.equal(detail.id, created.id);
                assert.equal(detail.result.status, 'FRESH');

                const deleteRes = await authed(`${base}/api/history/${created.id}`, token, { method: 'DELETE' });
                assert.equal(deleteRes.status, 200);
                assert.deepEqual(await deleteRes.json(), { ok: true, id: created.id });

                const missingRes = await authed(`${base}/api/history/${created.id}`, token);
                assert.equal(missingRes.status, 404);
                assert.match((await missingRes.json()).error, /not found/i);
            });
        } finally {
            ctx.handle.close();
        }
    });

    test('handles invalid ids, missing ids, and invalid filters with clean JSON', async () => {
        const ctx = context();
        const { token } = account(ctx);
        try {
            await withApp(ctx, {}, async base => {
                const badIdGet = await authed(`${base}/api/history/not-a-number`, token);
                assert.equal(badIdGet.status, 400);
                assert.match((await badIdGet.json()).error, /invalid scan id/i);

                const badIdDelete = await authed(`${base}/api/history/0`, token, { method: 'DELETE' });
                assert.equal(badIdDelete.status, 400);

                const missingDelete = await authed(`${base}/api/history/9999`, token, { method: 'DELETE' });
                assert.equal(missingDelete.status, 404);

                const badLimit = await authed(`${base}/api/history?limit=0`, token);
                assert.equal(badLimit.status, 400);
                assert.match((await badLimit.json()).error, /limit/i);

                const hugeLimit = await authed(`${base}/api/history?limit=101`, token);
                assert.equal(hugeLimit.status, 400);

                const badStatus = await authed(`${base}/api/history?status=UNKNOWN`, token);
                assert.equal(badStatus.status, 400);
                assert.match((await badStatus.json()).error, /status/i);
            });
        } finally {
            ctx.handle.close();
        }
    });
});
