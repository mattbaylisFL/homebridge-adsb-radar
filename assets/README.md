# Assets

Lookup tables and artwork the plugin reads at start-up. Anything missing is simply skipped. Where each file came from, and its licence, is recorded in `SOURCES.md`.

| Path | Contents | Used for |
|---|---|---|
| `data/airlines.json` | ICAO airline designator -> name | Operator line on the detail card |
| `data/airports.json` | ICAO airport code -> name, city, IATA code | Route line on the detail card |
| `data/aircraft-types.json` | ICAO type designator -> icon name | Choosing each aircraft's silhouette |
| `icons/aircraft/*.svg` | One silhouette per kind of aircraft | Aircraft symbols on the scope |
| `icons/airlines/` | Empty on purpose: see below | Airline logo on the detail card |

## Rebuilding

The three JSON tables and the icons are generated. Do not edit them by hand:

```
git clone --depth 1 https://github.com/vradarserver/standing-data
curl -LO https://davidmegginson.github.io/ourairports-data/airports.csv
node tools/build-assets.js standing-data airports.csv
```

## Aircraft icons

Each icon is an SVG with a single `<path>` in a 64 x 64 box, nose pointing up, centred on 32,32. The plugin reads the path and fills it with the aircraft's altitude colour. To change a silhouette, replace the file and keep that shape. An aircraft whose type is not in the table falls back to its ADS-B category, then to a plain dart.

## Airline logos

No logos are bundled: they are trademarks, and the collections found online are copied from flight-tracking sites without a licence. To show logos on your own install, put your own files in the Homebridge storage folder:

```
<homebridge storage>/adsb-radar-assets/airlines/DAL.png
```

The file name is the ICAO airline designator in capitals, PNG, SVG or JPG. The logo appears on the detail card when no aircraft photo is shown.
