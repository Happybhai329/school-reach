/**
 * Dual database driver.
 *
 * PostgreSQL (Supabase) in production, local SQLite (./data/app.db) when
 * DATABASE_URL is missing or the connection fails.
 *
 * All SQL is written with Postgres-style `$n` placeholders. On SQLite they are
 * rewritten to `?`, so one placeholder number must map to exactly one value
 * (never reuse `$1` twice in a statement).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import sqlite3 from 'sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const SQLITE_FILE = path.join(DATA_DIR, 'app.db');

// The Supabase project may be shared with other apps that already own tables
// named students / campaigns / templates. Keeping this app's tables in their
// own schema avoids ever reading or clobbering someone else's data.
const DB_SCHEMA = /^[a-z_][a-z0-9_]*$/i.test(process.env.DB_SCHEMA || '')
  ? process.env.DB_SCHEMA
  : 'school_reach';

let dbType = null;
let pool = null;
let sqliteDb = null;
let dbHost = null;

export function getDbType() {
  return dbType || 'unknown';
}

export function getDbHost() {
  return dbHost;
}

function normalizeDatabaseUrl(raw) {
  let url = String(raw).trim();
  if (url.startsWith('postgres://')) url = `postgresql://${url.slice('postgres://'.length)}`;
  return url;
}

function createPool(raw) {
  const parsed = new URL(normalizeDatabaseUrl(raw));

  // Supabase session mode (5432) caps at 15 connections and is not what a
  // small Render web service wants; transaction mode (6543) is.
  if (parsed.hostname.includes('pooler.supabase.com') && parsed.port === '5432') {
    parsed.port = '6543';
    console.log('[db] Supabase pooler URL rewritten to transaction mode (6543)');
  }
  // sslmode in the query string would fight the explicit `ssl` object below.
  parsed.searchParams.delete('sslmode');

  // Supabase requires TLS and is the default. A local Postgres used for a
  // schema check or self-hosting may have no TLS listener, so allow an explicit
  // opt-out - never the default, and never needed for Supabase.
  const tlsDisabled = /^(disable|off|false|0)$/i.test(
    String(process.env.DATABASE_SSL || '').trim(),
  );

  const p = new pg.Pool({
    connectionString: parsed.toString(),
    ...(tlsDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
    max: 5,
    connectionTimeoutMillis: 20000,
    idleTimeoutMillis: 10000,
    // Supavisor can silently retire a server-side connection; without these a
    // query on the dead socket never settles and startup hangs forever.
    keepAlive: true,
    keepAliveInitialDelayMillis: 5000,
    query_timeout: 30000,
    statement_timeout: 120000,
    // Sent in the startup packet, so every pooled connection (and every
    // transaction through Supavisor) resolves unqualified names the same way.
    options: `-c search_path=${DB_SCHEMA},public`,
  });

  // A dropped idle client must never take the process down.
  p.on('error', (err) => console.error('[db] idle client error:', err.message));
  dbHost = parsed.hostname;
  return p;
}

function openSqlite() {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const handle = new sqlite3.Database(SQLITE_FILE, (err) => {
      if (err) reject(err);
      else resolve(handle);
    });
  });
}

const toSqliteParam = (value) => {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
};

const toSqlitePlaceholders = (sql) => sql.replace(/\$(\d+)/g, '?');

function sqliteAll(sql, params) {
  return new Promise((resolve, reject) => {
    sqliteDb.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function sqliteRun(sql) {
  return new Promise((resolve, reject) => {
    sqliteDb.exec(sql, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function initDatabase() {
  const url = process.env.DATABASE_URL?.trim();

  if (url) {
    const attempts = 3;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        pool = createPool(url);
        const client = await pool.connect();
        await client.query(`CREATE SCHEMA IF NOT EXISTS ${DB_SCHEMA}`);
        // Guard the failure this app must never have: writing to the wrong
        // schema, e.g. public instead of DB_SCHEMA.
        const resolved = await client.query('SELECT current_schema() AS schema');
        client.release();
        dbType = 'postgres';
        if (resolved.rows[0]?.schema !== DB_SCHEMA) {
          console.warn(
            `[db] current_schema is ${resolved.rows[0]?.schema || 'unknown'}, expected ${DB_SCHEMA} - check DB_SCHEMA and database permissions`,
          );
        }
        console.log(`[db] Connected to PostgreSQL (${dbHost}, schema ${DB_SCHEMA})`);
        return dbType;
      } catch (err) {
        console.warn(
          `[db] PostgreSQL attempt ${attempt}/${attempts} failed (${err.message})`,
        );
        if (pool) {
          // A pool whose handshake failed can take forever to close; never let
          // teardown block startup.
          await Promise.race([
            pool.end().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 2000)),
          ]);
          pool = null;
        }
        dbHost = null;
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
      }
    }
    console.warn('[db] PostgreSQL unavailable - falling back to SQLite');
  }

  sqliteDb = await openSqlite();
  await sqliteRun('PRAGMA journal_mode = WAL');
  await sqliteRun('PRAGMA foreign_keys = ON');
  dbType = 'sqlite';
  dbHost = SQLITE_FILE;
  console.log(`[db] Using SQLite fallback at ${SQLITE_FILE} (schema ignored)`);
  return dbType;
}

// Errors that mean "this connection died", not "this SQL is wrong".
const TRANSIENT =
  /ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|Connection terminated|connection error|timeout exceeded|Query read timeout|Client has encountered a connection error|Client was closed|server closed the connection/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetries(run, retries) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (attempt === retries || !TRANSIENT.test(error.message || '')) throw error;
      console.warn(`[db] transient error (attempt ${attempt + 1}/${retries + 1}): ${error.message}`);
      await sleep(250 * (attempt + 1));
    }
  }
  throw lastError;
}

/**
 * Run a statement. Returns rows (empty array for writes without RETURNING).
 * `retries` is opt-in: idempotent statements (DDL, SELECTs) can safely retry,
 * plain INSERTs cannot, so they default to a single attempt.
 */
export async function query(sql, params = [], { retries = 0 } = {}) {
  if (!dbType) throw new Error('Database not initialised');

  if (dbType === 'postgres') {
    return withRetries(async () => {
      const result = await pool.query(sql, params);
      return result.rows;
    }, retries);
  }

  return sqliteAll(toSqlitePlaceholders(sql), params.map(toSqliteParam));
}

export async function exec(sql, { retries = 0 } = {}) {
  if (!dbType) throw new Error('Database not initialised');
  if (dbType === 'postgres') {
    await withRetries(async () => {
      await pool.query(sql);
    }, retries);
    return;
  }
  await sqliteRun(sql);
}

function buildValues(columns, rows) {
  const params = [];
  const groups = rows.map((row) => {
    const placeholders = columns.map((col) => {
      params.push(row[col] === undefined ? null : row[col]);
      return `$${params.length}`;
    });
    return `(${placeholders.join(', ')})`;
  });
  return { values: groups.join(', '), params };
}

/**
 * Multi-row INSERT for high-volume tables.
 */
export async function batchInsert(table, columns, rows, chunkSize = 1000) {
  if (!rows || rows.length === 0) return 0;
  let inserted = 0;

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { values, params } = buildValues(columns, chunk);
    await query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values}`, params);
    inserted += chunk.length;
  }

  return inserted;
}

/**
 * Multi-row upsert for master tables.
 * Postgres: ON CONFLICT (col) DO UPDATE SET ...
 * SQLite:   ON CONFLICT(col) DO UPDATE SET ... (same semantics, keeps row ids,
 *           which matters because message_logs reference students.id)
 */
export async function batchUpsert(
  table,
  columns,
  conflictCol,
  updateCols,
  rows,
  chunkSize = 200,
  { updateTimestamp = false } = {},
) {
  if (!rows || rows.length === 0) return 0;
  let upserted = 0;

  const setParts = updateCols.map((col) => `${col} = excluded.${col}`);
  if (updateTimestamp) setParts.push('updated_at = CURRENT_TIMESTAMP');
  const setClause = setParts.join(', ');

  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { values, params } = buildValues(columns, chunk);
    await query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values} ` +
        `ON CONFLICT (${conflictCol}) DO UPDATE SET ${setClause}`,
      params,
    );
    upserted += chunk.length;
  }

  return upserted;
}

export async function closeDatabase() {
  if (pool) await pool.end().catch(() => {});
  if (sqliteDb) {
    await new Promise((resolve) => sqliteDb.close(() => resolve()));
  }
  pool = null;
  sqliteDb = null;
  dbType = null;
}
