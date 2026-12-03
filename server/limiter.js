/**
 * Minimal fixed-window rate limiter. Avoids another dependency for the one
 * thing we need: keep the staff entry form from being scripted.
 */
const buckets = new Map();

export function rateLimit({ windowMs = 60_000, max = 30, name = 'default', message } = {}) {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'unknown';
    const key = `${name}:${ip}`;
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message || `Too many requests. Try again in ${retryAfter}s.` });
    }
    return next();
  };
}

// Housekeeping so the Map cannot grow forever on a long-lived instance.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 5 * 60_000).unref();
