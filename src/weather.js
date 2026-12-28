'use strict';

const { EventEmitter } = require('events');
const { getJson } = require('./net');

// WMO weather interpretation codes, as used by Open-Meteo.
const WMO = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail',
};

/**
 * Current conditions for the scope's location from Open-Meteo (no key), and
 * optionally the latest METAR for one airport from aviationweather.gov.
 */
// Time zones where temperatures are customarily given in Fahrenheit (United States and its territories).
const US_ZONES = /^(America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Menominee|Puerto_Rico|St_Thomas|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|Pacific\/(Honolulu|Guam|Saipan|Pago_Pago))$/;

class Weather extends EventEmitter {
  constructor(config, feed, log) {
    super();
    this.log = log;
    this.feed = feed;
    this.enabled = config.weather !== false; // on unless switched off
    // 'auto' (the default) picks Fahrenheit where the scope's time zone is in the United States.
    this.auto = config.temperatureUnit !== 'F' && config.temperatureUnit !== 'C';
    this.unit = config.temperatureUnit === 'F' ? 'F' : 'C';
    this.station = (config.metarStation || '').trim().toUpperCase();
    const ep = config.endpoints || {};
    this.openMeteoUrl = ep.openMeteo || 'https://api.open-meteo.com/v1/forecast';
    this.metarUrl = ep.metar || 'https://aviationweather.gov/api/data/metar';
    this.current = null; // { temp, text, windDir, windKt, gustKt }
    this.metar = null; // { station, category, raw }
    this.version = 0;
    this.timers = [];
  }

  get active() {
    return this.enabled || !!this.station;
  }

  start() {
    if (this.enabled) this.loop(() => this.loadCurrent(), 15 * 60 * 1000);
    if (this.station) this.loop(() => this.loadMetar(), 10 * 60 * 1000);
  }

  loop(fn, everyMs) {
    const tick = async () => {
      let ok = false;
      try {
        ok = await fn();
      } catch (e) {
        this.log.debug(`Weather update failed (${e.message}).`);
      }
      // Until the first good answer, retry quickly (the location may not be known yet).
      this.timers.push(setTimeout(tick, ok ? everyMs : 60 * 1000));
    };
    tick();
  }

  stop() {
    this.timers.forEach((t) => clearTimeout(t));
  }

  async loadCurrent() {
    if (!this.feed.hasLocation()) return false;
    const q = new URLSearchParams({
      latitude: this.feed.lat.toFixed(3),
      longitude: this.feed.lon.toFixed(3),
      current: 'temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      wind_speed_unit: 'kn',
      timezone: 'auto',
    });
    const d = await getJson(`${this.openMeteoUrl}?${q}`, { timeoutMs: 8000 });
    const c = d.current;
    if (!c || !Number.isFinite(c.temperature_2m)) return false;
    if (this.auto && typeof d.timezone === 'string') this.unit = US_ZONES.test(d.timezone) ? 'F' : 'C';
    this.current = {
      temp: this.unit === 'F' ? c.temperature_2m * 1.8 + 32 : c.temperature_2m,
      text: WMO[c.weather_code] || '',
      windDir: Number.isFinite(c.wind_direction_10m) ? c.wind_direction_10m : null,
      windKt: Number.isFinite(c.wind_speed_10m) ? c.wind_speed_10m : null,
      gustKt: Number.isFinite(c.wind_gusts_10m) ? c.wind_gusts_10m : null,
    };
    this.version += 1;
    this.emit('update');
    return true;
  }

  async loadMetar() {
    const d = await getJson(`${this.metarUrl}?ids=${encodeURIComponent(this.station)}&format=json`, { timeoutMs: 8000 });
    const m = Array.isArray(d) ? d[0] : null;
    if (!m || !m.rawOb) return false;
    this.metar = {
      station: m.icaoId || this.station,
      category: String(m.fltCat || '').toUpperCase(),
      raw: String(m.rawOb).replace(/^(METAR|SPECI)\s+/, ''),
    };
    this.version += 1;
    this.emit('update');
    return true;
  }
}

module.exports = { Weather };
