const fs = require('fs/promises');
const { createApp } = require('../src/app');

async function main() {
    if (!require('../src/geminiClient').isConfigured()) {
        console.error('M2 E2E SKIPPED: GEMINI_API_KEY is not configured.');
        process.exit(2);
    }

    const videoBuffer = await fs.readFile(process.env.M2_FIXTURE);
    console.log(`fixture: ${videoBuffer.length} bytes`);

    const app = createApp();
    const server = app.listen(0, run);
    const port = server.address().port;

    async function run() {
        try {
            const form = new FormData();
            form.append(
                'video',
                new Blob([videoBuffer], { type: 'video/mp4' }),
                'fixture-pan.mp4'
            );

            const startedAt = Date.now();
            const res = await fetch(`http://127.0.0.1:${port}/api/video-scan`, {
                method: 'POST',
                body: form
            });
            const body = await res.json();
            const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

            console.log(`HTTP ${res.status} in ${elapsed}s`);
            console.log(JSON.stringify(body, null, 2));

            const validStatuses = ['FRESH', 'BORDERLINE', 'ROTTEN'];
            const passed =
                res.status === 200 &&
                validStatuses.includes(body.status) &&
                body.frames_selected >= 2 &&
                body.frames_analyzed >= 2 &&
                ['LIMITED', 'ADEQUATE', 'THOROUGH'].includes(body.coverage_assessment) &&
                typeof body.same_item_across_frames === 'boolean';

            console.log(passed ? 'M2 E2E PASS' : 'M2 E2E FAIL');
            process.exitCode = passed ? 0 : 1;
        } catch (err) {
            console.error(`M2 E2E ERROR: ${err.message}`);
            process.exitCode = 1;
        } finally {
            server.close();
        }
    }
}

main();
