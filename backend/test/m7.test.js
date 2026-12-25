const { test, describe } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const ffmpegPath = require('ffmpeg-static');
const sharp = require('sharp');
const { createApp } = require('../src/app');
const gemini = require('../src/geminiClient');
const { validateResult, validateFramesResult } = require('../src/geminiClient');
const { aggregateInspection } = require('../src/video/aggregator');
const { extractFrames } = require('../src/video/frameExtractor');
const { selectDiverseFrames } = require('../src/video/frameCurator');

function startServer(appInstance) {
    return new Promise(resolve => {
        const server = appInstance.listen(0, () => resolve(server));
    });
}

async function withServer(fn) {
    const server = await startServer(createApp({ rateLimit: false }));
    try {
        return await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
        server.close();
    }
}

function postJson(url, value) {
    return fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value)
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

function uploadForm(buffer, mimeType, fieldName, fileName) {
    const form = new FormData();
    form.append(fieldName, new Blob([buffer], { type: mimeType }), fileName);
    return form;
}

function frameAnalysisResult(overrides = {}) {
    return {
        item: 'apple',
        primary_target: 'apple',
        status: 'FRESH',
        confidence: 80,
        indicators: ['firm skin'],
        shelf_life: '5-7 days',
        storage_tip: 'refrigerate',
        frames_analyzed: 3,
        same_item_across_frames: true,
        coverage_assessment: 'ADEQUATE',
        unseen_areas: ['bottom'],
        frame_observations: [
            { frame_number: 1, item_visible: true, condition: 'FRESH', notes: 'top visible' },
            { frame_number: 2, item_visible: true, condition: 'FRESH', notes: 'side visible' },
            { frame_number: 3, item_visible: false, condition: 'UNCERTAIN', notes: 'hand covered item', hand_occluded: true }
        ],
        ...overrides
    };
}

async function gradientImage(offset, size = 64) {
    const channels = 3;
    const pixels = Buffer.alloc(size * size * channels);
    let cursor = 0;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            pixels[cursor++] = (x * 4 + offset) % 256;
            pixels[cursor++] = (y * 4) % 256;
            pixels[cursor++] = 128;
        }
    }
    return sharp(pixels, { raw: { width: size, height: size, channels } }).jpeg().toBuffer();
}

function veryShortVideo() {
    const result = spawnSync(ffmpegPath, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x240:d=0.3',
        '-r',
        '2',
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

describe('M7 guided-capture API', () => {
    test('returns a concrete next-area instruction for a valid latest segment', async () => {
        await withServer(async base => {
            const res = await postJson(`${base}/api/guided-capture/next`, {
                latest: {
                    item: 'apple',
                    frames_selected: 4,
                    reasoning: { usable_frames: 4, unseen_areas: ['bottom of the item'] }
                }
            });
            assert.equal(res.status, 200);
            const body = await res.json();
            assert.equal(body.segment_count, 1);
            assert.equal(body.instruction.action, 'INSTRUCT_AREA');
            assert.equal(body.instruction.area, 'bottom');
        });
    });

    test('merges a valid all-segments request and finishes when coverage is complete', async () => {
        await withServer(async base => {
            const res = await postJson(`${base}/api/guided-capture/next`, {
                all: [
                    { item: 'apple', reasoning: { unseen_areas: ['bottom of the item'] } },
                    { item: 'apple', reasoning: { unseen_areas: [] } }
                ]
            });
            assert.equal(res.status, 200);
            const body = await res.json();
            assert.equal(body.segment_count, 2);
            assert.equal(body.instruction.action, 'FINISH');
            assert.equal(body.can_stop, true);
        });
    });

    test('handles missing and invalid fields without crashing', async () => {
        await withServer(async base => {
            const empty = await postJson(`${base}/api/guided-capture/next`, {});
            assert.equal(empty.status, 200);
            const emptyBody = await empty.json();
            assert.equal(emptyBody.segment_count, 0);
            assert.equal(emptyBody.instruction.action, 'INSTRUCT_OPEN');

            const invalid = await postJson(`${base}/api/guided-capture/next`, {
                latest: 42,
                all: 'not-an-array'
            });
            assert.equal(invalid.status, 200);
            const invalidBody = await invalid.json();
            assert.equal(invalidBody.segment_count, 0);
            assert.equal(invalidBody.instruction.action, 'INSTRUCT_OPEN');
        });
    });

    test('rejects invalid cap values by using the default cap and ignores invalid segment entries', async () => {
        await withServer(async base => {
            const segments = Array.from({ length: 5 }, () => ({
                item: 'apple',
                reasoning: { unseen_areas: ['bottom of the item'] }
            }));
            const capped = await postJson(`${base}/api/guided-capture/next`, { all: segments, cap: 0 });
            assert.equal(capped.status, 200);
            const cappedBody = await capped.json();
            assert.equal(cappedBody.instruction.action, 'FINISH');

            const filtered = await postJson(`${base}/api/guided-capture/next`, {
                all: [null, 'bad', { item: 'apple', reasoning: { unseen_areas: [] } }]
            });
            assert.equal(filtered.status, 200);
            const filteredBody = await filtered.json();
            assert.equal(filteredBody.segment_count, 1);
            assert.equal(filteredBody.instruction.action, 'FINISH');
        });
    });
});

describe('M7 upload edge cases', () => {
    test('rejects an empty image upload with clean JSON', async () => {
        await withServer(async base => {
            const res = await fetch(`${base}/api/analyze`, {
                method: 'POST',
                body: uploadForm(Buffer.alloc(0), 'image/jpeg', 'image', 'empty.jpg')
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /no image/i);
        });
    });

    test('rejects corrupt image bytes with a valid MIME type before calling Gemini', async () => {
        let analyzeCalls = 0;
        await withGeminiStubs({
            isConfigured: () => true,
            analyzeImage: async () => {
                analyzeCalls += 1;
                return {};
            }
        }, async () => {
            await withServer(async base => {
                const res = await fetch(`${base}/api/analyze`, {
                    method: 'POST',
                    body: uploadForm(Buffer.from('not an image'), 'image/jpeg', 'image', 'corrupt.jpg')
                });
                assert.equal(res.status, 400);
                const body = await res.json();
                assert.match(body.error, /invalid image/i);
                assert.equal(analyzeCalls, 0);
            });
        });
    });

    test('rejects an empty video upload with clean JSON', async () => {
        await withServer(async base => {
            const res = await fetch(`${base}/api/video-scan`, {
                method: 'POST',
                body: uploadForm(Buffer.alloc(0), 'video/webm', 'video', 'empty.webm')
            });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.match(body.error, /no video/i);
        });
    });
});

describe('M7 response validation and aggregation', () => {
    test('image validation preserves target-focused occlusion fields', () => {
        const result = validateResult({
            item: 'apple',
            status: 'fresh',
            confidence: 82.6,
            indicators: ['firm skin'],
            shelf_life: '5 days',
            storage_tip: 'refrigerate',
            primary_target: 'the red apple',
            occluding_objects: ['finger', 'wrapper'],
            hand_occluded: true,
            background_distracting: true,
            visibility_notes: 'top partly covered'
        });
        assert.equal(result.primary_target, 'the red apple');
        assert.deepEqual(result.occluding_objects, ['finger', 'wrapper']);
        assert.equal(result.hand_occluded, true);
        assert.equal(result.background_distracting, true);
        assert.equal(result.visibility_notes, 'top partly covered');
        assert.equal(result.confidence, 83);
    });

    test('frame validation preserves hand occlusion and insufficient visibility details', () => {
        const result = validateFramesResult(frameAnalysisResult(), 3);
        assert.equal(result.frame_observations[0].item_visible, true);
        assert.equal(result.frame_observations[2].item_visible, false);
        assert.equal(result.frame_observations[2].condition, 'UNCERTAIN');
        assert.equal(result.frame_observations[2].hand_occluded, true);
        assert.match(result.frame_observations[2].notes, /hand covered/i);
    });

    test('aggregation downgrades insufficient FRESH evidence to BORDERLINE and requests rescan', () => {
        const validated = validateFramesResult(frameAnalysisResult({
            status: 'FRESH',
            confidence: 85,
            coverage_assessment: 'LIMITED',
            frame_observations: [
                { frame_number: 1, item_visible: false, condition: 'UNCERTAIN', notes: 'hand blocked', hand_occluded: true },
                { frame_number: 2, item_visible: false, condition: 'UNCERTAIN', notes: 'too dark' },
                { frame_number: 3, item_visible: false, condition: 'UNCERTAIN', notes: 'out of frame' }
            ]
        }), 3);
        const aggregated = aggregateInspection(validated, 3);
        assert.equal(aggregated.status, 'BORDERLINE');
        assert.equal(aggregated.reasoning.status_adjusted_by_aggregator, true);
        assert.equal(aggregated.reasoning.usable_frames, 0);
        assert.equal(aggregated.reasoning.occluded_frames, 3);
        assert.equal(aggregated.reasoning.rescan_required, true);
        assert.match(aggregated.reasoning.rescan_reasons.join(' '), /too few frames/i);
    });

    test('aggregation keeps BORDERLINE verdicts when rescan is still required', () => {
        const validated = validateFramesResult(frameAnalysisResult({
            status: 'BORDERLINE',
            confidence: 50,
            coverage_assessment: 'LIMITED',
            frame_observations: [
                { frame_number: 1, item_visible: true, condition: 'FRESH', notes: 'top visible', background_distracting: true },
                { frame_number: 2, item_visible: false, condition: 'UNCERTAIN', notes: 'hand covered', hand_occluded: true }
            ]
        }), 2);
        const aggregated = aggregateInspection(validated, 2);
        assert.equal(aggregated.status, 'BORDERLINE');
        assert.equal(aggregated.reasoning.status_adjusted_by_aggregator, false);
        assert.equal(aggregated.reasoning.rescan_required, true);
        assert.ok(aggregated.confidence <= 50);
    });
});

describe('M7 frame extraction and curation', () => {
    test('extracts and curates frames from a very short video', async () => {
        const frames = await extractFrames(veryShortVideo());
        assert.ok(frames.length >= 1);
        assert.ok(frames.length <= 3);
        assert.equal(frames[0].mimeType, 'image/jpeg');

        const selected = await selectDiverseFrames(frames);
        assert.ok(selected.length >= 1);
        assert.ok(selected.length <= frames.length);
    });

    test('keeps a distinct frame when other candidates are duplicates', async () => {
        const first = await gradientImage(0);
        const duplicate = await gradientImage(0);
        const distinct = await gradientImage(96);
        const selected = await selectDiverseFrames([
            { buffer: first, mimeType: 'image/jpeg' },
            { buffer: duplicate, mimeType: 'image/jpeg' },
            { buffer: distinct, mimeType: 'image/jpeg' }
        ]);
        assert.equal(selected.length, 2);
        assert.ok(selected.some(frame => frame.buffer === distinct));
    });

    test('returns an empty selection for empty or non-array candidate sets', async () => {
        assert.deepEqual(await selectDiverseFrames([]), []);
        assert.deepEqual(await selectDiverseFrames(null), []);
    });
});
