import asyncio, json, sys, time
from playwright.async_api import async_playwright
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
KEY = bytes([0x34,0x52,0x2A,0x5B,0x7A,0x6E,0x49,0x2C,0x08,0x09,0x0A,0x9D,0x8D,0x2A,0x23,0xF8])
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/'
MOCK = open('headless-test.py').read().split('MOCK = """')[1].split('"""')[0]
def dec(b):
    d = Cipher(algorithms.AES(KEY), modes.ECB()).decryptor(); return d.update(bytes(b))+d.finalize()
def ev(sea, opp, state='in', per=2, clock='8:30'):
    return {'id':'999','date':'2026-11-29T21:25:00Z','shortName':'SEA @ SF','competitions':[{'status':{'displayClock':clock,'period':per,'type':{'state':state,'name':'STATUS_IN_PROGRESS','shortDetail':'x'}},
      'competitors':[{'homeAway':'home','score':str(opp),'team':{'abbreviation':'SF'}},{'homeAway':'away','score':str(sea),'team':{'abbreviation':'SEA'}}]}]}
SEQ = [ev(7,7)]*3 + [ev(14,7)]*7 + [ev(17,7)]*4 + [ev(17,10)]*3 + [ev(18,10)]*3 + [ev(18,10,'post',4,'0:00')]*3  # baseline, same, TD, same, FG, opp FG, PAT only, final
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        n = {'i': 0}
        async def route(r):
            i = min(n['i'], len(SEQ)-1); n['i'] += 1
            await r.fulfill(status=200, headers={'access-control-allow-origin':'*'}, content_type='application/json', body=json.dumps({'events':[SEQ[i]]}))
        await page.route('**/site.api.espn.com/**', route)
        await page.add_init_script(MOCK)
        await page.goto(BASE + '?poll=2')
        await page.click('#connBtn'); await page.wait_for_timeout(2500)
        await page.click('#heroGo'); await page.wait_for_timeout(500)       # Red & Green swap running -> must resume after flash
        await page.evaluate('window.__writes=[]')
        t0 = time.time(); await page.click('#gdGo')
        log = []
        last_n = 0
        for _ in range(75):
            await page.wait_for_timeout(1000)
            txt = (await page.inner_text('#gdScore')).replace('\n',' ') + ' | ' + await page.inner_text('#gdSub')
            w = await page.evaluate('window.__writes')
            # summarise strobes: count colour packets that are navy-boost / green
            cols = []
            for ch,b in w:
                if ch=='00':
                    d = dec(b)
                    if d[1:5]==b'SGLS': cols.append(tuple(d[9:12]))
                    elif d[:5]==b'\x05TURN': cols.append('PWR%d'%d[5])
            log.append((round(time.time()-t0), txt, len(cols)))
            if n['i'] > len(SEQ)-1 and time.time()-t0 > 8: break
        await page.screenshot(path='shots/05-gameday.png', full_page=False)
        prev = None
        for t,txt,c in log:
            if t % 3 == 0: print(t, txt, 'colour-writes so far:', c)
            prev = txt
        w = await page.evaluate('window.__writes'); navy = [dec(b) for ch,b in w if ch=='00' and dec(b)[1:5]==b'SGLS']
        navy_n = sum(1 for d in navy if tuple(d[9:12])==(0,13,31)); green_n = sum(1 for d in navy if tuple(d[9:12])==(13,23,5))
        print('navy(0,110,255 -> 5bit 0,13,31) writes', navy_n, '| green(105,190,40 -> 13,23,5) writes', green_n)
        # restore check: final writes should be red/green again
        print('last 4 colour writes:', [tuple(d[9:12]) for d in navy[-4:]])
        print('opp dim-pulse writes (3,0,0):', sum(1 for d in navy if tuple(d[9:12])==(3,0,0)))
        print('errors:', errs)
        await br.close()
asyncio.run(main())
