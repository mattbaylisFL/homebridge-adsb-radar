'use strict';
// Bundled lookup tables and artwork in assets/. Everything here is optional:
// a missing or broken file just means that lookup returns nothing.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'assets');
const cache = new Map();

/** Loads assets/data/<name>.json once. Keys starting with "_" are notes, not data. */
function table(name) {
  if (cache.has(name)) return cache.get(name);
  let data = {};
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', `${name}.json`), 'utf8'));
    for (const [k, v] of Object.entries(raw)) if (!k.startsWith('_')) data[k.toUpperCase()] = v;
  } catch (e) {
    data = {};
  }
  cache.set(name, data);
  return data;
}

const display = (v) => (v && typeof v === 'object' ? v.name : v) || '';

/** "DAL1823" -> "DAL": the ICAO airline designator at the start of a callsign. */
function airlineCode(callsign) {
  const m = /^([A-Z]{3})\d/.exec(String(callsign || '').trim().toUpperCase());
  return m ? m[1] : '';
}

/** "DAL1823" -> "Delta Air Lines". */
function airlineName(callsign) {
  const code = airlineCode(callsign);
  return code ? display(table('airlines')[code]) : '';
}

let iataIndex = null;
/** "KJFK" or "JFK" -> { name, city, iata } or null. */
function airport(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  const t = table('airports');
  let e = t[c];
  if (!e && c.length === 3) {
    if (!iataIndex) {
      iataIndex = {};
      for (const v of Object.values(t)) if (v && v.iata) iataIndex[v.iata] = v;
    }
    e = iataIndex[c];
  }
  if (!e) return null;
  return typeof e === 'string' ? { name: e } : e;
}

function airportName(code) {
  const e = airport(code);
  return e ? e.city || e.name : '';
}

// --- aircraft icons --------------------------------------------------------
// ADS-B emitter category -> icon, used when the type is unknown.
const BY_CATEGORY = {
  A1: 'light', A2: 'rearjet', A3: 'narrowbody', A4: 'narrowbody', A5: 'widebody', A6: 'fastjet', A7: 'helicopter',
  B1: 'glider', B2: 'balloon', B4: 'light', B6: 'drone', C1: 'ground', C2: 'ground',
};
// Drawn size of each icon, as a multiple of the base symbol size.
const SCALE = {
  light: 0.8, glider: 0.85, helicopter: 0.85, drone: 0.7, balloon: 0.7, ground: 0.5, twinprop: 0.95, rearjet: 0.95,
  fastjet: 0.9, narrowbody: 1.1, quadprop: 1.15, widebody: 1.3, quadjet: 1.4,
};
const iconData = new Map();

/** Which icon suits this aircraft: by type designator, else by ADS-B category. */
function aircraftClass(a) {
  const type = String((a && a.type) || '').toUpperCase();
  return (type && table('aircraft-types')[type]) || BY_CATEGORY[String((a && a.category) || '').toUpperCase()] || '';
}

/** { d, scale } for the aircraft's icon (SVG path data in a 64 x 64 box, nose up), or null. */
function aircraftIcon(a) {
  const cls = aircraftClass(a);
  if (!cls) return null;
  if (!iconData.has(cls)) {
    let d = null;
    try {
      const svg = fs.readFileSync(path.join(ROOT, 'icons', 'aircraft', `${cls}.svg`), 'utf8');
      const m = /<path[^>]*\sd="([^"]+)"/.exec(svg);
      d = m ? m[1] : null;
    } catch (e) {
      d = null;
    }
    iconData.set(cls, d ? { name: cls, d, scale: SCALE[cls] || 1 } : null);
  }
  return iconData.get(cls);
}

// --- airline logos -----------------------------------------------------------
// Logos are not bundled. A user can put their own in <homebridge storage>/adsb-radar-assets/airlines/.
let userDir = null;
function setUserDir(dir) { userDir = dir || null; }

/** Path of a logo file for the callsign's airline, or null. */
function airlineLogoPath(callsign) {
  const code = airlineCode(callsign);
  if (!code) return null;
  const dirs = [userDir && path.join(userDir, 'airlines'), path.join(ROOT, 'icons', 'airlines')].filter(Boolean);
  for (const dir of dirs) {
    for (const ext of ['png', 'svg', 'jpg']) {
      const p = path.join(dir, `${code}.${ext}`);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

module.exports = { airlineCode, airlineName, airport, airportName, aircraftClass, aircraftIcon, airlineLogoPath, setUserDir, table, ROOT };
