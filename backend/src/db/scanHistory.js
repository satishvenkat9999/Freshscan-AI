'use strict';

const { openDatabase, parseId, ensureScanUserColumn, DEFAULT_DB_PATH } = require('./database');

function normalizeText(value) {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null;
}

function normalizeStatus(value) {
    const text = normalizeText(value);
    return text ? text.toUpperCase() : null;
}

function normalizeConfidence(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(number * 10) / 10 : null;
}

function escapeLike(value) {
    return value.replace(/[\\%_]/g, '\\$&');
}

function withParsedResult(row) {
    if (!row) return null;
    const { result_json, ...summary } = row;
    let result = null;
    try {
        result = JSON.parse(result_json);
    } catch {
        result = null;
    }
    return { ...summary, result };
}

function createScanHistory(options = {}) {
    const ownsDatabase = !options.db;
    const handle = ownsDatabase ? openDatabase(options) : { db: options.db, close() {} };
    const db = handle.db;
    ensureScanUserColumn(db);

    function getScan(id, userId) {
        const normalizedId = parseId(id);
        const ownerId = parseId(userId);
        if (!normalizedId) return null;
        const row = ownerId
            ? db.prepare('SELECT * FROM scans WHERE id = ? AND user_id = ?').get(normalizedId, ownerId)
            : db.prepare('SELECT * FROM scans WHERE id = ?').get(normalizedId);
        return withParsedResult(row);
    }

    function createScan(entry = {}) {
        const result = entry.result && typeof entry.result === 'object' ? entry.result : {};
        const mode = normalizeText(entry.mode || result.mode)?.toLowerCase();
        if (mode !== 'image' && mode !== 'video') {
            throw new Error('Scan mode must be image or video.');
        }

        const createdAt = entry.createdAt || new Date().toISOString();
        const item = normalizeText(entry.item ?? result.item);
        const status = normalizeStatus(entry.status ?? result.status);
        const confidence = normalizeConfidence(entry.confidence ?? result.confidence);
        const userId = parseId(entry.userId);
        const info = db.prepare(`
            INSERT INTO scans (created_at, mode, item, status, confidence, result_json, user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(createdAt, mode, item, status, confidence, JSON.stringify(result), userId);

        return getScan(Number(info.lastInsertRowid));
    }

    function listScans(filters = {}) {
        const clauses = [];
        const params = [];
        const ownerId = parseId(filters.userId);
        if (ownerId) {
            clauses.push('user_id = ?');
            params.push(ownerId);
        }
        const q = normalizeText(filters.q);
        if (q) {
            clauses.push("item LIKE ? ESCAPE '\\'");
            params.push(`%${escapeLike(q)}%`);
        }
        const status = normalizeStatus(filters.status);
        if (status) {
            clauses.push('status = ?');
            params.push(status);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const parsedLimit = Number.parseInt(filters.limit, 10);
        const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 50;
        return db.prepare(`
            SELECT id, created_at, mode, item, status, confidence
            FROM scans
            ${where}
            ORDER BY created_at DESC, id DESC
            LIMIT ?
        `).all(...params, limit);
    }

    function deleteScan(id, userId) {
        const normalizedId = parseId(id);
        const ownerId = parseId(userId);
        if (!normalizedId) return false;
        const info = ownerId
            ? db.prepare('DELETE FROM scans WHERE id = ? AND user_id = ?').run(normalizedId, ownerId)
            : db.prepare('DELETE FROM scans WHERE id = ?').run(normalizedId);
        return Number(info.changes) > 0;
    }

    return {
        dbPath: handle.dbPath,
        db,
        createScan,
        listScans,
        getScan,
        deleteScan,
        close() {
            if (ownsDatabase) handle.close();
        }
    };
}

module.exports = {
    createScanHistory,
    DEFAULT_DB_PATH,
    isValidScanId: value => parseId(value) !== null
};
