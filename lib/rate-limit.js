'use strict';

/**
 * rate-limit.js: small fixed-window limiter, in memory, no dependency.
 * Counts are per Node process. That is enough to stop scripts hammering the
 * public endpoints; put a limiter in the reverse proxy when you run many processes.
 */

/** Client address. Undefined behind some socket setups: callers then skip the per-client limit. */
function clientIp(req) {
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function rateLimit({ windowMs, max, globalMax, key = clientIp, message }) {
  const hits = new Map();
  let total = { n: 0, reset: 0 };
  const sweep = setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
  }, windowMs);
  sweep.unref();

  return (req, res, next) => {
    const t = Date.now();
    const reject = (reset) => {
      const secs = Math.max(1, Math.ceil((reset - t) / 1000));
      res.set('Retry-After', String(secs));
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: message || `Too many requests. Try again in ${secs} seconds.` } });
    };
    if (globalMax) {
      if (total.reset <= t) total = { n: 0, reset: t + windowMs };
      if (++total.n > globalMax) return reject(total.reset);
    }
    const k = key(req);
    if (!k) return next();
    let h = hits.get(k);
    if (!h || h.reset <= t) { h = { n: 0, reset: t + windowMs }; hits.set(k, h); }
    if (++h.n > max) return reject(h.reset);
    return next();
  };
}

module.exports = { rateLimit, clientIp };
