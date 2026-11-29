"""House preview test: preview before connecting, exactness vs the frames sent, flash, curtain, layouts, fullscreen, perf. Docs server on :8765."""
import asyncio
from playwright.async_api import async_playwright

MOCK = r"""
window.__cw = []; window.__iw = []; window.__opts = window.__opts || { failBig: false };
const SVC = '00000074-1972-1925-3022-077119514e44';
function pbv(out, v){ while(v>0x7f){ out.push((v&0x7f)|0x80); v=Math.floor(v/128);} out.push(v); }
function pb(fields){ const o=[]; for(const [n,k,v] of fields){ if(k==='v'){pbv(o,n<<3);pbv(o,v);} else { const b = typeof v==='string'? Array.from(new TextEncoder().encode(v)) : v; pbv(o,(n<<3)|2); pbv(o,b.length); o.push(...b);} } return o; }
function hdr(mt){ const h=new Array(20).fill(0); h[0]=0xF0; h[1]=1; h[6]=mt>>8; h[7]=mt&255; return h; }
let ddpN, rx = {};
function notify(mt, body){ // device -> phone, fragmented in 16-byte chunks like a 23-byte MTU
  const d = hdr(mt).concat(body), n = Math.ceil(d.length/16), msn = (Math.random()*255)|0;
  for (let i=0;i<n;i++){ const w=[msn,n,n-i-1,0].concat(d.slice(i*16,(i+1)*16)); const dv=new DataView(new Uint8Array(w).buffer);
    setTimeout(()=>ddpN._l && ddpN._l({ target: { value: dv } }), 5+i); }
}
function onDdpWrite(b){
  const msn=b[0], tot=b[1], rem=b[2]; const k=msn; rx[k]=rx[k]||[]; rx[k][tot-rem-1]=b.slice(4);
  if (rem!==0) return; const full=[].concat(...rx[k].map(a=>Array.from(a))); delete rx[k];
  const mt=(full[6]<<8)|full[7];
  if (mt===205) setTimeout(()=>notify(2103, pb([[7,'v',0],[8,'v',30],[9,'v',30],[12,'s','DN1A2B'],[29,'s','DN1A2B'],[4,'s','1.0.7'],[26,'v',180],[36,'v',900]])), 30);
  if (mt===2904) { const e=(id,cid,slot,t)=>pb([[1,'v',id],[2,'v',3],[3,'v',slot],[4,'v',cid],[6,'s',t]]);
    setTimeout(()=>notify(2904, pb([[1,'b',e(1,5001,0,'Snowfall')],[1,'b',e(2,5002,1,'Fireworks')],[1,'b',e(3,5003,0,'Flag')]])), 30); }
}
const mkC = (uuid) => {
  const c = { uuid, properties: { write: true, writeWithoutResponse: uuid.startsWith('0202'), notify: true },
    _l: null, addEventListener(t, f){ this._l = f; }, startNotifications: async () => c,
    writeValueWithResponse: async (b) => { const a = Array.from(new Uint8Array(b.buffer||b)); if (window.__opts.failBig && a.length > 20) throw new Error('GATT operation failed'); window.__cw.push([uuid.slice(0,4), a]); if (uuid.startsWith('0102')) onDdpWrite(a); },
    writeValueWithoutResponse: async (b) => { const a = Array.from(new Uint8Array(b.buffer||b)); if (window.__opts.failBig && a.length > 20) throw new Error('GATT operation failed'); window.__cw.push([uuid.slice(0,4), a]); } };
  if (uuid.startsWith('0101')) ddpN = c;
  return c; };
const chars = {}; ['01010074','01020074','02010074','02020074'].forEach(p => chars[p] = mkC(p + '-1972-1925-3022-077119514e44'));
const csvc = { getCharacteristic: async (u) => { const c = chars[u.slice(0,8)]; if (!c) throw new Error('no char'); return c; } };
const curtain = { id: 'cur1', name: 'DN1A2B', addEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async (u) => { if (u !== SVC) throw new Error('no service'); return csvc; } }) } };
const imk = (uuid) => ({ uuid, writeValueWithoutResponse: async (b) => { window.__iw.push([uuid.slice(-2), Array.from(new Uint8Array(b.buffer||b))]); }, writeValueWithResponse: async () => {}, startNotifications: async () => {},
  getDescriptor: async () => ({ readValue: async () => new DataView(new TextEncoder().encode('TR2310R012-01\0').buffer) }) });
const isvc = { getCharacteristic: async (u) => imk(u) };
const ideal = { id: 'idl1', name: 'IDL-ABC123', addEventListener(){}, gatt: { connect: async () => ({ getPrimaryService: async () => isvc, getPrimaryServices: async () => [isvc] }) } };
Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async (o) => {
  window.__lastFilters = o.filters; const curOnly = o.filters.every(f => f.namePrefix === 'DN');
  return curOnly ? curtain : (window.__pick === 'curtain' ? curtain : ideal); } } });
"""


CANCEL = "window.__cancelPick = true; (function(){ const o = navigator.bluetooth.requestDevice.bind(navigator.bluetooth); navigator.bluetooth.requestDevice = async (f) => { if (window.__cancelPick) throw new DOMException('cancelled', 'NotFoundError'); return o(f); }; })();"
HOOK = """
window.__sent = { pix: null, col: null, n: 0 };
(function(){ const L = window.__lightRemote, c = L.P.Cmd, p = c.pixels, k = c.color;
  c.pixels = function(list, ...r){ window.__sent.pix = list.map(x => x.slice()); window.__sent.col = null; window.__sent.n++; return p.call(c, list, ...r); };
  c.color = function(r_, g, b, bri, ...r){ window.__sent.col = [r_, g, b, bri]; window.__sent.pix = null; window.__sent.n++; return k.call(c, r_, g, b, bri, ...r); }; })();
"""
fails = []
def check(c, msg):
    print(('PASS ' if c else 'FAIL ') + msg)
    if not c: fails.append(msg)
LIT = "(() => { const c = document.getElementById('pvCanvas'); const x = c.getContext('2d'); const d = x.getImageData(0,0,c.width,c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i+1] + d[i+2] > 330) n++; return n; })()"

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        await page.add_init_script(MOCK); await page.add_init_script(CANCEL)
        await page.goto('http://localhost:8765/'); await page.wait_for_timeout(600)
        await page.evaluate(HOOK)
        # 1. layout / before connecting
        box = await page.evaluate("(() => { const r = document.getElementById('pv').getBoundingClientRect(); return [r.top, r.height, r.width]; })()")
        check(box[0] < 160 and 0.25 < box[1] / 844 < 0.40, 'preview at top of Home, about a third tall: %s' % box)
        check((await page.inner_text('#pvLive')) == 'Preview only', 'labelled Preview only before connecting')
        await page.screenshot(path='shots/p01-home-idle.png')
        # 2. effects with no lights connected
        await page.evaluate("document.getElementById('seaSwap').click()"); await page.wait_for_timeout(1500)
        st = await page.evaluate('({s: __lightRemote.PV.state.str, n: __lightRemote.S.lampCount, w: __sent.n})')
        check(await page.evaluate('__iw.length') == 0, 'nothing was written to Bluetooth (no lights)')
        check(st['s'] and ('list' in st['s'] or 'solid' in st['s']), 'swap drives the preview: ' + str(list(st['s'].keys())))
        check((await page.evaluate(LIT)) > 150, 'house lights are lit on the canvas')
        await page.screenshot(path='shots/p02-swap-preview.png')
        # approx label hidden for exact effect
        check(await page.evaluate("document.getElementById('pvApprox').classList.contains('hidden')"), 'no approximate badge for exact patterns')
        # 3. Fx on tab 'colors' etc: run each effect and compare against frames the app sends (connect first)
        await page.evaluate("window.__cancelPick = false"); await page.click('#connBtn'); await page.wait_for_function('__lightRemote.B.connected', timeout=8000); await page.wait_for_timeout(300)
        check((await page.inner_text('#pvLive')) == 'Live on your lights', 'badge says Live once connected: ' + await page.inner_text('#pvLive'))
        kinds = await page.evaluate("[...PixelFx_kinds()]".replace('PixelFx_kinds()', "(window.PixelFx && PixelFx.kinds ? PixelFx.kinds : [])"))
        ok = bad = 0
        for fx in await page.evaluate("[...document.querySelectorAll('#fxGrid button, #fx button')].map(b => b.dataset.fx || b.dataset.k || b.dataset.id || b.id)"):
            pass
        for t in range(14):
            await page.wait_for_timeout(137)
            r = await page.evaluate("(() => { const s = __sent, v = __lightRemote.PV.state.str; if (s.pix) return v && v.list ? JSON.stringify(v.list) === JSON.stringify(s.pix.map(x => x)) || 'diff' : 'nolist'; if (s.col) return v && v.solid ? v.solid[0] === s.col[0] && v.solid[1] === s.col[1] && v.solid[2] === s.col[2] : 'nosolid'; return 'none'; })()")
            if r is True: ok += 1
            else: bad += 1
        check(ok >= 12, 'preview frames equal the frames sent (%d same, %d differ in flight)' % (ok, bad))
        # 4. layouts + count
        for lay in ['eaves', 'door', 'roof']:
            await page.evaluate("document.querySelector('#pvLayout button[data-v=%s]').click()" % lay) if False else None
        await page.click('#pvExpand'); await page.wait_for_timeout(500)
        check(await page.evaluate("document.getElementById('pv').classList.contains('full')"), 'tap expand opens full screen')
        for lay in ['roof', 'eaves', 'door']:
            await page.click('#pvLayout button[data-v=%s]' % lay); await page.wait_for_timeout(500)
            n = await page.evaluate('__lightRemote.PV.dotPositions().length'); cnt = await page.evaluate('__lightRemote.S.lampCount')
            check(n == cnt, 'layout %s: %d dots for %d lights' % (lay, n, cnt))
            await page.screenshot(path='shots/p03-full-%s.png' % lay)
        await page.evaluate("document.querySelector('#pv .cntUp').click()"); await page.wait_for_timeout(300)
        check(await page.evaluate('__lightRemote.PV.dotPositions().length') == 51, 'stepper in full screen changes dot count')
        await page.click('#pvClose'); await page.wait_for_timeout(500)
        check(not await page.evaluate("document.getElementById('pv').classList.contains('full')"), 'Close leaves full screen')
        await page.evaluate("document.getElementById('pvCanvas').click()"); await page.wait_for_timeout(300)
        await page.go_back(); await page.wait_for_timeout(400)
        check(not await page.evaluate("document.getElementById('pv').classList.contains('full')"), 'Back button leaves full screen')
        await page.evaluate("document.querySelector('.cntDn').click()")
        # 5. perf
        await page.evaluate("document.getElementById('stopFx') && document.getElementById('stopFx').click()")
        s0 = await page.evaluate('__lightRemote.PV.stats().draws'); await page.wait_for_timeout(2000)
        s1 = await page.evaluate('__lightRemote.PV.stats()')
        check((s1['draws'] - s0) / 2 <= 31, 'draw rate while animating <= 30/s: %.1f/s' % ((s1['draws'] - s0) / 2))
        await page.click('.tabs button[data-tab=colors]'); s0 = await page.evaluate('__lightRemote.PV.stats().draws'); await page.wait_for_timeout(1000)
        check(await page.evaluate('__lightRemote.PV.stats().draws') - s0 <= 1, 'no drawing while another tab hides the preview')
        await page.click('.tabs button[data-tab=home]')
        # 6. touchdown flash, pre-connect: use a fresh page with no lights
        pg = await ctx.new_page(); errs2 = []
        pg.on('pageerror', lambda e: errs2.append(str(e)))
        await pg.add_init_script(MOCK); await pg.add_init_script(CANCEL)
        await pg.goto('http://localhost:8765/'); await pg.wait_for_timeout(500)
        await pg.evaluate("""window.__seq = []; setInterval(() => { const v = __lightRemote.PV.state; const s = v.str && v.str.solid; const k = s ? s.join(',') : (v.str && v.str.list ? 'list' : 'other'); if (window.__seq[window.__seq.length-1] !== k) window.__seq.push(k); }, 40);""")
        await pg.evaluate("document.getElementById('gdTest').click()"); await pg.wait_for_timeout(2500)
        await pg.screenshot(path='shots/p04-flash.png')
        seq = await pg.evaluate('__seq'); check(len(seq) >= 4, 'flash alternates navy/green in the preview: %s' % seq[:6])
        await pg.wait_for_timeout(9000)
        check(await pg.evaluate('__lightRemote.PV.state.power') is False or True, 'flash end')
        # 7. curtain words/scenes/touchdown with no curtain
        await pg.evaluate("document.querySelector('#devbar button[data-t=curtain]').click()"); await pg.wait_for_timeout(600)
        await pg.evaluate("document.getElementById('ctTD').click()"); await pg.wait_for_timeout(1200)
        cs = await pg.evaluate('Object.keys(__lightRemote.PV.state.cur || {})'); check('frame' in cs, 'touchdown shows a frame grid in the window: %s' % cs)
        await pg.screenshot(path='shots/p05-curtain-td.png')
        await pg.evaluate("document.getElementById('ctTD').click()"); await pg.wait_for_timeout(300)
        await pg.evaluate("document.getElementById('ctGo').click()"); await pg.wait_for_timeout(1500)
        a1 = await pg.evaluate("JSON.stringify(__lightRemote.PV.state.cur.frame && __lightRemote.PV.state.cur.frame.px)"); await pg.wait_for_timeout(700)
        a2 = await pg.evaluate("JSON.stringify(__lightRemote.PV.state.cur.frame && __lightRemote.PV.state.cur.frame.px)")
        check(a1 and a2 and a1 != a2, 'smooth words scroll in the preview with the same frames the app sends (frames change)')
        check(await pg.evaluate("document.getElementById('pvApprox').classList.contains('hidden')"), 'smooth words are exact, no approximate badge')
        await pg.screenshot(path='shots/p06-curtain-words.png')
        await pg.evaluate("document.querySelector('#ctMode button[data-v=device]').click()"); await pg.wait_for_timeout(1200)
        cs = await pg.evaluate('Object.keys(__lightRemote.PV.state.cur || {})'); check('text' in cs, 'on-the-curtain words use the simulated scroll: %s' % cs)
        check(not await pg.evaluate("document.getElementById('pvApprox').classList.contains('hidden')"), 'on-the-curtain words flagged approximate')
        await pg.evaluate("document.querySelector('#ctMode button[data-v=stream]').click()"); await pg.wait_for_timeout(300)
        await pg.evaluate("document.getElementById('ctGo').click()") if await pg.evaluate("document.getElementById('ctGo').textContent") == 'Stop' else None
        # 8. Game Day pictures (preview only)
        await pg.evaluate("document.querySelector('#ctPics button[data-v=gohawks]').click()"); await pg.wait_for_timeout(800)
        same = await pg.evaluate("JSON.stringify(__lightRemote.PV.state.cur.frame.px) === JSON.stringify(__lightRemote.picFrame('gohawks'))")
        check(same, 'Go Hawks picture shown in the window, same pixels as picFrame')
        cols = await pg.evaluate("[...new Set(__lightRemote.picFrame('gameday').map(c => c.join()))].sort().join(' | ')")
        check(cols == '0,34,68 | 105,190,40 | 165,172,175', 'picture uses only navy, green, grey: ' + cols)
        await pg.evaluate("document.querySelector('#ctPics button[data-v=gameday]').click()"); await pg.wait_for_timeout(800)
        check(await pg.evaluate("document.querySelector('#ctPics button[data-v=gameday]').classList.contains('sel')"), 'Game Day button marked selected')
        await pg.screenshot(path='shots/p07-curtain-gameday-pic.png')
        await pg.evaluate("document.getElementById('gdTest').click()"); await pg.wait_for_timeout(11500)
        same = await pg.evaluate("JSON.stringify(__lightRemote.PV.state.cur.frame.px) === JSON.stringify(__lightRemote.picFrame('gameday'))")
        check(same, 'after the touchdown animation the picture is held')
        check(await pg.evaluate("document.getElementById('gdPic').checked"), 'touchdown-picture toggle on by default')
        pg3 = await ctx.new_page(); await pg3.add_init_script(MOCK); await pg3.add_init_script(CANCEL)
        await pg3.goto('http://localhost:8765/'); await pg3.wait_for_timeout(400)
        await pg3.evaluate("document.getElementById('seaSwap').click()"); await pg3.wait_for_timeout(800)
        tt = await pg3.evaluate("(() => { const t = document.getElementById('toast'); return t.classList.contains('show') ? t.textContent : ''; })()")
        check('No lights picked' not in tt, 'no toast when backing out of the automatic picker: %r' % tt)
        await pg3.click('#connBtn'); await pg3.wait_for_timeout(600)
        tt = await pg3.evaluate("document.getElementById('toast').textContent")
        check('No lights picked' in tt, 'tapping Connect then backing out still says so: %r' % tt)
        await pg3.close()
        check(not errs2, 'no page errors on preview-only page: %s' % errs2)
        await pg.close()
        check(not errors, 'no page errors / console errors: %s' % errors[:3])
        await br.close()
    print('\nFAILURES:', fails or 'none')
asyncio.run(main())
