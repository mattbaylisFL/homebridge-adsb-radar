'use strict';
// Boots the platform against a stand-in receiver, with the real HomeKit
// library and a minimal stand-in for the Homebridge API.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const os = require('os');
const fs = require('fs');
const path = require('path');
const hap = require('@homebridge/hap-nodejs');
const register = require('../index');
const { recordingLog, mockReceiver, wait, HOME } = require('./helpers');

class FakeAccessory extends hap.Accessory {
  constructor(name, uuid, category) {
    super(name, uuid);
    this.category = category;
    this.context = {};
  }
}

function fakeApi() {
  const api = new EventEmitter();
  api.hap = hap;
  api.platformAccessory = FakeAccessory;
  api.registered = [];
  api.published = [];
  api.registerPlatform = (plugin, alias, ctor) => { api.plugin = { plugin, alias, ctor }; };
  api.registerPlatformAccessories = (p, a, list) => api.registered.push(...list);
  api.unregisterPlatformAccessories = () => {};
  api.publishExternalAccessories = (p, list) => api.published.push(...list);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adsb-radar-test-'));
  api.user = { storagePath: () => dir };
  return api;
}

// Everything that would contact an outside service is switched off.
const offline = { weather: false, weatherRadar: false, aircraftInfo: false, mapStyle: 'none', ffmpegPath: 'ffmpeg' };

test('registers as the AdsbRadar platform', () => {
  const api = fakeApi();
  register(api);
  assert.equal(api.plugin.plugin, 'homebridge-adsb-radar');
  assert.equal(api.plugin.alias, 'AdsbRadar');
});

test('does nothing harmful when it is not configured', () => {
  const api = fakeApi();
  register(api);
  const log = recordingLog();
  // eslint-disable-next-line new-cap
  const platform = new api.plugin.ctor(log, {}, api);
  api.emit('didFinishLaunching');
  assert.ok(platform);
  assert.ok(log.lines.some((l) => l.startsWith('error') && /receiverUrl/.test(l)));
  assert.equal(api.registered.length, 0);
});

test('creates the sensors and the camera, and reports an aircraft overhead', async () => {
  const rx = await mockReceiver({ aircraft: [
    { hex: 'abc123', flight: 'N012SP', t: 'C172', lat: HOME.lat + 0.01, lon: HOME.lon, alt_baro: 1100, gs: 95, track: 70, seen_pos: 1 },
    { hex: 'def456', flight: 'DAL100', t: 'B738', lat: HOME.lat + 0.1, lon: HOME.lon, alt_baro: 9000, gs: 280, track: 200, seen_pos: 1 },
  ] });
  const api = fakeApi();
  register(api);
  const log = recordingLog();
  // eslint-disable-next-line new-cap
  const platform = new api.plugin.ctor(log, { ...offline, receiverUrl: rx.url, latitude: HOME.lat, longitude: HOME.lon, pollSeconds: 1 }, api);
  try {
    api.emit('didFinishLaunching');
    await wait(700);
    assert.equal(api.registered.length, 3, 'three bridged sensors');
    assert.equal(api.published.length, 1, 'one camera');
    assert.ok(platform.camera, 'camera controller created');

    const C = hap.Characteristic;
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, C.OccupancyDetected.OCCUPANCY_DETECTED);
    assert.equal(platform.countService.getCharacteristic(C.CurrentAmbientLightLevel).value, 2);
    assert.equal(platform.receiverService.getCharacteristic(C.ContactSensorState).value, C.ContactSensorState.CONTACT_DETECTED);
    assert.ok(log.lines.some((l) => /Overhead: N012SP/.test(l)));

    // A snapshot is what Apple Home shows on the camera tile.
    const jpeg = await new Promise((resolve, reject) => platform.camera.handleSnapshotRequest({ width: 640, height: 360 }, (e, b) => (e ? reject(e) : resolve(b))));
    assert.ok(jpeg.length > 2000 && jpeg[0] === 0xff && jpeg[1] === 0xd8, 'snapshot is a JPEG');
  } finally {
    api.emit('shutdown');
    await rx.close();
  }
});

test('sensors can be switched off', async () => {
  const rx = await mockReceiver({ aircraft: [] });
  const api = fakeApi();
  register(api);
  // eslint-disable-next-line new-cap, no-new
  new api.plugin.ctor(recordingLog(), { ...offline, receiverUrl: rx.url, latitude: HOME.lat, longitude: HOME.lon, camera: false, countSensor: false }, api);
  try {
    api.emit('didFinishLaunching');
    await wait(300);
    assert.equal(api.registered.length, 2);
    assert.equal(api.published.length, 0);
  } finally {
    api.emit('shutdown');
    await rx.close();
  }
});

const overheadPlane = { hex: 'abc123', flight: 'N012SP', t: 'C172', lat: HOME.lat + 0.01, lon: HOME.lon, alt_baro: 1100, gs: 95, track: 70, seen_pos: 1 };

test('the overhead sensors switch off at the end of the hold time when the receiver stops answering', async () => {
  const rx = await mockReceiver({ aircraft: [overheadPlane] });
  const api = fakeApi();
  register(api);
  // eslint-disable-next-line new-cap
  const platform = new api.plugin.ctor(recordingLog(), { ...offline, receiverUrl: rx.url, latitude: HOME.lat, longitude: HOME.lon, pollSeconds: 1, overheadHoldSeconds: 1 }, api);
  const C = hap.Characteristic;
  try {
    api.emit('didFinishLaunching');
    await wait(400);
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 1);
    assert.equal(platform.motionService.getCharacteristic(C.MotionDetected).value, true);
    // The receiver goes quiet. It takes five failed polls before the feed reports it
    // offline, which is longer than the hold time, so no update arrives to end the hold.
    rx.state.fault = 'cut';
    await wait(2600);
    assert.equal(platform.feed.online, true, 'the feed has not been declared offline yet');
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 0);
    assert.equal(platform.motionService.getCharacteristic(C.MotionDetected).value, false);
  } finally {
    api.emit('shutdown');
    await rx.close();
  }
});

test('a sensor left on before a restart is switched off at start-up', async () => {
  const rx = await mockReceiver({ aircraft: [] });
  const api = fakeApi();
  register(api);
  // eslint-disable-next-line new-cap
  const platform = new api.plugin.ctor(recordingLog(), { ...offline, receiverUrl: rx.url, latitude: HOME.lat, longitude: HOME.lon }, api);
  const C = hap.Characteristic;
  // Homebridge hands back the accessory as it was saved, with the sensor still on.
  const saved = new FakeAccessory('Aircraft Overhead', hap.uuid.generate('homebridge-adsb-radar:overhead'));
  saved.addService(hap.Service.OccupancySensor, 'Aircraft Overhead').updateCharacteristic(C.OccupancyDetected, 1);
  platform.configureAccessory(saved);
  try {
    api.emit('didFinishLaunching');
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 0);
    assert.equal(platform.motionService.getCharacteristic(C.MotionDetected).value, false);
    await wait(300);
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 0);
  } finally {
    api.emit('shutdown');
    await rx.close();
  }
});

test('a hold time of zero still reports an aircraft overhead', async () => {
  const rx = await mockReceiver({ aircraft: [overheadPlane] });
  const api = fakeApi();
  register(api);
  // eslint-disable-next-line new-cap
  const platform = new api.plugin.ctor(recordingLog(), { ...offline, receiverUrl: rx.url, latitude: HOME.lat, longitude: HOME.lon, pollSeconds: 1, overheadHoldSeconds: 0, camera: false }, api);
  const C = hap.Characteristic;
  try {
    api.emit('didFinishLaunching');
    await wait(400);
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 1);
    rx.state.aircraft = [];
    await wait(3800); // off a few polls after the last sighting
    assert.equal(platform.overheadService.getCharacteristic(C.OccupancyDetected).value, 0);
  } finally {
    api.emit('shutdown');
    await rx.close();
  }
});
