'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { loadImage } = require('@napi-rs/canvas');
const { getBuffer, getJson } = require('./net');

/**
 * Built-in basemap styles. Each is a standard "slippy map" tile source.
 * Styles marked needsKey use the mapApiKey setting. Every provider has its
 * own terms of use; the attribution text is drawn on the scope.
 */
const MAP_STYLES = {
  'carto-dark': { url: 'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key={key}', maxZoom: 18, needsKey: true, cacheTag: '-keyed', attribution: '\u00a9 OpenStreetMap contributors \u00a9 CARTO' },
  'carto-voyager': { url: 'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key={key}', maxZoom: 18, needsKey: true, cacheTag: '-keyed', attribution: '\u00a9 OpenStreetMap contributors \u00a9 CARTO' },
  osm: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 18, attribution: '\u00a9 OpenStreetMap contributors' },
  'esri-satellite': { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 17, attribution: 'Imagery \u00a9 Esri and its data providers' },
  'esri-streets': { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', maxZoom: 17, attribution: '\u00a9 Esri and its data providers' },
  'stadia-dark': { url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}.png?api_key={key}', maxZoom: 18, needsKey: true, attribution: '\u00a9 Stadia Maps \u00a9 OpenMapTiles \u00a9 OpenStreetMap contributors' },
  'maptiler-satellite': { url: 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key={key}', maxZoom: 18, needsKey: true, attribution: '\u00a9 MapTiler \u00a9 OpenStreetMap contributors' },
  'maptiler-dark': { url: 'https://api.maptiler.com/maps/dataviz-dark/256/{z}/{x}/{y}.png?key={key}', maxZoom: 18, needsKey: true, attribution: '\u00a9 MapTiler \u00a9 OpenStreetMap contributors' },
};

// Where to get a free key for each provider that needs one.
const KEY_HELP = {
  carto: 'Get a free one at https://carto.com/basemaps/apikey/ . ',
  stadia: 'Get a free one at https://client.stadiamaps.com/signup/ . ',
  maptiler: 'Get a free one at https://cloud.maptiler.com/ . ',
};

/**
 * One tile source. get() answers at once from memory, or returns null and
 * fetches in the background (disk cache first, then the network). 'loaded'
 * fires when a new tile is ready so the picture can be redrawn.
 */
class TileLayer extends EventEmitter {
  constructor({ name, urlFor, cacheDir, ttlMs, maxMemory = 220, log }) {
    super();
    this.name = name;
    this.urlFor = urlFor;
    this.cacheDir = cacheDir || null;
    this.ttlMs = ttlMs || 0;
    this.maxMemory = maxMemory;
    this.log = log;
    this.images = new Map(); // key -> Image (insertion order = LRU)
    this.failed = new Map(); // key -> retry-after time
    this.inflight = new Set();
    this.queue = [];
    this.active = 0;
    this.version = 0;
    this.warned = false;
  }

  get(z, x, y) {
    const n = 2 ** z;
    if (y < 0 || y >= n) return null;
    const xx = ((x % n) + n) % n;
    const key = `${z}/${xx}/${y}`;
    const img = this.images.get(key);
    if (img) {
      this.images.delete(key);
      this.images.set(key, img);
      return img;
    }
    if (!this.inflight.has(key) && !((this.failed.get(key) || 0) > Date.now())) {
      this.inflight.add(key);
      this.queue.push({ key, z, x: xx, y });
      this.drain();
    }
    return null;
  }

  drain() {
    while (this.active < 4 && this.queue.length) {
      const job = this.queue.shift();
      this.active += 1;
      this.load(job).catch((e) => {
        this.failed.set(job.key, Date.now() + 5 * 60 * 1000);
        if (!this.warned) {
          this.warned = true;
          this.log.warn(`${this.name}: a tile could not be loaded (${e.message}). Further failures are not logged.`);
        }
      }).finally(() => {
        this.active -= 1;
        this.inflight.delete(job.key);
        this.drain();
      });
    }
  }

  async load({ key, z, x, y }) {
    let buf = null;
    const file = this.cacheDir ? path.join(this.cacheDir, String(z), String(x), `${y}.tile`) : null;
    if (file) {
      try {
        const st = await fs.promises.stat(file);
        if (!this.ttlMs || Date.now() - st.mtimeMs < this.ttlMs) buf = await fs.promises.readFile(file);
      } catch (e) { /* not cached */ }
    }
    if (!buf) {
      buf = await getBuffer(this.urlFor(z, x, y), { timeoutMs: 10000, maxBytes: 2 * 1024 * 1024 });
      if (file) {
        fs.promises.mkdir(path.dirname(file), { recursive: true })
          .then(() => fs.promises.writeFile(file, buf))
          .catch(() => { /* cache is best effort */ });
      }
    }
    const img = await loadImage(buf);
    this.images.set(key, img);
    while (this.images.size > this.maxMemory) this.images.delete(this.images.keys().next().value);
    this.version += 1;
    this.emit('loaded');
  }
}

function makeBasemap(config, storagePath, log) {
  const style = config.mapStyle;
  if (!style || style === 'none') return null;
  let def;
  if (style === 'custom') {
    if (!config.mapCustomUrl) {
      log.warn('Map style is "custom" but no custom tile URL is set. The map is off.');
      return null;
    }
    def = { url: config.mapCustomUrl, maxZoom: config.mapMaxZoom || 18, attribution: config.mapAttribution || '' };
  } else {
    def = MAP_STYLES[style];
    if (!def) {
      log.warn(`Unknown map style "${style}". The map is off.`);
      return null;
    }
  }
  const key = (config.mapApiKey || '').trim();
  if (def.url.includes('{key}') && !key) {
    log.warn(`Map style "${style}" needs an API key. ${KEY_HELP[style.split('-')[0]] || ''}Set "Map API key" in the plugin settings. The map is off.`);
    return null;
  }
  const template = def.url;
  const layer = new TileLayer({
    name: `Map (${style})`,
    urlFor: (z, x, y) => template.replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{key}', encodeURIComponent(key)),
    cacheDir: storagePath ? path.join(storagePath, 'adsb-radar-cache', style.replace(/[^a-z0-9-]/gi, '_') + (def.cacheTag || '')) : null,
    ttlMs: 30 * 24 * 3600 * 1000,
    log,
  });
  layer.maxZoom = Math.min(def.maxZoom || 18, config.mapMaxZoom || 22);
  layer.attribution = config.mapAttribution || def.attribution || '';
  return layer;
}

/**
 * Precipitation radar from RainViewer's public Weather Maps API. The list of
 * frames is polled, and the newest frame becomes a tile layer.
 */
class WeatherRadar extends EventEmitter {
  constructor(config, log) {
    super();
    this.log = log;
    this.indexUrl = (config.endpoints && config.endpoints.rainviewer) || 'https://api.rainviewer.com/public/weather-maps.json';
    this.opacity = config.weatherRadarOpacity == null ? 0.6 : Math.max(0.1, Math.min(1, config.weatherRadarOpacity));
    this.maxZoom = 7; // the free RainViewer API serves tiles up to zoom 7
    this.attribution = 'Radar: RainViewer';
    this.layer = null;
    this.frameTime = 0;
    this.framePath = '';
    this.timer = null;
  }

  start() {
    const tick = async () => {
      try {
        const idx = await getJson(this.indexUrl, { timeoutMs: 8000 });
        const past = (idx.radar && idx.radar.past) || [];
        const last = past[past.length - 1];
        if (last && last.path && last.path !== this.framePath) {
          const host = idx.host || 'https://tilecache.rainviewer.com';
          const framePath = last.path;
          this.framePath = framePath;
          this.frameTime = (last.time || 0) * 1000;
          const layer = new TileLayer({
            name: 'Weather radar',
            // 256 px tiles, colour scheme 2 (Universal Blue), smoothed, snow shown separately.
            urlFor: (z, x, y) => `${host}${framePath}/256/${z}/${x}/${y}/2/1_1.png`,
            maxMemory: 80,
            log: this.log,
          });
          layer.on('loaded', () => this.emit('loaded'));
          this.layer = layer;
          this.emit('loaded');
        }
      } catch (e) {
        this.log.debug(`Weather radar index not available (${e.message}).`);
      }
      this.timer = setTimeout(tick, 5 * 60 * 1000);
    };
    tick();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  get version() {
    return `${this.framePath}:${this.layer ? this.layer.version : 0}`;
  }
}

module.exports = { TileLayer, WeatherRadar, makeBasemap, MAP_STYLES };
