'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const schema = JSON.parse(read('config.schema.json'));

test('package metadata Homebridge and npm rely on', () => {
  assert.equal(pkg.name, 'homebridge-adsb-radar');
  assert.ok(pkg.keywords.includes('homebridge-plugin'));
  assert.ok(pkg.displayName && pkg.author && pkg.repository && pkg.bugs && pkg.homepage);
  assert.ok(pkg.engines.homebridge && pkg.engines.node);
  for (const f of pkg.files) assert.ok(fs.existsSync(path.join(root, f)), `${f} is listed in files but missing`);
});

test('the changelog covers the current version', () => {
  assert.ok(read('CHANGELOG.md').includes(`## ${pkg.version}`), `add a "## ${pkg.version}" entry to CHANGELOG.md`);
});

test('settings schema matches the platform', () => {
  assert.equal(schema.pluginAlias, 'AdsbRadar');
  assert.equal(schema.pluginType, 'platform');
  assert.equal(schema.singular, true);
  assert.match(read('index.js') + read('src/platform.js'), /PLATFORM_NAME = 'AdsbRadar'/);
});

test('every setting appears once in the settings layout', () => {
  const inLayout = [];
  const walk = (x) => {
    if (typeof x === 'string') inLayout.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      if (typeof x.key === 'string') inLayout.push(x.key.split(/[.[]/)[0]);
      walk(x.items);
    }
  };
  walk(schema.layout);
  const props = Object.keys(schema.schema.properties);
  for (const p of props) assert.ok(inLayout.includes(p), `setting "${p}" is not in the layout`);
  for (const k of new Set(inLayout)) assert.ok(props.includes(k), `layout refers to unknown setting "${k}"`);
});

test('defaults in the settings page match the README', () => {
  const p = schema.schema.properties;
  assert.equal(p.rangeNm.default, 10);
  assert.equal(p.mapStyle.default, 'none');
  assert.equal(p.videoQuality.default, 'high');
  assert.equal(p.streamResolution.default, 'full');
  for (const k of ['weather', 'weatherRadar', 'aircraftInfo', 'aircraftPhotos']) assert.equal(p[k].default, true, k);
  assert.match(read('README.md'), /\| `rangeNm` \| `10` \|/);
});

test('enumerated settings only offer values the code understands', () => {
  const { MAP_STYLES } = require('../src/tiles');
  const styles = schema.schema.properties.mapStyle.oneOf.map((o) => o.enum[0]);
  for (const s of styles) assert.ok(s === 'none' || s === 'custom' || MAP_STYLES[s], `unknown map style ${s}`);
  for (const s of Object.keys(MAP_STYLES)) assert.ok(styles.includes(s), `map style ${s} is missing from the settings page`);
});

test('nothing personal or secret is committed', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
    .filter((f) => /\.(js|json|md|yml|yaml|html|sh|svg)$/.test(f) && !f.startsWith('assets/data/') && f !== 'package-lock.json' && f !== 'test/package.test.js');
  const banned = [
    [/\b(sk|pk|ghp|gho|npm)_[A-Za-z0-9]{20,}/, 'an API token'],
    [/mapApiKey"?\s*[:=]\s*"(?!your-)[A-Za-z0-9_-]{16,}"/, 'a real map key'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  ];
  for (const f of files) {
    const text = read(f);
    for (const [re, what] of banned) assert.ok(!re.test(text), `${f} appears to contain ${what}`);
  }
});

test('the package tarball holds what it should and nothing else', () => {
  const parsed = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' }));
  // Older npm prints a list with one entry; npm 12 prints an object keyed by package name.
  const out = Array.isArray(parsed) ? parsed[0] : (parsed[pkg.name] || Object.values(parsed)[0]);
  assert.ok(out && Array.isArray(out.files), 'npm pack --json did not list the package files');
  const names = out.files.map((f) => f.path);
  for (const must of ['index.js', 'config.schema.json', 'src/platform.js', 'homebridge-ui/server.js', 'homebridge-ui/public/index.html', 'assets/data/airlines.json', 'assets/icons/aircraft/narrowbody.svg', 'LICENSE']) {
    assert.ok(names.includes(must), `${must} is missing from the package`);
  }
  for (const n of names) assert.ok(!/^(test|tools|scripts|\.github|docs)\//.test(n), `${n} should not be published`);
});
