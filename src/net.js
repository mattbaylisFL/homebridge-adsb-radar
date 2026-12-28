'use strict';

const http = require('http');
const https = require('https');

const USER_AGENT = 'homebridge-adsb-radar (+https://www.npmjs.com/package/homebridge-adsb-radar)';

/** GET a URL into a Buffer. Follows a few redirects, enforces a size cap and a timeout. */
function getBuffer(url, { timeoutMs = 8000, maxBytes = 4 * 1024 * 1024, headers = {}, redirects = 3 } = {}) {
  return new Promise((resolve, reject) => {
    let lib;
    try {
      lib = new URL(url).protocol === 'https:' ? https : http;
    } catch (e) {
      reject(new Error('invalid URL'));
      return;
    }
    const req = lib.get(url, { timeout: timeoutMs, headers: { 'User-Agent': USER_AGENT, ...headers } }, (res) => {
      const { statusCode } = res;
      if (statusCode >= 300 && statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        getBuffer(next, { timeoutMs, maxBytes, headers, redirects: redirects - 1 }).then(resolve, reject);
        return;
      }
      if (statusCode !== 200) {
        res.resume();
        const err = new Error(`HTTP ${statusCode}`);
        err.statusCode = statusCode;
        reject(err);
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) {
          req.destroy(new Error('response too large'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function getJson(url, opts = {}) {
  const buf = await getBuffer(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (e) {
    throw new Error('invalid JSON');
  }
}

module.exports = { getBuffer, getJson, USER_AGENT };
