<p align="center"><img src="branding/icon.png" width="128" alt="ADS-B Radar icon"></p>

<p align="center">
  <a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-adsb-radar.json&style=flat&logo=homebridge&logoColor=white" alt="Certified by Homebridge"></a>
  <a href="https://www.npmjs.com/package/homebridge-adsb-radar"><img src="https://img.shields.io/npm/v/homebridge-adsb-radar" alt="npm version"></a>
  <a href="https://github.com/mattbaylisFL/homebridge-adsb-radar/actions/workflows/ci.yml"><img src="https://github.com/mattbaylisFL/homebridge-adsb-radar/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

# homebridge-adsb-radar

A Homebridge plugin that turns your own ADS-B receiver into a live **radar scope you can watch in Apple Home**, on an iPhone, iPad, Mac or Apple TV, plus sensors you can use in automations.

It reads the `aircraft.json` that readsb, tar1090 and dump1090 already serve on your network. No cloud service, account or API key is involved. It works with any receiver built on that stack, including **Wingbits** stations, ADS-B Exchange and adsb.im images, PiAware/SkyAware and plain tar1090 installs.

![Radar scope](docs/radar.png)

*The scope at 1080p on the CARTO dark map, with live weather. The traffic shown is simulated.*

## What you get in Apple Home

| Accessory | HomeKit type | What it does |
|---|---|---|
| **ADS-B Radar** | Camera | A live radar scope: range rings, sweep, aircraft symbols coloured by altitude, callsign / altitude / speed tags, trails. Aircraft details, when enabled, appear on a card in the corner. |
| **Aircraft Overhead** | Occupancy sensor | On while an aircraft is inside your overhead zone (a radius and an altitude ceiling you choose). Use it for automations. |
| **Aircraft Overhead** (on the camera) | Motion sensor | Same trigger, attached to the camera so Apple Home can send a notification with a radar snapshot. |
| **Aircraft In Range** | Light sensor | The number of aircraft inside the scope range. HomeKit has no "count" type, so the number is shown as lux. |
| **ADS-B Receiver** | Contact sensor | Closed while the receiver feed is reachable, open when it stops answering. |

Each one can be switched off in the settings.

## Requirements

- Homebridge 1.6 or later (2.x supported), Node.js 22, 24 or 26
- `ffmpeg` with `libx264` on the Homebridge machine. If you already run a camera plugin you have it. The plugin looks for `ffmpeg-for-homebridge`, then the usual install paths, then your `PATH`.
- A receiver that serves `aircraft.json` over HTTP on your network

## Install

Search for `homebridge-adsb-radar` in the Homebridge UI, or:

```sh
sudo npm install -g homebridge-adsb-radar
```

To install straight from GitHub instead (the machine needs `git`):

```sh
sudo npm install -g github:mattbaylisFL/homebridge-adsb-radar
sudo hb-service restart
```

Add `#v0.10.6` (or any tag) to the end of that address to pin a version.

## Configure

Use the settings form in the Homebridge UI. The only required field is the receiver data URL, the folder that holds `aircraft.json`:

| Receiver | Data URL |
|---|---|
| tar1090 | `http://HOST/tar1090/data` |
| Wingbits station | `http://HOST:8504/data` |
| PiAware / SkyAware | `http://HOST/skyaware/data` |
| dump1090 (older) | `http://HOST/dump1090/data` |

Minimal `config.json` entry:

```json
{
  "platform": "AdsbRadar",
  "name": "ADS-B Radar",
  "receiverUrl": "http://192.168.1.50/tar1090/data"
}
```

### Options

| Option | Default | Notes |
|---|---|---|
| `receiverUrl` | required | Folder holding `aircraft.json`. |
| `latitude`, `longitude` | from receiver | Centre of the scope. If empty, the location in the receiver's `receiver.json` is used. |
| `rangeNm` | `10` | Scope radius in nautical miles. |
| `overheadRadiusNm` | `2` | Radius of the overhead zone. Drawn as a dashed ring. |
| `overheadMaxAltitudeFt` | `3000` | Ceiling of the overhead zone. `0` means no ceiling. |
| `overheadHoldSeconds` | `20` | How long the overhead sensors stay on after the zone clears. |
| `camera`, `overheadSensor`, `countSensor`, `receiverSensor` | `true` | Turn accessories on or off. |
| `theme` | `green` | `green`, `amber` or `blue`. |
| `title` | the name | Text in the top-left of the scope. |
| `aircraftIcons` | `true` | Draw each aircraft as a silhouette of its kind. `false` draws plain darts. |
| `videoQuality` | `high` | `high` draws at 1080p with a bitrate that keeps lines and text sharp. `homekit` draws at 720p and uses the bitrate Apple Home asks for. |
| `streamResolution` | `full` | `full` always sends the picture at the size it is drawn. `requested` sends the size Apple Home asks for, which is often small and looks blurry when stretched. |
| `framesPerSecond` | `30` | 1 to 30. Aircraft coast along their track between feed updates, so motion stays smooth. |
| `sweepSeconds` | `6` | Sweep rotation time. `0` hides the sweep. |
| `trailSeconds` | `90` | Length of position trails. `0` hides them. |
| `clock24h` | `false` | 24-hour clock. |
| `landmarks` | none | Labelled points on the scope: `[{ "name": "KXYZ", "latitude": 40.06, "longitude": -99.9 }]`. |
| `pollSeconds` | `1` | How often the feed is read. |
| `ffmpegPath` | auto | Full path to ffmpeg if it is not found. |
| `videoEncoder` | `auto` | `auto` uses the Mac hardware encoder on macOS and `libx264` elsewhere, and falls back to `libx264` if hardware encoding fails to start. |
| `bitrateKbps` | unset | Overrides the High quality bitrate (8000 at 1080p, 4500 at 720p). |

## Extras and outside services

The weather line, precipitation radar, aircraft detail card and aircraft photo are **on by default**, because they need no key. Each one contacts an outside provider, listed below, and each can be switched off in the settings. The map, METAR and audio are off until you set them. Every provider has its own terms of use, so check them for your situation. Credits are drawn on the scope automatically.

| Extra | Setting | Provider | Key needed | Notes |
|---|---|---|---|---|
| Map under the scope | `mapStyle` | CARTO, OpenStreetMap, Esri, Stadia, MapTiler, or your own tile URL | CARTO, Stadia and MapTiler | Tiles are cached on disk for 30 days in the Homebridge storage folder. `mapBrightness` dims the map. |
| Precipitation radar | `weatherRadar` | RainViewer public API | No | On by default. Latest frame, refreshed every few minutes. The free API is coarse (zoom 7), so cells look soft at short ranges. Personal and small-scale use. |
| Current weather | `weather`, `temperatureUnit` | Open-Meteo | No | Temperature, sky and wind for the scope location. On by default. `temperatureUnit` is `auto` (Fahrenheit in the United States, Celsius elsewhere), `C` or `F`. Free for non-commercial use. |
| Airport METAR | `metarStation` | aviationweather.gov | No | Raw METAR and flight category for one airport. |
| Aircraft detail card | `aircraftInfo` | adsbdb.com | No | On by default. Registration, type, operator and route for the nearest aircraft, or the one in your overhead zone. |
| Aircraft photo | `aircraftPhotos` | airport-data.com, via adsbdb | No | On by default. Thumbnail on the detail card, credited on screen, kept in memory only. |
| ATC audio | `liveAtcFeed` or `audioUrl` | LiveATC.net, or your own stream | No | See Audio below, including the note on LiveATC's terms. |

### Map styles

| `mapStyle` | Look | Key |
|---|---|---|
| `none` | Classic scope, no map | |
| `carto-dark`, `carto-voyager` | Dark or light street map | `mapApiKey`: free key at https://carto.com/basemaps/apikey/ |
| `osm` | Standard OpenStreetMap | |
| `esri-satellite`, `esri-streets` | Satellite imagery or streets | |
| `stadia-dark` | Dark street map | `mapApiKey`: free key at https://client.stadiamaps.com/signup/ |
| `maptiler-satellite`, `maptiler-dark` | Satellite imagery or dark map | `mapApiKey`: free key at https://cloud.maptiler.com/ |
| `custom` | Any slippy-map source | optional |

For `custom`, set `mapCustomUrl` to a template such as `https://example.com/tiles/{z}/{x}/{y}.png?key={key}`. `{key}` is replaced with `mapApiKey`. Set `mapAttribution` to the credit your source requires.

Example with a map, radar, weather and the detail card:

```json
{
  "platform": "AdsbRadar",
  "name": "ADS-B Radar",
  "receiverUrl": "http://192.168.1.50/tar1090/data",
  "mapStyle": "carto-dark",
  "mapApiKey": "your-carto-key",
  "weatherRadar": true,
  "weather": true,
  "temperatureUnit": "F",
  "metarStation": "KJFK",
  "aircraftInfo": true
}
```

API keys live only in your Homebridge config.

### Location

The scope is centred on the latitude and longitude in the settings. Two buttons at the top of the settings page fill them in for you:

- **Use the receiver's location** reads the position your receiver reports in `receiver.json`.
- **Use this device's location** asks the phone or computer you are viewing the settings on for its position. Browsers only allow this when the Homebridge UI is opened over HTTPS (or on `localhost`).

Press Save afterwards, as with any other setting. If both fields are left empty, the plugin reads the receiver's reported position once at start-up. The location is treated as fixed: the plugin does not track a moving receiver.

### Filters

| Option | Effect |
|---|---|
| `filterMinAltitudeFt`, `filterMaxAltitudeFt` | Show only aircraft inside an altitude band. |
| `filterMinSpeedKt`, `filterMaxSpeedKt` | Show only aircraft inside a ground-speed band. |
| `filterAirlines` | Show only these airlines: ICAO codes such as `SWA, DAL`, matched against the start of the callsign. |
| `filterHideGround` | Hide aircraft on the ground. |

Filters apply to the scope and the sensors. The active filter is shown under the title, and the header still reports how many aircraft the receiver is tracking in total.

### Audio

The camera can carry sound, such as air traffic control for a nearby airport. Unmute the camera in Apple Home to hear it. There are two ways to set the source:

- `liveAtcFeed`: a LiveATC.net feed ID such as `kjfk_twr`. Find it on LiveATC's page for the airport: it is the last part of the feed's listen link.
- `audioUrl`: any HTTP or RTSP audio stream, for example your own airband scanner feeding Icecast. If both are set, this one is used.

**Read this before using a LiveATC feed.** LiveATC.net states that third-party use of its live audio streams is prohibited, and its terms restrict applications that make its service directly available. This plugin does not grant you any right to those streams. Whether your use is allowed is between you and LiveATC: check their terms, and ask them if in doubt. The plugin connects directly from your Homebridge machine to LiveATC for your own listening; it does not record or re-publish the audio. If you prefer to stay clear of the question, use your own receiver with `audioUrl`.

Audio needs an ffmpeg with `libfdk_aac` or `libopus`, which `ffmpeg-for-homebridge` includes.

## Assets and credits

Bundled lookup tables and artwork live in `assets/`; `assets/SOURCES.md` lists every source and licence.

- **Airline names and aircraft types:** [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data), CC0 1.0.
- **Airport names:** [OurAirports](https://ourairports.com/data/), public domain.
- **Aircraft silhouettes and the plugin icon:** drawn for this project.
- **Airline logos:** not bundled. See `assets/README.md` for adding your own.

## Add the camera to Apple Home

The sensors appear on your Homebridge bridge automatically. The camera is published as its own accessory, which is how HomeKit cameras work best:

1. In the Home app choose **Add Accessory**, then **More options**.
2. Pick **ADS-B Radar** and enter your Homebridge PIN.

Running the plugin as a child bridge is recommended.

## How it works

Nothing is rendered until someone opens the camera. When a viewer connects, the plugin draws the scope on a canvas 30 times a second, pipes the raw frames to ffmpeg, and ffmpeg sends H.264 to the viewer the same way any Homebridge camera does. Snapshots (the tile in the Home app and notification images) are drawn on demand.

To keep that cheap the picture is built in three layers: the scope furniture is drawn once, trails and text once per feed update, and only the sweep and the aircraft every frame. Receivers report positions about once a second, so between reports each aircraft is coasted along its last known track and speed. When a stream ends, the log reports the frame rate achieved, the draw time per frame and any skipped frames.

Positions are plotted with a flat-earth approximation centred on your location, which is accurate to well under one percent at receiver ranges.

## Privacy

Out of the box the plugin talks to your receiver and to three outside services, because the weather line, precipitation radar and aircraft details are on by default:

- **Current weather (on by default):** the scope's coordinates, rounded to three decimal places, go to Open-Meteo.
- **Precipitation radar (on by default):** tile requests reveal the area around the scope to RainViewer.
- **Aircraft details and photo (on by default):** the hex code and callsign of the aircraft shown on the card go to adsbdb.com, and the photo is fetched from airport-data.com.
- **Map (off until you choose a style):** tile requests reveal the area around the scope to the tile provider.
- **METAR (off until you set an airport):** the airport code goes to aviationweather.gov.
- **Audio (off until you set a source):** the Homebridge machine connects to the stream you chose.

To run with no outside contact at all, switch off `weather`, `weatherRadar` and `aircraftInfo`. The plugin then talks only to the receiver URL you give it.

## Limits

- HomeKit has no aircraft or map type, so flight details live in the camera picture, not in sensor values.
- HomeKit Secure Video recording is not implemented.
- The picture is only as good as your receiver: aircraft without a position are not drawn.

## Try the look without a receiver

```sh
git clone https://github.com/mattbaylisFL/homebridge-adsb-radar && cd homebridge-adsb-radar && npm install
node tools/demo.js demo.png        # one frame with simulated traffic
THEME=amber node tools/demo.js demo.png 10   # plus a 10 second demo.mp4
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests must pass CI before they can be merged. Security reports: [SECURITY.md](SECURITY.md).

## License

MIT. Copyright (c) 2026 Matt Baylis.
