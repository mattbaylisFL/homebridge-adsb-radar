'use strict';
// Renders the radar with simulated traffic so the look can be checked
// without a receiver:  node tools/demo.js [out.png] [seconds-of-video]
const fs = require('fs');
const { spawn } = require('child_process');
const { RadarRenderer } = require('../src/renderer');
const sim = require('./sim');

const HOME = { lat: 40.0, lon: -100.0 }; // arbitrary demo location
const makeFeed = (tSec) => sim.makeFeed(HOME, tSec, 1.5);

const out = process.argv[2] || 'demo.png';
const seconds = Number(process.argv[3] || 0);
const r = new RadarRenderer({
  width: 1920, height: 1080, rangeNm: 15, title: 'ADS-B Radar', theme: process.env.THEME || 'green',
  alertRadiusNm: 1.5, alertMaxAltFt: 2000,
  landmarks: [{ name: 'KXYZ', latitude: 40.06, longitude: -99.9 }, { name: 'LAKE', latitude: 39.9, longitude: -100.15 }],
});
r.draw(makeFeed(0));
fs.writeFileSync(out, r.canvas.toBuffer('image/png'));
console.log('wrote', out);

if (seconds > 0) {
  const fps = 10;
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080', '-r', String(fps), '-i', 'pipe:0',
    '-an', '-codec:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-tune', 'zerolatency', '-b:v', '600k', out.replace(/\.png$/, '.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  let cpu = 0;
  for (let i = 0; i < seconds * fps; i += 1) {
    const s = process.hrtime.bigint();
    r.draw(makeFeed(i / fps), t0 + (i * 1000) / fps);
    const buf = r.rgba();
    cpu += Number(process.hrtime.bigint() - s) / 1e6;
    ff.stdin.write(buf);
  }
  ff.stdin.end();
  ff.on('close', (c) => console.log('ffmpeg exit', c, 'avg render ms/frame', (cpu / (seconds * fps)).toFixed(1)));
}
