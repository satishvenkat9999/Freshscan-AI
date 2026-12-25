const { createApp } = require('../src/app');

const TINY_JPEG_BASE64 =
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDX/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
    'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

async function main() {
    if (!require('../src/geminiClient').isConfigured()) {
        console.error('E2E SKIPPED: GEMINI_API_KEY is not configured in this environment.');
        process.exit(2);
    }

    const app = createApp();
    const server = app.listen(0, run);
    const port = server.address().port;

    async function run() {
        try {
            const form = new FormData();
            form.append('image', new Blob([Buffer.from(TINY_JPEG_BASE64, 'base64')], { type: 'image/jpeg' }));

            const res = await fetch(`http://127.0.0.1:${port}/api/analyze`, { method: 'POST', body: form });
            const body = await res.json();

            console.log(`HTTP ${res.status}`);
            console.log(JSON.stringify(body, null, 2));

            const passed = res.status === 200 && ['FRESH', 'BORDERLINE', 'ROTTEN'].includes(body.status);
            console.log(passed ? 'E2E PASS' : 'E2E FAIL');
            process.exitCode = passed ? 0 : 1;
        } catch (err) {
            console.error(`E2E ERROR: ${err.message}`);
            process.exitCode = 1;
        } finally {
            server.close();
        }
    }
}

main();
