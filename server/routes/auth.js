import { Router } from 'express';
import { requireAuth, checkPassword, setSessionCookie, clearSessionCookie, isAuthenticated, passwordIsDefault } from '../auth.js';
import { rateLimit } from '../limiter.js';

const router = Router();
const loginLimiter = rateLimit({ windowMs: 10 * 60_000, max: 10, name: 'login' });

router.post('/login', loginLimiter, (req, res) => {
  if (!checkPassword(req.body?.password)) {
    return res.status(401).json({ error: 'Wrong password' });
  }
  setSessionCookie(req, res);
  return res.json({ authenticated: true });
});

router.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  return res.json({ authenticated: false });
});

// Always 200: the SPA uses this to decide between the app and the login screen.
router.get('/me', (req, res) => {
  return res.json({
    authenticated: isAuthenticated(req),
    defaultPassword: passwordIsDefault(),
  });
});

export default router;
