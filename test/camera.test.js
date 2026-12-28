'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RadarCamera } = require('../src/camera');
const { recordingLog } = require('./helpers');

test('audio source: a stream URL wins over a LiveATC feed ID', () => {
  const log = recordingLog();
  assert.equal(RadarCamera.audioSource({ audioUrl: 'http://10.0.0.5:8000/air', liveAtcFeed: 'kjfk_twr' }, log), 'http://10.0.0.5:8000/air');
});

test('audio source: only network streams are accepted', () => {
  const log = recordingLog();
  assert.equal(RadarCamera.audioSource({ audioUrl: 'file:///etc/passwd' }, log), null);
  assert.equal(RadarCamera.audioSource({ audioUrl: '/dev/video0' }, log), null);
  assert.equal(log.lines.filter((l) => l.startsWith('warn')).length, 2);
});

test('audio source: a LiveATC feed ID is validated and comes with a notice', () => {
  const log = recordingLog();
  assert.equal(RadarCamera.audioSource({ liveAtcFeed: 'KJFK_TWR' }, log), 'https://d.liveatc.net/kjfk_twr');
  assert.ok(log.lines.some((l) => /your responsibility/.test(l)));
  assert.equal(RadarCamera.audioSource({ liveAtcFeed: 'kjfk twr; rm -rf' }, log), null);
  assert.equal(RadarCamera.audioSource({}, log), null);
});
