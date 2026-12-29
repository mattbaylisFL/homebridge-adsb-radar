'use strict';

const http = require('http');
const https = require('https');
const { EventEmitter } = require('events');
const { distanceNm, bearingDeg } = require('./geo');

function getJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    // Every way a request can end leads here, and only the first one counts.
    let done = false;
    let deadline = null;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (err) reject(err);
      else resolve(value);
    };
    const req = lib.get(url, { timeout: timeoutMs, headers: { Accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        finish(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          finish(new Error('invalid JSON'));
        }
      });
      // A receiver that closes the connection part-way through an answer
      // gives no 'end' and no request error, only these.
      res.on('aborted', () => finish(new Error('connection closed')));
      res.on('error', (e) => finish(e));
      res.on('close', () => finish(new Error('connection closed')));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish(e));
    req.on('close', () => finish(new Error('connection closed')));
    // The socket timeout only measures silence. This caps the whole request,
    // so an answer that trickles in can not hold a poll open for ever.
    deadline = setTimeout(() => {
      finish(new Error('timeout'));
      req.destroy();
    }, timeoutMs * 2);
  });
}

/**
 * Polls a readsb / tar1090 / dump1090 style aircraft.json and keeps a
 * normalised picture of the sky: one entry per aircraft with distance,
 * bearing and a short position trail.
 *
 * Emits 'update' after every successful poll and 'online' (boolean) when
 * the receiver becomes reachable or unreachable.
 */
class AircraftFeed extends EventEmitter {
  constructor(opts, log) {
    super();
    this.log = log;
    this.baseUrl = String(opts.url).replace(/\/+$/, '');
    this.pollMs = Math.max(500, (opts.pollSeconds || 1) * 1000);
    this.maxAgeSec = opts.maxPositionAgeSeconds || 30;
    this.trailSeconds = opts.trailSeconds == null ? 90 : opts.trailSeconds;
    this.lat = opts.latitude;
    this.lon = opts.longitude;
    // A location typed into the settings wins. If it is left empty, the
    // receiver's own position is read once (and retried until it answers).
    this.fixed = Number.isFinite(opts.latitude) && Number.isFinite(opts.longitude);
    this.filter = AircraftFeed.parseFilter(opts);
    this.tracked = 0; // aircraft with a position before filtering
    this.aircraft = [];
    this.trails = new Map(); // hex -> [{x:lat, y:lon, t}]
    this.online = null;
    this.failures = 0;
    this.lastUpdate = 0;
    this.messages = 0;
    this.timer = null;
  }

  get aircraftUrl() {
    return /\.json(\?|$)/.test(this.baseUrl) ? this.baseUrl : `${this.baseUrl}/aircraft.json`;
  }

  get receiverUrl() {
    return this.aircraftUrl.replace(/aircraft\.json.*$/, 'receiver.json');
  }

  hasLocation() {
    return Number.isFinite(this.lat) && Number.isFinite(this.lon);
  }

  static parseFilter(o) {
    const num = (v) => (Number.isFinite(v) && v > 0 ? v : null);
    const airlines = String(o.filterAirlines || '').toUpperCase().split(/[\s,;]+/).filter((x) => /^[A-Z0-9]{2,4}$/.test(x));
    const f = {
      minAlt: num(o.filterMinAltitudeFt),
      maxAlt: num(o.filterMaxAltitudeFt),
      minSpeed: num(o.filterMinSpeedKt),
      maxSpeed: num(o.filterMaxSpeedKt),
      airlines,
      hideGround: o.filterHideGround === true,
    };
    const parts = [];
    if (f.minAlt && f.maxAlt) parts.push(`${f.minAlt}-${f.maxAlt} FT`);
    else if (f.minAlt) parts.push(`ABOVE ${f.minAlt} FT`);
    else if (f.maxAlt) parts.push(`BELOW ${f.maxAlt} FT`);
    if (f.minSpeed && f.maxSpeed) parts.push(`${f.minSpeed}-${f.maxSpeed} KT`);
    else if (f.minSpeed) parts.push(`OVER ${f.minSpeed} KT`);
    else if (f.maxSpeed) parts.push(`UNDER ${f.maxSpeed} KT`);
    if (airlines.length) parts.push(airlines.join(' '));
    if (f.hideGround) parts.push('AIRBORNE');
    f.summary = parts.join(', ');
    f.active = parts.length > 0;
    return f;
  }

  passes(e) {
    const f = this.filter;
    if (!f.active) return true;
    if (f.hideGround && e.onGround) return false;
    if (f.minAlt && !(e.alt != null && e.alt >= f.minAlt)) return false;
    if (f.maxAlt && !(e.alt != null && e.alt <= f.maxAlt)) return false;
    if (f.minSpeed && !(e.gs != null && e.gs >= f.minSpeed)) return false;
    if (f.maxSpeed && !(e.gs != null && e.gs <= f.maxSpeed)) return false;
    if (f.airlines.length && !f.airlines.some((code) => e.flight.toUpperCase().startsWith(code))) return false;
    return true;
  }

  setLocation(lat, lon, source) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    if (this.hasLocation()) return;
    this.lat = lat;
    this.lon = lon;
    this.log.info(`Location set from ${source}.`);
  }

  async start() {
    this.stopped = false;
    if (!this.hasLocation()) await this.loadReceiverLocation();
    if (this.stopped) return;
    const tick = async () => {
      try {
        await this.poll();
      } catch (e) {
        // Whatever goes wrong in one poll, the next one still runs.
        this.log.debug(`Feed update failed (${e.message}).`);
      }
      if (!this.stopped) this.timer = setTimeout(tick, this.pollMs);
    };
    tick();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async loadReceiverLocation() {
    try {
      const r = await getJson(this.receiverUrl, 4000);
      if (r && Number.isFinite(r.lat) && Number.isFinite(r.lon)) this.setLocation(r.lat, r.lon, 'the receiver');
    } catch (e) {
      this.log.debug(`receiver.json not available (${e.message}).`);
    }
  }

  setOnline(state) {
    if (this.online !== state) {
      this.online = state;
      this.emit('online', state);
    }
  }

  async poll() {
    let data;
    try {
      data = await getJson(this.aircraftUrl, Math.min(4000, this.pollMs * 3));
      if (!data || typeof data !== 'object') throw new Error('unexpected answer');
    } catch (e) {
      this.failures += 1;
      if (this.failures === 5) {
        this.log.warn(`Receiver feed unreachable at ${this.aircraftUrl} (${e.message}).`);
        this.setOnline(false);
        this.aircraft = [];
        this.emit('update');
      }
      return;
    }
    if (this.failures >= 5) this.log.info('Receiver feed is back.');
    this.failures = 0;
    if (!this.hasLocation()) await this.loadReceiverLocation();

    const now = Date.now();
    let tracked = 0;
    const list = [];
    const seenHex = new Set();
    for (const a of Array.isArray(data.aircraft) ? data.aircraft : []) {
      if (!a || !Number.isFinite(a.lat) || !Number.isFinite(a.lon)) continue;
      if (a.seen_pos != null && a.seen_pos > this.maxAgeSec) continue;
      const onGround = a.alt_baro === 'ground';
      const alt = onGround ? 0 : (Number.isFinite(a.alt_baro) ? a.alt_baro : (Number.isFinite(a.alt_geom) ? a.alt_geom : null));
      const entry = {
        hex: String(a.hex || '').toUpperCase(),
        flight: (a.flight || '').trim(),
        reg: (a.r || '').trim(),
        type: (a.t || '').trim(),
        lat: a.lat,
        lon: a.lon,
        alt,
        onGround,
        gs: Number.isFinite(a.gs) ? a.gs : null,
        track: Number.isFinite(a.track) ? a.track : (Number.isFinite(a.true_heading) ? a.true_heading : null),
        vrate: Number.isFinite(a.baro_rate) ? a.baro_rate : (Number.isFinite(a.geom_rate) ? a.geom_rate : null),
        // When this position was reported, so the display can coast the
        // aircraft smoothly between feed updates.
        posTime: now - (Number.isFinite(a.seen_pos) ? a.seen_pos : 0) * 1000,
        squawk: a.squawk || '',
        category: a.category || '',
        dist: null,
        bearing: null,
      };
      tracked += 1;
      if (!this.passes(entry)) continue;
      if (this.hasLocation()) {
        entry.dist = distanceNm(a.lat, a.lon, this.lat, this.lon);
        entry.bearing = bearingDeg(a.lat, a.lon, this.lat, this.lon);
      }
      list.push(entry);
      seenHex.add(entry.hex);

      if (this.trailSeconds > 0) {
        let trail = this.trails.get(entry.hex);
        if (!trail) {
          trail = [];
          this.trails.set(entry.hex, trail);
        }
        const last = trail[trail.length - 1];
        if (!last || last.lat !== a.lat || last.lon !== a.lon) trail.push({ lat: a.lat, lon: a.lon, t: now });
        while (trail.length && now - trail[0].t > this.trailSeconds * 1000) trail.shift();
      }
    }
    for (const hex of this.trails.keys()) {
      if (!seenHex.has(hex)) this.trails.delete(hex);
    }
    list.sort((p, q) => (p.dist == null ? 1e9 : p.dist) - (q.dist == null ? 1e9 : q.dist));
    this.aircraft = list;
    this.tracked = tracked;
    this.messages = data.messages || 0;
    this.lastUpdate = now;
    this.setOnline(true);
    this.emit('update');
  }

  /** Aircraft inside a cylinder around the configured location. */
  within(radiusNm, maxAltFt) {
    return this.aircraft.filter((a) => a.dist != null && a.dist <= radiusNm && !a.onGround
      && (maxAltFt == null || maxAltFt <= 0 || (a.alt != null && a.alt <= maxAltFt)));
  }
}

module.exports = { AircraftFeed, getJson };
