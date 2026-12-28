'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const assets = require('../src/assets');

const iconDir = path.join(assets.ROOT, 'icons', 'aircraft');

test('airline names come from the callsign prefix', () => {
  assert.equal(assets.airlineCode('DAL1823'), 'DAL');
  assert.equal(assets.airlineName('DAL1823'), 'Delta Air Lines');
  assert.equal(assets.airlineName('N012SP'), '');
  assert.equal(assets.airlineName(''), '');
});

test('airports resolve by ICAO and by IATA code', () => {
  assert.equal(assets.airport('KJFK').iata, 'JFK');
  assert.equal(assets.airport('jfk').name, assets.airport('KJFK').name);
  assert.equal(assets.airport('ZZZZ'), null);
  assert.ok(assets.airportName('EGLL').length > 0);
});

test('aircraft pick an icon by type, then by ADS-B category', () => {
  assert.equal(assets.aircraftClass({ type: 'B738' }), 'narrowbody');
  assert.equal(assets.aircraftClass({ type: 'C172' }), 'light');
  assert.equal(assets.aircraftClass({ type: 'B77W' }), 'widebody');
  assert.equal(assets.aircraftClass({ type: 'A388' }), 'quadjet');
  assert.equal(assets.aircraftClass({ type: 'EC35' }), 'helicopter');
  assert.equal(assets.aircraftClass({ type: '', category: 'A7' }), 'helicopter');
  assert.equal(assets.aircraftClass({ type: 'ZZZZ', category: '' }), '');
  assert.equal(assets.aircraftIcon({ type: 'ZZZZ' }), null);
});

test('every icon named in the type table exists and is a single path', () => {
  const classes = new Set(Object.values(assets.table('aircraft-types')));
  assert.ok(classes.size >= 8);
  for (const cls of classes) {
    const svg = fs.readFileSync(path.join(iconDir, `${cls}.svg`), 'utf8');
    assert.equal((svg.match(/<path/g) || []).length, 1, `${cls}.svg must hold exactly one path`);
    assert.match(svg, /viewBox="0 0 64 64"/);
  }
});

test('data tables are well formed', () => {
  for (const name of ['airlines', 'airports', 'aircraft-types']) {
    const raw = JSON.parse(fs.readFileSync(path.join(assets.ROOT, 'data', `${name}.json`), 'utf8'));
    assert.ok(typeof raw._about === 'string' && raw._about.length > 10, `${name}.json needs an _about note`);
    assert.ok(Object.keys(raw).length > 100, `${name}.json looks empty`);
  }
  for (const [code, name] of Object.entries(assets.table('airlines'))) {
    assert.match(code, /^[A-Z]{3}$/);
    assert.equal(typeof name, 'string');
  }
});

test('no airline logos are bundled', () => {
  const files = fs.readdirSync(path.join(assets.ROOT, 'icons', 'airlines')).filter((f) => !f.startsWith('.'));
  assert.deepEqual(files, []);
});

test('every bundled asset has its source recorded', () => {
  const sources = fs.readFileSync(path.join(assets.ROOT, 'SOURCES.md'), 'utf8');
  for (const f of fs.readdirSync(path.join(assets.ROOT, 'data'))) assert.ok(sources.includes(`data/${f}`), `${f} is missing from SOURCES.md`);
});
