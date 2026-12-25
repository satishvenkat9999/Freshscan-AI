const fs = require('fs/promises');
const path = require('path');
const { createApp } = require('../src/app');

async function scanCase(server, port, label, videoPath) {
    const buf = await fs.readFile(videoPath);
    const form = new FormData();
    form.append('video', new Blob([buf], { type: 'video/mp4' }), path.basename(videoPath));

    const startedAt = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/video-scan`, { method: 'POST', body: form });
    const body = await res.json();
    console.log(`\n=== CASE: ${label} — HTTP ${res.status} in ${((Date.now() - startedAt) / 1000).toFixed(1)}s ===`);
    if (res.status !== 200) {
        console.log(JSON.stringify(body));
        return false;
    }
    console.log(`verdict: ${body.status} | verified confidence: ${body.confidence}% (model raw: ${body.model_confidence}%)`);
    console.log(`item: ${body.item}`);
    console.log(`pipeline: ${body.frames_extracted} extracted -> ${body.frames_selected} selected -> ${body.frames_analyzed} analyzed | agreement ${body.reasoning.agreement_rate}%`);
    console.log(`consistency: same_item=${body.same_item_across_frames} | coverage=${body.coverage_assessment} (${body.reasoning.coverage_score}) | unseen=[${body.reasoning.unseen_areas.join('; ')}]`);
    console.log(`per-frame evidence:`);
    for (const o of body.frame_observations || []) {
        console.log(`  f${o.frame_number}: visible=${o.item_visible} condition=${o.condition}${o.notes ? ` — ${o.notes}` : ''}`);
    }
    if (body.reasoning.conflicts.length) {
        console.log(`conflicts: ${body.reasoning.conflicts.map(c => c.text).join(' | ')}`);
    }
    console.log(`rescan_required: ${body.reasoning.rescan_required}${body.reasoning.rescan_reasons.length ? ` (${body.reasoning.rescan_reasons.join(' ')})` : ''}`);

    return (
        ['FRESH', 'BORDERLINE', 'ROTTEN'].includes(body.status) &&
        typeof body.confidence === 'number' &&
        body.frames_analyzed >= 2 &&
        Array.isArray(body.reasoning?.adjustments)
    );
}

async function main() {
    if (!require('../src/geminiClient').isConfigured()) {
        console.error('M4 E2E SKIPPED: GEMINI_API_KEY is not configured.');
        process.exit(2);
    }

    const app = createApp();
    const server = app.listen(0, run);
    const port = server.address().port;

    async function run() {
        try {
            const freshOk = await scanCase(server, port, 'FRESH FRUIT', path.join(process.env.FIXTURE_DIR, 'fruit-fresh.mp4'));
            const badOk = await scanCase(server, port, 'DIFFICULT / UNCERTAIN', path.join(process.env.FIXTURE_DIR, 'fruit-bad.mp4'));
            console.log(freshOk && badOk ? '\nM4 E2E PASS' : '\nM4 E2E FAIL');
            process.exitCode = freshOk && badOk ? 0 : 1;
        } catch (err) {
            console.error(`M4 E2E ERROR: ${err.message}`);
            process.exitCode = 1;
        } finally {
            server.close();
        }
    }
}

main();
