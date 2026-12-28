'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeBasemap, MAP_STYLES } = require('../src/tiles');
const { recordingLog } = require('./helpers');

test('no map by default', () => {
  assert.equal(makeBasemap({}, null, recordingLog()), null);
  assert.equal(makeBasemap({ mapStyle: 'none' }, null, recordingLog()), null);
});

test('keyed styles stay off without a key and say where to get one', () => {
  for (const style of Object.keys(MAP_STYLES).filter((s) => MAP_STYLES[s].needsKey)) {
    const log = recordingLog();
    assert.equal(makeBasemap({ mapStyle: style }, null, log), null, style);
    assert.match(log.lines.join('\n'), /https:\/\//, `${style} should point to a signup page`);
  }
});

test('the key is sent in the tile URL and escaped', () => {
  const layer = makeBasemap({ mapStyle: 'carto-dark', mapApiKey: 'a b&c' }, null, recordingLog());
  const url = layer.urlFor(11, 560, 860);
  assert.match(url, /\/11\/560\/860\.png\?key=a%20b%26c$/);
  assert.ok(layer.attribution.includes('CARTO'));
});

test('keyless and custom styles build URLs', () => {
  assert.match(makeBasemap({ mapStyle: 'osm' }, null, recordingLog()).urlFor(3, 1, 2), /\/3\/1\/2\.png$/);
  const custom = makeBasemap({ mapStyle: 'custom', mapCustomUrl: 'https://example.com/{z}/{x}/{y}.png?k={key}', mapApiKey: 'K' }, null, recordingLog());
  assert.equal(custom.urlFor(1, 2, 3), 'https://example.com/1/2/3.png?k=K');
  assert.equal(makeBasemap({ mapStyle: 'custom' }, null, recordingLog()), null);
  assert.equal(makeBasemap({ mapStyle: 'nonsense' }, null, recordingLog()), null);
});
