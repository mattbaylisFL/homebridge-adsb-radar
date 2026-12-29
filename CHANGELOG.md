# Changelog

## 0.10.7
- Adds a donation link, shown as the Donate heart in the Homebridge UI. No change to how the plugin runs.

## 0.10.6
- The overhead sensors now switch off at the end of the hold time even when the receiver has stopped answering. Before, they could stay on until the receiver came back.
- A sensor that was on when Homebridge restarted is switched off at start-up instead of staying on.
- A receiver or outside service that closes the connection in the middle of an answer no longer stops all further updates until a restart.
- An unusable answer from the receiver can no longer stop the updates, and nothing is requested after Homebridge shuts down.
- An overhead hold time of 0 now works: the sensors switch off a few seconds after the last sighting.

## 0.10.5
- Declares HomeKit (HAP) support in the package keywords, which the Homebridge plugin checks require. No change to how the plugin runs.

## 0.10.4
- Releases are now built on GitHub and held on npm until a maintainer approves them, with no stored publishing token. No change to how the plugin runs.

## 0.10.3
- First release on npm. Fixes a test that failed under the newest npm and blocked publishing 0.10.2. No change to how the plugin runs.

## 0.10.2
- Supported Node.js versions are now 22, 24 and 26, the versions Homebridge supports. CI tests all three.

## 0.10.1
- Tests, continuous integration and contributor guides. No change to how the plugin runs.

## 0.10.0
- New defaults: weather line, precipitation radar, aircraft details and photos are on; range is 10 nm; temperature unit is chosen by region.
- The map API key help text and the log now say where to get a free key for each provider.

## 0.9.4
- New `streamResolution` setting: send the picture at full size, or at the size Apple Home asks for.

## 0.9.3
- High quality sends the picture at full size even when Apple Home asks for a small one, which is what blurred the text.

## 0.9.2
- Package metadata for publishing: author, repository, homepage and issue links.

## 0.9.1
- CARTO map styles send the API key CARTO now requires.

## 0.9.0
- Aircraft silhouettes chosen by type, bundled airline, airport and aircraft-type tables, plugin icon.
- Optional user-supplied airline logos on the detail card.

## 0.8.0
- High picture quality by default: 1080p at a bitrate that keeps lines and text sharp.

## 0.7.0
- The scope fills the screen; the side list is gone and the detail card sits in the corner.

## 0.6.0 and earlier
- Radar camera, sensors, 30 fps streaming, map, weather radar, weather and METAR, aircraft details, filters, audio, settings-page location buttons.
