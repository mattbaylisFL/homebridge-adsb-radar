# Working in this repo

Homebridge plugin: a radar-scope camera and aircraft sensors for Apple Home, fed by a local ADS-B receiver. Plain CommonJS JavaScript, no build step.

## Commands

- `npm run check` - syntax check and all tests. Run before every commit.
- `npm test` - tests only (`node --test`). The streaming tests need `ffmpeg` with libx264 and are skipped without it.
- `npm run demo -- out.png` - draw the scope with simulated traffic.
- `npm run snapshot -- --simulate --lat <n> --lon <n> --out shot.png` - a still with invented traffic over a public place, for the README.
- `node tools/build-assets.js <standing-data dir> <airports.csv>` - regenerate `assets/` and `branding/`.

## Layout

- `index.js`, `src/platform.js` - Homebridge entry, sensors, wiring.
- `src/feed.js` - polls the receiver, filters, distance and bearing.
- `src/renderer.js` - draws the scope (three layers: static, slow, per frame).
- `src/camera.js` - HomeKit camera, ffmpeg video and audio.
- `src/tiles.js`, `src/weather.js`, `src/enrich.js` - optional outside services.
- `src/assets.js`, `assets/` - bundled lookup tables and icons.
- `homebridge-ui/` - custom settings page (location buttons).
- `config.schema.json` - the settings form. A test checks it against the code and README.

## Rules

- No personal coordinates, addresses, keys or real installation details anywhere, including tests and docs.
- Any change to a default, a setting or an outside service updates `config.schema.json`, the README (options table and privacy section) and `CHANGELOG.md` together.
- Bump the version and add a changelog entry for every user-visible change.
- Never run `npm publish` by hand. Publishing a GitHub release `vx.y.z` runs the publish workflow, which stages the version; a maintainer approves it on npmjs.com.
- Generated files under `assets/data/` and `assets/icons/aircraft/` are changed through `tools/build-assets.js`, and every source is recorded in `assets/SOURCES.md`.
- No airline logos or third-party artwork. No code from FlightScnr_Pi (CC BY-NC-SA).
- Do not add workarounds for a provider that refuses the plugin (no browser disguises, no bot-protection bypass).
- Screenshots in the repo show invented traffic (`--simulate`) over a public place, never real traffic, and carry no aircraft photos.
- Use plain hyphens, not long dashes, in prose.
