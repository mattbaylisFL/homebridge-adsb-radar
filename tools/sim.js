'use strict';
// Invented traffic for pictures and demos. Nothing here is a real flight:
// airline flight numbers are made up, and the registrations use a form that
// cannot exist (a real US registration never has a zero straight after the N).
const { distanceNm, bearingDeg } = require('../src/geo');
const assets = require('../src/assets');

// callsign, type, distance nm, bearing, altitude ft, speed kt, track, climb ft/min
const FLEET = [
  ['UAL1482', 'B739', 0.9, 250, 2400, 170, 70, 1800],
  ['N04RX', 'P28A', 2.6, 40, 1500, 105, 220, 0],
  ['N09LF', 'EC35', 3.6, 285, 900, 110, 160, 0],
  ['N012SP', 'C172', 4.2, 150, 3800, 100, 350, 300],
  ['N055K', 'C182', 5.0, 100, 2500, 130, 350, 500],
  ['SWA2317', 'B738', 6.1, 205, 5200, 210, 20, -900],
  ['EJA408', 'C56X', 6.8, 20, 6000, 240, 200, -700],
  ['DAL1823', 'B739', 7.4, 120, 9800, 285, 300, 1800],
  ['SKW5106', 'E75L', 8.0, 60, 7400, 250, 240, -1000],
  ['FFT612', 'A20N', 8.6, 330, 11000, 310, 150, -1500],
  ['UAL77', 'B78X', 9.3, 300, 37000, 470, 110, 0],
  ['FDX1420', 'B763', 9.6, 255, 23000, 410, 70, 0],
];

const TYPE_NAMES = {
  C172: 'Cessna 172 Skyhawk', P28A: 'Piper PA-28 Cherokee', EC35: 'Airbus EC135', C182: 'Cessna 182 Skylane',
  B739: 'Boeing 737-900', B738: 'Boeing 737-800', C56X: 'Cessna Citation Excel', E75L: 'Embraer 175',
  A20N: 'Airbus A320neo', B78X: 'Boeing 787-10', B763: 'Boeing 767-300F',
};

/** A feed-shaped object with the invented fleet placed around `centre`, `tSec` seconds in. */
function makeFeed(centre, tSec = 0, scale = 1) {
  const feed = {
    lat: centre.lat, lon: centre.lon, online: true, lastUpdate: Math.floor(tSec), trailSeconds: 90,
    trails: new Map(), aircraft: [], tracked: FLEET.length + 131, filter: { active: false }, hasLocation: () => true,
  };
  const rad = Math.PI / 180;
  for (const [flight, type, dist, brg, alt, gs, track, vrate] of FLEET) {
    const pos = (t) => {
      const x = Math.sin(brg * rad) * dist * scale + Math.sin(track * rad) * (gs / 3600) * t;
      const y = Math.cos(brg * rad) * dist * scale + Math.cos(track * rad) * (gs / 3600) * t;
      return { lat: centre.lat + y / 60, lon: centre.lon + x / (60 * Math.cos(centre.lat * rad)) };
    };
    const p = pos(tSec);
    const hex = `00${(0xa00 + feed.aircraft.length + 1).toString(16).toUpperCase()}0`.slice(0, 6); // from a block no country uses
    const a = { hex, flight, reg: '', type, lat: p.lat, lon: p.lon, alt: alt + (vrate / 60) * tSec, onGround: false, gs, track, vrate, squawk: '', category: '' };
    a.dist = distanceNm(a.lat, a.lon, centre.lat, centre.lon);
    a.bearing = bearingDeg(a.lat, a.lon, centre.lat, centre.lon);
    feed.aircraft.push(a);
    const trail = [];
    for (let s = 90; s >= 0; s -= 3) trail.push({ ...pos(tSec - s), t: Date.now() - s * 1000 });
    feed.trails.set(hex, trail);
  }
  feed.aircraft.sort((p, q) => p.dist - q.dist);
  return feed;
}

// Invented routes for the invented airline flights.
const ROUTES = {
  UAL1482: ['DEN', 'Denver', 'SEA', 'Seattle'], SWA2317: ['PHX', 'Phoenix', 'DEN', 'Denver'], DAL1823: ['DEN', 'Denver', 'ATL', 'Atlanta'],
  SKW5106: ['BOI', 'Boise', 'DEN', 'Denver'], FFT612: ['LAS', 'Las Vegas', 'DEN', 'Denver'], UAL77: ['SFO', 'San Francisco', 'EWR', 'Newark'],
  FDX1420: ['OAK', 'Oakland', 'MEM', 'Memphis'],
};

/** Stands in for the aircraft lookup service, so the detail card has something to show. */
const info = {
  enabled: true,
  invented: true, // tells the scope not to credit a lookup service
  photos: false,
  version: 0,
  get(a) {
    const r = ROUTES[a.flight];
    return {
      typeName: TYPE_NAMES[a.type] || a.type,
      route: r ? { airline: assets.airlineName(a.flight), from: { code: r[0], city: r[1] }, to: { code: r[2], city: r[3] } } : null,
    };
  },
};

module.exports = { FLEET, makeFeed, info };
