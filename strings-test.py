"""Two iDeal strings (ISP-2FA4AB and ISP-D6BD6D) with mocked Web Bluetooth. Run with docs/ served on :8765."""
import asyncio
from playwright.async_api import async_playwright
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
KEY = bytes([0x34,0x52,0x2A,0x5B,0x7A,0x6E,0x49,0x2C,0x08,0x09,0x0A,0x9D,0x8D,0x2A,0x23,0xF8])
MOCK = r"""
window.__w = { s1: [], s2: [], fairy: [] }; window.__picks = []; window.__granted = [];
const mk = (tag, fw) => (uuid) => ({ uuid,
  writeValueWithoutResponse: async (b) => { window.__w[tag].push([uuid.slice(-2), Array.from(new Uint8Array(b.buffer||b))]); },
  writeValueWithResponse: async (b) => { window.__w[tag].push([uuid.slice(-2), Array.from(new Uint8Array(b.buffer||b))]); },
  startNotifications: async () => {},
  getDescriptor: async () => ({ readValue: async () => new DataView(new TextEncoder().encode(fw + '\0').buffer) }) });
const mkStr = (id, name, tag) => { const svc = { getCharacteristic: async (u) => mk(tag, 'TR2411R003-07')(u) };
  return { id, name, addEventListener(){}, removeEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async () => svc, getPrimaryServices: async () => [svc] }), disconnect(){} } }; };
const S1 = mkStr('id-s1', 'ISP-2FA4AB', 's1'), S2 = mkStr('id-s2', 'ISP-D6BD6D', 's2');
window.__S1 = S1; window.__S2 = S2;
Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
  requestDevice: async (o) => { window.__picks.push(o); const n = window.__next || 's1'; if (n === 'cancel') throw Object.assign(new Error('cancelled'), { name: 'NotFoundError' }); return n === 's2' ? S2 : S1; },
  getDevices: async () => window.__granted.map(n => n === 's2' ? S2 : S1) } });
window.prompt = (m, d) => window.__promptVal != null ? window.__promptVal : d;
window.confirm = () => true;
"""
def dec(b):
    d = Cipher(algorithms.AES(KEY), modes.ECB()).decryptor(); return (d.update(bytes(b)) + d.finalize()).hex()
def cmds(ws):
    return [dec(b) if ch == '00' else 'data' for ch, b in ws]
def colors(ws):
    # TYPE2 colour command: 0f 53 47 4c 53 00 00 64 50 R G B ...
    out = []
    for h in cmds(ws):
        if h.startswith('0f53474c53'): out.append(tuple(int(h[i:i+2], 16) for i in (18, 20, 22)))
    return out
fails = []
def check(c, msg):
    print(('PASS ' if c else 'FAIL ') + msg)
    if not c: fails.append(msg)

async def writes(page):
    return await page.evaluate('JSON.parse(JSON.stringify(window.__w))')
async def clear(page):
    await page.evaluate("window.__w = { s1: [], s2: [], fairy: [] }")

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        # old save: only the first string remembered in the old format
        await page.add_init_script("if (!localStorage.getItem('lightRemote')) localStorage.setItem('lightRemote', JSON.stringify({ deviceId: 'id-s1', deviceName: 'ISP-2FA4AB' })); " + MOCK + " window.__granted = ['s1'];")
        await page.goto('http://localhost:8865/'); await page.wait_for_timeout(2600)
        st = await page.inner_text('#connText'); check(st == 'Connected', 'old save migrates and reconnects string 1 silently: ' + st)
        S = await page.evaluate('JSON.stringify(__lightRemote.S.strings)'); print('   strings', S)
        check('Outdoor String 1' in S, 'ISP-2FA4AB labelled Outdoor String 1')
        check(await page.is_visible('#strCard'), 'Outdoor strings card visible with one string')
        check('Add your second' in await page.inner_text('#strSub'), 'card invites adding the second string')
        await page.screenshot(path='shots/s01-one-string.png', full_page=True)
        # add second string
        await page.evaluate("window.__next = 's2'")
        await page.click('#strAdd'); await page.wait_for_timeout(2600)
        S = await page.evaluate('JSON.stringify(__lightRemote.S.strings)'); print('   strings', S)
        check('Outdoor String 2' in S and 'ISP-D6BD6D' in S, 'ISP-D6BD6D added and labelled Outdoor String 2')
        picks = await page.evaluate('JSON.stringify(__picks[__picks.length-1].filters)'); check('ISP-' in picks, 'picker filters ISP- names: ' + picks)
        txt = await page.inner_text('#strList'); print('   list:', txt.replace('\n', ' | '))
        check('All strings' in txt and 'Outdoor String 1' in txt and 'Outdoor String 2' in txt, 'All strings / String 1 / String 2 choices shown')
        await page.screenshot(path='shots/s02-two-strings.png', full_page=True)
        # all strings: color goes to both
        await page.click('.tabs button[data-tab=colors]')
        await clear(page); await page.click('#swatches button:nth-child(1)'); await page.wait_for_timeout(500)
        w = await writes(page)
        check(len(colors(w['s1'])) > 0 and colors(w['s1']) == colors(w['s2']), 'All strings: red swatch reaches both strings ' + str(colors(w['s1'])) + ' ' + str(colors(w['s2'])))
        # select string 2 only
        await page.click('.tabs button[data-tab=home]')
        await page.click('#strList .strPick[data-id="id-s2"]'); await page.wait_for_timeout(300)
        check(await page.evaluate('__lightRemote.S.strSel') == 'id-s2', 'tapping Outdoor String 2 selects it')
        await page.click('.tabs button[data-tab=colors]')
        await clear(page); await page.click('#swatches button:nth-child(8)'); await page.wait_for_timeout(500)
        w = await writes(page)
        check(len(colors(w['s1'])) == 0 and len(colors(w['s2'])) > 0, 'String 2 only: blue goes to string 2, not string 1')
        await clear(page); await page.evaluate("document.getElementById('bri2').value=30; document.getElementById('bri2').dispatchEvent(new Event('input'))"); await page.wait_for_timeout(500)
        w = await writes(page)
        check(len(w['s1']) == 0 and len(w['s2']) > 0, 'String 2 only: brightness goes to string 2 only')
        await page.click('.tabs button[data-tab=home]')
        await clear(page); await page.click('#powerBtn'); await page.wait_for_timeout(500)
        w = await writes(page); print('   power s1', cmds(w['s1']), 's2', cmds(w['s2']))
        check(len(w['s1']) == 0 and len(w['s2']) > 0, 'String 2 only: power goes to string 2 only')
        await page.screenshot(path='shots/s03-string2-only.png', full_page=True)
        # string 1 only
        await page.click('#strList .strPick[data-id="id-s1"]'); await page.wait_for_timeout(300)
        await clear(page); await page.click('#seaDots button:nth-child(1)'); await page.wait_for_timeout(600)
        w = await writes(page)
        check(len(w['s1']) > 0 and len(w['s2']) == 0, 'String 1 only: Seahawks Navy goes to string 1 only')
        # themes follow selection
        await page.click('.tabs button[data-tab=themes]')
        await clear(page); await page.click('#themes .theme:nth-child(2)'); await page.wait_for_timeout(1200)
        w = await writes(page)
        check(len(w['s1']) > 0 and len(w['s2']) == 0, 'String 1 only: theme effect goes to string 1 only')
        await page.click('.tabs button[data-tab=home]')
        # all again, theme goes to both
        await page.click('#strList .strPick[data-id="all"]'); await page.wait_for_timeout(300)
        await page.click('.tabs button[data-tab=themes]')
        await clear(page); await page.click('#themes .theme:nth-child(3)'); await page.wait_for_timeout(1200)
        w = await writes(page)
        check(len(w['s1']) > 0 and len(w['s2']) > 0, 'All strings: theme effect goes to both')
        await page.click('.tabs button[data-tab=home]')
        # Game Day test flash with String 2 selected: both strings flash
        await page.click('#strList .strPick[data-id="id-s2"]'); await page.wait_for_timeout(200)
        await page.evaluate("__lightRemote.S.gdPic = false")
        await clear(page); await page.click('#gdTestFg'); await page.wait_for_timeout(6500)
        w = await writes(page)
        c1, c2 = colors(w['s1']), colors(w['s2'])
        print('   flash s1', c1[:6], 's2', c2[:6])
        check(len(c1) >= 3 and len(c2) >= 3, 'Game Day test flash reaches both strings even when String 2 is selected')
        await page.wait_for_timeout(1500)
        check(await page.evaluate('__lightRemote.S.strSel') == 'id-s2', 'selection unchanged after flash')
        # rename
        await page.evaluate("window.__promptVal = 'Back fence'")
        await page.click('#strList .strRow:nth-of-type(2) .strEdit'); await page.wait_for_timeout(300)
        txt = await page.inner_text('#strList'); check('Back fence' in txt, 'rename works: ' + txt.replace('\n', ' | '))
        # reload: remembered via getDevices
        await page.evaluate("window.__granted = ['s1', 's2']")
        # persist granted list across reload
        await ctx.add_init_script(MOCK + " window.__granted = ['s1','s2'];")
        await page.reload(); await page.wait_for_timeout(3000)
        S = await page.evaluate('JSON.stringify(__lightRemote.S.strings)')
        live = await page.evaluate('[__lightRemote.B.connected, ...[]]')
        conn = await page.evaluate("document.querySelectorAll('#strList .strPick.live').length")
        print('   after reload', S, 'live chips', conn, await page.inner_text('#connText'))
        check(conn >= 2, 'both strings reconnect after reload')
        check('Back fence' in S, 'rename remembered after reload')
        # forget string 2
        await page.click('#strList .strDrop >> nth=1'); await page.wait_for_timeout(400)
        S = await page.evaluate('JSON.stringify(__lightRemote.S.strings)'); print('   after forget', S)
        check('id-s2' not in S and 'id-s1' in S, 'forget one string keeps the other')
        await clear(page); await page.click('#powerBtn'); await page.wait_for_timeout(400)
        await page.click('.tabs button[data-tab=colors]'); await clear(page); await page.click('#swatches button:nth-child(3)'); await page.wait_for_timeout(500)
        w = await writes(page)
        check(len(w['s1']) > 0 and len(w['s2']) == 0, 'after forgetting string 2, controls go to string 1 only')
        info = await page.inner_text('#devInfo'); print('   info', info.replace('\n', ' | '))
        check(errors == [], 'no page errors: ' + str(errors))
        print('FAILURES:', fails or 'none')
        await br.close()
asyncio.run(main())
