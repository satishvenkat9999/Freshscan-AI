'use strict';

const DEFAULT_WINDOW_MS = 60000;
const DEFAULT_MAX = 30;

function positiveInt(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createRateLimiter(options = {}) {
    const windowMs = positiveInt(
        options.windowMs === undefined ? process.env.RATE_LIMIT_WINDOW_MS : options.windowMs,
        DEFAULT_WINDOW_MS
    );
    const max = positiveInt(
        options.max === undefined ? process.env.RATE_LIMIT_MAX : options.max,
        DEFAULT_MAX
    );
    const message = typeof options.message === 'string' && options.message
        ? options.message
        : 'Too many analysis requests. Please wait before trying again.';
    const hits = new Map();

    return function rateLimit(req, res, next) {
        const now = Date.now();
        for (const [key, entry] of hits) {
            if (now >= entry.resetAt) hits.delete(key);
        }

        const key = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
        let entry = hits.get(key);
        if (!entry || now >= entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;
        const remaining = Math.max(0, max - entry.count);
        res.setHeader('RateLimit-Limit', String(max));
        res.setHeader('RateLimit-Remaining', String(remaining));
        res.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

        if (entry.count > max) {
            const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfter));
            return res.status(429).json({ error: message });
        }

        return next();
    };
}

module.exports = { createRateLimiter, DEFAULT_WINDOW_MS, DEFAULT_MAX };
