# Light Remote (iDeal LED string lights + SmartDawn curtain, Web Bluetooth)

Open https://anubassis.github.io/light-remote/ in Chrome on Android, tap **Connect**, pick the `IDL-...` lights.

Static app in `docs/` (served by GitHub Pages). No build step.

Protocol credits: [8none1/idealLED](https://github.com/8none1/idealLED) (key, UUIDs, packet formats, captures),
cross-checked with [mriamys/ideal-led](https://github.com/mriamys/ideal-led) and [smarthomesven/homey-ideal-led](https://github.com/smarthomesven/homey-ideal-led).

Tests: `node fx-unit.mjs` (effect renderers), `python3 fx-test.py` (all effects and themes through the Bluetooth mock), `python3 gameday-test.py` (score detection with mocked ESPN data + Bluetooth mock), `node test-vectors.mjs` (encryption vs captured on-air bytes), `python3 headless-test.py` (UI + mocked Bluetooth).

## SmartDawn curtain lights (`DN....`)

Pick **Curtain** in the switcher at the top. Protocol (`docs/curtain.js`) comes from the official SmartDawn Android app v1.2.4
(`com.daniaokeji.smartdawn`, Hangzhou Daniao Technology, downloaded from the vendor CDN and decompiled with jadx): UUIDs and framing from
`BleUtils5.java`, commands and the per-pixel upload from the app's bundled web UI, message layouts from its `p2p.proto`. Notes, the proto and the app excerpt used by the
vector test live in `ref/smartdawn/` on the build machine (not published here).

Tests: `node curtain-vectors.cjs` (byte-for-byte against protobufjs + p2p.proto and the app's own restore encoder; needs `npm i protobufjs` in /tmp/pbjs),
`python3 curtain-test.py` (mocked curtain + string end to end).

## House preview
The top of Home shows a night-time house. The string lights are dots along the roofline (or roof + eaves, or around the door, picked in the full-screen view; the dot count is "Lights on your string"), and the curtain is a glowing grid in the front window. Tap it to go full screen.
- It works with nothing connected: every effect, stripe, theme, swap, Game Day flash, touchdown animation and curtain frame is drawn from the exact same frames the app sends to the lights.
- Built-in patterns that run inside the lights (the string's "On the lights" patterns, curtain scenes, curtain scrolling words and color cycle) cannot be read back, so they are simulated and tagged "approximate".
- Performance: static scenery is pre-rendered, drawing is capped at 20 to 30 fps, adapts down on slow phones, and pauses when hidden or on another tab.
- Code: `docs/preview.js`; hooks in `docs/app.js` (`pvStr`, `pvCur`, `cColor` and friends). Test: `preview-test.py`.
