'use strict';

// Small flat-earth helpers. Accurate to well under 1% at the ranges an
// ADS-B receiver covers, and far cheaper than great-circle maths per frame.

const NM_PER_DEG_LAT = 60;

function toLocalNm(lat, lon, lat0, lon0) {
  const x = (lon - lon0) * Math.cos((lat0 * Math.PI) / 180) * NM_PER_DEG_LAT; // east
  const y = (lat - lat0) * NM_PER_DEG_LAT; // north
  return { x, y };
}

function distanceNm(lat, lon, lat0, lon0) {
  const { x, y } = toLocalNm(lat, lon, lat0, lon0);
  return Math.hypot(x, y);
}

function bearingDeg(lat, lon, lat0, lon0) {
  const { x, y } = toLocalNm(lat, lon, lat0, lon0);
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
function compassPoint(deg) {
  return COMPASS[Math.round(deg / 22.5) % 16];
}

module.exports = { toLocalNm, distanceNm, bearingDeg, compassPoint };
