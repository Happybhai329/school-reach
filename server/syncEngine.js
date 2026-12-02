/**
 * Sheets mirror: keeps the app's own workbook in step with Postgres.
 *
 * This app is standalone - it does not ingest tabs from any other workbook, so
 * "sync" here means one direction only: Postgres -> Google Sheets. The safety
 * net is the full snapshot export; form submissions and campaign runs are also
 * written row by row as they happen (see sheetStore / routes).
 *
 * Manual by default: nothing runs on startup unless SYNC_ON_STARTUP=true and
 * nothing repeats unless SYNC_INTERVAL_MINUTES is set, so the free Render
 * instance does not burn quota.
 */
import { batchUpsert, query } from './db.js';
import { isSheetsConfigured } from './googleSheets.js';
import { exportDataToSheets, missingWorkbookMessage } from './sheetStore.js';
import { invalidateCache } from './cache.js';

let isExporting = false;
let lastResult = null;

export function getSyncStatus() {
  const configured = isSheetsConfigured();
  return {
    running: isExporting,
    sheetsConfigured: configured,
    // One explicit reason when off; null when the mirror is live.
    message: configured ? null : missingWorkbookMessage(),
    lastSyncTime: lastResult?.finishedAt || null,
    lastRows: lastResult?.rows ?? null,
    lastDurationMs: lastResult?.durationMs ?? null,
    lastError: lastResult?.error || null,
    lastSource: lastResult?.source || null,
    spreadsheetId: lastResult?.spreadsheetId || null,
    counts: lastResult?.counts || null,
  };
}

async function readMeta() {
  const rows = await query('SELECT key, value FROM sync_meta');
  const meta = {};
  for (const row of rows) meta[row.key] = row.value;
  return meta;
}

async function recordMeta(entries) {
  const rows = Object.entries(entries).map(([key, value]) => ({ key, value: String(value) }));
  if (!rows.length) return;
  await batchUpsert('sync_meta', ['key', 'value'], 'key', ['value'], rows, 100, {
    updateTimestamp: true,
  });
}

/**
 * Write the full app snapshot to Google Sheets.
 */
export async function triggerSync({ source = 'manual' } = {}) {
  if (isExporting) return { status: 'already_running', sync: getSyncStatus() };

  if (!isSheetsConfigured()) {
    const message = missingWorkbookMessage();
    // A skipped mirror is a normal state, not a failure: say so in the log so
    // "the sync did nothing" is visible instead of silent.
    console.warn(`[sheets] sync skipped (${source}): ${message}`);
    return {
      status: 'not_configured',
      message,
      sync: getSyncStatus(),
    };
  }

  isExporting = true;
  const startedAt = Date.now();

  try {
    const result = await exportDataToSheets();
    const rows =
      result.counts.students + result.counts.campaigns + result.counts.templates + result.counts.logs;

    lastResult = {
      source,
      finishedAt: new Date().toISOString(),
      rows,
      counts: result.counts,
      spreadsheetId: result.spreadsheetId,
      durationMs: Date.now() - startedAt,
      error: null,
    };

    await recordMeta({
      last_export_time: lastResult.finishedAt,
      last_export_rows: rows,
      last_export_duration_ms: lastResult.durationMs,
      last_export_source: source,
      last_export_status: 'ok',
      last_export_error: '',
      last_export_students: result.counts.students,
      last_export_campaigns: result.counts.campaigns,
      last_export_templates: result.counts.templates,
      last_export_logs: result.counts.logs,
    });

    invalidateCache();
    console.log(`[sheets] exported ${rows} rows in ${lastResult.durationMs}ms`);
    return { status: 'ok', ...lastResult, sync: getSyncStatus() };
  } catch (error) {
    lastResult = {
      source,
      finishedAt: new Date().toISOString(),
      rows: 0,
      counts: null,
      spreadsheetId: null,
      durationMs: Date.now() - startedAt,
      error: error.message,
    };

    await recordMeta({
      last_export_time: lastResult.finishedAt,
      last_export_duration_ms: lastResult.durationMs,
      last_export_status: 'error',
      last_export_error: error.message,
    }).catch(() => {});

    console.error('[sheets] export failed:', error.message);
    return { status: 'error', message: error.message, sync: getSyncStatus() };
  } finally {
    isExporting = false;
  }
}

/**
 * Repopulate the in-memory status from sync_meta so /health is meaningful
 * immediately after a restart instead of showing an empty last export.
 */
export async function restoreSyncStatus() {
  try {
    const meta = await readMeta();
    if (!meta.last_export_time) return;
    lastResult = {
      source: meta.last_export_source || 'manual',
      finishedAt: meta.last_export_time,
      rows: Number(meta.last_export_rows || 0),
      counts: {
        students: Number(meta.last_export_students || 0),
        campaigns: Number(meta.last_export_campaigns || 0),
        templates: Number(meta.last_export_templates || 0),
        logs: Number(meta.last_export_logs || 0),
      },
      spreadsheetId: meta.app_spreadsheet_id || null,
      durationMs: Number(meta.last_export_duration_ms || 0),
      error: meta.last_export_error || null,
    };
  } catch (error) {
    console.warn('[sheets] could not restore last export status:', error.message);
  }
}

export async function readSyncMeta() {
  return readMeta();
}

export function startPeriodicSync() {
  const minutes = Number(process.env.SYNC_INTERVAL_MINUTES || 0);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;

  const timer = setInterval(() => {
    triggerSync({ source: 'interval' }).catch(() => {});
  }, minutes * 60_000);
  timer.unref();
  console.log(`[sheets] Periodic export every ${minutes} minute(s)`);
  return timer;
}

export async function maybeSyncOnStartup() {
  if (String(process.env.SYNC_ON_STARTUP).toLowerCase() !== 'true') return;
  await triggerSync({ source: 'startup' });
}
