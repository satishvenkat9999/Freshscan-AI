const express = require('express');
const cors = require('cors');
const multer = require('multer');
const sharp = require('sharp');
const gemini = require('./geminiClient');
const { extractFrames, ExtractionError } = require('./video/frameExtractor');
const { selectDiverseFrames } = require('./video/frameCurator');
const { aggregateInspection } = require('./video/aggregator');
const captureGuide = require('./capture/guideRouter');
const { createRateLimiter } = require('./rateLimiter');
const { openDatabase } = require('./db/database');
const { createScanHistory, isValidScanId } = require('./db/scanHistory');
const { createUserStore } = require('./db/users');
const { createAuth } = require('./auth');

const DEFAULT_ORIGINS = 'http://localhost:5173,http://localhost:5174,https://localhost:5173,https://localhost:5174';
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_VIDEO_MIME_TYPES = ['video/webm', 'video/mp4', 'video/quicktime'];

function parseOrigins(raw) {
    return String(raw || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
}

function isOriginAllowed(origin, allowedOrigins) {
    if (!origin) return true;
    if (allowedOrigins.includes(origin)) return true;
    return process.env.NODE_ENV !== 'production' && allowedOrigins.includes('*');
}

function parseTrustProxy(raw) {
    const value = String(raw || '').trim().toLowerCase();
    if (!value || value === 'false') return false;
    if (value === 'true') return true;
    if (/^\d+$/.test(value)) return Number(value);
    if (value.includes(',')) return value.split(',').map(entry => entry.trim()).filter(Boolean);
    return value;
}

async function isUsableImage(buffer) {
    try {
        const metadata = await sharp(buffer).metadata();
        return Boolean(metadata.width && metadata.height && metadata.format);
    } catch {
        return false;
    }
}

function createApp(options = {}) {
    const app = express();

    const trustProxy = options.trustProxy === undefined
        ? parseTrustProxy(process.env.TRUST_PROXY)
        : options.trustProxy;
    app.set('trust proxy', trustProxy);

    const allowedOrigins = parseOrigins(process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS);
    if (process.env.NODE_ENV === 'production' && allowedOrigins.includes('*')) {
        console.warn('[cors] wildcard origin ignored in production');
    }
    const rateLimiter = options.rateLimit === false ? null : createRateLimiter(options.rateLimit || {});
    const dbHandle = options.dbHandle === false
        ? null
        : (options.dbHandle || (options.db ? { db: options.db } : openDatabase(options.scanHistoryOptions || {})));
    const scanHistory = options.scanHistory === false
        ? null
        : (options.scanHistory || createScanHistory({ db: dbHandle.db }));
    const users = options.users === false
        ? null
        : (options.users || createUserStore({ db: dbHandle.db }));
    const auth = options.auth === false
        ? null
        : (options.auth || createAuth(options.authOptions || {}));
    const authLimiter = options.authRateLimit === false ? null : createRateLimiter({
        windowMs: 60000,
        max: 10,
        ...(options.authRateLimit || {}),
        message: 'Too many authentication attempts. Please wait before trying again.'
    });
    const historyLimiter = options.historyRateLimit === false ? null : createRateLimiter({
        windowMs: 60000,
        max: 60,
        ...(options.historyRateLimit || {}),
        message: 'Too many history requests. Please wait before trying again.'
    });

    function bearerToken(req) {
        const match = /^Bearer\s+(\S+)$/i.exec(String(req.get('authorization') || '').trim());
        return match ? match[1] : null;
    }

    function requestUser(req) {
        if (!auth) return null;
        const token = bearerToken(req);
        return token ? auth.verifyToken(token) : null;
    }

    function requireUser(req, res) {
        if (!auth || !users || !auth.signingAvailable) {
            res.status(503).json({ error: 'Authentication is unavailable.' });
            return null;
        }
        const claims = requestUser(req);
        const user = claims ? users.getUserById(claims.id) : null;
        if (!user) {
            res.status(401).json({ error: 'Authentication required.' });
            return null;
        }
        return user;
    }

    function authAvailable(res) {
        if (auth && users && auth.signingAvailable) return true;
        res.status(503).json({ error: 'Authentication is unavailable.' });
        return false;
    }

    function publicUser(user) {
        return { id: user.id, email: user.email, created_at: user.created_at };
    }

    function saveScanResult(mode, result, userId) {
        if (!scanHistory) return undefined;
        try {
            const saved = scanHistory.createScan({ mode, result, userId });
            return saved?.id;
        } catch (err) {
            console.warn(`[history] failed to save ${mode} scan: ${err.message}`);
            return undefined;
        }
    }

    function withSavedScanId(result, mode, req) {
        const claims = requestUser(req);
        if (!claims?.id) return result;
        const scanId = saveScanResult(mode, result, claims.id);
        return scanId === undefined ? result : { ...result, scanId };
    }

    function historyAvailable(res) {
        if (scanHistory) return true;
        res.status(503).json({ error: 'Scan history is unavailable.' });
        return false;
    }

    app.use('/api', cors({
        origin(origin, callback) {
            if (isOriginAllowed(origin, allowedOrigins)) {
                return callback(null, true);
            }
            callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
        }
    }));
    app.use(express.json({ limit: MAX_JSON_BYTES }));

    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
        fileFilter(req, file, cb) {
            if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
                return cb(null, true);
            }
            cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'image'));
        }
    });

    const uploadVideo = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: MAX_VIDEO_BYTES, files: 1 },
        fileFilter(req, file, cb) {
            if (ALLOWED_VIDEO_MIME_TYPES.includes(file.mimetype)) {
                return cb(null, true);
            }
            cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'video'));
        }
    });

    app.get('/api/health', (req, res) => {
        res.json({
            status: 'ok',
            uptime: process.uptime(),
            timestamp: new Date().toISOString(),
            aiConfigured: gemini.isConfigured()
        });
    });

    app.post('/api/auth/register', ...(authLimiter ? [authLimiter] : []), (req, res) => {
        if (!authAvailable(res)) return;
        const email = users.normalizeEmail(req.body?.email);
        const password = req.body?.password;
        if (!email) {
            return res.status(400).json({ error: 'A valid email address is required.' });
        }
        if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
        }
        if (users.getUserByEmail(email)) {
            return res.status(409).json({ error: 'An account with that email already exists.' });
        }
        try {
            const user = users.createUser({ email, passwordHash: auth.hashPassword(password) });
            return res.status(201).json({ token: auth.signToken(user), user: publicUser(user) });
        } catch (err) {
            if (err.code && String(err.code).includes('SQLITE_CONSTRAINT')) {
                return res.status(409).json({ error: 'An account with that email already exists.' });
            }
            console.error(`[auth] registration failed: ${err.message}`);
            return res.status(500).json({ error: 'Internal server error.' });
        }
    });

    app.post('/api/auth/login', ...(authLimiter ? [authLimiter] : []), (req, res) => {
        if (!authAvailable(res)) return;
        const email = users.normalizeEmail(req.body?.email);
        const password = req.body?.password;
        if (!email || typeof password !== 'string' || !password) {
            return res.status(400).json({ error: 'Email and password are required.' });
        }
        const user = users.getUserByEmail(email);
        const valid = auth.verifyPassword(user ? user.password_hash : auth.dummyHash, password);
        if (!user || !valid) {
            return res.status(401).json({ error: 'Invalid email or password.' });
        }
        try {
            return res.json({ token: auth.signToken(user), user: publicUser(user) });
        } catch (err) {
            console.error(`[auth] login failed: ${err.message}`);
            return res.status(503).json({ error: 'Authentication is unavailable.' });
        }
    });

    app.get('/api/auth/me', ...(authLimiter ? [authLimiter] : []), (req, res) => {
        const user = requireUser(req, res);
        if (!user) return;
        return res.json({ user: publicUser(user) });
    });

    app.post('/api/analyze', ...(rateLimiter ? [rateLimiter] : []), upload.single('image'), async (req, res) => {
        if (!req.file || req.file.size === 0) {
            return res.status(400).json({ error: 'No image uploaded.' });
        }
        if (!gemini.isConfigured()) {
            return res.status(503).json({
                error: 'AI analysis is unavailable due to a server configuration issue.'
            });
        }
        if (!(await isUsableImage(req.file.buffer))) {
            return res.status(400).json({ error: 'Invalid image file.' });
        }
        try {
            const result = await gemini.analyzeImage(req.file.buffer, req.file.mimetype);
            return res.json(withSavedScanId(result, 'image', req));
        } catch (err) {
            if (err instanceof gemini.AnalysisError) {
                if (err.code === 'NOT_CONFIGURED') {
                    return res.status(503).json({
                        error: 'AI analysis is unavailable due to a server configuration issue.'
                    });
                }
                console.error(`Analysis failed [${err.code}]`);
                return res.status(502).json({ error: 'Failed to analyze the image.' });
            }
            console.error(`Unexpected error: ${err.message}`);
            return res.status(500).json({ error: 'Internal server error.' });
        }
    });

    app.post('/api/video-scan', ...(rateLimiter ? [rateLimiter] : []), uploadVideo.single('video'), async (req, res) => {
        if (!req.file || req.file.size === 0) {
            return res.status(400).json({ error: 'No video uploaded.' });
        }
        if (!gemini.isConfigured()) {
            return res.status(503).json({
                error: 'AI analysis is unavailable due to a server configuration issue.'
            });
        }

        try {
            const candidateFrames = await extractFrames(req.file.buffer);
            const selectedFrames = await selectDiverseFrames(candidateFrames);

            if (selectedFrames.length < 2) {
                return res.status(422).json({
                    error: 'The video did not contain enough distinct frames. Please record a slightly longer inspection clip.'
                });
            }

            const result = aggregateInspection(await gemini.analyzeFrames(selectedFrames), selectedFrames.length);
            const payload = {
                ...result,
                frames_extracted: candidateFrames.length,
                frames_selected: selectedFrames.length
            };
            return res.json(withSavedScanId(payload, 'video', req));
        } catch (err) {
            if (err instanceof ExtractionError) {
                console.error(`Frame extraction failed: ${err.message}`);
                return res.status(422).json({ error: 'Could not process this video file. Try recording it again inside the app.' });
            }
            if (err instanceof gemini.AnalysisError) {
                if (err.code === 'NOT_CONFIGURED') {
                    return res.status(503).json({
                        error: 'AI analysis is unavailable due to a server configuration issue.'
                    });
                }
                if (err.code === 'INSUFFICIENT_FRAMES') {
                    return res.status(422).json({ error: 'Not enough distinct frames were available for analysis.' });
                }
                console.error(`Video analysis failed [${err.code}]`);
                return res.status(502).json({ error: 'Failed to analyze the video.' });
            }
            console.error(`Unexpected error during video analysis: ${err.message}`);
            return res.status(500).json({ error: 'Internal server error.' });
        }
    });

    app.get('/api/history', ...(historyLimiter ? [historyLimiter] : []), (req, res) => {
        const user = requireUser(req, res);
        if (!user) return;
        if (!historyAvailable(res)) return;

        const rawLimit = req.query.limit;
        if (rawLimit !== undefined) {
            const limit = Number(rawLimit);
            if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
                return res.status(400).json({ error: 'limit must be an integer between 1 and 100.' });
            }
        }

        const rawStatus = req.query.status;
        const status = typeof rawStatus === 'string' && rawStatus.trim() ? rawStatus.trim().toUpperCase() : null;
        if (status && !['FRESH', 'BORDERLINE', 'ROTTEN'].includes(status)) {
            return res.status(400).json({ error: 'status must be FRESH, BORDERLINE, or ROTTEN.' });
        }

        const q = typeof req.query.q === 'string' ? req.query.q : null;
        return res.json({ scans: scanHistory.listScans({ q, status, limit: rawLimit, userId: user.id }) });
    });

    app.get('/api/history/:id', ...(historyLimiter ? [historyLimiter] : []), (req, res) => {
        const user = requireUser(req, res);
        if (!user) return;
        if (!historyAvailable(res)) return;
        if (!isValidScanId(req.params.id)) {
            return res.status(400).json({ error: 'Invalid scan id.' });
        }
        const scan = scanHistory.getScan(req.params.id, user.id);
        if (!scan) {
            return res.status(404).json({ error: 'Scan not found.' });
        }
        return res.json(scan);
    });

    app.delete('/api/history/:id', ...(historyLimiter ? [historyLimiter] : []), (req, res) => {
        const user = requireUser(req, res);
        if (!user) return;
        if (!historyAvailable(res)) return;
        if (!isValidScanId(req.params.id)) {
            return res.status(400).json({ error: 'Invalid scan id.' });
        }
        if (!scanHistory.deleteScan(req.params.id, user.id)) {
            return res.status(404).json({ error: 'Scan not found.' });
        }
        return res.json({ ok: true, id: Number(req.params.id) });
    });

    if (rateLimiter) {
        app.post('/api/guided-capture/next', rateLimiter);
    }
    app.use('/api/guided-capture', captureGuide);

    const frontendDist = process.env.FRONTEND_DIST;
    if (frontendDist) {
        const distPath = require('node:path').resolve(frontendDist);
        app.use(express.static(distPath));
        app.get('*splat', (req, res) => {
            res.sendFile(require('node:path').join(distPath, 'index.html'));
        });
    }

    app.use((err, req, res, next) => {
        if (err.type === 'entity.too.large' || err.status === 413) {
            return res.status(400).json({ error: `Request body exceeds the ${Math.round(MAX_JSON_BYTES / (1024 * 1024))} MB limit.` });
        }
        if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
            return res.status(400).json({ error: 'Invalid JSON payload.' });
        }
        if (err instanceof multer.MulterError) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                const limit = err.field === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
                const kind = err.field === 'video' ? 'Video' : 'Image';
                return res.status(400).json({ error: `${kind} exceeds the ${Math.round(limit / (1024 * 1024))} MB limit.` });
            }
            if (err.code === 'LIMIT_UNEXPECTED_FILE') {
                return res.status(400).json({ error: 'Unsupported file type.' });
            }
            return res.status(400).json({ error: 'Upload rejected.' });
        }
        if (err.message === 'CORS_ORIGIN_NOT_ALLOWED') {
            return res.status(403).json({ error: 'Origin not allowed.' });
        }
        console.error(`Unhandled error: ${err.message}`);
        return res.status(500).json({ error: 'Internal server error.' });
    });

    return app;
}

module.exports = { createApp };
