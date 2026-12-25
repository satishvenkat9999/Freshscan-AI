'use strict';

const crypto = require('node:crypto');

const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

function hashPassword(password) {
    const salt = crypto.randomBytes(SALT_BYTES);
    const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
    return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifyPassword(stored, password) {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;

    let salt;
    let expected;
    try {
        salt = Buffer.from(parts[1], 'hex');
        expected = Buffer.from(parts[2], 'hex');
    } catch {
        return false;
    }
    if (salt.length !== SALT_BYTES || expected.length !== SCRYPT_KEYLEN) return false;

    const actual = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
    return crypto.timingSafeEqual(expected, actual);
}

function createAuth(options = {}) {
    let secret = typeof options.secret === 'string' && options.secret.trim()
        ? options.secret.trim()
        : null;
    if (!secret && typeof process.env.AUTH_SECRET === 'string' && process.env.AUTH_SECRET.trim()) {
        secret = process.env.AUTH_SECRET.trim();
    }

    let signingAvailable = Boolean(secret);
    if (!signingAvailable) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[auth] AUTH_SECRET is not set; sign-up and sign-in are disabled in production.');
        } else {
            secret = crypto.randomBytes(32).toString('base64url');
            signingAvailable = true;
            console.warn('[auth] AUTH_SECRET is not set; using an ephemeral secret (sessions expire on restart).');
        }
    }

    const ttlSeconds = Number.isFinite(options.ttlSeconds) && options.ttlSeconds > 0
        ? options.ttlSeconds
        : DEFAULT_TTL_SECONDS;
    const dummyHash = hashPassword(crypto.randomBytes(32).toString('hex'));

    function signToken(user) {
        if (!signingAvailable) throw new Error('Token signing is unavailable.');
        const now = Math.floor(Date.now() / 1000);
        const payload = {
            sub: Number(user.id),
            email: String(user.email || ''),
            iat: now,
            exp: now + ttlSeconds
        };
        const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
        const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
        return `${body}.${signature}`;
    }

    function verifyToken(token) {
        if (!signingAvailable || typeof token !== 'string') return null;
        const parts = token.split('.');
        if (parts.length !== 2) return null;

        const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest();
        let supplied;
        try {
            supplied = Buffer.from(parts[1], 'base64url');
        } catch {
            return null;
        }
        if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;

        let payload;
        try {
            payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        } catch {
            return null;
        }
        const id = Number(payload.sub);
        const now = Math.floor(Date.now() / 1000);
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(payload.exp) || payload.exp <= now) {
            return null;
        }
        return { id, email: typeof payload.email === 'string' ? payload.email : null };
    }

    return { signToken, verifyToken, hashPassword, verifyPassword, dummyHash, signingAvailable, ttlSeconds };
}

module.exports = { createAuth, hashPassword, verifyPassword };
