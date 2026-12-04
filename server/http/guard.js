// Local-only request guard.
// The API listens on the loopback interface, but a web page in the user's own browser can still
// reach it: directly with a cross-site request, or through DNS rebinding (an attacker's host name
// re-pointed at 127.0.0.1). Rejecting foreign Host and Origin headers closes both routes.

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Host name of a "host[:port]" header value, lower-cased, without the port. */
export function hostName(value) {
  if (typeof value !== 'string' || value === '') return null;
  const v = value.trim().toLowerCase();
  if (v.startsWith('[')) {
    const end = v.indexOf(']');
    return end === -1 ? null : v.slice(0, end + 1);
  }
  const colon = v.indexOf(':');
  return colon === -1 ? v : v.slice(0, colon);
}

export function isLoopbackHost(value) {
  const name = hostName(value);
  return name !== null && LOOPBACK_HOSTS.has(name);
}

/** True when an Origin header names a loopback page (any port), such as the Vite frontend. */
export function isLoopbackOrigin(origin) {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function reject(res, message) {
  res.status(403).json({ error: { code: 'forbidden', message } });
}

/**
 * Express middleware. Rejects with 403 when:
 * - the Host header is not a loopback name (DNS rebinding);
 * - an Origin header is present and is not a loopback page (cross-site request);
 * - the browser marks the request as cross-site (Sec-Fetch-Site), for clients that omit Origin.
 */
export function localOnly(req, res, next) {
  if (!isLoopbackHost(req.headers.host)) return reject(res, 'Requests must use localhost');
  const origin = req.headers.origin;
  // An opaque origin ("null", from sandboxed frames or file pages) fails the URL parse and is rejected.
  if (origin !== undefined && !isLoopbackOrigin(origin)) {
    return reject(res, 'Cross-site requests are not allowed');
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return reject(res, 'Cross-site requests are not allowed');
  }
  return next();
}
