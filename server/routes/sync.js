import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { triggerSync, getSyncStatus, readSyncMeta } from '../syncEngine.js';
import { invalidateCache } from '../cache.js';
import { isSheetsConfigured } from '../googleSheets.js';
import {
  ensureAppSpreadsheet,
  exportDataToSheets,
  getAppSpreadsheet,
  missingWorkbookMessage,
} from '../sheetStore.js';

/**
 * Sheets being off is a normal state, not a failure: answer 200, record that
 * the step was skipped, and leave the database as the source of truth.
 */
function sheetsOff(res, action) {
  const message = missingWorkbookMessage();
  console.warn(`[sheets] ${action} skipped: ${message}`);
  return res.json({ status: 'not_configured', message, sync: getSyncStatus() });
}

const router = Router();

router.get('/status', requireAuth, async (_req, res) => {
  try {
    const meta = await readSyncMeta();
    return res.json({ ...getSyncStatus(), meta });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

/** Rewrite the app's Sheets mirror from the database. */
router.post('/trigger', requireAuth, async (_req, res) => {
  const result = await triggerSync({ source: 'manual' });
  if (result.status === 'ok') invalidateCache();
  return res.json(result);
});

/** Where app data is saved (created lazily on first save). */
router.get('/sheets', requireAuth, async (_req, res) => {
  try {
    return res.json(await getAppSpreadsheet());
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

/** Create the app workbook and its tabs if they do not exist yet. */
router.post('/sheets', requireAuth, async (_req, res) => {
  if (!isSheetsConfigured()) return sheetsOff(res, 'ensure');
  try {
    return res.json(await ensureAppSpreadsheet());
  } catch (error) {
    // Rejected credentials or a Google outage must not fail the request: report
    // the problem and leave the database as the source of truth.
    console.error('[sheets] ensure failed:', error.message);
    return res.json({ status: 'error', message: error.message, sync: getSyncStatus() });
  }
});

/** Write a full snapshot of students, campaigns and message logs to Sheets. */
router.post('/sheets/export', requireAuth, async (_req, res) => {
  if (!isSheetsConfigured()) return sheetsOff(res, 'export');
  try {
    const result = await exportDataToSheets();
    invalidateCache();
    return res.json(result);
  } catch (error) {
    console.error('[sheets] export failed:', error.message);
    return res.json({ status: 'error', message: error.message, sync: getSyncStatus() });
  }
});

export default router;
