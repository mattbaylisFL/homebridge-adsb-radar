'use strict';

const fs = require('fs');
const { AircraftFeed } = require('./feed');
const { RadarRenderer } = require('./renderer');
const { RadarCamera } = require('./camera');
const { makeBasemap, WeatherRadar } = require('./tiles');
const { Weather } = require('./weather');
const { AircraftInfo } = require('./enrich');

const PLUGIN_NAME = 'homebridge-adsb-radar';
const PLATFORM_NAME = 'AdsbRadar';

function findFfmpeg(configured) {
  if (configured) return configured;
  try {
    // Optional: the static build most Homebridge camera plugins use.
    // eslint-disable-next-line global-require, import/no-unresolved
    const p = require('ffmpeg-for-homebridge');
    if (p && fs.existsSync(p)) return p;
  } catch (e) { /* not installed */ }
  for (const p of ['/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/bin/ffmpeg']) {
    if (fs.existsSync(p)) return p;
  }
  return 'ffmpeg';
}

class AdsbRadarPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.api = api;
    this.config = config || {};
    this.cached = new Map();
    this.camera = null;

    if (!this.config.receiverUrl) {
      this.log.error('No receiverUrl configured. Set it to your receiver\'s data folder, for example http://192.168.1.50/tar1090/data');
      return;
    }
    this.config.ffmpegPath = findFfmpeg(this.config.ffmpegPath);

    this.overheadRadiusNm = this.config.overheadRadiusNm || 2;
    this.overheadMaxAltFt = this.config.overheadMaxAltitudeFt == null ? 3000 : this.config.overheadMaxAltitudeFt;
    this.holdMs = (this.config.overheadHoldSeconds == null ? 20 : this.config.overheadHoldSeconds) * 1000;
    this.overhead = false;
    this.overheadUntil = 0;
    this.holdTimer = null;
    this.overheadNames = new Set();

    this.feed = new AircraftFeed({
      url: this.config.receiverUrl,
      pollSeconds: this.config.pollSeconds || 1,
      latitude: this.config.latitude,
      longitude: this.config.longitude,
      trailSeconds: this.config.trailSeconds,
      filterMinAltitudeFt: this.config.filterMinAltitudeFt,
      filterMaxAltitudeFt: this.config.filterMaxAltitudeFt,
      filterMinSpeedKt: this.config.filterMinSpeedKt,
      filterMaxSpeedKt: this.config.filterMaxSpeedKt,
      filterAirlines: this.config.filterAirlines,
      filterHideGround: this.config.filterHideGround,
    }, log);
    if (this.feed.filter.active) log.info(`Aircraft filter: ${this.feed.filter.summary}.`);

    api.on('didFinishLaunching', () => this.launch());
    api.on('shutdown', () => {
      this.feed.stop();
      if (this.holdTimer) clearTimeout(this.holdTimer);
      this.holdTimer = null;
      if (this.radar) this.radar.stop();
      if (this.weather) this.weather.stop();
      if (this.camera) this.camera.shutdown();
    });
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  launch() {
    const { hap } = this.api;
    const name = this.config.name || 'ADS-B Radar';
    const wanted = new Set();

    const bridged = (suffix, displayName, enabled) => {
      const uuid = hap.uuid.generate(`${PLUGIN_NAME}:${suffix}`);
      if (!enabled) return null;
      wanted.add(uuid);
      let acc = this.cached.get(uuid);
      if (!acc) {
        acc = new this.api.platformAccessory(displayName, uuid);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [acc]);
      }
      this.setInfo(acc, suffix);
      return acc;
    };

    // --- sensors on the bridge -----------------------------------------
    const overheadAcc = bridged('overhead', 'Aircraft Overhead', this.config.overheadSensor !== false);
    if (overheadAcc) {
      this.overheadService = overheadAcc.getService(hap.Service.OccupancySensor)
        || overheadAcc.addService(hap.Service.OccupancySensor, 'Aircraft Overhead');
    }
    const countAcc = bridged('count', 'Aircraft In Range', this.config.countSensor !== false);
    if (countAcc) {
      this.countService = countAcc.getService(hap.Service.LightSensor)
        || countAcc.addService(hap.Service.LightSensor, 'Aircraft In Range');
    }
    const rxAcc = bridged('receiver', 'ADS-B Receiver', this.config.receiverSensor !== false);
    if (rxAcc) {
      this.receiverService = rxAcc.getService(hap.Service.ContactSensor)
        || rxAcc.addService(hap.Service.ContactSensor, 'ADS-B Receiver');
    }
    for (const [uuid, acc] of this.cached) {
      if (!wanted.has(uuid)) this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [acc]);
    }

    // --- radar camera ----------------------------------------------------
    if (this.config.camera !== false) {
      // High quality draws at 1080p; 'homekit' keeps the lighter 720p picture.
      const hd = this.config.videoQuality !== 'homekit';
      // Optional extras. Each one only talks to its provider when switched on.
      let storage = null;
      try { storage = this.api.user.storagePath(); } catch (e) { /* no disk cache */ }
      if (storage) require('./assets').setUserDir(require('path').join(storage, 'adsb-radar-assets'));
      this.basemap = makeBasemap(this.config, storage, this.log);
      if (this.config.weatherRadar !== false) { // on unless switched off
        this.radar = new WeatherRadar(this.config, this.log);
        this.radar.start();
      }
      const weather = new Weather(this.config, this.feed, this.log);
      if (weather.active) {
        this.weather = weather;
        weather.start();
      }
      const info = new AircraftInfo(this.config, this.log);
      if (info.enabled) this.info = info;
      this.renderer = new RadarRenderer({
        basemap: this.basemap,
        radar: this.radar,
        weather: this.weather,
        info: this.info,
        mapBrightness: this.config.mapBrightness,
        aircraftIcons: this.config.aircraftIcons !== false,
        width: hd ? 1920 : 1280,
        height: hd ? 1080 : 720,
        rangeNm: this.config.rangeNm || 10,
        title: this.config.title || name,
        theme: this.config.theme || 'green',
        sweepSeconds: this.config.sweepSeconds,
        landmarks: this.config.landmarks,
        alertRadiusNm: this.overheadRadiusNm,
        alertMaxAltFt: this.overheadMaxAltFt,
        hour12: this.config.clock24h !== true,
      });
      const uuid = hap.uuid.generate(`${PLUGIN_NAME}:camera`);
      const cam = new this.api.platformAccessory(name, uuid, hap.Categories.IP_CAMERA);
      this.setInfo(cam, 'camera');
      // A motion sensor on the camera lets Apple Home send a notification
      // with a radar snapshot when an aircraft enters the overhead zone.
      this.motionService = cam.addService(hap.Service.MotionSensor, 'Aircraft Overhead');
      this.camera = new RadarCamera(this, cam, this.renderer, this.feed);
      // Cameras work best as their own accessory, so it is published
      // outside the bridge and added to Apple Home separately.
      this.api.publishExternalAccessories(PLUGIN_NAME, [cam]);
      this.log.info(`Radar camera "${name}" published. Add it in the Home app with this bridge's PIN (Add Accessory > More options).`);
    }

    // Only changes are sent after this, so the starting state is sent once
    // here. Without it a sensor that was on before a restart would stay on.
    this.pushOverhead();

    this.feed.on('update', () => this.onUpdate());
    this.feed.on('online', (on) => this.onOnline(on));
    this.feed.start().then(() => {
      if (!this.feed.hasLocation()) {
        this.log.warn('No location known yet. Set latitude and longitude in the plugin settings, or set them on the receiver.');
      }
    });
  }

  setInfo(acc, model) {
    const { hap } = this.api;
    acc.getService(hap.Service.AccessoryInformation)
      .setCharacteristic(hap.Characteristic.Manufacturer, 'homebridge-adsb-radar')
      .setCharacteristic(hap.Characteristic.Model, `ADS-B ${model}`)
      .setCharacteristic(hap.Characteristic.SerialNumber, `adsb-${model}`);
  }

  onOnline(on) {
    const { hap } = this.api;
    if (this.receiverService) {
      const C = hap.Characteristic.ContactSensorState;
      this.receiverService.updateCharacteristic(C, on ? C.CONTACT_DETECTED : C.CONTACT_NOT_DETECTED);
    }
  }

  onUpdate() {
    const { hap } = this.api;
    const now = Date.now();

    if (this.countService) {
      const range = this.config.rangeNm || 10;
      const n = this.feed.aircraft.filter((a) => a.dist != null && a.dist <= range).length;
      // HomeKit light sensors cannot report zero.
      this.countService.updateCharacteristic(hap.Characteristic.CurrentAmbientLightLevel, Math.max(0.0001, n));
    }

    const near = this.feed.hasLocation() ? this.feed.within(this.overheadRadiusNm, this.overheadMaxAltFt) : [];
    if (near.length) {
      // The sensors stay on for the hold time after the last sighting, and
      // never for less than a few polls, so a hold time of zero still works.
      this.overheadUntil = now + Math.max(this.holdMs, this.feed.pollMs * 2.5);
      for (const a of near) {
        const id = a.flight || a.reg || a.hex;
        if (!this.overheadNames.has(id)) {
          this.overheadNames.add(id);
          this.log.info(`Overhead: ${id}${a.type ? ` (${a.type})` : ''} at ${a.alt != null ? `${Math.round(a.alt)} ft` : 'unknown altitude'}, ${a.dist.toFixed(1)} nm.`);
        }
      }
    }
    this.refreshOverhead();
  }

  /**
   * Works out whether the overhead sensors should be on, and sets a timer
   * for the end of the hold time. The timer matters when the receiver stops
   * answering: no further update arrives then, and the sensors would
   * otherwise stay on until it came back.
   */
  refreshOverhead() {
    const now = Date.now();
    const active = now < this.overheadUntil;
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (active) {
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null;
        this.refreshOverhead();
      }, this.overheadUntil - now + 10);
    }
    if (active !== this.overhead) {
      this.overhead = active;
      if (!active) this.overheadNames.clear();
      this.pushOverhead();
    }
  }

  /** Sends the current overhead state to the occupancy and motion sensors. */
  pushOverhead() {
    const { hap } = this.api;
    if (this.overheadService) {
      const C = hap.Characteristic.OccupancyDetected;
      this.overheadService.updateCharacteristic(C, this.overhead ? C.OCCUPANCY_DETECTED : C.OCCUPANCY_NOT_DETECTED);
    }
    if (this.motionService) this.motionService.updateCharacteristic(hap.Characteristic.MotionDetected, this.overhead);
  }
}

module.exports = { AdsbRadarPlatform, PLUGIN_NAME, PLATFORM_NAME };
