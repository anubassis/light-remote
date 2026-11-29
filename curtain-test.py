"""Curtain (SmartDawn) end-to-end test with a mocked Web Bluetooth curtain + iDeal string. Run with the docs/ server on :8765."""
import asyncio, json, sys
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

def reassemble(writes, ch):
    out, parts = [], {}
    for c, b in writes:
        if c != ch or len(b) == 4 and not any(b): continue
        msn, tot, rem, typ = b[:4]
        parts.setdefault(msn, [None]*tot)[tot-rem-1] = bytes(b[4:])
        if rem == 0:
            out.append((typ, b''.join(p for p in parts.pop(msn) if p)))
    return out

def pbdec(b):
    f, i = {}, 0
    def rv():
        nonlocal i
        r, s = 0, 0
        while True:
            x = b[i]; i += 1; r |= (x & 0x7f) << s; s += 7
            if not x & 0x80: return r
    while i < len(b):
        k = rv(); no, wt = k >> 3, k & 7
        if wt == 0: v = rv()
        elif wt == 2: n = rv(); v = b[i:i+n]; i += n
        else: break
        f.setdefault(no, []).append(v)
    return f

def packed(v):
    out, i, r, s = [], 0, 0, 0
    for x in v:
        r |= (x & 0x7f) << s; s += 7
        if not x & 0x80: out.append(r); r, s = 0, 0
    return out

def msgs(writes):
    res = []
    for typ, d in reassemble(writes, '0102'):
        assert d[0] == 0xF0 and d[1] == 4, d[:2]
        res.append(((d[6] << 8) | d[7], pbdec(d[20:])))
    return res

def frames(writes):
    """decode BIN restore chunks into 30x30 grids"""
    grids, grid = [], None
    for typ, d in reassemble(writes, '0202'):
        assert typ == 4, typ
        sx, sy, nc = d[0], d[1], d[2]
        pal = [tuple(d[3+k*3:6+k*3]) for k in range(nc)]
        if sx == 0 and sy == 0:
            grid = [[None]*30 for _ in range(30)]; grids.append(grid)
        pos = sx*30 + sy; i = 3 + nc*3
        while i < len(d):
            bb = d[i]; i += 1; idx, cnt = bb >> 4, bb & 15
            if cnt == 0:
                while True:
                    x = d[i]; i += 1
                    if x == 255: cnt += 127
                    else: cnt += x; break
            for _ in range(cnt):
                X, Y = divmod(pos, 30); grid[Y][X] = pal[idx]; pos += 1
    return grids

NAMES = {205:'SHAKE',2103:'INFO',2514:'POWER_ON',2515:'POWER_OFF',2509:'BRIGHT',2523:'SPEED',2604:'NEXT',2605:'PREV',2606:'PLAY',2628:'COLOR',2701:'DOODLE_START',2718:'TEXT',2904:'EFFECTS',2410:'UI_START',2411:'UI_END',2101:'LOGIN'}
def show(ms): return ' '.join(NAMES.get(m, str(m)) for m, _ in ms)
fails = []
def check(c, msg):
    print(('PASS ' if c else 'FAIL ') + msg)
    if not c: fails.append(msg)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        errors = []
        page = await ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script(MOCK)
        await page.goto('http://localhost:8765/')
        await page.wait_for_timeout(500)
        await page.screenshot(path='shots/c01-home-switcher.png')
        # 1. connect curtain from the switcher
        await page.click('#devbar button[data-t=curtain]'); await page.wait_for_timeout(1500)
        st = await page.inner_text('#connText'); sub = await page.inner_text('#curtainSub')
        check(st == 'Connected', 'curtain connected via switcher: ' + st)
        check('30 × 30' in sub, 'grid size from DeviceInfoNotify: ' + sub)
        filt = await page.evaluate('window.__lastFilters')
        check(filt == [{'namePrefix': 'DN'}], 'curtain picker filters only DN* names')
        w = await page.evaluate('__cw'); ms = msgs(w)
        check(ms and ms[0][0] == 205, 'handshake first: ' + show(ms))
        check(any(m == 2904 for m, _ in ms), 'asks for the scene list')
        check(all(len(b) <= 184 for _, b in w), 'writes <= 184 bytes')
        await page.screenshot(path='shots/c02-home-curtain.png', full_page=True)
        # 2. power
        await page.evaluate('__cw=[]'); await page.click('#powerBtn'); await page.wait_for_timeout(300)
        ms = msgs(await page.evaluate('__cw')); check([m for m, _ in ms] == [2514], 'power on: ' + show(ms))
        # 3. solid color from Colors tab
        await page.click('.tabs button[data-tab=colors]'); await page.evaluate('__cw=[]')
        await page.click('#swatches button:nth-child(1)'); await page.wait_for_timeout(300)
        ms = msgs(await page.evaluate('__cw'))
        col = [f for m, f in ms if m == 2628]
        check(show(ms) == 'UI_END COLOR' and col and col[0][1][0] == 1 and packed(col[0][2][0]) == [0xff0000], 'red swatch -> UI_END + SetColorModeExt mode 1 [ff0000]: ' + show(ms))
        # 4. brightness
        await page.evaluate('__cw=[]'); await page.evaluate("var b=document.getElementById('bri2'); b.value=50; b.dispatchEvent(new Event('input'))"); await page.wait_for_timeout(400)
        ms = msgs(await page.evaluate('__cw')); br_ = [f for m, f in ms if m == 2509]
        check(br_ and br_[-1][1][0] == 128, 'brightness 50% -> 2509 i1=128: ' + show(ms))
        await page.evaluate("var b=document.getElementById('bri2'); b.value=80; b.dispatchEvent(new Event('input'))"); await page.wait_for_timeout(300)
        # 5. hero phone swap
        await page.click('.tabs button[data-tab=home]'); await page.evaluate('__cw=[]')
        await page.click('#heroGo'); await page.wait_for_timeout(3200); await page.click('#heroGo'); await page.wait_for_timeout(300)
        ms = msgs(await page.evaluate('__cw')); cols = [packed(f[2][0])[0] for m, f in ms if m == 2628]
        check(len(cols) >= 3 and 0xff0000 in cols and 0x00ff00 in cols, f'phone swap alternates on curtain: {len(cols)} color msgs')
        # 6. on the lights
        await page.click('#runWhere button[data-v=lights]'); await page.evaluate('__cw=[]'); await page.click('#heroGo'); await page.wait_for_timeout(400)
        ms = msgs(await page.evaluate('__cw')); m3 = [f for m, f in ms if m == 2628]
        check(m3 and m3[-1][1][0] == 3 and packed(m3[-1][2][0]) == [0xff0000, 0x00ff00] and m3[-1][6][0] > 0, 'on-the-lights -> mode 3 [red, green] with duration: ' + show(ms))
        lsr = await page.is_visible('#lightsStyleRow'); check(not lsr, 'string-light pattern pills hidden for curtain-only')
        await page.click('#heroGo'); await page.click('#runWhere button[data-v=phone]')
        # 7. stripes -> grid frames
        await page.evaluate('__cw=[]'); await page.click('#grpBig button:nth-child(3)'); await page.click('#motion button[data-v=chase]')
        await page.click('#altGo'); await page.wait_for_timeout(2500); await page.click('#altGo'); await page.wait_for_timeout(300)
        w = await page.evaluate('__cw'); ms = msgs(w); g = frames(w)
        check(any(m == 2701 for m, _ in ms), 'DOODLE_START sent before frames: ' + show(ms)[:80])
        check(len(g) >= 3, f'{len(g)} stripe frames uploaded')
        if g:
            f0 = g[0]; full = all(c is not None for row in f0 for c in row)
            vert = all(f0[y][x] == f0[0][x] for y in range(30) for x in range(30)) if full else False
            groups = [f0[0][x] for x in range(0, 9)]
            check(full and vert, 'frame covers 30x30 and stripes are vertical (column groups)')
            check(groups[0] == groups[1] == groups[2] and groups[3] == groups[4] == groups[5] and groups[0] != groups[3], 'groups of 3 columns: ' + str(groups[:6]))
            check(len(g) > 1 and g[0] != g[1], 'stripes move between frames')
        check(all(len(b) <= 184 for _, b in w), 'all writes fit')
        # 8a. scrolling words, smooth mode (default): the phone streams shifted pictures
        check(await page.evaluate("__lightRemote.S.ctMode") == 'stream', 'smooth (phone-streamed) scrolling is the default')
        await page.evaluate('__cw=[]'); await page.fill('#ctText', 'go hawks'); await page.click('#ctGo'); await page.wait_for_timeout(3500)
        check((await page.inner_text('#ctGo')) == 'Stop', 'Show turns into Stop while scrolling')
        g = frames(await page.evaluate('__cw')); ms = msgs(await page.evaluate('__cw'))
        check(not any(m == 2718 for m, _ in ms), 'smooth mode sends pictures, not the native text command')
        check(len(g) >= 8, f'smooth scroll streamed {len(g)} frames in 3.5 s')
        def shift(a, b):
            for k in range(1, 12):
                if all(a[y][x + k] == b[y][x] for y in range(30) for x in range(30 - k)): return k
            return 0
        sh = [shift(g[i], g[i+1]) for i in range(len(g) - 1)]
        moved = sum(1 for k in sh if k > 0)
        check(moved >= len(sh) * 0.8, f'each frame is the previous one shifted left ({moved} of {len(sh)}), steps {sh[:10]}')
        cols = set(c for fr in g for row in fr for c in row if c)
        check(cols <= {(105, 190, 40), (0, 20, 60)}, 'text is Seahawks green on navy only: ' + str(sorted(cols)))
        rows = [''.join('#' if g[3][y][x] == (105, 190, 40) else '.' for x in range(30)) for y in range(30)]
        print('\n'.join(rows[5:25]))
        await page.screenshot(path='shots/c06-words-scrolling.png')
        t_ms = await page.evaluate("(() => { const s = __lightRemote.S.ctSpeed; return s; })()")
        await page.evaluate("document.getElementById('ctSpeed').value = 100; document.getElementById('ctSpeed').dispatchEvent(new Event('input'))")
        await page.evaluate('__cw=[]'); await page.wait_for_timeout(2500)
        g2 = frames(await page.evaluate('__cw')); sh2 = [shift(g2[i], g2[i+1]) for i in range(len(g2) - 1)]
        avg1 = sum(sh) / max(1, len(sh)) / (3.5 / max(1, len(g))); avg2 = sum(sh2) / max(1, len(sh2)) / (2.5 / max(1, len(g2)))
        check(avg2 > avg1 * 1.5, f'speed slider speeds it up ({avg1:.1f} -> {avg2:.1f} columns per second)')
        await page.click('#ctGo'); await page.wait_for_timeout(500)
        await page.evaluate('__cw=[]'); await page.wait_for_timeout(1000)
        check(not frames(await page.evaluate('__cw')) and (await page.inner_text('#ctGo')) == 'Show', 'Stop ends the scrolling')
        # 8b. scrolling words, on-the-curtain mode (native command)
        await page.click('#ctMode button[data-v=device]')
        await page.evaluate('__cw=[]'); await page.fill('#ctText', 'go hawks'); await page.click('#ctGo'); await page.wait_for_timeout(500)
        ms = msgs(await page.evaluate('__cw')); tx = [f for m, f in ms if m == 2718]
        if tx:
            t = tx[0]; wdt, hgt = t[2][0], t[3][0]; bm = t[9][0]
            check(t[1][0] == b'GO HAWKS' and 1 <= hgt <= 30 and wdt > 40 and len(bm) == wdt * ((hgt + 7) // 8), f'words -> ScrollTextUpdate3 "GO HAWKS" {wdt}x{hgt}, bitmap {len(bm)} bytes')
            check(packed(t[7][0]) == [0x69be28] and t[6][0] == 1 and t[4][0] == 3600 and t[5][0] == 3, 'Seahawks green text, scroll direction 1, 1 hour, speed 3 (slider at 100)')
            lit = sum(bin(x).count('1') for x in bm); check(lit > 80, f'bitmap has {lit} lit pixels')
            # ascii preview
            per = (hgt + 7) // 8
            rows = [''.join('#' if bm[x*per + (y>>3)] & (128 >> (y & 7)) else ' ' for x in range(wdt)) for y in range(hgt)]
            print('\n'.join(rows))
        else: check(False, 'no text message: ' + show(ms))
        # 9. touchdown animation
        await page.evaluate('__cw=[]'); await page.click('#ctTD'); await page.wait_for_timeout(3000)
        await page.screenshot(path='shots/c03-touchdown-running.png')
        await page.click('#ctTD'); await page.wait_for_timeout(400)
        w = await page.evaluate('__cw'); g = frames(w)
        colors = set(c for fr in g for row in fr for c in row if c)
        check(len(g) >= 5, f'touchdown frames: {len(g)}')
        check((105, 190, 40) in colors and (0, 30, 110) in colors and len(colors) <= 3, 'touchdown uses exact navy + green: ' + str(sorted(colors)))
        # 9b. Game Day pictures reach the curtain pixel for pixel
        for kind in ['gameday', 'gohawks']:
            await page.evaluate('__cw=[]'); await page.click('#ctPics button[data-v=%s]' % kind); await page.wait_for_timeout(500)
            g = frames(await page.evaluate('__cw')); want = await page.evaluate("__lightRemote.picFrame('%s')" % kind)
            check(len(g) >= 1 and all(tuple(want[y*30+x]) == g[-1][y][x] for y in range(30) for x in range(30)), 'picture %s arrives on the curtain exactly (%d frame)' % (kind, len(g)))
        await page.screenshot(path='shots/c05-curtain-picture.png')
        # 10. scenes
        await page.click('.tabs button[data-tab=effects]'); await page.wait_for_timeout(200)
        titles = await page.eval_on_selector_all('#scenes .fx b', 'els => els.map(e => e.textContent)')
        check(titles == ['Snowfall', 'Fireworks', 'Flag'], 'scene list from device: ' + str(titles))
        await page.screenshot(path='shots/c04-effects-scenes.png', full_page=True)
        await page.evaluate('__cw=[]'); await page.click('#scenes .fx:nth-child(2)'); await page.wait_for_timeout(300)
        ms = msgs(await page.evaluate('__cw')); pl = [f for m, f in ms if m == 2606]
        check(pl and pl[0][1][0] == 5002 and pl[0][2][0] == 1, 'tap Fireworks -> PLAY_EFFECT cid 5002 slot 1: ' + show(ms))
        await page.evaluate('__cw=[]'); await page.click('#scNext'); await page.wait_for_timeout(300)
        ms = msgs(await page.evaluate('__cw')); check([m for m, _ in ms][-1:] == [2604], 'Next -> 2604: ' + show(ms))
        # per-light effect on grid: sparkle and candy cane
        await page.evaluate('__cw=[]'); await page.click('#pxFx .fx[data-k=candycane]'); await page.wait_for_timeout(1500); await page.click('#pxFx .fx[data-k=candycane]'); await page.wait_for_timeout(300)
        g = frames(await page.evaluate('__cw'))
        diag = bool(g) and all(g[0][y][x] == g[0][y-1][x+1] for y in range(1, 30) for x in range(29))
        check(diag, f'candy cane runs diagonally on the grid ({len(g)} frames)')
        # 11. game day flash on curtain + restore
        await page.click('.tabs button[data-tab=colors]'); await page.click('#swatches button:nth-child(5)'); await page.wait_for_timeout(200)
        await page.click('.tabs button[data-tab=home]'); await page.evaluate('__cw=[]')
        await page.evaluate("document.getElementById('gdTestFg').click()"); await page.wait_for_timeout(4800)
        ms = msgs(await page.evaluate('__cw')); cols = [packed(f[2][0])[0] for m, f in ms if m == 2628]
        check(len(cols) >= 6 and cols[-1] == 0x00ff00, f'field-goal flash: {len(cols)} color msgs, ends back on green {hex(cols[-1]) if cols else None}')
        await page.evaluate('__cw=[]'); await page.evaluate("document.getElementById('gdTest').click()"); await page.wait_for_timeout(11000)
        w = await page.evaluate('__cw'); g = frames(w)
        held = await page.evaluate("JSON.stringify(__lightRemote.PV.state.cur.frame.px) === JSON.stringify(__lightRemote.picFrame(__lightRemote.S.ctPic))")
        check(held, 'Game Day picture is held right after the touchdown animation')
        await page.wait_for_timeout(16000)
        w = await page.evaluate('__cw'); ms = msgs(w); cols = [packed(f[2][0])[0] for m, f in ms if m == 2628]
        check(len(g) >= 10, f'touchdown flash: {len(g)} grid frames incl. the picture')
        # 12. both
        await page.evaluate('window.__pick="ideal"'); await page.click('#devbar button[data-t=string]'); await page.wait_for_timeout(2600)
        await page.click('#devbar button[data-t=both]'); await page.wait_for_timeout(200)
        st = await page.inner_text('#connText'); check(st == 'Connected', 'both connected: ' + st)
        await page.evaluate('__cw=[]; __iw=[]'); await page.click('.tabs button[data-tab=colors]'); await page.click('#swatches button:nth-child(8)'); await page.wait_for_timeout(400)
        cw = msgs(await page.evaluate('__cw')); iw = await page.evaluate('__iw')
        check(any(m == 2628 for m, _ in cw) and len(iw) >= 1, f'one tap -> curtain {show(cw)} and string ({len(iw)} writes)')
        await page.click('.tabs button[data-tab=home]'); await page.wait_for_timeout(200)
        await page.screenshot(path='shots/c05-home-both.png', full_page=True)
        # string only again: curtain must stay quiet
        await page.click('#devbar button[data-t=string]'); await page.evaluate('__cw=[]; __iw=[]')
        await page.click('.tabs button[data-tab=colors]'); await page.click('#swatches button:nth-child(1)'); await page.wait_for_timeout(400)
        cw = msgs(await page.evaluate('__cw')); iw = await page.evaluate('__iw')
        check(not cw and len(iw) >= 1, f'string-only target leaves curtain alone ({len(cw)} curtain msgs, {len(iw)} string writes)')
        info = await page.inner_text('#devInfo'); print('info:', info.replace('\n', ' | '))
        # 13. small-MTU fallback
        page2 = await ctx.new_page(); page2.on('pageerror', lambda e: errors.append(str(e)))
        await page2.add_init_script('window.__opts={failBig:true};' + MOCK.replace('window.__opts = window.__opts || { failBig: false };', ''))
        await page2.goto('http://localhost:8765/'); await page2.click('#devbar button[data-t=curtain]'); await page2.wait_for_timeout(1500)
        await page2.click('#altGo'); await page2.wait_for_timeout(1500); await page2.click('#altGo')
        w = await page2.evaluate('__cw'); ms = msgs(w); g = frames(w)
        check(await page2.inner_text('#connText') == 'Connected' and ms[0][0] == 205 and all(len(b) <= 20 for _, b in w) and len(g) >= 1, f'falls back to 20-byte writes when big writes fail ({len(w)} writes, {len(g)} frames)')
        print('errors:', errors)
        check(not errors, 'no page errors')
        await br.close()
    print('\nFAILURES:', fails if fails else 'none')
    sys.exit(1 if fails else 0)
asyncio.run(main())
