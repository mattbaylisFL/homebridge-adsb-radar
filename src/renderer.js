'use strict';

const { createCanvas, Path2D, loadImage } = require('@napi-rs/canvas');
const { toLocalNm, compassPoint } = require('./geo');
const assets = require('./assets');

const FONT = '"SF Mono", Menlo, "DejaVu Sans Mono", "Liberation Mono", monospace';

const THEMES = {
  green: { bg: '#020a05', scope: '#03140a', grid: '#0f5a2c', gridBright: '#1d8f47', text: '#7dffa8', dim: '#3f9a63', sweep: '64,255,140', home: '#ffffff', alert: '#ff4d3d', warn: '#ffb020', panel: '#041008' },
  amber: { bg: '#0a0702', scope: '#150e03', grid: '#5e430f', gridBright: '#9b701b', text: '#ffcf70', dim: '#a8843f', sweep: '255,190,70', home: '#ffffff', alert: '#ff4d3d', warn: '#ffffff', panel: '#100b03' },
  blue: { bg: '#02060d', scope: '#040d1c', grid: '#143a6b', gridBright: '#2463b3', text: '#9fd0ff', dim: '#5484b8', sweep: '90,170,255', home: '#ffffff', alert: '#ff4d3d', warn: '#ffb020', panel: '#040a16' },
};

// Altitude colour ramp for aircraft symbols (feet -> colour).
const ALT_STOPS = [
  [0, [255, 96, 64]],
  [2000, [255, 176, 32]],
  [6000, [240, 230, 60]],
  [12000, [90, 230, 110]],
  [25000, [70, 200, 255]],
  [40000, [190, 130, 255]],
];

function altColor(alt) {
  if (alt == null) return 'rgb(200,200,200)';
  let i = 0;
  while (i < ALT_STOPS.length - 2 && alt > ALT_STOPS[i + 1][0]) i += 1;
  const [a0, c0] = ALT_STOPS[i];
  const [a1, c1] = ALT_STOPS[i + 1];
  const f = Math.max(0, Math.min(1, (alt - a0) / (a1 - a0)));
  const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function fmtAlt(a) {
  if (a.onGround) return 'GND';
  if (a.alt == null) return '---';
  return a.alt >= 18000 ? `FL${Math.round(a.alt / 100)}` : `${Math.round(a.alt / 100) * 100}`;
}

function vArrow(a) {
  if (a.vrate == null || Math.abs(a.vrate) < 250) return '';
  return a.vrate > 0 ? '\u2191' : '\u2193';
}

function label(a) {
  return a.flight || a.reg || a.hex;
}

/**
 * Draws the radar scope. One instance owns one canvas; draw() repaints it
 * from the feed's current picture and returns nothing. Callers read the
 * pixels with rgba() or encode a still with jpeg().
 */
class RadarRenderer {
  constructor(opts) {
    this.width = opts.width || 1280;
    this.height = opts.height || 720;
    this.rangeNm = opts.rangeNm || 10;
    this.title = opts.title || 'ADS-B RADAR';
    this.theme = THEMES[opts.theme] || THEMES.green;
    this.aircraftIcons = opts.aircraftIcons !== false;
    this.sweepSeconds = opts.sweepSeconds == null ? 6 : opts.sweepSeconds;
    this.landmarks = Array.isArray(opts.landmarks) ? opts.landmarks : [];
    this.alertRadiusNm = opts.alertRadiusNm || 0;
    this.alertMaxAltFt = opts.alertMaxAltFt || 0;
    this.hour12 = opts.hour12 !== false;
    // Optional extras. Each is null when switched off.
    this.basemap = opts.basemap || null;
    this.radar = opts.radar || null;
    this.weather = opts.weather || null;
    this.info = opts.info || null;
    this.mapBrightness = opts.mapBrightness == null ? 0.55 : Math.max(0.1, Math.min(1, opts.mapBrightness));
    this.cardHeight = this.info && this.info.enabled ? 178 : 0; // in layout units
    this.canvas = createCanvas(this.width, this.height);
    this.out = this.canvas.getContext('2d');
    // Three layers keep a 30 fps stream cheap: the scope furniture is drawn
    // once, trails and text once per feed update, and only the sweep and the
    // aircraft themselves every frame.
    this.staticCanvas = createCanvas(this.width, this.height);
    this.slowCanvas = createCanvas(this.width, this.height);
    this.staticKey = null;
    this.slowKey = null;
    this.ctx = this.out;
    this.layout();
  }

  /** Where an aircraft is right now, coasting along its track since its last report. */
  static coast(a, now) {
    if (a.gs == null || a.track == null || !a.posTime || a.onGround || a.gs < 20) return { lat: a.lat, lon: a.lon };
    const dt = Math.max(0, Math.min(20, (now - a.posTime) / 1000));
    const d = (a.gs * dt) / 3600; // nautical miles
    const tr = (a.track * Math.PI) / 180;
    return {
      lat: a.lat + (Math.cos(tr) * d) / 60,
      lon: a.lon + (Math.sin(tr) * d) / (60 * Math.cos((a.lat * Math.PI) / 180)),
    };
  }

  layout() {
    const h = this.height;
    const w = this.width;
    this.u = h / 720; // scale unit so 1080p and 720p look alike
    this.cx = Math.round(w / 2);
    this.cy = Math.round(h / 2 + 8 * this.u);
    this.radius = Math.round(Math.min(w, h) / 2 - 38 * this.u);
    this.pxPerNm = this.radius / this.rangeNm;
  }

  font(px, bold) {
    return `${bold ? 'bold ' : ''}${Math.round(px * this.u)}px ${FONT}`;
  }

  project(lat, lon, feed) {
    const p = toLocalNm(lat, lon, feed.lat, feed.lon);
    return { x: this.cx + p.x * this.pxPerNm, y: this.cy - p.y * this.pxPerNm, d: Math.hypot(p.x, p.y) };
  }

  isAlert(a) {
    return this.alertRadiusNm > 0 && a.dist != null && a.dist <= this.alertRadiusNm && !a.onGround
      && (this.alertMaxAltFt <= 0 || (a.alt != null && a.alt <= this.alertMaxAltFt));
  }

  draw(feed, now = Date.now()) {
    const { theme: t, u } = this;
    const located = feed.hasLocation();

    // Layer 1: scope furniture. Rebuilt only if the centre point changes.
    const staticKey = `${located ? `${feed.lat},${feed.lon}` : 'none'}|${this.basemap ? this.basemap.version : ''}|${this.radar ? this.radar.version : ''}`;
    if (staticKey !== this.staticKey) {
      this.staticKey = staticKey;
      this.ctx = this.staticCanvas.getContext('2d');
      this.ctx.fillStyle = t.bg;
      this.ctx.fillRect(0, 0, this.width, this.height);
      this.drawScope(located ? feed : null);
      if (located) this.drawLandmarks(feed);
      this.drawLegend();
      this.drawAttribution();
    }

    // Layer 2: trails, header text and the detail card. Rebuilt when the feed or the clock second changes.
    const focus = this.info && this.info.enabled ? this.focusAircraft(feed) : null;
    const slowKey = `${feed.lastUpdate}|${Math.floor(now / 1000)}|${feed.online}|${this.weather ? this.weather.version : ''}|${this.info ? this.info.version : ''}`;
    if (slowKey !== this.slowKey) {
      this.slowKey = slowKey;
      this.ctx = this.slowCanvas.getContext('2d');
      this.ctx.clearRect(0, 0, this.width, this.height);
      if (located) this.drawTrails(feed, now);
      this.drawHeader(feed, now);
      this.drawWeather();
      if (focus) this.drawCard(focus);
    }

    // Layer 3: everything that moves between feed updates.
    const ctx = this.out;
    this.ctx = ctx;
    ctx.drawImage(this.staticCanvas, 0, 0);
    this.drawSweep(now);
    ctx.drawImage(this.slowCanvas, 0, 0);
    if (located) this.drawAircraft(feed, now);

    if (feed.online === false || !located) {
      const msg = feed.online === false ? 'RECEIVER OFFLINE' : 'NO LOCATION SET';
      ctx.font = this.font(30, true);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(msg).width + 40 * u;
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(this.cx - tw / 2, this.cy - 30 * u, tw, 60 * u);
      ctx.strokeStyle = t.alert;
      ctx.lineWidth = 2 * u;
      ctx.strokeRect(this.cx - tw / 2, this.cy - 30 * u, tw, 60 * u);
      ctx.fillStyle = t.alert;
      ctx.fillText(msg, this.cx, this.cy);
    }
  }

  drawSweep(now) {
    if (!(this.sweepSeconds > 0)) return;
    const { ctx, theme: t, cx, cy, radius, u } = this;
    const angle = ((now / 1000) % this.sweepSeconds) / this.sweepSeconds * Math.PI * 2 - Math.PI / 2;
    const span = Math.PI / 2.2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    // Afterglow: nested wedges that all end at the leading edge, so their
    // faint fills add up to a smooth fade with no seams between slices.
    const steps = 20;
    ctx.fillStyle = `rgba(${t.sweep},0.016)`;
    for (let i = 1; i <= steps; i += 1) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, angle - span * (i / steps) ** 1.6, angle);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.strokeStyle = `rgba(${t.sweep},0.8)`;
    ctx.lineWidth = 1.5 * u;
    ctx.stroke();
    ctx.restore();
  }

  ringStep() {
    const r = this.rangeNm;
    if (r <= 4) return 1;
    if (r <= 10) return 2;
    if (r <= 25) return 5;
    if (r <= 60) return 10;
    if (r <= 120) return 25;
    return 50;
  }

  drawScope(feed) {
    const { ctx, theme: t, cx, cy, radius, u } = this;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = t.scope;
    ctx.fill();
    ctx.clip();
    if (feed) {
      if (this.basemap && this.drawTiles(this.basemap, feed, this.basemap.maxZoom, 1)) {
        // Dim the map so the scope markings and aircraft stay readable.
        ctx.fillStyle = `rgba(0,0,0,${(1 - this.mapBrightness).toFixed(2)})`;
        ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      }
      if (this.radar && this.radar.layer) this.drawTiles(this.radar.layer, feed, this.radar.maxZoom, this.radar.opacity);
    }

    // Cross hairs and 30 degree spokes.
    ctx.lineWidth = 1 * u;
    for (let d = 0; d < 360; d += 30) {
      const a = (d - 90) * Math.PI / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.strokeStyle = d % 90 === 0 ? t.gridBright : t.grid;
      ctx.globalAlpha = d % 90 === 0 ? 0.55 : 0.35;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Range rings.
    const step = this.ringStep();
    ctx.font = this.font(12);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    for (let r = step; r <= this.rangeNm + 0.001; r += step) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * this.pxPerNm, 0, Math.PI * 2);
      ctx.strokeStyle = t.grid;
      ctx.lineWidth = 1 * u;
      ctx.stroke();
      ctx.fillStyle = t.dim;
      ctx.fillText(`${r} nm`, cx + 5 * u, cy - r * this.pxPerNm - 2 * u);
    }

    // Alert zone.
    if (this.alertRadiusNm > 0 && this.alertRadiusNm <= this.rangeNm) {
      ctx.beginPath();
      ctx.arc(cx, cy, this.alertRadiusNm * this.pxPerNm, 0, Math.PI * 2);
      ctx.setLineDash([6 * u, 6 * u]);
      ctx.strokeStyle = t.alert;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.5 * u;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Bezel, compass ticks and labels.
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = t.gridBright;
    ctx.lineWidth = 2 * u;
    ctx.stroke();
    for (let d = 0; d < 360; d += 10) {
      const a = (d - 90) * Math.PI / 180;
      const len = (d % 30 === 0 ? 9 : 5) * u;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.lineTo(cx + Math.cos(a) * (radius + len), cy + Math.sin(a) * (radius + len));
      ctx.strokeStyle = t.gridBright;
      ctx.lineWidth = 1.5 * u;
      ctx.stroke();
    }
    ctx.font = this.font(15, true);
    ctx.fillStyle = t.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lr = radius + 22 * u;
    for (const [txt, d] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
      const a = (d - 90) * Math.PI / 180;
      ctx.fillText(txt, cx + Math.cos(a) * lr, cy + Math.sin(a) * lr);
    }

    // Home marker.
    ctx.strokeStyle = t.home;
    ctx.lineWidth = 1.5 * u;
    ctx.beginPath();
    ctx.moveTo(cx - 7 * u, cy);
    ctx.lineTo(cx + 7 * u, cy);
    ctx.moveTo(cx, cy - 7 * u);
    ctx.lineTo(cx, cy + 7 * u);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 3 * u, 0, Math.PI * 2);
    ctx.stroke();
  }

  /**
   * Paints a slippy-map tile layer under the scope, centred on the feed's
   * location. Returns true if at least one tile was drawn. Tiles that are
   * not loaded yet are requested and appear on a later redraw.
   */
  drawTiles(layer, feed, maxZoom, alpha) {
    const { ctx, cx, cy, radius } = this;
    const latRad = (feed.lat * Math.PI) / 180;
    const metresPerPx = 1852 / this.pxPerNm;
    const ideal = Math.log2((156543.03392 * Math.cos(latRad)) / metresPerPx);
    const z = Math.max(2, Math.min(maxZoom, Math.round(ideal)));
    const scale = (156543.03392 * Math.cos(latRad)) / 2 ** z / metresPerPx; // screen px per tile px
    const world = 256 * 2 ** z;
    const wx = ((feed.lon + 180) / 360) * world;
    const wy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * world;
    const half = radius / scale;
    const x0 = Math.floor((wx - half) / 256);
    const x1 = Math.floor((wx + half) / 256);
    const y0 = Math.floor((wy - half) / 256);
    const y1 = Math.floor((wy + half) / 256);
    let drawn = false;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    for (let ty = y0; ty <= y1; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        const img = layer.get(z, tx, ty);
        if (!img) continue;
        const sx = cx + (tx * 256 - wx) * scale;
        const sy = cy + (ty * 256 - wy) * scale;
        // Half a pixel of overlap hides seams between scaled tiles.
        ctx.drawImage(img, sx - 0.25, sy - 0.25, 256 * scale + 0.5, 256 * scale + 0.5);
        drawn = true;
      }
    }
    ctx.restore();
    return drawn;
  }

  /** The aircraft the detail card describes: the nearest one in the overhead zone, else the nearest airborne one in range. */
  focusAircraft(feed) {
    let best = null;
    for (const a of feed.aircraft) {
      if (a.dist == null || a.onGround || a.dist > this.rangeNm) continue;
      if (this.isAlert(a)) return a;
      if (!best) best = a;
    }
    return best;
  }

  fit(text, maxWidth) {
    const { ctx } = this;
    let t = String(text);
    if (ctx.measureText(t).width <= maxWidth) return t;
    while (t.length > 1 && ctx.measureText(`${t}\u2026`).width > maxWidth) t = t.slice(0, -1);
    return `${t}\u2026`;
  }

  drawWeather() {
    const w = this.weather;
    if (!w) return;
    const { ctx, theme: t, u } = this;
    const scopeW = this.width;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    if (w.current) {
      const c = w.current;
      const wind = c.windKt == null ? '' : (c.windKt < 1 ? 'Calm'
        : `${String(Math.round(c.windDir / 10) * 10 % 360 || 360).padStart(3, '0')}\u00b0 ${Math.round(c.windKt)}${c.gustKt && c.gustKt - c.windKt >= 8 ? `G${Math.round(c.gustKt)}` : ''} kt`);
      ctx.font = this.font(15, true);
      ctx.fillStyle = t.text;
      const temp = `${Math.round(c.temp)}\u00b0${w.unit}`;
      ctx.fillText(temp, 14 * u, 54 * u);
      const tw = ctx.measureText(temp).width;
      ctx.font = this.font(12);
      ctx.fillStyle = t.dim;
      ctx.fillText([c.text, wind && `Wind ${wind}`].filter(Boolean).join('  \u00b7  '), 14 * u + tw + 10 * u, 57 * u);
    }
    if (w.metar) {
      const m = w.metar;
      const colors = { VFR: '#49d17d', MVFR: '#4aa3ff', IFR: '#ff5a4d', LIFR: '#e36bff' };
      const x = this.cx + 22 * u; // bottom edge, to the right of the S label
      const y = this.height - 21 * u;
      ctx.font = this.font(11, true);
      let cx2 = x;
      if (m.category) {
        const label = ` ${m.category} `;
        const lw = ctx.measureText(label).width;
        ctx.fillStyle = colors[m.category] || t.dim;
        ctx.fillRect(cx2, y - 2 * u, lw, 15 * u);
        ctx.fillStyle = '#000';
        ctx.fillText(label, cx2, y);
        cx2 += lw + 8 * u;
      }
      ctx.font = this.font(11);
      ctx.fillStyle = t.dim;
      ctx.fillText(this.fit(m.raw, scopeW - cx2 - 14 * u), cx2, y);
    }
  }

  drawAttribution() {
    const parts = [];
    if (this.basemap && this.basemap.attribution) parts.push(this.basemap.attribution);
    if (this.radar) parts.push(this.radar.attribution);
    if (this.weather && this.weather.enabled) parts.push('Weather: Open-Meteo');
    if (this.info && this.info.enabled && !this.info.invented) parts.push('Aircraft data: adsbdb');
    if (!parts.length) return;
    const { ctx, theme: t, u } = this;
    // Stacked in the bottom-left corner, above the altitude legend.
    ctx.font = this.font(8.5);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = t.dim;
    ctx.globalAlpha = 0.85;
    parts.reverse().forEach((line, i) => {
      ctx.fillText(this.fit(line, 250 * u), 14 * u, this.height - 46 * u - i * 11 * u);
    });
    ctx.globalAlpha = 1;
  }

  /** Detail card for the focus aircraft, in the bottom-right corner beside the scope. */
  drawCard(a) {
    const { ctx, theme: t, u } = this;
    const d = this.info.get(a) || {};
    const h = this.cardHeight * u;
    const w = Math.min(300 * u, this.width - (this.cx + this.radius) - 20 * u);
    const x = this.width - w - 10 * u;
    const y = this.height - h - 34 * u; // leaves the bottom line free for the METAR
    const alert = this.isAlert(a);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = alert ? t.alert : t.grid;
    ctx.lineWidth = 1 * u;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    const pad = 10 * u;
    let textW = w - pad * 2;
    const photo = this.info.photos && d.photo ? d.photo : null;
    if (photo) {
      const pw = 132 * u;
      const ph = Math.min(h - pad * 2 - 12 * u, (pw * photo.height) / photo.width);
      ctx.drawImage(photo, x + w - pad - pw, y + pad, pw, ph);
      ctx.font = this.font(8);
      ctx.fillStyle = t.dim;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('Photo: airport-data.com', x + w - pad, y + pad + ph + 2 * u);
      textW -= pw + 8 * u;
    }
    const logo = photo ? null : this.airlineLogo(a.flight);
    if (logo) {
      const lh = 26 * u;
      const lw = Math.min(90 * u, (lh * logo.width) / logo.height);
      ctx.drawImage(logo, x + w - pad - lw, y + pad, lw, (lw * logo.height) / logo.width);
      textW -= lw + 8 * u;
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const tx = x + pad;
    let ty = y + pad;
    ctx.font = this.font(18, true);
    ctx.fillStyle = alert ? t.alert : t.text;
    ctx.fillText(this.fit(label(a), textW), tx, ty);
    ty += 24 * u;
    ctx.font = this.font(11);
    ctx.fillStyle = t.dim;
    const reg = d.registration || a.reg;
    const idLine = [reg && reg !== label(a) ? reg : '', a.hex].filter(Boolean).join('  \u00b7  ');
    ctx.fillText(this.fit(idLine, textW), tx, ty);
    ty += 17 * u;
    ctx.font = this.font(12);
    ctx.fillStyle = t.text;
    const type = d.typeName || a.type || d.icaoType;
    if (type) {
      ctx.fillText(this.fit(type, textW), tx, ty);
      ty += 17 * u;
    }
    const operator = (d.route && d.route.airline) || assets.airlineName(a.flight) || d.owner;
    if (operator) {
      ctx.fillStyle = t.dim;
      ctx.fillText(this.fit(operator, textW), tx, ty);
      ty += 17 * u;
    }
    if (d.route) {
      ctx.font = this.font(14, true);
      ctx.fillStyle = t.text;
      ctx.fillText(this.fit(`${d.route.from.code} \u2192 ${d.route.to.code}`, w - pad * 2), tx, ty + 2 * u);
      ty += 21 * u;
      ctx.font = this.font(10);
      ctx.fillStyle = t.dim;
      const place = (e) => e.city || assets.airportName(e.code) || e.code;
      ctx.fillText(this.fit(`${place(d.route.from)} to ${place(d.route.to)}`, w - pad * 2), tx, ty);
    }
    // Live numbers along the bottom edge of the card.
    ctx.font = this.font(11, true);
    ctx.fillStyle = altColor(a.alt);
    ctx.textBaseline = 'bottom';
    const live = [`${fmtAlt(a)}${vArrow(a)}${a.alt != null && a.alt < 18000 && !a.onGround ? ' ft' : ''}`, a.gs != null ? `${Math.round(a.gs)} kt` : '',
      `${a.dist.toFixed(1)} nm ${compassPoint(a.bearing)}`].filter(Boolean).join('   ');
    ctx.fillText(this.fit(live, w - pad * 2), tx, y + h - 7 * u);
  }

  drawLandmarks(feed) {
    const { ctx, theme: t, u } = this;
    ctx.font = this.font(11);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const m of this.landmarks) {
      if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
      const p = this.project(m.latitude, m.longitude, feed);
      if (p.d > this.rangeNm) continue;
      const s = 4 * u;
      ctx.strokeStyle = t.dim;
      ctx.lineWidth = 1.2 * u;
      ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
      ctx.fillStyle = t.dim;
      ctx.fillText(String(m.name || '').slice(0, 12), p.x + s + 4 * u, p.y);
    }
  }

  drawTrails(feed, now) {
    const { ctx, theme: t, u } = this;
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.radius, 0, Math.PI * 2);
    ctx.clip();
    for (const a of feed.aircraft) {
      if (a.dist == null || a.dist > this.rangeNm * 1.2) continue;
      const trail = feed.trails.get(a.hex);
      if (!trail || trail.length < 2) continue;
      ctx.fillStyle = this.isAlert(a) ? t.alert : altColor(a.alt);
      for (let i = 0; i < trail.length - 1; i += 1) {
        const p = this.project(trail[i].lat, trail[i].lon, feed);
        const age = (now - trail[i].t) / (feed.trailSeconds * 1000);
        ctx.globalAlpha = Math.max(0.08, 0.6 * (1 - age));
        ctx.fillRect(p.x - 1.5 * u, p.y - 1.5 * u, 3 * u, 3 * u);
      }
    }
    ctx.restore();
  }

  /** Cached Path2D for an aircraft's silhouette, or null when its type is unknown. */
  iconPath(a) {
    const icon = assets.aircraftIcon(a);
    if (!icon) return null;
    if (!this.iconPaths) this.iconPaths = new Map();
    if (!this.iconPaths.has(icon.name)) this.iconPaths.set(icon.name, { path: new Path2D(icon.d), scale: icon.scale });
    return this.iconPaths.get(icon.name);
  }

  /** Airline logo for a callsign, if the user supplied one. Loads in the background. */
  airlineLogo(callsign) {
    const code = assets.airlineCode(callsign);
    if (!code) return null;
    if (!this.logos) this.logos = new Map();
    if (!this.logos.has(code)) {
      this.logos.set(code, null);
      const file = assets.airlineLogoPath(callsign);
      if (file) loadImage(file).then((img) => { this.logos.set(code, img); this.slowKey = ''; }).catch(() => {});
    }
    return this.logos.get(code);
  }

  drawAircraft(feed, now) {
    const { ctx, theme: t, u } = this;
    const inRange = feed.aircraft.filter((a) => a.dist != null && a.dist <= this.rangeNm * 1.05);
    // Draw far aircraft first so near ones stay on top.
    const order = inRange.slice().reverse();

    ctx.save();
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.radius, 0, Math.PI * 2);
    ctx.clip();

    const placed = [];
    for (const a of order) {
      const here = RadarRenderer.coast(a, now);
      const p = this.project(here.lat, here.lon, feed);
      const alert = this.isAlert(a);
      const color = alert ? t.alert : altColor(a.alt);

      // Velocity leader: where the aircraft will be in 60 seconds.
      if (a.track != null && a.gs != null && a.gs > 30) {
        const ang = (a.track - 90) * Math.PI / 180;
        const len = (a.gs / 60) * this.pxPerNm;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + Math.cos(ang) * len, p.y + Math.sin(ang) * len);
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1 * u;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Symbol: the aircraft's silhouette when its type is known, otherwise
      // a dart pointing along track, or a diamond without a track.
      const s = (alert ? 11 : 9) * u;
      const icon = this.aircraftIcons && a.track != null ? this.iconPath(a) : null;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (icon) {
        const k = (s * 2.6 * icon.scale) / 64;
        ctx.rotate(a.track * Math.PI / 180);
        ctx.scale(k, k);
        ctx.translate(-32, -32);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#000';
        ctx.lineWidth = (2.4 * u) / k;
        ctx.stroke(icon.path);
        ctx.fillStyle = color;
        ctx.fill(icon.path);
        ctx.restore();
      } else {
        if (a.track != null) {
          ctx.rotate(a.track * Math.PI / 180);
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s * 0.72, s * 0.85);
          ctx.lineTo(0, s * 0.4);
          ctx.lineTo(-s * 0.72, s * 0.85);
          ctx.closePath();
        } else {
          ctx.beginPath();
          ctx.moveTo(0, -s * 0.8);
          ctx.lineTo(s * 0.8, 0);
          ctx.lineTo(0, s * 0.8);
          ctx.lineTo(-s * 0.8, 0);
          ctx.closePath();
        }
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1 * u;
        ctx.stroke();
        ctx.restore();
      }

      if (alert) {
        const pulse = 14 * u + 5 * u * Math.sin(now / 250);
        ctx.beginPath();
        ctx.arc(p.x, p.y, pulse, 0, Math.PI * 2);
        ctx.strokeStyle = t.alert;
        ctx.lineWidth = 1.5 * u;
        ctx.stroke();
      }

      // Data tag: two lines, nudged to avoid tags already placed.
      const l1 = label(a);
      const l2 = `${fmtAlt(a)}${vArrow(a)}${a.gs != null ? ` ${Math.round(a.gs)}kt` : ''}`;
      ctx.font = this.font(12, true);
      const w1 = ctx.measureText(l1).width;
      ctx.font = this.font(11);
      const w2 = ctx.measureText(l2).width;
      const bw = Math.max(w1, w2) + 6 * u;
      const bh = 28 * u;
      const candidates = [
        [12 * u, -bh - 2 * u], [12 * u, 6 * u], [-bw - 12 * u, -bh - 2 * u], [-bw - 12 * u, 6 * u],
      ];
      let box = null;
      for (const [dx, dy] of candidates) {
        const b = { x: p.x + dx, y: p.y + dy, w: bw, h: bh };
        if (!placed.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y)) {
          box = b;
          break;
        }
      }
      if (!box) continue; // too crowded: skip the tag
      placed.push(box);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = this.font(12, true);
      ctx.fillStyle = alert ? t.alert : t.text;
      ctx.fillText(l1, box.x + 3 * u, box.y + 2 * u);
      ctx.font = this.font(11);
      ctx.fillStyle = color;
      ctx.fillText(l2, box.x + 3 * u, box.y + 15 * u);
    }
    ctx.restore();
  }

  drawHeader(feed, now) {
    const { ctx, theme: t, u } = this;
    const scopeW = this.width;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.font = this.font(17, true);
    ctx.fillStyle = t.text;
    ctx.fillText(this.title.toUpperCase(), 14 * u, 10 * u);
    ctx.font = this.font(12);
    ctx.fillStyle = t.dim;
    const filt = feed.filter && feed.filter.active ? `  \u00b7  FILTER ${feed.filter.summary}` : '';
    ctx.fillText(this.fit(`RANGE ${this.rangeNm} NM${filt}`, 300 * u), 14 * u, 32 * u);

    const d = new Date(now);
    const time = d.toLocaleTimeString('en-US', { hour12: this.hour12 });
    ctx.textAlign = 'right';
    ctx.font = this.font(17, true);
    ctx.fillStyle = t.text;
    ctx.fillText(time, scopeW - 14 * u, 10 * u);
    ctx.font = this.font(12);
    ctx.fillStyle = t.dim;
    const inRange = feed.aircraft.filter((a) => a.dist != null && a.dist <= this.rangeNm).length;
    const tracked = Number.isFinite(feed.tracked) ? feed.tracked : feed.aircraft.length;
    ctx.fillText(`${inRange} IN RANGE / ${tracked} TRACKED`, scopeW - 14 * u, 32 * u);

  }

  drawLegend() {
    const { ctx, theme: t, u } = this;
    // Altitude legend along the bottom of the scope area.
    const lw = 190 * u;
    const lx = 14 * u;
    const ly = this.height - 24 * u;
    for (let i = 0; i < 60; i += 1) {
      ctx.fillStyle = altColor((i / 59) * 40000);
      ctx.fillRect(lx + (lw * i) / 60, ly, lw / 60 + 1, 6 * u);
    }
    ctx.font = this.font(10);
    ctx.fillStyle = t.dim;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('0', lx, ly - 2 * u);
    ctx.textAlign = 'right';
    ctx.fillText('40,000 ft', lx + lw, ly - 2 * u);
  }

  /** Raw RGBA pixels of the current frame, for piping to ffmpeg. */
  rgba() {
    // canvas.data() hands back the pixel memory without a copy. The caller
    // must finish with it before the next draw().
    return this.canvas.data();
  }

  /** JPEG still of the current frame, optionally resized. */
  jpeg(width, height) {
    if (!width || !height || (width === this.width && height === this.height)) {
      return this.canvas.toBuffer('image/jpeg', 85);
    }
    const out = createCanvas(width, height);
    const c = out.getContext('2d');
    c.fillStyle = this.theme.bg;
    c.fillRect(0, 0, width, height);
    const scale = Math.min(width / this.width, height / this.height);
    const w = this.width * scale;
    const h = this.height * scale;
    c.drawImage(this.canvas, (width - w) / 2, (height - h) / 2, w, h);
    return out.toBuffer('image/jpeg', 85);
  }
}

module.exports = { RadarRenderer, THEMES };
