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
    // Every way a request can end leads here, and only the first one counts.
    let done = false;
    let deadline = null;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (err) reject(err);
      else resolve(value);
    };
    const req = lib.get(url, { timeout: timeoutMs, headers: { 'User-Agent': USER_AGENT, ...headers } }, (res) => {
      const { statusCode } = res;
      if (statusCode >= 300 && statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        let next;
        try {
          next = new URL(res.headers.location, url).toString();
        } catch (e) {
          finish(new Error('invalid redirect'));
          return;
        }
        // The redirect target now decides the outcome.
        done = true;
        clearTimeout(deadline);
        getBuffer(next, { timeoutMs, maxBytes, headers, redirects: redirects - 1 }).then(resolve, reject);
        return;
      }
      if (statusCode !== 200) {
        res.resume();
        const err = new Error(`HTTP ${statusCode}`);
        err.statusCode = statusCode;
        finish(err);
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) {
          finish(new Error('response too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => finish(null, Buffer.concat(chunks)));
      // A server that closes the connection part-way through an answer
      // gives no 'end' and no request error, only these.
      res.on('aborted', () => finish(new Error('connection closed')));
      res.on('error', (e) => finish(e));
      res.on('close', () => finish(new Error('connection closed')));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish(e));
    req.on('close', () => finish(new Error('connection closed')));
    // The socket timeout only measures silence; this caps the whole request.
    deadline = setTimeout(() => {
      finish(new Error('timeout'));
      req.destroy();
    }, timeoutMs * 2);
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
