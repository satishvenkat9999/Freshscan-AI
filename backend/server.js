require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createApp } = require('./src/app');
const gemini = require('./src/geminiClient');
const { findCertPair, REPO_ROOT } = require('../config/certPaths.cjs');

const app = createApp();
const port = process.env.PORT || 3001;
const httpsRequested = String(process.env.HTTPS).toLowerCase() === 'true';

console.log(gemini.isConfigured()
    ? '[startup] AI configuration: OK'
    : '[startup] WARNING: GEMINI_API_KEY is not set. AI requests will return 503.');

function startHttp() {
    app.listen(port, () => {
        console.log(`Backend server listening on http://localhost:${port}`);
    });
}

function httpsSetupHelp(certDir) {
    console.error('[startup] HTTPS was requested but usable certificates were not found.');
    console.error(`[startup] Looked in: ${certDir}`);
    console.error('[startup] Expected files: key.pem and cert.pem (or set CERT_DIR to their directory).');
    console.error(`[startup] Generate a local certificate into ${REPO_ROOT}\\certs with:`);
    console.error('           openssl req -x509 -newkey rsa:2048 -nodes \\');
    console.error('             -keyout certs/key.pem -out certs/cert.pem -days 365 \\');
    console.error('             -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"');
    console.error('[startup] For phone camera testing, include your computer LAN IP in subjectAltName.');
    console.error('[startup] Or start without HTTPS (HTTP) and use the frontend over localhost.');
}

if (httpsRequested) {
    const pair = findCertPair();
    if (pair.missing) {
        httpsSetupHelp(pair.dir);
        process.exit(1);
    }

    if (pair.isLegacyDir) {
        console.warn(`[startup] Using legacy certificate directory: ${pair.dir}`);
        console.warn(`[startup] For a stable setup, move key.pem and cert.pem into ${path.join(REPO_ROOT, 'certs')} or set CERT_DIR to an absolute path.`);
    }

    let credentials;
    try {
        credentials = {
            key: fs.readFileSync(pair.keyPath),
            cert: fs.readFileSync(pair.certPath)
        };
    } catch (err) {
        console.error(`[startup] Failed to read HTTPS certificates from ${pair.dir}: ${err.message}`);
        httpsSetupHelp(pair.dir);
        process.exit(1);
    }

    const server = https.createServer(credentials, app);
    server.listen(port, () => {
        console.log(`Backend server listening on https://localhost:${port} (cert dir: ${pair.dir})`);
    });
} else {
    startHttp();
}
