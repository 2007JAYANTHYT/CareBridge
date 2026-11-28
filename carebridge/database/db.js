const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'carebridge.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

/**
 * Normalize SQL parameter values for SQLite bindings:
 * - undefined -> null
 * - boolean -> 1 / 0
 */
function normalizeParam(val) {
  if (val === undefined) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

/**
 * Normalize rows returned by node:sqlite (null-prototype objects) into plain JS objects.
 */
function toPlainRow(row) {
  if (!row || typeof row !== 'object') return row;
  const plain = {};
  for (const key of Object.keys(row)) {
    plain[key] = row[key];
  }
  return plain;
}

/**
 * Wrap Node's built-in node:sqlite DatabaseSync with a better-sqlite3-compatible API
 * so the app works seamlessly even when native better-sqlite3 bindings are unavailable.
 */
function createNodeSqliteAdapter(dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  const rawDb = new DatabaseSync(dbPath);
  let savepointDepth = 0;

  const adapter = {
    isNodeSqliteFallback: true,

    pragma(pragmaStmt) {
      const cleaned = String(pragmaStmt || '').trim().replace(/^PRAGMA\s+/i, '');
      if (!cleaned) return undefined;
      rawDb.exec(`PRAGMA ${cleaned};`);
      return undefined;
    },

    exec(sql) {
      rawDb.exec(sql);
      return adapter;
    },

    prepare(sql) {
      const stmt = rawDb.prepare(sql);
      return {
        run(...args) {
          const normalized = args.map(normalizeParam);
          const res = stmt.run(...normalized);
          return {
            changes: Number(res.changes ?? 0),
            lastInsertRowid:
              typeof res.lastInsertRowid === 'bigint'
                ? Number(res.lastInsertRowid)
                : res.lastInsertRowid,
          };
        },
        get(...args) {
          const normalized = args.map(normalizeParam);
          const row = stmt.get(...normalized);
          return row ? toPlainRow(row) : undefined;
        },
        all(...args) {
          const normalized = args.map(normalizeParam);
          const rows = stmt.all(...normalized);
          return Array.isArray(rows) ? rows.map(toPlainRow) : [];
        },
      };
    },

    transaction(fn) {
      return function wrappedTransaction(...args) {
        const isRoot = savepointDepth === 0;
        const spName = `sp_${savepointDepth}`;
        if (isRoot) {
          rawDb.exec('BEGIN IMMEDIATE');
        } else {
          rawDb.exec(`SAVEPOINT ${spName}`);
        }
        savepointDepth += 1;

        try {
          const result = fn(...args);
          savepointDepth -= 1;
          if (isRoot) {
            rawDb.exec('COMMIT');
          } else {
            rawDb.exec(`RELEASE SAVEPOINT ${spName}`);
          }
          return result;
        } catch (err) {
          savepointDepth -= 1;
          try {
            if (isRoot) {
              rawDb.exec('ROLLBACK');
            } else {
              rawDb.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
              rawDb.exec(`RELEASE SAVEPOINT ${spName}`);
            }
          } catch (_) {
            // Ignore secondary rollback error
          }
          throw err;
        }
      };
    },

    close() {
      rawDb.close();
    },
  };

  return adapter;
}

let db;

try {
  const BetterSqlite3 = require('better-sqlite3');
  db = new BetterSqlite3(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
} catch (betterErr) {
  try {
    db = createNodeSqliteAdapter(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    console.log('[DB] Using built-in node:sqlite DatabaseSync adapter');
  } catch (nodeSqliteErr) {
    console.error('Failed to open SQLite database at', DB_PATH, betterErr, nodeSqliteErr);
    throw betterErr;
  }
}

/**
 * Initializes the database schema from schema.sql if tables do not exist.
 * Safe to call multiple times (idempotent).
 */
function initializeDb() {
  try {
    if (!fs.existsSync(SCHEMA_PATH)) {
      throw new Error(`Schema file not found at ${SCHEMA_PATH}`);
    }

    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(schemaSql);
    return db;
  } catch (err) {
    console.error('Failed to initialize database schema:', err);
    throw err;
  }
}

// Ensure schema is initialized on initial module load
initializeDb();

module.exports = {
  db,
  initializeDb,
};
