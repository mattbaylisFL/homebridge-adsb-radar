'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AircraftFeed } = require('../src/feed');
const { silentLog, mockReceiver, wait, HOME } = require('./helpers');

const plane = (o) => ({ hex: 'abc123', flight: 'TEST1  ', lat: HOME.lat + 0.02, lon: HOME.lon, alt_baro: 2000, gs: 120, track: 90, seen_pos: 1, ...o });

test('filter summary and matching', () => {
  const f = AircraftFeed.parseFilter({ filterMinAltitudeFt: 1000, filterMaxAltitudeFt: 5000, filterAirlines: 'dal, swa', filterHideGround: true });
  assert.equal(f.active, true);
  assert.match(f.summary, /1000-5000 FT/);
  assert.deepEqual(f.airlines, ['DAL', 'SWA']);
  assert.equal(AircraftFeed.parseFilter({}).active, false);
});

test('reads aircraft, computes distance, sorts nearest first', async () => {
  const rx = await mockReceiver({ aircraft: [
    plane({ hex: 'far001', flight: 'FAR1', lat: HOME.lat + 0.2 }),
    plane({ hex: 'near01', flight: 'NEAR1', lat: HOME.lat + 0.01 }),
    { hex: 'nopos1', flight: 'NOPOS' },
  ] });
  const feed = new AircraftFeed({ url: rx.url, pollSeconds: 1, latitude: HOME.lat, longitude: HOME.lon }, silentLog);
  try {
    await feed.start();
    await wait(300);
    assert.equal(feed.online, true);
    const located = feed.aircraft.filter((a) => a.dist != null);
    assert.equal(located[0].flight, 'NEAR1');
    assert.ok(Math.abs(located[0].dist - 0.6) < 0.05);
    assert.ok(located[1].dist > 11);
    assert.equal(feed.within(2, 3000).length, 1);
  } finally {
    feed.stop();
    await rx.close();
  }
});

test('filters hide aircraft but the tracked count stays', async () => {
  const rx = await mockReceiver({ aircraft: [
    plane({ hex: 'a00001', flight: 'DAL100', alt_baro: 9000 }),
    plane({ hex: 'a00002', flight: 'N01AB', alt_baro: 1500 }),
  ] });
  const feed = new AircraftFeed({ url: rx.url, pollSeconds: 1, latitude: HOME.lat, longitude: HOME.lon, filterAirlines: 'DAL' }, silentLog);
  try {
    await feed.start();
    await wait(300);
    assert.deepEqual(feed.aircraft.map((a) => a.flight), ['DAL100']);
    assert.equal(feed.tracked, 2);
  } finally {
    feed.stop();
    await rx.close();
  }
});

test('takes its location from the receiver when none is configured', async () => {
  const rx = await mockReceiver({ aircraft: [plane({})], receiver: { lat: HOME.lat, lon: HOME.lon } });
  const feed = new AircraftFeed({ url: rx.url, pollSeconds: 1 }, silentLog);
  try {
    await feed.start();
    await wait(300);
    assert.equal(feed.hasLocation(), true);
    assert.equal(feed.lat, HOME.lat);
  } finally {
    feed.stop();
    await rx.close();
  }
});
