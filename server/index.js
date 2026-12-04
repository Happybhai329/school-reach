import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import compression from 'compression';

import { initDatabase, getDbType } from './db.js';
import { createTables } from './schema.js';
import {
  getSyncStatus,
  startPeriodicSync,
  maybeSyncOnStartup,
  restoreSyncStatus,
} from './syncEngine.js';
import { describeSender, preflightSender, getPreflightState } from './sms.js';
import {
  syncEmployeesFromSheet,
  employeeSheetConfig,
  getEmployeeSyncState,
} from './employeeSheet.js';
import { configuredSpreadsheets, isSheetsConfigured } from './googleSheets.js';
import { APP_TABS, serviceAccountEmail } from './sheetStore.js';

import authRoutes from './routes/auth.js';
import { requireEmployee } from './auth.js';
import studentRoutes from './routes/students.js';
import statsRoutes from './routes/stats.js';
import campaignRoutes from './routes/campaigns.js';
import syncRoutes from './routes/sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 10000);
// Render needs every interface; locally stay on loopback so Windows does not
// raise a firewall prompt for a dev server.
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(cors());
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// --- request logger (quiet on health checks) -------------------------------
const QUIET = new Set([
  '/health',
  '/api/health',
  '/ping',
  '/api/ping',
  '/uptime',
  '/api/uptime',
]);

app.use((req, res, next) => {
  if (QUIET.has(req.path)) return next();
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`);
  });
  return next();
});

// --- health / uptime (UptimeRobot) ----------------------------------------
const healthHandler = (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    database: getDbType(),
    sync: getSyncStatus(),
    whatsapp: getPreflightState(),
    employees: getEmployeeSyncState(),
  });
};

app.all(['/health', '/api/health', '/ping', '/api/ping', '/uptime', '/api/uptime'], healthHandler);

// --- API ------------------------------------------------------------------
// Signing in is the only unauthenticated API: every route that touches parent
// data, templates or sends sits behind the employee ID gate.
app.use('/api/auth', authRoutes);

app.use('/api/students', requireEmployee, studentRoutes);
app.use('/api/stats', requireEmployee, statsRoutes);
app.use('/api/sync', requireEmployee, syncRoutes);
app.use('/api', requireEmployee, campaignRoutes);

app.get('/api/meta', (_req, res) => {
  res.json({
    database: getDbType(),
    sender: describeSender(),
    sheets: {
      configured: isSheetsConfigured(),
      spreadsheets: configuredSpreadsheets(),
      serviceAccountEmail: serviceAccountEmail(),
      tabs: APP_TABS.map((tab) => tab.title),
    },
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Unknown API route' });
});

// --- static frontend ------------------------------------------------------
if (fs.existsSync(DIST_DIR)) {
  app.use(
    '/assets',
    express.static(path.join(DIST_DIR, 'assets'), { maxAge: '1y', immutable: true }),
  );

  app.use(
    express.static(DIST_DIR, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    }),
  );

  app.get('*', (req, res, next) => {
    if (QUIET.has(req.path) || req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .type('text/plain')
      .send('School Reach API is running. Run `npm run build` to serve the dashboard.');
  });
}

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[server] unhandled error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// --- bootstrap ------------------------------------------------------------
async function bootstrap() {
  await initDatabase();
  await createTables();
  await restoreSyncStatus();

  app.listen(PORT, HOST, () => {
    console.log(`[server] School Reach listening on port ${PORT} (${getDbType()})`);
    const sender = describeSender();
    console.log(`[server] Sender: ${sender.driverLabel}${sender.configured ? '' : ' (not configured)'}`);
    preflightSender();
  });

  startPeriodicSync();
  startEmployeeSync();
  maybeSyncOnStartup().catch((error) => console.error('[sync] startup sync failed:', error.message));
}

/**
 * Keep the roster in step with the department sheet. Runs after the listener
 * starts and never blocks boot: if the sheet is not shared with the service
 * account yet, the built-in roster still lets Active employees sign in and the
 * failure is visible on /health.
 */
function startEmployeeSync() {
  const config = employeeSheetConfig();
  if (!config.configured) {
    console.log('[employees] sheet sync skipped: Google service account is not configured');
    return;
  }

  const run = async () => {
    const result = await syncEmployeesFromSheet();
    const suffix = [result.count ? `${result.count} rows` : '', result.message]
      .filter(Boolean)
      .join(' - ');
    const log = result.status === 'ok' ? console.log : console.warn;
    log(`[employees] sheet sync ${result.status}${suffix ? ` (${suffix})` : ''}`);
  };

  setTimeout(run, 0);
  if (config.intervalMinutes > 0) {
    setInterval(run, config.intervalMinutes * 60_000).unref();
  }
}

bootstrap().catch((error) => {
  console.error('[server] failed to start:', error);
  process.exit(1);
});
