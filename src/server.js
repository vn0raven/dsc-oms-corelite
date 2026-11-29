import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { requireEnv } from './env.js';
import { ApiError, createPool, mapPgError } from './db.js';
import { createAuthMiddleware, createAuthRouter } from './auth.js';
import { createDepartmentsRouter } from './routes/departments.js';
import { createUsersRouter } from './routes/users.js';
import { createEventsRouter } from './routes/events.js';
import { createTasksRouter } from './routes/tasks.js';
import { createReportsRouter } from './routes/reports.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

export function createApp(connectionString = requireEnv('DATABASE_URL')) {
  const pool = createPool(connectionString);
  const app = express();
  const requireAuth = createAuthMiddleware(pool);

  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', async (_req, res, next) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, dbms: 'PostgreSQL' });
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/auth', createAuthRouter(pool, requireAuth));
  app.use('/api/departments', requireAuth, createDepartmentsRouter(pool));
  app.use('/api/users', requireAuth, createUsersRouter(pool));
  app.use('/api/events', requireAuth, createEventsRouter(pool));
  app.use('/api/tasks', requireAuth, createTasksRouter(pool));
  app.use('/api/reports', requireAuth, createReportsRouter(pool));

  app.use(express.static(PUBLIC_DIR));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({ error: err.code, message: err.message });
    }
    const mapped = mapPgError(err);
    if (mapped) {
      return res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
    }
    console.error('Unhandled API Error:', err);
    return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'An unexpected database or server error occurred.' });
  });

  return { app, pool };
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = Number(process.env.PORT || 3000);
  const { app, pool } = createApp();
  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`DSC OMS Core-Lite listening at http://127.0.0.1:${port}`);
  });
  process.on('SIGINT', async () => {
    server.close();
    await pool.end();
    process.exit(0);
  });
}
