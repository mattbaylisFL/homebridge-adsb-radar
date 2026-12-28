'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { Weather } = require('../src/weather');
const { silentLog } = require('./helpers');

function openMeteoStub(timezone) {
  const server = http.createServer((req, res) => {
    res.end(JSON.stringify({ timezone, current: { temperature_2m: 20, weather_code: 2, wind_speed_10m: 9, wind_direction_10m: 90, wind_gusts_10m: 12 } }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/om`, close: () => new Promise((r) => server.close(r)) }));
  });
}
const feed = { lat: 40, lon: -100, hasLocation: () => true };

test('weather is on unless switched off', () => {
  assert.equal(new Weather({}, feed, silentLog).enabled, true);
  assert.equal(new Weather({ weather: false }, feed, silentLog).enabled, false);
});

test('automatic unit: Fahrenheit in a US time zone, Celsius elsewhere', async () => {
  for (const [zone, unit, temp] of [['America/Chicago', 'F', 68], ['America/Toronto', 'C', 20], ['Europe/London', 'C', 20]]) {
    const stub = await openMeteoStub(zone);
    try {
      const w = new Weather({ endpoints: { openMeteo: stub.url } }, feed, silentLog);
      await w.loadCurrent();
      assert.equal(w.unit, unit, zone);
      assert.equal(Math.round(w.current.temp), temp, zone);
    } finally {
      await stub.close();
    }
  }
});

test('a chosen unit is kept whatever the time zone', async () => {
  const stub = await openMeteoStub('America/Chicago');
  try {
    const w = new Weather({ temperatureUnit: 'C', endpoints: { openMeteo: stub.url } }, feed, silentLog);
    await w.loadCurrent();
    assert.equal(w.unit, 'C');
    assert.equal(w.current.temp, 20);
  } finally {
    await stub.close();
  }
});
