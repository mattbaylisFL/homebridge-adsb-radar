'use strict';
// Saves a still of the scope as a PNG, using the settings of a real install.
//
//   node tools/snapshot.js [options]
//
//   --config <file>   Homebridge config.json (default: ~/.homebridge/config.json)
//   --out <file>      where to write the PNG (default: radar-snapshot.png)
//   --lat <n> --lon <n>   centre the scope on this point
//   --simulate        draw invented traffic and do not contact the receiver. Use this,
//                     with --lat and --lon set to a public place, for any picture you
//                     will share: a picture of your real traffic shows where you live.
//   --map <style>     use another map style for this picture, for example carto-dark
//   --no-details      leave out the aircraft detail card
//   --range <nm>      scope range for this picture
//   --title <text>    title shown at the top left
//   --seconds <n>     how long to run before saving (default 45, or 15 with --simulate)
//   --photos          include the aircraft photo on the detail card (off by default,
//                     because the photos belong to their photographers)
//
// Nothing from the config file is printed. Landmarks are left out of the picture.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AircraftFeed } = require('../src/feed');
const { RadarRenderer } = require('../src/renderer');
const { makeBasemap, WeatherRadar } = require('../src/tiles');
const { Weather } = require('../src/weather');
const { AircraftInfo } = require('../src/enrich');
const sim = require('./sim');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'photos' || key === 'simulate' || key === 'no-details') out[key] = true;
    else { out[key] = argv[i + 1]; i += 1; }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const file = args.config || path.join(os.homedir(), '.homebridge', 'config.json');
  const all = JSON.parse(fs.readFileSync(file, 'utf8'));
  const found = (all.platforms || []).find((p) => p.platform === 'AdsbRadar');
  if (!found) throw new Error(`No AdsbRadar platform in ${file}`);
  const config = { ...found };
  if (args.lat != null && args.lon != null) {
    config.latitude = Number(args.lat);
    config.longitude = Number(args.lon);
    if (!Number.isFinite(config.latitude) || !Number.isFinite(config.longitude)) throw new Error('--lat and --lon must be numbers');
  } else if (args.simulate) {
    throw new Error('--simulate needs --lat and --lon: choose a public place, such as an airport');
  }
  if (args['no-details']) config.aircraftInfo = false;
  if (args.map) config.mapStyle = args.map;
  if (args.range) config.rangeNm = Number(args.range);
  if (!args.photos) config.aircraftPhotos = false;
  const outFile = args.out || 'radar-snapshot.png';

  const quiet = { info() {}, debug() {}, warn: (m) => console.error(`warning: ${m}`), error: (m) => console.error(`error: ${m}`) };
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'adsb-radar-snapshot-'));

  const centre = { lat: config.latitude, lon: config.longitude };
  const feed = args.simulate ? null : new AircraftFeed({
    url: config.receiverUrl,
    pollSeconds: config.pollSeconds || 1,
    latitude: config.latitude,
    longitude: config.longitude,
    trailSeconds: config.trailSeconds,
    filterMinAltitudeFt: config.filterMinAltitudeFt,
    filterMaxAltitudeFt: config.filterMaxAltitudeFt,
    filterMinSpeedKt: config.filterMinSpeedKt,
    filterMaxSpeedKt: config.filterMaxSpeedKt,
    filterAirlines: config.filterAirlines,
    filterHideGround: config.filterHideGround,
  }, quiet);
  const basemap = makeBasemap(config, cache, quiet);
  const radar = config.weatherRadar !== false ? new WeatherRadar(config, quiet) : null;
  if (radar) radar.start();
  const w = new Weather(config, args.simulate ? sim.makeFeed(centre) : feed, quiet);
  const weather = w.active ? w : null;
  if (weather) weather.start();
  const i = new AircraftInfo(config, quiet);
  // Invented traffic gets invented details: nothing is looked up.
  const info = args.simulate ? (config.aircraftInfo === false ? null : sim.info) : (i.enabled ? i : null);

  const renderer = new RadarRenderer({
    basemap, radar, weather, info,
    mapBrightness: config.mapBrightness,
    aircraftIcons: config.aircraftIcons !== false,
    width: 1920,
    height: 1080,
    rangeNm: config.rangeNm || 10,
    title: args.title || config.title || config.name || 'ADS-B Radar',
    theme: config.theme || 'green',
    sweepSeconds: config.sweepSeconds,
    alertRadiusNm: config.overheadRadiusNm || 2,
    alertMaxAltFt: config.overheadMaxAltitudeFt == null ? 3000 : config.overheadMaxAltitudeFt,
    hour12: config.clock24h !== true,
  });

  const seconds = Math.max(5, Number(args.seconds) || (args.simulate ? 15 : 45));
  const started = Date.now();
  // Invented traffic moves along its tracks; real traffic comes from the receiver.
  const current = () => (args.simulate ? sim.makeFeed(centre, (Date.now() - started) / 1000) : feed);
  if (feed) await feed.start();
  console.log(args.simulate ? `Loading the map and weather for ${seconds} seconds...` : `Watching the receiver for ${seconds} seconds...`);
  while (Date.now() - started < seconds * 1000) {
    renderer.draw(current(), Date.now()); // drawing asks for the tiles and details it needs
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 500));
  }
  const last = current();
  renderer.draw(last, Date.now());
  fs.writeFileSync(outFile, renderer.canvas.toBuffer('image/png'));
  console.log(`Wrote ${outFile} (${last.aircraft.length} aircraft${args.simulate ? ', all invented' : ''})`);

  if (feed) feed.stop();
  if (radar) radar.stop();
  if (weather) weather.stop();
  fs.rmSync(cache, { recursive: true, force: true });
  process.exit(0);
}

main().catch((e) => {
  console.error(`snapshot failed: ${e.message}`);
  process.exit(1);
});
