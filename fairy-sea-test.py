"""Hello Fairy Seahawks theme + Game Day scoring hitting the Fairy lights (mocked Bluetooth). Server: docs/ on :8765."""
import asyncio, re
from playwright.async_api import async_playwright
MOCK = r"""
window.__fw = []; window.__iw = []; window.__req = [];
const FSVC = '49535343-fe7d-4ae5-8fa9-9fafd205e455', FCMD = '49535343-8841-43f4-a8d4-ecbe34729bb3', FNTF = '49535343-1e4d-4bd9-ba61-23c647249616';
let ntf;
const fcmd = { uuid: FCMD, properties: { write: true, writeWithoutResponse: true },
  writeValueWithoutResponse: async (b) => { const a = Array.from(new Uint8Array(b.buffer||b)); window.__fw.push(a); },
  writeValueWithResponse: async (b) => { window.__fw.push(Array.from(new Uint8Array(b.buffer||b))); } };
const fntf = { uuid: FNTF, properties: { notify: true }, _l: null, addEventListener(t, f){ this._l = f; }, startNotifications: async () => fntf };
const fsvc = { uuid: FSVC, getCharacteristics: async () => [fcmd, fntf] };
const mkFairy = (name) => ({ id: 'fairy-' + name, name, addEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async (u) => { if (u !== FSVC) throw new Error('no service'); return fsvc; }, getPrimaryServices: async () => [fsvc] }) } });
const imk = (uuid) => ({ uuid, writeValueWithoutResponse: async (b) => { window.__iw.push([uuid.slice(-2), Array.from(new Uint8Array(b.buffer||b))]); }, writeValueWithResponse: async () => {}, startNotifications: async () => {},
  getDescriptor: async () => ({ readValue: async () => new DataView(new TextEncoder().encode('TR2310R012-01\0').buffer) }) });
const isvc = { getCharacteristic: async (u) => imk(u) };
const ideal = { id: 'idl1', name: 'IDL-ABC123', addEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async () => isvc, getPrimaryServices: async () => [isvc] }) } };
Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async (o) => {
  window.__req.push(o);
  if (o.acceptAllDevices) return mkFairy(window.__nameless ? '' : 'Hello Fairy-40ABCDE');
  const f = o.filters || [];
  if (f.some(x => x.namePrefix === 'Hello Fairy') && !f.some(x => x.namePrefix === 'IDL-')) return mkFairy('Hello Fairy-40ABCDE');
  return window.__pick === 'fairy' ? mkFairy('Hello Fairy-40ABCDE') : ideal; } } });
"""
h = lambda a: bytes(a).hex()
def decode(a):
    b = bytes(a)
    if b[1] == 0x03 and b[3] == 0x01: return ('color', int.from_bytes(b[4:6],'big'), int.from_bytes(b[6:8],'big'), int.from_bytes(b[8:10],'big'))
    if b[1] == 0x03 and b[3] == 0x02: return ('preset', b[4], int.from_bytes(b[5:7],'big'))
    if b[1] == 0x02: return ('power', b[3])
    return ('other', b.hex())
fails = []
def check(c, msg):
    print(('PASS ' if c else 'FAIL ') + msg)
    if not c: fails.append(msg)
NAVY, GREEN, GRAY = 210, 94, 198   # as sent: the app lifts very dark colors (navy) to a visible brightness, same hue  # hue degrees of #002244, #69BE28, #A5ACAF

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script(MOCK)
        await page.goto('http://localhost:8765/'); await page.wait_for_timeout(400)
        fw = lambda: page.evaluate('__fw')
        # Fairy view
        await page.click('#devbar button[data-t=fairy]'); await page.wait_for_timeout(1500)
        check(await page.is_visible('#fairyCard .fySea'), 'Seahawks section shows on the Fairy card')
        await page.click('.tabs button[data-tab=themes]'); await page.wait_for_timeout(200)
        check(await page.is_visible('#fySeaThemes'), 'Seahawks section shows in the Themes tab in the Fairy view')
        await page.screenshot(path='shots/f04-fairy-themes.png')
        # solids
        for name, hue in (('navy', NAVY), ('green', GREEN), ('gray', GRAY)):
            await page.evaluate('__fw=[]')
            await page.click(f'#fySeaThemes [data-solid={name}]'); await page.wait_for_timeout(400)
            d = [decode(x) for x in await fw()]
            cols = [x for x in d if x[0] == 'color']
            check(cols and abs(cols[-1][1] - hue) <= 2, f'solid {name}: hue {hue} -> {cols[-1:] }')
        # navy & green swap
        await page.evaluate('__fw=[]')
        await page.click('#fySeaThemes [data-fs=swap]'); await page.wait_for_timeout(3800)
        hues = [x[1] for x in (decode(y) for y in await fw()) if x[0] == 'color']
        check(any(abs(v-NAVY)<=2 for v in hues) and any(abs(v-GREEN)<=2 for v in hues) and len(hues) >= 2, 'Navy & Green swap alternates: ' + str(hues))
        # 3-color cycle
        await page.evaluate('__fw=[]')
        await page.click('#fySeaThemes [data-fs=cycle]'); await page.wait_for_timeout(9000)
        hues = [x[1] for x in (decode(y) for y in await fw()) if x[0] == 'color']
        check(all(any(abs(v-hh)<=2 for v in hues) for hh in (NAVY, GREEN, GRAY)), 'slow 3-color cycle shows navy, green and gray: ' + str(hues))
        # pulse
        await page.evaluate('__fw=[]')
        await page.click('#fySeaThemes [data-fs=pulse]'); await page.wait_for_timeout(4000)
        cols = [x for x in (decode(y) for y in await fw()) if x[0] == 'color']
        vs = [x[3] for x in cols]
        check(cols and all(abs(x[1]-GREEN)<=2 for x in cols) and max(vs) - min(vs) > 300, '12th Man pulse is green and brightness rises and falls: V ' + str(sorted(set(vs)))[:80])
        check(await page.evaluate("__lightRemote.FS.kind") == 'pulse', 'pulse is the running fairy theme')
        # scoring settings checkbox
        await page.click('.tabs button[data-tab=home]')
        check(await page.is_checked('#gdFairy'), 'Game Day "Flash the Hello Fairy lights on a score" is on by default')
        # switch to string view: Fairy connected but not selected. Pulse still running.
        await page.click('#devbar button[data-t=string]'); await page.wait_for_timeout(300)
        check(await page.evaluate("__lightRemote.F.connected"), 'fairy still connected')
        check(not await page.is_visible('#fySeaThemes'), 'Themes Seahawks section hidden outside the Fairy view')
        await page.evaluate('__fw=[]')
        await page.evaluate("__gameDay.flash('td')")
        await page.wait_for_timeout(10500)
        cols = [x for x in (decode(y) for y in await fw()) if x[0] == 'color']
        hues = [x[1] for x in cols]
        check(any(abs(v-NAVY)<=2 for v in hues) and any(abs(v-GREEN)<=2 for v in hues), 'touchdown flash reached the Fairy lights while String view was selected (%d color writes)' % len(cols))
        check(await page.evaluate("__lightRemote.FS.kind") == 'pulse', 'the 12th Man pulse is running again after the flash')
        await page.evaluate('__fw=[]'); await page.wait_for_timeout(1500)
        cols = [x for x in (decode(y) for y in await fw()) if x[0] == 'color']
        check(cols and all(abs(x[1]-GREEN)<=2 for x in cols), 'after the flash the Fairy keeps pulsing green')
        # field goal + opponent
        await page.evaluate('__fw=[]'); await page.evaluate("__gameDay.flash('small')"); await page.wait_for_timeout(4600)
        cols = [x for x in (decode(y) for y in await fw()) if x[0] == 'color']
        check(any(abs(x[1]-NAVY)<=2 for x in cols), 'field goal flash reached the Fairy lights')
        await page.evaluate('__fw=[]'); await page.evaluate("__gameDay.flash('opp')"); await page.wait_for_timeout(2500)
        check(len(await fw()) >= 2, 'opponent dim pulse reached the Fairy lights (%d writes)' % len(await fw()))
        # preset restore: pick a Fairy scene, then flash, then check preset resent
        await page.click('#devbar button[data-t=fairy]'); await page.wait_for_timeout(200)
        await page.click('#fairyScenes .fx:nth-child(5)'); await page.wait_for_timeout(500)
        await page.click('#devbar button[data-t=string]'); await page.wait_for_timeout(200)
        await page.evaluate('__fw=[]'); await page.evaluate("__gameDay.flash('small')"); await page.wait_for_timeout(4600)
        d = [decode(x) for x in await fw()]
        check(any(x[0] == 'preset' and x[1] == 17 for x in d), 'after the flash the Fairy goes back to its scene (preset 17): ' + str(d[-2:]))
        # checkbox off: no fairy writes
        await page.click('.tabs button[data-tab=home]')
        await page.uncheck('#gdFairy'); await page.evaluate('__fw=[]')
        await page.evaluate("__gameDay.flash('small')"); await page.wait_for_timeout(4600)
        check(len(await fw()) == 0, 'with the checkbox off the Fairy lights do not flash (%d writes)' % len(await fw()))
        check(not errors, 'no page errors: ' + str(errors))
        await br.close()
    print('FAILS:', fails); raise SystemExit(1 if fails else 0)
asyncio.run(main())
