'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RadarRenderer, THEMES } = require('../src/renderer');
const { HOME } = require('./helpers');

function fakeFeed(aircraft) {
  return { lat: HOME.lat, lon: HOME.lon, online: true, lastUpdate: 1, trailSeconds: 90, trails: new Map(), aircraft, tracked: aircraft.length, hasLocation: () => true, filter: { active: false } };
}
const plane = (o) => ({ hex: 'abc123', flight: 'TEST1', reg: '', type: 'B738', category: 'A3', lat: HOME.lat + 0.05, lon: HOME.lon + 0.05, alt: 5000, onGround: false, gs: 250, track: 45, vrate: 0, dist: 3.8, bearing: 37, ...o });

/** Counts pixels that differ between two RGBA buffers. */
function diff(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  return n;
}

test('draws a frame of the right size', () => {
  const r = new RadarRenderer({ width: 640, height: 360, rangeNm: 10 });
  r.draw(fakeFeed([plane({})]), 1000);
  assert.equal(r.rgba().length, 640 * 360 * 4);
  assert.ok(r.jpeg(320, 180).length > 1000);
});

test('an aircraft changes the picture', () => {
  const empty = new RadarRenderer({ width: 640, height: 360, rangeNm: 10, sweepSeconds: 0 });
  empty.draw(fakeFeed([]), 1000);
  const a = Buffer.from(empty.rgba());
  const one = new RadarRenderer({ width: 640, height: 360, rangeNm: 10, sweepSeconds: 0 });
  one.draw(fakeFeed([plane({})]), 1000);
  assert.ok(diff(a, one.rgba()) > 50);
});

test('silhouettes and plain darts draw differently', () => {
  const frame = (aircraftIcons) => {
    const r = new RadarRenderer({ width: 640, height: 360, rangeNm: 10, sweepSeconds: 0, aircraftIcons });
    r.draw(fakeFeed([plane({})]), 1000);
    return Buffer.from(r.rgba());
  };
  assert.ok(diff(frame(true), frame(false)) > 10);
});

test('aircraft beyond the range are not drawn', () => {
  const frame = (list) => {
    const r = new RadarRenderer({ width: 640, height: 360, rangeNm: 10, sweepSeconds: 0 });
    r.draw(fakeFeed(list), 1000);
    return Buffer.from(r.rgba());
  };
  const far = plane({ lat: HOME.lat + 1, dist: 60 });
  // Only the header count may differ, never the scope itself.
  assert.ok(diff(frame([]), frame([far])) < 400);
});

test('positions coast forward between receiver updates, up to a limit', () => {
  const a = plane({ posTime: 1000, lat: HOME.lat, lon: HOME.lon, track: 0, gs: 360 });
  const five = RadarRenderer.coast(a, 6000);
  assert.ok(Math.abs((five.lat - HOME.lat) * 60 - 0.5) < 0.01, 'five seconds at 360 kt is half a mile north');
  const long = RadarRenderer.coast(a, 600000);
  assert.ok((long.lat - HOME.lat) * 60 <= 2.01, 'coasting stops after 20 seconds');
});

test('every theme renders', () => {
  for (const theme of Object.keys(THEMES)) {
    const r = new RadarRenderer({ width: 320, height: 180, theme });
    r.draw(fakeFeed([plane({})]), 1000);
    assert.equal(r.rgba().length, 320 * 180 * 4);
  }
});

test('shows a notice when the receiver is offline or no location is known', () => {
  const r = new RadarRenderer({ width: 640, height: 360, sweepSeconds: 0 });
  const ok = fakeFeed([]);
  r.draw(ok, 1000);
  const a = Buffer.from(r.rgba());
  const r2 = new RadarRenderer({ width: 640, height: 360, sweepSeconds: 0 });
  r2.draw({ ...ok, online: false }, 1000);
  assert.ok(diff(a, r2.rgba()) > 500);
});
