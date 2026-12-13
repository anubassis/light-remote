# Light Remote (iDeal LED string lights + SmartDawn curtain + Hello Fairy lights, Web Bluetooth)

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

## Game Day pictures (curtain)
The Curtain card has two original pixel-art pictures in navy #002244, action green #69BE28 and grey #A5ACAF, sized to the curtain's grid: **Game Day** (a bold 12 under a three-feather motif) and **Go Hawks** (GO / HAWKS under the same feathers). They are drawn in code (`picFrame` in `docs/app.js`); no team logo or image file is used. The house preview shows them too.
Game Day card: "Show the Game Day picture on the curtain after a touchdown" (on by default). After the Touchdown animation the picture is held for 15 seconds, then the previous look returns; starting anything else takes over at once.
Backing out of the Bluetooth picker when the app offered it on its own no longer shows a toast; tapping Connect and backing out still says "No lights picked."

## Scrolling words: two modes
- **Smooth** (default): the phone draws the words and sends the curtain shifted pictures (like Touchdown), at a steady speed set by the Scroll speed slider (about 3 to 30 columns a second; the position follows the clock, so a slow Bluetooth link drops frames instead of slowing the text). The house preview shows the same frames. Needs the app open. Tap Stop to end it.
- **On the curtain**: sends the curtain its own scroll-text command (`ScrollTextUpdate3`, direction 1 = left, as in the SmartDawn app), so it keeps scrolling without the phone. Not yet confirmed on a real curtain; the preview marks it approximate.

## Hello Fairy lights (`Hello Fairy-XXXX`)
Pick **Fairy** in the switcher. The picker lists devices whose Bluetooth name starts with `Hello Fairy`. If yours is not listed (some models advertise without a name), open the Hello Fairy card and tap **Can't find them? Show every Bluetooth device**; the card also has a device log (copy it to share what the lights advertise).
Protocol (`docs/fairy.js`), packets are `AA cmd len payload checksum` with checksum = sum of the earlier bytes mod 256, no encryption documented:
service `49535343-fe7d-4ae5-8fa9-9fafd205e455`, write `49535343-8841-43f4-a8d4-ecbe34729bb3`, notify `49535343-1e4d-4bd9-ba61-23c647249616`;
power `AA 02 01 0x`, color `AA 03 07 01 HHHH SSSS VVVV` (hue 0-359, sat/value 0-1000), scene `AA 03 04 02 PP VVVV` (1-130), speed `AA 0C 01 SS`, status `AA 01 00 AB`.
Sources: [nzrutman/hello_fairy_ble](https://github.com/nzrutman/hello_fairy_ble) (`PROTOCOL_STRING.md`, `const.py`, `api.py`), the Home Assistant community thread
[Control Hello Fairy BLE string lights with esphome](https://community.home-assistant.io/t/control-hello-fairy-ble-string-lights-with-esphome/818595) and the r/homeassistant thread "Reverse Engineering Hello Fairy / BLE lights".
Colors, brightness, speed, stripes, themes, Seahawks Game Day flashes and the phone effects drive it as a single color at a time (no per-bulb paint); the 14 named scenes plus a 1-130 scene number run on the lights themselves.
Not tested on real lights. Test: `python3 fairy-test.py` (mocked Hello Fairy light + string).

## Hello Fairy: Seahawks theme and Game Day scoring
The Fairy card on Home and the Themes tab (Fairy view) have a Seahawks section: solid Navy / Green / Gray, "Navy & Green" swap, a slow 3-color cycle (navy, green, gray) and a "12th Man" green pulse. The Fairy lights show one color at a time, so the moving ones are phone-run color changes using the documented color command.
Game Day score flashes (touchdown, field goal/small, opponent dim pulse) reach the Hello Fairy lights whenever they are connected and the Game Day checkbox "Flash the Hello Fairy lights on a score" is on (default), even if the Fairy view is not selected. After the flash the Fairy goes back to its earlier look (color, built-in scene, or the running Seahawks pattern). There is no win celebration in the app.
Test: `python3 fairy-sea-test.py`.

## Two or more iDeal strings (Outdoor String 1 and Outdoor String 2)
The Home tab has an **Outdoor strings** card (shown in the String lights view once a string is remembered). It lists each remembered string with its label
(default **Outdoor String 1** for `ISP-2FA4AB` and **Outdoor String 2** for `ISP-D6BD6D`) and, when there are two or more, an **All strings** choice.
- **+ Add another string** opens the Bluetooth picker (names starting `IDL-` or `ISP-`); the picked string is added instead of replacing the first one.
- Tap a string to aim the buttons (power, colors, brightness, effects, stripes, themes, music, timers) at just that string, or tap **All strings** to control them together.
- The pencil renames a string; the × forgets just that one string (Timers > Extras > "Forget the string lights" forgets all of them).
- Every remembered string reconnects on its own when the page opens, where the browser supports `getDevices` (Chrome on Android). In Bluefy on iPhone, tap a string marked "tap to connect" and pick it again.
- Seahawks Game Day score flashes reach every connected string, whatever string is selected, and afterwards each string goes back to its earlier look.
- Saves from before this change (a single `deviceId`) are carried over automatically.
Test: `python3 strings-test.py` (two mocked iDeal strings).
