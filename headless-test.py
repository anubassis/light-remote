import asyncio, json
from playwright.async_api import async_playwright
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
KEY = bytes([0x34,0x52,0x2A,0x5B,0x7A,0x6E,0x49,0x2C,0x08,0x09,0x0A,0x9D,0x8D,0x2A,0x23,0xF8])
MOCK = """
window.__writes = [];
const mkChar = (uuid) => ({ uuid,
  writeValueWithoutResponse: async (b) => { window.__writes.push([uuid.slice(-2), Array.from(new Uint8Array(b.buffer||b))]); },
  writeValueWithResponse: async (b) => {}, startNotifications: async () => {},
  getDescriptor: async () => ({ readValue: async () => new DataView(new TextEncoder().encode('TR2310R012-01\\0').buffer) }) });
const svc = { getCharacteristic: async (u) => mkChar(u) };
const dev = { id: 'mock1', name: 'IDL-ABC123', addEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async () => svc, getPrimaryServices: async () => [svc] }) } };
Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => dev } });
"""
def dec(b):
    d = Cipher(algorithms.AES(KEY), modes.ECB()).decryptor(); return (d.update(bytes(b))+d.finalize()).hex(" ")
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        await page.goto('http://localhost:8765/')
        await page.wait_for_timeout(600)
        await page.screenshot(path='shots/01-home-disconnected.png', full_page=True)
        # with mock BT
        page2 = await ctx.new_page(); page2.on('pageerror', lambda e: errors.append(str(e)))
        await page2.add_init_script(MOCK)
        await page2.goto('http://localhost:8765/')
        await page2.click('#connBtn'); await page2.wait_for_timeout(2500)
        print('status:', await page2.inner_text('#connText'), '| info:', await page2.inner_text('#devInfo'))
        await page2.click('#powerBtn'); await page2.wait_for_timeout(300)
        await page2.click('#heroGo'); await page2.wait_for_timeout(3000)  # phone swap at speed 50
        await page2.screenshot(path='shots/02-home-connected-running.png', full_page=True)
        await page2.click('#heroGo'); await page2.wait_for_timeout(300)
        w = await page2.evaluate('window.__writes'); await page2.evaluate('window.__writes=[]')
        print('--- power + phone swap writes (decrypted):')
        for ch, b in w: print(ch, dec(b) if ch=='00' else bytes(b).hex(' '))
        # device-side mode
        await page2.click('#runWhere button[data-v=lights]'); await page2.wait_for_timeout(200)
        await page2.click('#heroGo'); await page2.wait_for_timeout(500)
        w = await page2.evaluate('window.__writes'); await page2.evaluate('window.__writes=[]')
        print('--- on-the-lights writes:')
        for ch, b in w: print(ch, dec(b) if ch=='00' else 'PLAIN '+bytes(b).hex(' '))
        await page2.screenshot(path='shots/03-home-lights-mode.png', full_page=True)
        await page2.click('#runWhere button[data-v=phone]')
        await page2.evaluate("document.getElementById('cnt').value=12; document.getElementById('cnt').dispatchEvent(new Event('change'))")
        await page2.evaluate('window.__writes=[]')
        await page2.click('#altGo'); await page2.wait_for_timeout(4200)
        await page2.screenshot(path='shots/04-every-other.png', full_page=True)
        await page2.click('#altGo'); await page2.wait_for_timeout(300)
        w = await page2.evaluate('window.__writes')
        print('--- every-other-light writes (12 lights):')
        for ch, b in w[:14]: print(ch, dec(b) if ch=='00' else 'PLAIN '+bytes(b).hex(' '))
        print('total writes', len(w))
        for t in ['colors','effects','music','timers']:
            await page2.click(f'.tabs button[data-tab={t}]'); await page2.wait_for_timeout(250)
            await page2.screenshot(path=f'shots/tab-{t}.png', full_page=False)
        print('errors:', errors)
        await br.close()
asyncio.run(main())
