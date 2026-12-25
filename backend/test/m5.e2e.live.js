const fs = require('fs/promises');
const path = require('path');
const { createApp } = require('../src/app');

const ALLOWED_ACTIONS = [
    'INSTRUCT_OPEN',
    'INSTRUCT_SINGLE_ITEM',
    'INSTRUCT_CLOSER',
    'INSTRUCT_SLOW_HOLD',
    'INSTRUCT_AREA',
    'INSTRUCT_VARIATION',
    'FINISH'
];

const VALID_STATUSES = ['FRESH', 'BORDERLINE', 'ROTTEN'];

async function scan(port, label, fileName) {
    const buf = await fs.readFile(path.join(process.env.FIXTURE_DIR, fileName));
    const form = new FormData();
    form.append('video', new Blob([buf], { type: 'video/mp4' }), fileName);

    const startedAt = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/video-scan`, { method: 'POST', body: form });
    const body = await res.json();
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`\n=== SCAN: ${label} (${fileName}) — HTTP ${res.status} in ${elapsed}s ===`);
    if (res.status !== 200) {
        console.log(JSON.stringify(body));
        throw new Error(`scan failed for ${label}`);
    }
    console.log(`verdict: ${body.status} | frames: ${body.frames_extracted} -> ${body.frames_selected} -> ${body.frames_analyzed}`);
    console.log(`coverage: ${body.coverage_assessment} (${body.reasoning.coverage_score}) | same_item=${body.same_item_across_frames}`);
    console.log(`unseen=[${(body.reasoning.unseen_areas || []).join('; ')}]`);
    return body;
}

async function guideNext(port, segments) {
    const res = await fetch(`http://127.0.0.1:${port}/api/guided-capture/next`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: segments })
    });
    if (res.status !== 200) {
        throw new Error(`guide endpoint failed: HTTP ${res.status} ${await res.text()}`);
    }
    return res.json();
}

function printGuide(tag, g) {
    console.log(`\n--- GUIDE ${tag} ---`);
    console.log(`segments=${g.segment_count} | action=${g.instruction.action}`);
    console.log(`instruction: ${g.instruction.text}`);
    console.log(`coverage=${g.coverage.assessment} (${g.coverage.score}) | remaining_keys=[${g.coverage.remaining_keys.join(', ')}]`);
    console.log(`remaining_raw=[${g.coverage.remaining_raw.join('; ')}]`);
    console.log(`can_stop=${g.can_stop}${g.stop_reason ? ` | ${g.stop_reason}` : ''}`);
}

async function main() {
    if (!require('../src/geminiClient').isConfigured()) {
        console.error('M5 E2E SKIPPED: GEMINI_API_KEY is not configured.');
        process.exit(2);
    }

    const app = createApp();
    const server = app.listen(0, run);
    const port = server.address().port;

    async function run() {
        try {
            const single = await scan(port, 'SINGLE-VIEW (fresh side only)', 'fruit-fresh.mp4');
            const multi = await scan(port, 'MULTI-VIEW (front + angled + stem)', 'fruit-multiview.mp4');

            const g1 = await guideNext(port, [single]);
            printGuide('AFTER SINGLE-VIEW', g1);

            const g2 = await guideNext(port, [single, multi]);
            printGuide('AFTER MULTI-VIEW', g2);

            const statusesOk = [single.status, multi.status].every(s => VALID_STATUSES.includes(s));
            const actionsOk = [g1.instruction.action, g2.instruction.action].every(a => ALLOWED_ACTIONS.includes(a));
            const structureOk =
                g1.segment_count === 1 &&
                g2.segment_count === 2 &&
                Array.isArray(g1.coverage.remaining_keys) &&
                Array.isArray(g2.coverage.remaining_keys) &&
                typeof g1.can_stop === 'boolean' &&
                typeof g2.can_stop === 'boolean';

            const singleKeys = g1.coverage.remaining_keys;
            const multiKeys = g2.coverage.remaining_keys;
            const progress = multiKeys.every(k => singleKeys.includes(k)) && multiKeys.length <= singleKeys.length;

            console.log(`\n-- assertions in real evidence --`);
            console.log(`single-view unresolved areas : [${singleKeys.join(', ')}]`);
            console.log(`multi-view  unresolved areas : [${multiKeys.join(', ')}]`);
            console.log(`coverage score climbed       : ${single.reasoning.coverage_score} -> ${multi.reasoning.coverage_score}`);
            console.log(`multi-view introduces no NEW gaps: ${multiKeys.every(k => singleKeys.includes(k))}`);
            console.log(`guidance produced a step     : ${g2.instruction.action !== 'FINISH' || g2.can_stop}`);

            const passed =
                statusesOk &&
                actionsOk &&
                structureOk &&
                progress &&
                (g2.can_stop || !!g2.instruction.text);

            console.log(passed ? '\nM5 E2E PASS' : '\nM5 E2E FAIL');
            process.exitCode = passed ? 0 : 1;
        } catch (err) {
            console.error(`M5 E2E ERROR: ${err.message}`);
            process.exitCode = 1;
        } finally {
            server.close();
        }
    }
}

main();