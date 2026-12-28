'use strict';
// Starts a real video stream with ffmpeg and counts the packets that arrive.
// Skipped where ffmpeg (with libx264) is not installed; CI installs it.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const dgram = require('dgram');
const { execFileSync } = require('child_process');
const hap = require('@homebridge/hap-nodejs');
const { RadarCamera } = require('../src/camera');
const { RadarRenderer } = require('../src/renderer');
const { recordingLog, wait, HOME } = require('./helpers');

let ffmpegOk = false;
try {
  ffmpegOk = /libx264/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
} catch (e) {
  ffmpegOk = false;
}

const feed = { lat: HOME.lat, lon: HOME.lon, online: true, lastUpdate: 1, trailSeconds: 90, trails: new Map(), aircraft: [], tracked: 0, hasLocation: () => true, filter: { active: false } };

async function runStream(config, request) {
  const log = recordingLog();
  const renderer = new RadarRenderer({ width: 1280, height: 720 });
  const cam = new RadarCamera({ log, api: { hap }, config: { ffmpegPath: 'ffmpeg', videoEncoder: 'libx264', ...config } }, { configureController() {} }, renderer, feed);
  cam.controller.forceStopStreamingSession = () => {};
  const sink = dgram.createSocket('udp4');
  let packets = 0;
  sink.on('message', () => { packets += 1; });
  await new Promise((r) => sink.bind(0, '127.0.0.1', r));
  const { port } = sink.address();
  const sessionID = crypto.randomUUID();
  const key = () => ({ srtp_key: crypto.randomBytes(16), srtp_salt: crypto.randomBytes(14) });
  try {
    await new Promise((resolve, reject) => cam.prepareStream({ sessionID, targetAddress: '127.0.0.1', addressVersion: 'ipv4', video: { port, ...key() }, audio: { port: port + 1, ...key() } }, (e) => (e ? reject(e) : resolve())));
    await new Promise((resolve, reject) => cam.handleStreamRequest({ sessionID, type: hap.StreamRequestTypes.START, video: { fps: 30, pt: 99, mtu: 1378, profile: hap.H264Profile.MAIN, level: hap.H264Level.LEVEL3_1, ...request } }, (e) => (e ? reject(e) : resolve())));
    await wait(3000);
    cam.handleStreamRequest({ sessionID, type: hap.StreamRequestTypes.STOP }, () => {});
    await wait(500);
  } finally {
    sink.close();
    cam.shutdown();
  }
  return { packets, log: log.lines.join('\n') };
}

test('full size: sends 720p even when a smaller picture is asked for', { skip: !ffmpegOk && 'ffmpeg with libx264 not installed' }, async () => {
  const { packets, log } = await runStream({}, { width: 640, height: 360, max_bit_rate: 132 });
  assert.match(log, /Radar stream started: 1280x720 .*viewer asked for 640x360 at 132 kbps/);
  assert.ok(packets > 50, `expected video packets, got ${packets}`);
  assert.match(log, /Radar stream stopped/);
});

test('as requested: sends the size asked for', { skip: !ffmpegOk && 'ffmpeg with libx264 not installed' }, async () => {
  const { packets, log } = await runStream({ streamResolution: 'requested' }, { width: 640, height: 360, max_bit_rate: 300 });
  assert.match(log, /Radar stream started: 640x360 /);
  assert.ok(packets > 20, `expected video packets, got ${packets}`);
});

test('follow Apple Home: uses the bitrate asked for', { skip: !ffmpegOk && 'ffmpeg with libx264 not installed' }, async () => {
  const { log } = await runStream({ videoQuality: 'homekit', streamResolution: 'requested' }, { width: 640, height: 360, max_bit_rate: 300 });
  assert.match(log, /640x360 at 30 fps, 300 kbps/);
});
