'use strict';

const { EventEmitter } = require('events');
const { loadImage } = require('@napi-rs/canvas');
const { getJson, getBuffer } = require('./net');

const HOUR = 3600 * 1000;

/**
 * Looks up details for one aircraft at a time from adsbdb.com (no key):
 * registration, type, owner, and the route for the callsign. Optionally
 * loads a thumbnail photo. Answers are kept in memory only.
 */
class AircraftInfo extends EventEmitter {
  constructor(config, log) {
    super();
    this.log = log;
    this.enabled = config.aircraftInfo !== false; // on unless switched off
    this.photos = this.enabled && config.aircraftPhotos !== false;
    this.base = ((config.endpoints && config.endpoints.adsbdb) || 'https://api.adsbdb.com/v0').replace(/\/+$/, '');
    this.cache = new Map(); // hex -> { t, info }
    this.routes = new Map(); // callsign -> { t, route }
    this.busy = new Set();
    this.version = 0;
  }

  /** Returns what is known now and starts a lookup if needed. */
  get(aircraft) {
    if (!this.enabled || !aircraft || !aircraft.hex) return null;
    const hex = aircraft.hex.toUpperCase();
    const cs = (aircraft.flight || '').toUpperCase();
    const now = Date.now();
    const a = this.cache.get(hex);
    const r = cs ? this.routes.get(cs) : null;
    if ((!a || now - a.t > 12 * HOUR) && !this.busy.has(hex)) this.loadAircraft(hex);
    if (cs && (!r || now - r.t > 2 * HOUR) && !this.busy.has(`cs:${cs}`)) this.loadRoute(cs);
    return { ...(a ? a.info : {}), route: r ? r.route : null };
  }

  async loadAircraft(hex) {
    this.busy.add(hex);
    let info = {};
    try {
      const d = await getJson(`${this.base}/aircraft/${encodeURIComponent(hex)}`, { timeoutMs: 8000 });
      const a = d && d.response && d.response.aircraft;
      if (a) {
        info = {
          registration: a.registration || '',
          typeName: [a.manufacturer, a.type].filter(Boolean).join(' '),
          icaoType: a.icao_type || '',
          owner: a.registered_owner || '',
          country: a.registered_owner_country_name || '',
          photoUrl: a.url_photo_thumbnail || a.url_photo || '',
          photo: null,
        };
      }
    } catch (e) {
      if (e.statusCode !== 404) this.log.debug(`Aircraft lookup failed for ${hex} (${e.message}).`);
    }
    this.cache.set(hex, { t: Date.now(), info });
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
    this.busy.delete(hex);
    this.bump();
    if (this.photos && info.photoUrl) {
      try {
        info.photo = await loadImage(await getBuffer(info.photoUrl, { timeoutMs: 8000, maxBytes: 1024 * 1024 }));
        this.bump();
      } catch (e) {
        this.log.debug(`Photo not loaded for ${hex} (${e.message}).`);
      }
    }
  }

  async loadRoute(cs) {
    const key = `cs:${cs}`;
    this.busy.add(key);
    let route = null;
    try {
      const d = await getJson(`${this.base}/callsign/${encodeURIComponent(cs)}`, { timeoutMs: 8000 });
      const f = d && d.response && d.response.flightroute;
      if (f && f.origin && f.destination) {
        const ap = (p) => ({ code: p.iata_code || p.icao_code || '', city: p.municipality || p.name || '' });
        route = { airline: (f.airline && f.airline.name) || '', from: ap(f.origin), to: ap(f.destination) };
      }
    } catch (e) {
      if (e.statusCode !== 404) this.log.debug(`Route lookup failed for ${cs} (${e.message}).`);
    }
    this.routes.set(cs, { t: Date.now(), route });
    if (this.routes.size > 400) this.routes.delete(this.routes.keys().next().value);
    this.busy.delete(key);
    this.bump();
  }

  bump() {
    this.version += 1;
    this.emit('update');
  }
}

module.exports = { AircraftInfo };
