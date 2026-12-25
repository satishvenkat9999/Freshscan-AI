const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const gemini = require('../src/geminiClient');
const { createApp } = require('../src/app');

const TINY_JPEG_BASE64 =
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDX/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
    'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

function startServer(appInstance) {
    return new Promise(resolve => {
        const server = appInstance.listen(0, () => resolve(server));
    });
}

function baseUrl(server) {
    return `http://127.0.0.1:${server.address().port}`;
}

function restoreTrustProxy(previous) {
    if (previous === undefined) {
        delete process.env.TRUST_PROXY;
    } else {
        process.env.TRUST_PROXY = previous;
    }
}

function imageForm(mimeType, buffer, fieldName = 'image') {
    const form = new FormData();
    const bytes = buffer || Buffer.from(TINY_JPEG_BASE64, 'base64');
    form.append(fieldName, new Blob([bytes], { type: mimeType }));
    return form;
}

describe('health endpoint', () => {
    test('reports ok status and boolean aiConfigured', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/health`);
            assert.equal(res.status, 200);
            const body = await res.json();
            assert.equal(body.status, 'ok');
            assert.equal(typeof body.aiConfigured, 'boolean');
        } finally {
            server.close();
        }
    });
});

describe('operational health check', () => {
    test('returns status, uptime, and timestamp without rate limiting', async () => {
        const server = await startServer(createApp({ rateLimit: { max: 1 } }));
        try {
            for (let attempt = 0; attempt < 3; attempt += 1) {
                const res = await fetch(`${baseUrl(server)}/api/health`);
                assert.equal(res.status, 200);
                assert.equal(res.headers.get('ratelimit-limit'), null);
                const body = await res.json();
                assert.equal(body.status, 'ok');
                assert.equal(typeof body.uptime, 'number');
                assert.ok(body.uptime >= 0);
                assert.equal(typeof body.timestamp, 'string');
                assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
                assert.equal(typeof body.aiConfigured, 'boolean');
            }
        } finally {
            server.close();
        }
    });
});

describe('reverse proxy support', () => {
    test('uses forwarded client IP for rate limiting when TRUST_PROXY=1', async () => {
        const previousTrustProxy = process.env.TRUST_PROXY;
        process.env.TRUST_PROXY = '1';
        const server = await startServer(createApp({ rateLimit: { max: 1 } }));
        try {
            const first = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.10' }
            });
            assert.equal(first.status, 400);
            const second = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.10' }
            });
            assert.equal(second.status, 429);
            const otherClient = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.11' }
            });
            assert.equal(otherClient.status, 400);
        } finally {
            server.close();
            restoreTrustProxy(previousTrustProxy);
        }
    });

    test('ignores forwarded client IP when TRUST_PROXY is disabled', async () => {
        const previousTrustProxy = process.env.TRUST_PROXY;
        delete process.env.TRUST_PROXY;
        const server = await startServer(createApp({ rateLimit: { max: 1 } }));
        try {
            const first = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.20' }
            });
            assert.equal(first.status, 400);
            const second = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.21' }
            });
            assert.equal(second.status, 429);
        } finally {
            server.close();
            restoreTrustProxy(previousTrustProxy);
        }
    });
});

describe('upload validation', () => {
    test('rejects request with no file', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/analyze`, { method: 'POST' });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /No image/i);
        } finally {
            server.close();
        }
    });

    test('rejects disallowed file types', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                body: imageForm('text/plain', Buffer.from('not an image'))
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /Unsupported file type/i);
        } finally {
            server.close();
        }
    });

    test('rejects files above the size limit', async () => {
        const server = await startServer(createApp());
        try {
            const bigBuffer = Buffer.alloc(11 * 1024 * 1024, 0x41);
            const res = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                body: imageForm('image/jpeg', bigBuffer)
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /10 MB/i);
        } finally {
            server.close();
        }
    });

    test('rejects uploads on the wrong form field name', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                body: imageForm('image/jpeg', null, 'photo')
            });
            assert.equal(res.status, 400);
        } finally {
            server.close();
        }
    });
});

function videoForm(mimeType, buffer, fieldName = 'video') {
    const form = new FormData();
    const bytes = buffer || Buffer.from('fake-video-bytes');
    form.append(fieldName, new Blob([bytes], { type: mimeType }));
    return form;
}

describe('video upload endpoint (M1)', () => {
    let savedKey;

    before(() => {
        savedKey = process.env.GEMINI_API_KEY;
        process.env.GEMINI_API_KEY = 'test-key-not-used';
    });

    after(() => {
        if (savedKey !== undefined) {
            process.env.GEMINI_API_KEY = savedKey;
        } else {
            delete process.env.GEMINI_API_KEY;
        }
    });

    test('rejects corrupt/fake video payload through extraction failure path', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/webm')
            });
            assert.equal(res.status, 422);
            const body = await res.json();
            assert.match(body.error, /process this video/i);
        } finally {
            server.close();
        }
    });

    test('mp4 mime passes validation then fails extraction for fake bytes', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/mp4')
            });
            assert.equal(res.status, 422);
        } finally {
            server.close();
        }
    });

    test('rejects non-video file types', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('text/plain', Buffer.from('not a video'))
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /Unsupported file type/i);
        } finally {
            server.close();
        }
    });

    test('rejects videos above the size limit', async () => {
        const server = await startServer(createApp());
        try {
            const bigBuffer = Buffer.alloc(26 * 1024 * 1024, 0x42);
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/webm', bigBuffer)
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /Video exceeds the 25 MB limit/i);
        } finally {
            server.close();
        }
    });

    test('rejects request with no file', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, { method: 'POST' });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /No video uploaded/i);
        } finally {
            server.close();
        }
    });

    test('rejects uploads on the wrong form field name', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/webm', null, 'clip')
            });
            assert.equal(res.status, 400);
        } finally {
            server.close();
        }
    });

    test('never returns key material in responses', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/webm')
            });
            const raw = await res.text();
            assert.ok(!raw.match(/AIza|AQ\.Ab8/), 'response must not contain key material');
        } finally {
            server.close();
        }
    });
});

describe('frame curator (M2)', () => {
    const sharp = require('sharp');

    async function solidImage(r, g, b, size = 64) {
        return sharp({
            create: { width: size, height: size, channels: 3, background: { r, g, b } }
        }).jpeg().toBuffer();
    }

    test('deduplicates identical frames down to backfill minimum', async () => {
        const red = await solidImage(255, 0, 0);
        const frames = [
            { buffer: red, mimeType: 'image/jpeg' },
            { buffer: await sharp(red).png().jpeg().toBuffer(), mimeType: 'image/jpeg' },
            { buffer: await sharp(red).blur(0.3).jpeg().toBuffer(), mimeType: 'image/jpeg' }
        ];
        const selected = await require('../src/video/frameCurator').selectDiverseFrames(frames);
        assert.equal(selected.length, 2);
        assert.equal(selected[0].buffer, red);
    });

    test('selects visually distinct frames', async () => {
        const frames = [];
        for (let i = 0; i < 6; i++) {
            frames.push({ buffer: await solidImage(i * 50, 255 - i * 40, 30 + i * 35), mimeType: 'image/jpeg' });
        }
        const selected = await require('../src/video/frameCurator').selectDiverseFrames(frames);
        assert.ok(selected.length >= 2, `expected >=2 selected, got ${selected.length}`);
        assert.ok(selected.length <= 8);
    });

    test('backfills when all candidates are near-identical but multiple exist', async () => {
        const base = await solidImage(10, 200, 90);
        const nearlySame = await sharp(base).modulate({ brightness: 1.01 }).jpeg().toBuffer();
        const frames = [
            { buffer: base, mimeType: 'image/jpeg' },
            { buffer: nearlySame, mimeType: 'image/jpeg' }
        ];
        const selected = await require('../src/video/frameCurator').selectDiverseFrames(frames);
        assert.equal(selected.length, 2);
    });

    test('returns empty for empty input', async () => {
        const selected = await require('../src/video/frameCurator').selectDiverseFrames([]);
        assert.deepEqual(selected, []);
    });

    test('hamming distance behaves sanely', () => {
        const { hammingDistance } = require('../src/video/frameCurator');
        assert.equal(hammingDistance(0b1010n, 0b1010n), 0);
        assert.equal(hammingDistance(0b1010n, 0b0101n), 4);
        assert.equal(hammingDistance(0n, 0n), 0);
    });
});

describe('unconfigured key state', () => {
    let savedKey;

    before(() => {
        savedKey = process.env.GEMINI_API_KEY;
        delete process.env.GEMINI_API_KEY;
    });

    after(() => {
        if (savedKey !== undefined) {
            process.env.GEMINI_API_KEY = savedKey;
        }
    });

    test('health reports aiConfigured false', async () => {
        assert.equal(gemini.isConfigured(), false);
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/health`);
            const body = await res.json();
            assert.equal(body.aiConfigured, false);
        } finally {
            server.close();
        }
    });

    test('video-scan returns safe 503 before any processing when key is missing', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/video-scan`, {
                method: 'POST',
                body: videoForm('video/webm')
            });
            assert.equal(res.status, 503);
            const body = await res.json();
            assert.match(body.error, /configuration issue/i);
        } finally {
            server.close();
        }
    });

    test('analyze returns safe 503 without contacting AI', async () => {
        const server = await startServer(createApp());
        try {
            const res = await fetch(`${baseUrl(server)}/api/analyze`, {
                method: 'POST',
                body: imageForm('image/jpeg')
            });
            assert.equal(res.status, 503);
            const body = await res.json();
            assert.match(body.error, /configuration issue/i);
            assert.ok(!JSON.stringify(body).match(/AIza|AQ\./), 'response must not contain key material');
        } finally {
            server.close();
        }
    });
});

describe('credential leak guards', () => {
    test('geminiClient module exports no key material', () => {
        const exported = JSON.stringify(Object.getOwnPropertyNames(gemini));
        assert.ok(!exported.match(/apiKey/i));
    });
});
