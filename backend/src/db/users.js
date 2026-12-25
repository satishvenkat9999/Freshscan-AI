'use strict';

const { parseId } = require('./database');

function normalizeEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return email;
}

function createUserStore(options = {}) {
    const db = options.db;
    if (!db) throw new Error('A SQLite database handle is required.');

    function getUserById(id) {
        const normalizedId = parseId(id);
        if (!normalizedId) return null;
        return db.prepare('SELECT id, email, password_hash, created_at FROM users WHERE id = ?').get(normalizedId) || null;
    }

    function getUserByEmail(email) {
        const normalized = normalizeEmail(email);
        if (!normalized) return null;
        return db.prepare('SELECT id, email, password_hash, created_at FROM users WHERE email = ?').get(normalized) || null;
    }

    function createUser(entry = {}) {
        const email = normalizeEmail(entry.email);
        const passwordHash = typeof entry.passwordHash === 'string' && entry.passwordHash ? entry.passwordHash : null;
        if (!email || !passwordHash) throw new Error('A valid email and password hash are required.');
        const createdAt = entry.createdAt || new Date().toISOString();
        const info = db.prepare(`
            INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)
        `).run(email, passwordHash, createdAt);
        return getUserById(Number(info.lastInsertRowid));
    }

    return { createUser, getUserById, getUserByEmail, normalizeEmail };
}

module.exports = { createUserStore, normalizeEmail };
