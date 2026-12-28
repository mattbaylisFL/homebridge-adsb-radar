'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { distanceNm, bearingDeg, compassPoint, toLocalNm } = require('../src/geo');

test('one minute of latitude is one nautical mile', () => {
  assert.ok(Math.abs(distanceNm(40 + 1 / 60, -100, 40, -100) - 1) < 0.01);
});

test('bearing points from home to the aircraft', () => {
  assert.ok(Math.abs(bearingDeg(41, -100, 40, -100) - 0) < 1);
  assert.ok(Math.abs(bearingDeg(40, -99, 40, -100) - 90) < 1);
  assert.ok(Math.abs(bearingDeg(39, -100, 40, -100) - 180) < 1);
});

test('compass points', () => {
  assert.equal(compassPoint(0), 'N');
  assert.equal(compassPoint(92), 'E');
  assert.equal(compassPoint(225), 'SW');
});

test('local coordinates: east is +x, north is +y', () => {
  const p = toLocalNm(40.1, -99.9, 40, -100);
  assert.ok(p.x > 0 && p.y > 0);
  assert.ok(Math.abs(p.y - 6) < 0.05);
});
