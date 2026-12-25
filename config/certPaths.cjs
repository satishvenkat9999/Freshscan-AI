'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CERT_DIRNAME = 'certs';
const CERT_FILES = { key: 'key.pem', cert: 'cert.pem' };

function isFile(filePath) {
    try {
        return fs.statSync(filePath).isFile();
    } catch {
        return false;
    }
}

function resolveCertDir(env = process.env) {
    const raw = env && typeof env.CERT_DIR === 'string' ? env.CERT_DIR.trim() : '';
    if (raw) {
        return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(REPO_ROOT, raw);
    }
    return path.join(REPO_ROOT, DEFAULT_CERT_DIRNAME);
}

function legacyCertDirs() {
    return [
        REPO_ROOT,
        path.join(REPO_ROOT, 'frontend', 'certs')
    ];
}

// Older .env files wrote relative CERT_DIR values assuming they were run from
// backend/ or frontend/. Keep those working without depending on the terminal cwd.
function compatibilityCertDirs(raw) {
    return [
        path.resolve(path.join(REPO_ROOT, 'backend'), raw),
        path.resolve(path.join(REPO_ROOT, 'frontend'), raw)
    ];
}

function findCertPair(env = process.env) {
    const raw = env && typeof env.CERT_DIR === 'string' ? env.CERT_DIR.trim() : '';
    const canonicalDir = resolveCertDir(env);
    const candidateDirs = [canonicalDir];

    if (!raw) {
        for (const dir of legacyCertDirs()) {
            if (dir !== canonicalDir) candidateDirs.push(dir);
        }
    } else if (!path.isAbsolute(raw)) {
        for (const dir of compatibilityCertDirs(raw)) {
            if (dir !== canonicalDir) candidateDirs.push(dir);
        }
    }

    for (const dir of candidateDirs) {
        const keyPath = path.join(dir, CERT_FILES.key);
        const certPath = path.join(dir, CERT_FILES.cert);
        if (isFile(keyPath) && isFile(certPath)) {
            return {
                dir,
                keyPath,
                certPath,
                canonicalDir,
                missing: false,
                isLegacyDir: dir !== canonicalDir
            };
        }
    }

    return {
        dir: canonicalDir,
        keyPath: path.join(canonicalDir, CERT_FILES.key),
        certPath: path.join(canonicalDir, CERT_FILES.cert),
        canonicalDir,
        missing: true,
        isLegacyDir: false
    };
}

module.exports = {
    REPO_ROOT,
    DEFAULT_CERT_DIRNAME,
    resolveCertDir,
    findCertPair
};
