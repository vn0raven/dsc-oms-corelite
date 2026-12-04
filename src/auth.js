import crypto from 'node:crypto';
import express from 'express';
import { ApiError, asyncHandler, logActivity, withTransaction } from './db.js';

export const SESSION_COOKIE = 'dsc_oms_lite_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 100000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('hex');
  return { hash, salt, iterations };
}

export function verifyPassword(password, userRow) {
  const derived = crypto.pbkdf2Sync(
    String(password || ''),
    userRow.password_salt,
    Number(userRow.iterations || 100000),
    32,
    'sha256'
  );
  const expected = Buffer.from(userRow.password_hash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export function createAuthMiddleware(pool) {
  return asyncHandler(async (req, _res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    const tokenHash = sha256(token);
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.department_id AS "departmentId", d.name AS "departmentName"
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN departments d ON d.id = u.department_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.status = 'Active'
       LIMIT 1`,
      [tokenHash]
    );
    if (!rows.length) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Session has expired or been revoked.');
    }
    req.user = rows[0];
    req.sessionTokenHash = tokenHash;
    next();
  });
}

export function blockAdviserWrites(req, _res, next) {
  if (req.user?.role === 'Adviser') {
    return next(new ApiError(403, 'FORBIDDEN', 'Adviser accounts have read-only oversight access and cannot modify records.'));
  }
  return next();
}

export function requireRoles(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action.'));
    }
    return next();
  };
}

export function createAuthRouter(pool, requireAuth) {
  const router = express.Router();

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!email || !password) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Email and password are required.');
      }

      const { rows } = await pool.query(
        `SELECT u.id, u.name, u.email, u.role, u.status, u.department_id AS "departmentId", d.name AS "departmentName",
                u.password_hash, u.password_salt, u.iterations
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE LOWER(u.email) = LOWER($1)
         LIMIT 1`,
        [email]
      );
      const user = rows[0];
      if (!user || user.status !== 'Active' || !verifyPassword(password, user)) {
        await logActivity(
          pool,
          user ? { id: user.id, name: user.name, role: user.role } : { id: null, name: email, role: 'Guest' },
          'AUTH_LOGIN_FAILED',
          'AUTH',
          user?.id ?? email,
          { email }
        );
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or inactive account.');
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256(rawToken);

      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO auth_sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, NOW() + INTERVAL '24 hours')`,
          [tokenHash, user.id]
        );
        await logActivity(client, user, 'AUTH_LOGIN_SUCCESS', 'USER', user.id, { email: user.email });
      });

      res.cookie(SESSION_COOKIE, rawToken, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 24 * 60 * 60 * 1000,
      });

      res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          departmentId: user.departmentId,
          departmentName: user.departmentName,
        },
      });
    })
  );

  router.post(
    '/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      await withTransaction(pool, async (client) => {
        await client.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE token_hash = $1', [req.sessionTokenHash]);
        await logActivity(client, req.user, 'AUTH_LOGOUT', 'USER', req.user.id, null);
      });
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      res.json({ ok: true });
    })
  );

  router.post(
    '/change-password',
    requireAuth,
    blockAdviserWrites,
    asyncHandler(async (req, res) => {
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'New password must be at least 8 characters.');
      }
      await withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          'SELECT id, password_hash, password_salt, iterations FROM users WHERE id = $1',
          [req.user.id]
        );
        if (!rows.length || !verifyPassword(currentPassword, rows[0])) {
          throw new ApiError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
        }
        const cred = hashPassword(newPassword);
        await client.query(
          `UPDATE users SET password_hash = $1, password_salt = $2, iterations = $3, updated_at = NOW()
           WHERE id = $4`,
          [cred.hash, cred.salt, cred.iterations, req.user.id]
        );
        await client.query(
          'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND token_hash <> $2 AND revoked_at IS NULL',
          [req.user.id, req.sessionTokenHash]
        );
        await logActivity(client, req.user, 'AUTH_PASSWORD_CHANGED', 'USER', req.user.id, null);
      });
      res.json({ ok: true });
    })
  );

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
