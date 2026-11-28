# Light Remote (iDeal LED / IDL-* Web Bluetooth controller)

Open https://anubassis.github.io/light-remote/ in Chrome on Android, tap **Connect**, pick the `IDL-...` lights.

Static app in `docs/` (served by GitHub Pages). No build step.

Protocol credits: [8none1/idealLED](https://github.com/8none1/idealLED) (key, UUIDs, packet formats, captures),
cross-checked with [mriamys/ideal-led](https://github.com/mriamys/ideal-led) and [smarthomesven/homey-ideal-led](https://github.com/smarthomesven/homey-ideal-led).

Tests: `node fx-unit.mjs` (effect renderers), `python3 fx-test.py` (all effects and themes through the Bluetooth mock), `python3 gameday-test.py` (score detection with mocked ESPN data + Bluetooth mock), `node test-vectors.mjs` (encryption vs captured on-air bytes), `python3 headless-test.py` (UI + mocked Bluetooth).
