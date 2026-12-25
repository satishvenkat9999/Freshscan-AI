'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sqlite = require('node:sqlite');

const Database = sqlite.Database || sqlite.DatabaseSync;
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_DB_PATH = path.join(BACKEND_ROOT, 'data', 'freshscan.db');

function resolveDbPath(rawPath) {
    const dbPath = String(rawPath || process.env.SCAN_DB_PATH || DEFAULT_DB_PATH);
    if (dbPath === ':memory:') return dbPath;
    return path.isAbsolute(dbPath) ? dbPath : path.resolve(BACKEND_ROOT, dbPath);
}

function parseId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function ensureScanUserColumn(db) {
    const columns = db.prepare('PRAGMA table_info(scans)').all();
    if (!columns.some(column => column.name === 'user_id')) {
        db.exec('ALTER TABLE scans ADD COLUMN user_id INTEGER');
    }
}

function openDatabase(options = {}) {
    const dbPath = resolveDbPath(options.dbPath);
    if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    const db = new Database(dbPath);
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    `);
    db.exec(`
        CREATE TABLE IF NOT EXISTS scans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            mode TEXT NOT NULL CHECK (mode IN ('image', 'video')),
            item TEXT,
            status TEXT,
            confidence REAL,
            result_json TEXT NOT NULL
        )
    `);

    ensureScanUserColumn(db);

    db.exec('CREATE INDEX IF NOT EXISTS idx_scans_created_at ON scans(created_at DESC, id DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_scans_user_id ON scans(user_id, created_at DESC, id DESC)');

    return {
        db,
        dbPath,
        close() {
            db.close();
        }
    };
}

module.exports = { openDatabase, resolveDbPath, parseId, ensureScanUserColumn, DEFAULT_DB_PATH };
