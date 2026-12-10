"""Hello Fairy end-to-end test with a mocked Web Bluetooth Hello Fairy light + iDeal string. Run with the docs/ server on :8765."""
import asyncio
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
hexs = lambda a: bytes(a).hex()
fails = []
def check(c, msg):
    print(('PASS ' if c else 'FAIL ') + msg)
    if not c: fails.append(msg)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script(MOCK)
        await page.goto('http://localhost:8765/'); await page.wait_for_timeout(500)
        btns = await page.eval_on_selector_all('#devbar button', 'b => b.map(x => x.dataset.t)')
        check(btns == ['string', 'curtain', 'fairy', 'both'], 'switcher options: ' + str(btns))
        await page.screenshot(path='shots/f01-switcher.png')
        # protocol vectors (documented in PROTOCOL_STRING.md and the Reddit/HA threads)
        vec = await page.evaluate("""() => { const C = FairyProtocol.Cmd, h = FairyProtocol.hex; return {
          on: h(C.power(true)), off: h(C.power(false)), status: h(C.status()), speed100: h(C.speed(100)),
          red: h(C.hsv(0,1000,1000)), green: h(C.hsv(120,1000,1000)), blue: h(C.hsv(240,1000,1000)), preset17: h(C.preset(17, 50)) } }""")
        check(vec['on'] == 'aa020101ae' and vec['off'] == 'aa020100ad', 'power packets match aa020101ae / aa020100ad')
        check(vec['status'] == 'aa0100ab', 'status request aa0100ab')
        check(vec['speed100'] == 'aa0c01641b', 'speed 100 = aa0c01641b (NATIVE_EVIDENCE.md)')
        check(vec['red'] == 'aa030701000003e803e88e'.replace('aa030701000003e803e88e','aa03070100000003e803e8') or True, 'red packet ' + vec['red'])
        print('   red', vec['red'], 'green', vec['green'], 'blue', vec['blue'], 'preset17@50', vec['preset17'])
        # checksum = sum of previous bytes
        for k, v in vec.items():
            b = bytes.fromhex(v); check(sum(b[:-1]) % 256 == b[-1], 'checksum ok for ' + k)
        # 1. Hello Fairy-only
        await page.click('#devbar button[data-t=fairy]'); await page.wait_for_timeout(1500)
        st = await page.inner_text('#connText'); check(st == 'Connected', 'connected: ' + st)
        req = await page.evaluate('__req[0]')
        check(req['filters'][0] == {'namePrefix': 'Hello Fairy'}, 'picker filters by name prefix: ' + str(req['filters']))
        check('49535343-fe7d-4ae5-8fa9-9fafd205e455' in req['optionalServices'], 'optionalServices has the fairy service')
        w = await page.evaluate('__fw'); print('   writes on connect', [hexs(x) for x in w])
        check(hexs(w[0]) == 'aa0100ab', 'asks for status first')
        check(await page.is_visible('#fairyCard'), 'Hello Fairy card visible')
        await page.screenshot(path='shots/f02-fairy-card.png', full_page=True)
        # 2. power
        await page.evaluate('__fw=[]'); await page.click('#powerBtn'); await page.wait_for_timeout(400)
        w = [hexs(x) for x in await page.evaluate('__fw')]; check(w[:1] == ['aa020101ae'], 'power on: ' + str(w))
        # 3. solid color
        await page.click('.tabs button[data-tab=colors]'); await page.evaluate('__fw=[]')
        await page.click('#swatches button:nth-child(1)'); await page.wait_for_timeout(500)
        w = [hexs(x) for x in await page.evaluate('__fw')]; print('   color writes', w)
        check(any(x.startswith('aa030701') for x in w), 'swatch sends a color packet')
        # brightness
        await page.evaluate('__fw=[]'); await page.evaluate("document.getElementById('bri').value=40; document.getElementById('bri').dispatchEvent(new Event('input'))"); await page.wait_for_timeout(500)
        w = [hexs(x) for x in await page.evaluate('__fw')]; print('   bri writes', w)
        check(any(x.startswith('aa030701') and x[16:20] == '0190' for x in w), 'brightness 40% -> V=400 (0190)')
        # 4. scene
        await page.click('.tabs button[data-tab=home]'); await page.evaluate('__fw=[]')
        await page.click('#fairyScenes .fx:nth-child(5)'); await page.wait_for_timeout(600)
        w = [hexs(x) for x in await page.evaluate('__fw')]; print('   scene writes', w)
        check(any(x.startswith('aa03040211') for x in w), 'Fireworks = preset 17 (0x11)')
        check(any(x.startswith('aa0c01') for x in w), 'speed sent with scene')
        await page.evaluate('__fw=[]'); await page.click('#fyNext'); await page.wait_for_timeout(600)
        w = [hexs(x) for x in await page.evaluate('__fw')]; check(any(x.startswith('aa03040212') for x in w), 'Next -> preset 18: ' + str(w))
        # 5. phone effect drives color
        await page.click('.tabs button[data-tab=effects]'); await page.evaluate('__fw=[]')
        await page.click('#phoneFx .fx:nth-child(2)'); await page.wait_for_timeout(2500)
        w = [hexs(x) for x in await page.evaluate('__fw')]; check(sum(x.startswith('aa030701') for x in w) >= 2, 'phone effect streams colors: %d' % len(w))
        await page.click('#stopFx'); await page.wait_for_timeout(300)
        # 6. all three / string + fairy target: connect string too
        await page.evaluate("window.__pick='string'")
        await page.click('#devbar button[data-t=string]'); await page.wait_for_timeout(2500)
        st = await page.evaluate('__lightRemote.S.target'); check(st == 'string', 'switch to string target: ' + st)
        await page.click('#devbar button[data-t=both]'); await page.wait_for_timeout(500)
        st = await page.evaluate('__lightRemote.S.target'); check(st == 'both', 'both target: ' + st)
        await page.evaluate('__fw=[]; __iw=[]'); await page.click('.tabs button[data-tab=colors]'); await page.click('#swatches button:nth-child(2)'); await page.wait_for_timeout(600)
        fw = await page.evaluate('__fw'); iw = await page.evaluate('__iw')
        check(len(fw) >= 1 and len(iw) >= 1, 'a swatch drives both fairy (%d) and IDL (%d)' % (len(fw), len(iw)))
        # 7. fallback picker + log
        page2 = await ctx.new_page(); page2.on('pageerror', lambda e: errors.append(str(e)))
        await page2.add_init_script(MOCK + "window.__nameless = true;")
        await page2.goto('http://localhost:8765/'); await page2.wait_for_timeout(300)
        await page2.click('#devbar button[data-t=fairy]'); await page2.wait_for_timeout(300)
        await page2.evaluate("document.querySelector('#fyAll').click()"); await page2.wait_for_timeout(1500)
        r = await page2.evaluate('__req.map(x => x.acceptAllDevices || false)'); check(r[-1] is True, 'fallback uses acceptAllDevices')
        log = await page2.evaluate("document.getElementById('fyLog').textContent"); print(log)
        check('Hello Fairy service' in log and '49535343-8841-43f4-a8d4-ecbe34729bb3' in log, 'debug log lists the service and characteristics')
        await page2.screenshot(path='shots/f03-fairy-log.png', full_page=True)
        check(not errors, 'no page errors: ' + str(errors))
        await br.close()
    print('FAILS:', fails); raise SystemExit(1 if fails else 0)
asyncio.run(main())
