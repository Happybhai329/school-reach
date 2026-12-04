import { Router } from 'express';
import { rateLimit } from '../limiter.js';
import {
  clearSessionCookie,
  setSessionCookie,
  sessionEmployeeId,
} from '../auth.js';
import { findEmployeeById, isActiveEmployee, normalizeEmployeeId } from '../employees.js';

const router = Router();
const loginLimiter = rateLimit({ windowMs: 10 * 60_000, max: 15, name: 'employee-login' });

/**
 * Sign in with an employee ID. Only an Active row on the staff sheet is
 * accepted; a Resigned ID is answered explicitly so the person knows to ask HR
 * rather than assuming a typo.
 */
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const employeeId = normalizeEmployeeId(req.body?.employeeId ?? req.body?.employee_id);
    if (!employeeId) {
      return res.status(400).json({ error: 'Enter your employee ID' });
    }

    const employee = await findEmployeeById(employeeId);
    if (!employee) {
      return res.status(401).json({
        error:
          'That employee ID is not in the staff roster. Check the ID, and ask an admin to confirm the department sheet lists it as Active.',
      });
    }
    if (!isActiveEmployee(employee)) {
      const status = String(employee.status || '').trim();
      return res.status(403).json({
        error: /^not on sheet$/i.test(status)
          ? 'That employee ID is no longer on the staff sheet, so there is no access.'
          : 'That employee ID is marked Resigned on the staff sheet, so there is no access.',
      });
    }

    setSessionCookie(req, res, employee.employee_id);
    return res.json({ employee });
  } catch (error) {
    console.error('[auth] login failed:', error.message);
    return res.status(500).json({ error: 'Could not sign you in' });
  }
});

router.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  return res.json({ ok: true });
});

/** The SPA calls this on load to choose between the app and the sign-in card. */
router.get('/me', async (req, res) => {
  try {
    const employeeId = sessionEmployeeId(req);
    if (!employeeId) return res.json({ authenticated: false, employee: null });

    const employee = await findEmployeeById(employeeId);
    if (!employee || !isActiveEmployee(employee)) {
      return res.json({ authenticated: false, employee: null });
    }
    return res.json({ authenticated: true, employee });
  } catch (error) {
    console.error('[auth] me failed:', error.message);
    return res.status(500).json({ error: 'Could not read the session' });
  }
});

export default router;
