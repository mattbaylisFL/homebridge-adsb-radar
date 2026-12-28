'use strict';
// Rebuilds the bundled lookup tables and icons in assets/ and branding/.
//
//   node tools/build-assets.js <standing-data checkout> <ourairports airports.csv>
//
// Sources (see assets/SOURCES.md):
//   https://github.com/vradarserver/standing-data   (CC0 1.0)
//   https://github.com/davidmegginson/ourairports-data  (public domain)
// The icons are drawn by this script and are original to this project.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const [sdDir, airportsCsv] = process.argv.slice(2);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] || ''])));
}

const writeJson = (file, about, data) => {
  const sorted = Object.fromEntries(Object.keys(data).sort().map((k) => [k, data[k]]));
  const lines = Object.entries(sorted).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`);
  fs.writeFileSync(path.join(ROOT, 'assets', 'data', file), `{\n"_about":${JSON.stringify(about)},\n${lines.join(',\n')}\n}\n`);
  console.log(file, lines.length, 'entries');
};

// --- airlines and aircraft types ---------------------------------------
if (sdDir) {
  const airlines = {};
  for (const r of parseCsv(fs.readFileSync(path.join(sdDir, 'airlines', 'schema-01', 'airlines.csv'), 'utf8'))) {
    if (/^[A-Z]{3}$/.test(r.ICAO) && r.Name && !airlines[r.ICAO]) airlines[r.ICAO] = r.Name;
  }
  writeJson('airlines.json', 'ICAO airline designator (the three letters that start a callsign) -> name. Source: Virtual Radar Server standing data, CC0 1.0.', airlines);

  // Type designator -> which silhouette to draw.
  const FAST = new Set(['F15', 'F16', 'F18', 'F18H', 'F18S', 'F22', 'F35', 'F14', 'F4', 'F5', 'A10', 'T38', 'EUFI', 'RFAL', 'TOR', 'HAWK', 'MIR2', 'SB39', 'L39', 'T45', 'AV8B', 'HAR', 'F104', 'F111', 'MG29', 'SU27', 'T6', 'TEX2']);
  const types = {};
  const dir = path.join(sdDir, 'model-type', 'schema-01');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.csv'))) {
    for (const r of parseCsv(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      const code = r.ICAO;
      if (!/^[A-Z0-9]{2,4}$/.test(code) || types[code]) continue;
      const n = Number(r.Engines) || 0;
      const heavy = r.WakeTurbulenceCode === 'H' || r.WakeTurbulenceCode === 'J';
      let cls = '';
      if (r.SpeciesCode === 'H' || r.SpeciesCode === 'G') cls = 'helicopter';
      else if (code === 'GLID') cls = 'glider';
      else if (code === 'BALL' || code === 'SHIP') cls = 'balloon';
      else if (code === 'GYRO') cls = 'helicopter';
      else if (FAST.has(code)) cls = 'fastjet';
      else if (r.EngineTypeCode === 'J') {
        if (n >= 4) cls = 'quadjet';
        else if (heavy) cls = 'widebody';
        else if (r.EnginePlacementCode === 'A' || r.WakeTurbulenceCode === 'L') cls = 'rearjet';
        else if (n === 1) cls = 'fastjet';
        else cls = 'narrowbody';
      } else if (r.EngineTypeCode === 'P' || r.EngineTypeCode === 'T' || r.EngineTypeCode === 'E') {
        if (n >= 4) cls = 'quadprop';
        else cls = n >= 2 ? 'twinprop' : 'light';
      }
      if (cls) types[code] = cls;
    }
  }
  types.ULAC = types.ULAC || 'light';
  writeJson('aircraft-types.json', 'ICAO aircraft type designator -> icon in assets/icons/aircraft. Derived from Virtual Radar Server standing data (CC0 1.0): engine count, engine type, engine placement and wake category.', types);
}

// --- airports ------------------------------------------------------------
if (airportsCsv) {
  const airports = {};
  for (const r of parseCsv(fs.readFileSync(airportsCsv, 'utf8'))) {
    const keep = r.type === 'large_airport' || r.type === 'medium_airport' || (r.type === 'small_airport' && (r.scheduled_service === 'yes' || r.iata_code));
    const icao = r.icao_code || (/^[A-Z]{4}$/.test(r.gps_code) ? r.gps_code : '');
    if (!keep || !/^[A-Z0-9]{4}$/.test(icao) || airports[icao]) continue;
    const e = { name: r.name };
    if (r.municipality) e.city = r.municipality;
    if (r.iata_code) e.iata = r.iata_code;
    airports[icao] = e;
  }
  writeJson('airports.json', 'ICAO airport code -> name, city and IATA code. Source: OurAirports, public domain. Large and medium airports, plus small ones with an IATA code or scheduled service.', airports);
}

// --- aircraft icons ------------------------------------------------------
// Each icon is one closed outline in a 64 x 64 box, nose up, centred on 32,32.
const n = (v) => Number(v.toFixed(2));
const poly = (pts) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`;
const sym = (right) => poly([...right.map(([x, y]) => [32 + x, y]), ...right.slice().reverse().map(([x, y]) => [32 - x, y])]);
const fus = (y0, y1, w) => `M32 ${y0}C${n(32 + w)} ${n(y0 + 0.5)} ${n(32 + w)} ${n(y0 + 3 * w)} ${n(32 + w)} ${n(y0 + 5 * w)}L${n(32 + w)} ${n(y1 - 7 * w)}L${n(32 + 0.3 * w)} ${y1}L${n(32 - 0.3 * w)} ${y1}L${n(32 - w)} ${n(y1 - 7 * w)}L${n(32 - w)} ${n(y0 + 5 * w)}C${n(32 - w)} ${n(y0 + 3 * w)} ${n(32 - w)} ${n(y0 + 0.5)} 32 ${y0}Z`;
const wing = (y, chord, span, sweep, tip) => sym([[0, y], [span, y + sweep], [span, y + sweep + tip], [0, y + chord]]);
const pod = (x, y0, y1, w) => [x, -x].map((d) => poly([[32 + d - w / 2, y0 + w / 2], [32 + d, y0], [32 + d + w / 2, y0 + w / 2], [32 + d + w / 2, y1], [32 + d - w / 2, y1]])).join('');
const bar = (x, y, w, h) => poly([[32 + x - w / 2, y], [32 + x + w / 2, y], [32 + x + w / 2, y + h], [32 + x - w / 2, y + h]]);
const circle = (cx, cy, r) => `M${n(cx - r)} ${cy}A${r} ${r} 0 1 0 ${n(cx + r)} ${cy}A${r} ${r} 0 1 0 ${n(cx - r)} ${cy}Z`;
const blade = (ang, len, w, flip) => {
  const c = Math.cos(ang); const s = Math.sin(ang);
  const pts = [[32 - c * len - s * w, 30 - s * len + c * w], [32 - c * len + s * w, 30 - s * len - c * w], [32 + c * len + s * w, 30 + s * len - c * w], [32 + c * len - s * w, 30 + s * len + c * w]];
  return poly(flip ? pts.reverse() : pts);
};

const ICONS = {
  light: fus(11, 55, 2.6) + wing(23, 8, 27, 0.5, 6) + wing(49, 5, 10, 0.5, 3.5) + bar(0, 10, 11, 1.6),
  twinprop: fus(8, 57, 3) + wing(24, 9, 29, 1.5, 5) + wing(50, 5.5, 11, 1, 3.5) + pod(11, 18, 31, 3.6) + bar(11, 17, 9, 1.5) + bar(-11, 17, 9, 1.5),
  quadprop: fus(5, 59, 3.6) + wing(23, 10, 30, 2, 5) + wing(51, 6, 12, 1.5, 3.5) + pod(10, 17, 30, 3.4) + pod(20, 19, 31, 3.2) + bar(10, 16, 8, 1.4) + bar(-10, 16, 8, 1.4) + bar(20, 18, 8, 1.4) + bar(-20, 18, 8, 1.4),
  rearjet: fus(5, 57, 3) + wing(27, 11, 23, 10, 3) + wing(50, 5, 10, 4, 2.5) + pod(5.6, 39, 48, 3.4),
  narrowbody: fus(4, 60, 3.6) + wing(23, 13, 28, 14, 3) + wing(51, 6.5, 11, 5, 2.5) + pod(11, 23, 32, 3.4),
  widebody: fus(3, 61, 4.6) + wing(21, 15, 30.5, 16, 3) + wing(51, 7.5, 13, 6, 2.5) + pod(12, 21, 32, 4.4),
  quadjet: fus(3, 61, 4.8) + wing(20, 16, 31, 17, 3) + wing(51, 8, 13.5, 6, 2.5) + pod(11, 20, 30, 4) + pod(21, 28, 37, 3.8),
  fastjet: fus(4, 58, 2.6) + wing(24, 24, 18, 20, 3) + wing(48, 8, 9, 6, 2.5),
  glider: fus(12, 54, 1.8) + wing(24, 5, 31, 0.5, 2.5) + wing(50, 3.5, 8, 0.5, 2),
  helicopter: `M32 14C38 14 39 22 39 28C39 36 35 40 33.4 42L33 56L31 56L30.6 42C29 40 25 36 25 28C25 22 26 14 32 14Z${blade(Math.PI / 4, 27, 1.3)}${blade(-Math.PI / 4, 27, 1.3)}${bar(0, 55, 12, 2)}`,
  balloon: `${circle(32, 26, 20)}${bar(0, 50, 7, 7)}`,
  drone: `${blade(Math.PI / 4, 22, 1.8, true)}${blade(-Math.PI / 4, 22, 1.8, true)}${circle(16.4, 14.4, 8)}${circle(47.6, 14.4, 8)}${circle(16.4, 45.6, 8)}${circle(47.6, 45.6, 8)}${circle(32, 30, 6)}`,
  ground: 'M20 12H44Q50 12 50 18V46Q50 52 44 52H20Q14 52 14 46V18Q14 12 20 12Z',
};
const iconDir = path.join(ROOT, 'assets', 'icons', 'aircraft');
fs.mkdirSync(iconDir, { recursive: true });
for (const [name, d] of Object.entries(ICONS)) {
  fs.writeFileSync(path.join(iconDir, `${name}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="currentColor" d="${d}"/></svg>\n`);
}
console.log('aircraft icons', Object.keys(ICONS).length);

// --- plugin icon -----------------------------------------------------------
const ring = (r, w, o) => `<circle cx="256" cy="256" r="${r}" fill="none" stroke="#2fe37f" stroke-width="${w}" opacity="${o}"/>`;
let wedges = '';
for (let i = 1; i <= 14; i += 1) {
  const a0 = (-40 - 75 * (i / 14) ** 1.5) * Math.PI / 180;
  const a1 = -40 * Math.PI / 180;
  wedges += `<path d="M256 256L${n(256 + 196 * Math.cos(a0))} ${n(256 + 196 * Math.sin(a0))}A196 196 0 0 1 ${n(256 + 196 * Math.cos(a1))} ${n(256 + 196 * Math.sin(a1))}Z" fill="#3dff96" opacity="0.045"/>`;
}
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><radialGradient id="g" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#0b3a20"/><stop offset="1" stop-color="#03130a"/></radialGradient></defs>
<rect width="512" height="512" rx="112" fill="#020a05"/>
<circle cx="256" cy="256" r="200" fill="url(#g)"/>
${wedges}
${ring(200, 10, 1)}${ring(134, 5, 0.55)}${ring(68, 5, 0.55)}
<path d="M256 56V456M56 256H456" stroke="#2fe37f" stroke-width="4" opacity="0.4"/>
<path d="M256 256L${n(256 + 196 * Math.cos(-40 * Math.PI / 180))} ${n(256 + 196 * Math.sin(-40 * Math.PI / 180))}" stroke="#7dffa8" stroke-width="8" stroke-linecap="round"/>
<circle cx="256" cy="256" r="9" fill="#ffffff"/>
<g transform="translate(318 120) rotate(55) scale(1.75) translate(-32 -32)"><path fill="#ffffff" d="${ICONS.narrowbody}"/></g>
<circle cx="170" cy="330" r="11" fill="#ffb020"/>
<circle cx="345" cy="352" r="8" fill="#7dffa8" opacity="0.8"/>
</svg>
`;
fs.mkdirSync(path.join(ROOT, 'branding'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'branding', 'icon.svg'), iconSvg);
try {
  // eslint-disable-next-line global-require
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  loadImage(Buffer.from(iconSvg)).then((img) => {
    for (const size of [512, 128]) {
      const c = createCanvas(size, size);
      c.getContext('2d').drawImage(img, 0, 0, size, size);
      fs.writeFileSync(path.join(ROOT, 'branding', size === 512 ? 'icon.png' : `icon-${size}.png`), c.toBuffer('image/png'));
    }
    console.log('plugin icon written');
  });
} catch (e) {
  console.log('plugin icon PNG skipped:', e.message);
}
