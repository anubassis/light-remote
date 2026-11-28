# Drives every per-light effect and theme through the Bluetooth mock and checks the decrypted bulk-paint frames.
import asyncio, json, sys
from playwright.async_api import async_playwright
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
KEY = bytes([0x34,0x52,0x2A,0x5B,0x7A,0x6E,0x49,0x2C,0x08,0x09,0x0A,0x9D,0x8D,0x2A,0x23,0xF8])
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/'
SRC = open('headless-test.py').read().split('MOCK = """')[1].split('"""')[0]
MOCK = SRC.replace("writeValueWithoutResponse: async (b) => {", "writeValueWithoutResponse: async (b) => { if (window.__delay) await new Promise(r => setTimeout(r, window.__delay));")
def dec(b):
    d = Cipher(algorithms.AES(KEY), modes.ECB()).decryptor(); return d.update(bytes(b))+d.finalize()
def frames(w):
    """group writes into bulk-paint frames -> list of per-light (r,g,b) lists"""
    out=[]; cur=None
    for ch,b in w:
        if ch=='00':
            d=dec(b)
            if d[1:5]==b'DOOT' and d[5]!=0x43 and d[0]==4: cur=[]
            elif d[1:6]==b'DOOTC': 
                if cur is not None: out.append(cur); cur=None
        elif ch=='0a' and cur is not None:
            bb=bytes(b)
            for j in range(2,len(bb),7):
                if j+6<len(bb): cur.extend([tuple(bb[j+2:j+5])]*bb[j+1])
    return out
def sym(c):
    return {(204,0,0):'R',(0,204,0):'G',(0,0,204):'B',(0,0,0):'-'}.get(c, '*')
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(user_agent='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36', viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); errs=[]
        page.on('pageerror', lambda e: errs.append(str(e))); page.on('console', lambda m: m.type=='error' and errs.append(m.text))
        await page.add_init_script(MOCK)
        await page.goto(BASE); await page.click('#connBtn'); await page.wait_for_timeout(2300)
        await page.evaluate("var i=document.querySelector('.cntIn'); i.value=12; i.dispatchEvent(new Event('change'))")
        await page.evaluate("document.getElementById('speed3').value=90; document.getElementById('speed3').dispatchEvent(new Event('input'))")
        await page.click('#bri') if False else None
        await page.evaluate("var b=document.getElementById('bri'); b.value=80; b.dispatchEvent(new Event('input'))")
        # --- Stripes with 3 lights per color, chase
        await page.click('.tabs button[data-tab=home]')
        await page.evaluate("document.querySelector('#grpBig button[data-k=\"3\"]').click(); document.querySelector('#motion button[data-v=\"still\"]').click()")
        await page.evaluate('window.__writes=[]'); await page.click('#altGo'); await page.wait_for_timeout(900)
        f = frames(await page.evaluate('window.__writes'))
        print('Stripes 3 still   :', ''.join(map(sym, f[0])), '| frames', len(f))
        assert ''.join(map(sym, f[0])) == 'RRRGGGRRRGGG'
        await page.evaluate("document.querySelector('#motion button[data-v=\"chase\"]').click()"); await page.evaluate('window.__writes=[]'); await page.wait_for_timeout(1500)
        f = frames(await page.evaluate('window.__writes')); print('Stripes 3 chase   :', [''.join(map(sym, x)) for x in f[:4]])
        assert len(f) >= 3 and f[0] != f[1]
        # 3 colors in stripe sequence
        await page.evaluate("document.querySelector('#heroChips .add').click()") if False else None
        await page.evaluate("window.__lightRemote.S.palette=['#ff0000','#00ff00','#0000ff']"); await page.evaluate('window.__writes=[]'); await page.evaluate("document.querySelector('#motion button[data-v=\"still\"]').click()"); await page.wait_for_timeout(600)
        f = frames(await page.evaluate('window.__writes')); print('Stripes 3 x 3 col :', ''.join(map(sym, f[-1])))
        await page.evaluate("window.__lightRemote.S.palette=['#ff0000','#00ff00']")
        await page.click('#altGo'); await page.wait_for_timeout(300)
        # --- every per-light effect
        res = {}
        for k in ['theater','sparkle','candycane','rainbowscroll','gradient','wipe','comet','breathing']:
            await page.evaluate('window.__writes=[]')
            await page.evaluate(f"document.querySelector('#pxFx .fx[data-k=\"{k}\"]').click()"); await page.wait_for_timeout(1400)
            w = await page.evaluate('window.__writes'); fr = frames(w)
            nl = {len(x) for x in fr}
            if k == 'breathing': res[k] = f'{sum(1 for ch,b in w if ch=="00" and dec(b)[1:5]==b"SGLS")} colour writes'
            else: res[k] = f'{len(fr)} frames, lights/frame {nl}, sample {"".join(map(sym, fr[1]))[:12] if len(fr)>1 else ""}'
            if k != 'breathing': assert fr and nl == {12}, (k, nl)
            await page.evaluate(f"document.querySelector('#pxFx .fx[data-k=\"{k}\"]').click()"); await page.wait_for_timeout(250)
        for k,v in res.items(): print(f'{k:14}', v)
        # --- every theme applies and starts
        ok=0
        await page.click('.tabs button[data-tab=themes]'); await page.wait_for_timeout(200)
        await page.screenshot(path='shots/08-themes-tab.png')
        for i in range(14):
            await page.evaluate('window.__writes=[]')
            await page.evaluate(f"document.querySelectorAll('#themes .theme')[{i}].click()"); await page.wait_for_timeout(1100)
            w = await page.evaluate('window.__writes'); name = await page.evaluate(f"window.__px.THEMES[{i}].name"); fx = await page.evaluate(f"window.__px.THEMES[{i}].fx")
            wrote = len(w) > 2; ok += wrote
            print(f'theme {name:18} fx={fx:14} writes={len(w)}', 'OK' if wrote else 'NO WRITES')
        assert ok == 14
        await page.evaluate("document.querySelector('#altGo').click()") if False else None
        # --- Bluetooth limit: slow mock link + very fast speed
        await page.evaluate("window.__delay = 25"); await page.evaluate("var i=document.querySelector('.cntIn'); i.value=100; i.dispatchEvent(new Event('change'))")
        await page.evaluate("document.getElementById('speed3').value=100; document.getElementById('speed3').dispatchEvent(new Event('input'))")
        await page.click('.tabs button[data-tab=home]')
        await page.evaluate("document.querySelector('#grpBig button[data-k=\"3\"]').click(); document.querySelector('#motion button[data-v=\"chase\"]').click()")
        await page.evaluate("var b=document.getElementById('altGo'); if(b.textContent==='Start') b.click()"); await page.wait_for_timeout(4500)
        note = await page.inner_text('#btNote'); vis = await page.is_visible('#btNote'); print('limit note visible:', vis, '|', note)
        assert vis
        await page.locator('#btNote').scroll_into_view_if_needed(); await page.screenshot(path='shots/09-stripes-limit.png')
        await page.evaluate("window.__delay = 0; var i=document.querySelector('.cntIn'); i.value=12; i.dispatchEvent(new Event('change'))")
        await page.evaluate("document.getElementById('speed3').value=10; document.getElementById('speed3').dispatchEvent(new Event('input'))"); await page.wait_for_timeout(2500)
        print('limit note after slowing down visible:', await page.is_visible('#btNote'))
        await page.evaluate("window.scrollTo(0,0)"); await page.screenshot(path='shots/10-home-stripes.png')
        await page.click('.tabs button[data-tab=effects]'); await page.screenshot(path='shots/11-effects.png', full_page=True)
        print('errors:', errs); assert not errs
        await br.close()
asyncio.run(main())
