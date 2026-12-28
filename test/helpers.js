'use strict';
const http = require('http');

const silentLog = { info() {}, warn() {}, error() {}, debug() {} };

/** Log that records every message, for asserting on warnings. */
function recordingLog() {
  const lines = [];
  const add = (level) => (m) => lines.push(`${level} ${m}`);
  return { lines, info: add('info'), warn: add('warn'), error: add('error'), debug: add('debug') };
}

/** A stand-in for a receiver: serves aircraft.json and receiver.json on a free local port. */
function mockReceiver({ aircraft, receiver }) {
  const state = { aircraft, receiver };
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/aircraft.json')) res.end(JSON.stringify({ now: Date.now() / 1000, aircraft: state.aircraft }));
    else if (req.url.endsWith('/receiver.json') && state.receiver) res.end(JSON.stringify(state.receiver));
    else { res.statusCode = 404; res.end('{}'); }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}/data`,
      state,
      close: () => new Promise((r) => server.close(r)),
    }));
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// An arbitrary spot used as "home" in tests. Not a real installation.
const HOME = { lat: 40, lon: -100 };

module.exports = { silentLog, recordingLog, mockReceiver, wait, HOME };
