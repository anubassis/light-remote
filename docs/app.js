(() => {
'use strict';
const P = window.IdealProtocol, U = P.UUIDS, CP = window.CurtainProtocol, FP = window.FairyProtocol;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ---------- saved settings ---------- */
const DEFAULTS = { pvLayout: 'roof', curDims: null, power: false, color: [255, 0, 0], hue: 0, sat: 0, bri: 80,
  palette: ['#ff0000', '#00ff00'], speed: 50, runWhere: 'phone', lightsStyle: 0, reverse: false,
  musicStyle: 'pulse', sens: 60, onAt: '17:00', offAt: '23:00', onAtEn: false, offAtEn: false,
  lightType: 'auto', gameDay: false, gdOpp: true, lampCount: 50, stripeK: 1, stripeMotion: 'swap', theme: null, gentle: false, deviceId: null, deviceName: null, fairyId: null, fairyName: null, gdFairy: true, fairyPreset: 0, target: 'string', curtainId: null, curtainName: null, strings: null, strSel: 'all', ctText: 'GO HAWKS', ctStyle: 'hawks', ctMode: 'stream', ctSpeed: 50, ctPic: 'gameday', gdPic: true, preset: 'redgreen', sleepUntil: 0, fired: {} };
let S;
try { S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('lightRemote') || '{}')); } catch { S = Object.assign({}, DEFAULTS); }
const save = () => localStorage.setItem('lightRemote', JSON.stringify(S));

/* ---------- house preview ---------- */
const PV = window.HousePreview($('pvCanvas'), { onLabel: (l) => { $('pvApprox').classList.toggle('hidden', !l); $('pvApprox').textContent = l ? 'approximate · ' + l : 'approximate'; } });
const pvStr = (st) => { if (toStr() || toFai()) PV.string(st); }; // Hello Fairy is a string of lights, so it shares the string preview
const pvCur = (st) => { if (toCur()) PV.curtain(st); };

/* ---------- helpers ---------- */
const hexRaw = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
// Dark colors (navy, deep blue, dark purple) are nearly invisible on LEDs: keep the hue, raise the brightness.
const hex2rgb = (h) => { const c = hexRaw(h), m = Math.max(c[0], c[1], c[2]); return m > 0 && m < 150 ? c.map(v => Math.round(v * 255 / m)) : c; };
const rgb2hex = (c) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
function hsv(h, s, v) { const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5) * 255, f(3) * 255, f(1) * 255].map(Math.round); }
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const swapSeconds = () => +(5 * Math.pow(0.04, (S.speed - 1) / 99)).toFixed(2); // 5 s (slow) .. 0.2 s (fast)
let toastT; function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
const NAMES = { '#ff0000': 'Red', '#00ff00': 'Green', '#ffffff': 'White', '#0000ff': 'Blue', '#ffb000': 'Gold' };

/* ---------- Bluetooth ---------- */
const B = { device: null, cmd: null, data: null, type: 'TYPE2', fw: '', connected: false, connecting: false, wantConnected: false, retry: 0, retryT: null };
const hasBT = !!(navigator.bluetooth);
/* Several iDeal strings can be paired (for example two permanent outdoor strings). B is the first string link, kept under its
   old name for the tests; XS holds any further strings. Each link has its own connection, retry and write queue. */
Object.assign(B, { id: null, name: null, label: null, queue: [], pumping: false, idleWaiters: [], disc: null });
const XS = [];
function newLink() { return { device: null, cmd: null, data: null, type: 'TYPE2', fw: '', connected: false, connecting: false, wantConnected: false, retry: 0, retryT: null, id: null, name: null, label: null, queue: [], pumping: false, idleWaiters: [], disc: null }; }
const links = () => [B].concat(XS);
function linkOf(dev) { return links().find(l => l.device === dev || (dev && l.id && l.id === dev.id)); }
function freeLink() {
  if (!B.id && !B.device && !B.connected && !B.connecting) return B;
  const l = newLink(); XS.push(l); return l;
}
// Remembered strings: S.strings = [{ id, name, label }]. Older saves only had S.deviceId / S.deviceName.
function defaultLabel(name, idx) {
  const n = String(name || '').toUpperCase();
  if (n.includes('2FA4AB')) return 'Outdoor String 1';
  if (n.includes('D6BD6D')) return 'Outdoor String 2';
  return idx === 0 ? 'String lights' : 'Outdoor String ' + (idx + 1);
}
function migrateStrings() {
  if (!Array.isArray(S.strings)) S.strings = S.deviceId ? [{ id: S.deviceId, name: S.deviceName || '', label: defaultLabel(S.deviceName, 0) }] : [];
  S.strings = S.strings.filter(x => x && x.id);
  S.strings.forEach((x, i) => { if (!x.label) x.label = defaultLabel(x.name, i); });
  if (S.strSel !== 'all' && !S.strings.some(x => x.id === S.strSel)) S.strSel = 'all';
}
migrateStrings();
const multi = () => S.strings.length > 1;
function syncPrimary() { const p = S.strings[0]; S.deviceId = p ? p.id : null; S.deviceName = p ? (p.name || null) : null; }
function rememberString(link, dev) {
  let rec = S.strings.find(x => x.id === dev.id);
  if (!rec) { rec = { id: dev.id, name: dev.name || 'IDL lights', label: defaultLabel(dev.name, S.strings.length) }; S.strings.push(rec); }
  else if (dev.name) rec.name = dev.name;
  link.id = rec.id; link.name = rec.name; link.label = rec.label;
  syncPrimary(); save();
}
const labelOf = (l) => { const rec = S.strings.find(x => x.id === l.id); return (rec && rec.label) || l.label || l.name || 'String lights'; };
const selId = () => (multi() && S.strSel !== 'all' && S.strings.some(x => x.id === S.strSel)) ? S.strSel : 'all';
// Strings the controls are aimed at.
function selLinks() { const id = selId(); return id === 'all' ? links() : links().filter(l => l.id === id); }
const selLabel = () => { const id = selId(); if (id === 'all') return 'All strings'; const rec = S.strings.find(x => x.id === id); return rec ? rec.label : 'All strings'; };
const strAnyConn = () => links().some(l => l.connected);
const strSelConn = () => selLinks().some(l => l.connected);
const strConnRetry = () => links().some(l => l.connecting && l.retry);


function setStatus(state, text) {
  const btn = $('connBtn'); btn.className = 'conn ' + state; $('connText').textContent = text;
}
// Which lights the switcher is aimed at: s = iDeal string, c = curtain, f = Hello Fairy.
// "Both" (labelled "All" once all three are set up) means every light that is set up, at least two.
const TSET = { string: 's', curtain: 'c', fairy: 'f' };
function tset() {
  if (S.target !== 'both') return TSET[S.target] || 's';
  const k = new Set();
  if (S.deviceId || S.strings.length || B.connected || B.connecting) k.add('s');
  if (S.curtainId || C.connected || C.connecting) k.add('c');
  if (S.fairyId || F.connected || F.connecting) k.add('f');
  for (const x of ['s', 'c', 'f']) if (k.size < 2) k.add(x);
  return [...k].join('');
}
const toStr = () => tset().includes('s'), toCur = () => tset().includes('c'), toFai = () => tset().includes('f');
const curOn = () => toCur() && C.connected, strOn = () => toStr() && strSelConn(), fairOn = () => toFai() && F.connected;
const anyConn = () => strOn() || curOn() || fairOn();
// After picking a new light: aim at it plus whatever is already connected.
function targetOf(set) { return set.size > 1 ? 'both' : ({ s: 'string', c: 'curtain', f: 'fairy' }[[...set][0]] || 'string'); }
function addDev(letter) { const set = new Set([letter]); if (strAnyConn()) set.add('s'); if (C.connected) set.add('c'); if (F.connected) set.add('f'); setTarget(targetOf(set)); }
function refreshStatus() {
  document.body.classList.toggle('curOnly', S.target === 'curtain' || S.target === 'fairy'); // hides the iDeal-only controls
  document.body.classList.toggle('fairyOn', toFai());
  document.querySelectorAll('#devbar button').forEach(b => {
    const t = b.dataset.t; b.classList.toggle('sel', t === S.target);
    if (t === 'both') b.lastChild.textContent = (S.fairyId || F.connected) && (S.deviceId || strAnyConn()) && (S.curtainId || C.connected) ? 'All' : 'Both';
    if (t === 'string') { b.classList.toggle('live', strAnyConn()); b.classList.toggle('busy', !strAnyConn() && links().some(l => l.connecting)); }
    if (t === 'curtain') { b.classList.toggle('live', C.connected); b.classList.toggle('busy', !C.connected && C.connecting); }
    if (t === 'fairy') { b.classList.toggle('live', F.connected); b.classList.toggle('busy', !F.connected && F.connecting); }
  });
  renderCurtain(); renderFairy(); renderStrings();
  PV.targets(toStr() || toFai(), toCur());
  const live = (toStr() ? strSelConn() : true) && (toCur() ? C.connected : true) && (toFai() ? F.connected : true) && anyConn();
  $('pvLive').textContent = live ? 'Live on your lights' : anyConn() ? 'Live on some lights' : 'Preview only';
  $('pvLive').dataset.live = anyConn() ? '1' : '';
  if (!hasBT) return setStatus('off', 'Open in Chrome');
  const wantS = toStr(), wantC = toCur(), wantF = toFai();
  const missing = (wantS && !strSelConn()) || (wantC && !C.connected) || (wantF && !F.connected);
  if ((wantS && selLinks().some(l => l.connecting) && !strSelConn()) || (wantC && C.connecting && !C.connected) || (wantF && F.connecting && !F.connected)) return setStatus('busy', (strConnRetry() || C.retry || F.retry) ? 'Reconnecting…' : 'Connecting…');
  if (!missing) return setStatus('on', 'Connected');
  if (tset().length > 1 && anyConn()) return setStatus('off', 'Add ' + (wantS && !strSelConn() ? 'string' : wantC && !C.connected ? 'curtain' : 'Hello Fairy'));
  setStatus('off', 'Connect');
}

async function pickDevice(kind = 'string') {
  if (!hasBT) { toast('Bluetooth control needs Chrome on Android (or a desktop with Bluetooth).', 4500); return null; }
  const strF = [{ namePrefix: 'IDL-' }, { namePrefix: 'ISP-' }, { services: [U.SERVICE] }], curF = [{ namePrefix: CP.NAME_PREFIX }];
  const optionalServices = [U.SERVICE, CP.UUIDS.SERVICE, FP.UUIDS.SERVICE, FP.UUIDS.ADV, '0000ffe0-0000-1000-8000-00805f9b34fb', '0000ae00-0000-1000-8000-00805f9b34fb'];
  if (kind === 'fairyAll') { // fallback: every Bluetooth device nearby; some Hello Fairy lights advertise without a name
    F.log('Opened the picker with every nearby Bluetooth device');
    return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
  }
  const faiF = [{ namePrefix: FP.NAME_PREFIX }, { services: [FP.UUIDS.ADV] }];
  const filters = kind === 'curtain' ? curF : kind === 'fairy' ? faiF : kind === 'any' ? strF.concat(curF, toFai() ? faiF : []) : strF;
  if (kind === 'fairy' || (kind === 'any' && toFai())) F.log('Opened the picker for names starting "' + FP.NAME_PREFIX + '"');
  return navigator.bluetooth.requestDevice({ filters, optionalServices });
}
const isCurtainDev = (dev) => CP.isCurtainName(dev && dev.name);
const isFairyDev = (dev) => FP.isFairyName(dev && dev.name);

async function findChars(server) {
  let svcs = [];
  try { svcs = [await server.getPrimaryService(U.SERVICE)]; } catch { svcs = await server.getPrimaryServices(); }
  let cmd = null, data = null, notify = null;
  for (const s of svcs) {
    try { cmd = cmd || await s.getCharacteristic(U.WRITE_CMD); } catch {}
    try { data = data || await s.getCharacteristic(U.WRITE_DATA); } catch {}
    try { notify = notify || await s.getCharacteristic(U.NOTIFY); } catch {}
  }
  if (!cmd) throw new Error('These lights do not look like iDeal LED lights.');
  return { cmd, data, notify };
}

async function readFirmware(chars) {
  for (const c of [chars.notify, chars.cmd, chars.data]) {
    if (!c) continue;
    try { const d = await c.getDescriptor(U.USER_DESC); const v = await d.readValue(); const s = new TextDecoder().decode(v).replace(/\0/g, '').trim(); if (s) return s; } catch {}
  }
  return '';
}

function attach(link, dev) {
  if (link.device === dev) return;
  if (link.device && link.disc) link.device.removeEventListener('gattserverdisconnected', link.disc);
  link.device = dev;
  link.disc = () => onDisconnect(link);
  dev.addEventListener('gattserverdisconnected', link.disc);
}

async function connectTo(dev, isRetry, link) {
  link = link || linkOf(dev) || freeLink();
  attach(link, dev);
  link.wantConnected = true; link.connecting = true; refreshStatus();
  try {
    const server = await dev.gatt.connect();
    const chars = await findChars(server);
    link.cmd = chars.cmd; link.data = chars.data;
    if (chars.notify) { try { await chars.notify.startNotifications(); } catch {} } // some controllers want this before accepting commands
    link.fw = await readFirmware(chars);
    link.type = S.lightType === 'auto' ? P.detectType(link.fw) : S.lightType;
    const known = S.strings.some(x => x.id === dev.id);
    rememberString(link, dev);
    if (!isRetry && !known && multi()) S.strSel = 'all';
    await sleep(1800); // controller re-applies its own last state ~1.5-2 s after connecting
    link.connected = true; link.connecting = false; link.retry = 0; refreshStatus(); updateInfo();
    if (!isRetry) toast('Connected to ' + (multi() ? labelOf(link) + ' (' + (link.name || 'string lights') + ')' : S.deviceName));
    if (pend.str && S.power) { sendTo(link, P.Cmd.power(true, link.type)); } pend.str = false;
    if (anim.kind || music.on) { /* keep running effect */ }
    else if (lastAction) lastAction();
  } catch (e) {
    link.connecting = false; link.connected = false; refreshStatus();
    if (!isRetry) toast(friendly(e), 4500);
    scheduleRetry(link);
  }
}
function friendly(e) {
  const m = String(e && e.message || e);
  if (/cancel/i.test(m) || (e && e.name === 'NotFoundError')) return 'No lights picked.';
  if (/out of range|unreachable|failed|timeout|network/i.test(m)) return 'Could not reach the lights. Make sure they are plugged in and close by.';
  return m;
}
function onDisconnect(link) {
  link = link || B;
  link.connected = false; link.cmd = link.data = null; refreshStatus();
  if (link.wantConnected) scheduleRetry(link);
}
function scheduleRetry(link) {
  link = link || B;
  if (!link.wantConnected || !link.device) return;
  clearTimeout(link.retryT);
  const wait = Math.min(15000, 1000 * Math.pow(2, link.retry++));
  link.connecting = true; refreshStatus();
  link.retryT = setTimeout(() => { if (!link.connected && link.wantConnected) connectTo(link.device, true, link); }, wait);
}

// kind: 'string' | 'curtain' | undefined (= whatever the switcher is missing)
async function userConnect(kind, quiet) {
  if (!kind) {
    const needC = toCur() && !C.connected, needF = toFai() && !F.connected;
    if (toStr() && !strAnyConn()) kind = (needC || needF) ? 'any' : 'string';
    else if (needC) kind = needF ? 'any' : 'curtain';
    else if (needF) kind = 'fairy';
    else if (toStr() && selId() !== 'all' && !strSelConn()) { const l = selLinks()[0]; if (l && l.device) { l.retry = 0; await connectTo(l.device, false, l); return l.connected; } kind = 'string'; }
    else if (toStr() && multi() && !strSelConn()) kind = 'string';
    else { toast('Connected to ' + [strOn() && (multi() ? selLabel() : S.deviceName), curOn() && S.curtainName, fairOn() && S.fairyName].filter(Boolean).join(' and ')); return true; }
  }
  try {
    const dev = await pickDevice(kind); if (!dev) return false;
    if (kind === 'fairy' || kind === 'fairyAll' || isFairyDev(dev)) {
      if (!toFai()) addDev('f');
      F.retry = 0; await connectFairy(dev, false); return F.connected;
    }
    if (isCurtainDev(dev)) {
      if (!toCur()) addDev('c');
      C.retry = 0; await connectCurtain(dev, false); return C.connected;
    }
    if (!toStr()) addDev('s');
    const link = linkOf(dev) || freeLink(); link.retry = 0; await connectTo(dev, false, link); return link.connected;
  } catch (e) {
    // Backing out of the picker is not an error: stay quiet when we offered it, and keep it short when Eli tapped Connect.
    if (quiet && (e && e.name === 'NotFoundError' || /cancel/i.test(String(e && e.message || e)))) return false;
    toast(friendly(e), 4000); return false;
  }
}
const userTapConnect = (k) => { noPrompt = false; return userConnect(k); };

/* ---------- Hello Fairy lights ---------- */
const F = new FP.FairyDevice({
  onStatus: () => refreshStatus(),
  onLog: () => renderFairyLog(),
  onInfo: (i) => { if (i.power != null && fairOn()) renderFairy(); }
});
F.retry = 0; F.retryT = null; F.want = false; F.reported = false; 
async function connectFairy(dev, isRetry) {
  if (F.device !== dev) { dev.addEventListener('gattserverdisconnected', () => { F.disconnected(); if (F.want) retryFairy(); }); }
  F.want = true;
  try {
    await F.connect(dev);
    S.fairyId = dev.id; S.fairyName = dev.name || 'Hello Fairy'; save();
    await sleep(300);
    F.retry = 0; refreshStatus(); updateInfo();
    if (!isRetry) toast('Connected to ' + S.fairyName);
    if (pend.fai && S.power) { F.on = true; F.power(true); } pend.fai = false;
    if (isRetry && fLast) fLast();
    else if (anim.kind || music.on) { /* keep running effect */ }
    else if (lastAction) lastAction();
  } catch (e) {
    refreshStatus();
    if (!isRetry) toast(/look like Hello Fairy/i.test(String(e && e.message)) ? 'That does not look like Hello Fairy lights. Open the Hello Fairy card for the device log.' : friendly(e), 5000);
    retryFairy();
  }
}
function retryFairy() {
  if (!F.want || !F.device) return;
  clearTimeout(F.retryT);
  const wait = Math.min(15000, 1000 * Math.pow(2, F.retry++));
  F.connecting = true; refreshStatus();
  F.retryT = setTimeout(() => { if (!F.connected && F.want) connectFairy(F.device, true); }, wait);
}
async function autoReconnectFairy() {
  if (!hasBT || !S.fairyId || !navigator.bluetooth.getDevices) return;
  try {
    const dev = (await navigator.bluetooth.getDevices()).find(d => d.id === S.fairyId);
    if (!dev) return;
    F.want = true; F.device = null;
    dev.addEventListener('gattserverdisconnected', () => { F.disconnected(); if (F.want) retryFairy(); });
    F.device = dev;
    if (dev.watchAdvertisements) {
      const ac = new AbortController();
      dev.addEventListener('advertisementreceived', () => { ac.abort(); if (!F.connected && !F.connecting) connectFairy(dev, true); }, { once: true });
      try { await dev.watchAdvertisements({ signal: ac.signal }); return; } catch {}
    }
    connectFairy(dev, true);
  } catch {}
}
// Hello Fairy commands. Each one is sent only when the lights are connected; the house preview is driven separately.
// fSnap = what the Fairy lights are showing now, so a score flash can put it back.
let fLast = null, fSnap = null;
function fairyColor(c, bri, stream, force) {
  if (flashLock && !force) return false;
  if (fairOn() || (force && F.connected)) { const b = bri == null ? S.bri : bri; fLast = null; fSnap = { type: 'color', c: c.slice(), bri: b }; F.color(c, b, stream); }
}
function fairyPower(on, force) { if (fairOn() || (force && F.connected)) { if (!on) { fLast = null; fSnap = { type: 'off' }; } F.power(on); } }
function fairyPreset(n) {
  n = Math.max(1, Math.min(FP.MAX_PRESET, Math.round(+n) || 1)); S.fairyPreset = n; save();
  fLast = () => fairyPreset(n);
  fSnap = { type: 'preset', n };
  if (fairOn()) { F.setPreset(n, S.bri); F.setSpeed(S.speed); }
  renderFairy();
}

/* ---------- SmartDawn curtain ---------- */
const C = new CP.CurtainDevice({
  onStatus: () => refreshStatus(),
  onInfo: (i) => { if (i.power != null) C.on = !!i.power; if (i.width > 1 && i.height > 1) { S.curDims = { W: i.width, H: i.height }; save(); PV.grid(i.width, i.height); } renderCurtain(); updateInfo(); },
  onEffects: () => renderScenes(),
  onPower: (on) => { C.on = on; },
  askPassword: async () => window.prompt('These curtain lights have a password set in the SmartDawn app. Enter it:') || ''
});
C.retry = 0; C.retryT = null; C.want = false;
async function connectCurtain(dev, isRetry) {
  if (C.device !== dev) { dev.addEventListener('gattserverdisconnected', () => { C.disconnected(); if (C.want) retryCurtain(); }); }
  C.want = true;
  try {
    await C.connect(dev);
    S.curtainId = dev.id; S.curtainName = dev.name || 'Curtain'; save();
    C.retry = 0; refreshStatus(); updateInfo();
    if (!isRetry) toast('Connected to the curtain' + (C.gridReady ? ` (${C.info.width} × ${C.info.height} lights)` : ''));
    if (C.info && !C.gridReady) toast('The curtain did not report its size, so grid effects are off. Colors and scenes still work.', 5000);
    if (pend.cur && S.power && !C.on) { C.on = true; C.power(true); } pend.cur = false;
    if (isRetry && curLast) curLast();
    else if (anim.kind && PX.has(anim.kind)) refreshPx();
    else if (!isRetry && lastAction) lastAction();
  } catch (e) {
    refreshStatus();
    if (!isRetry) toast(/service/i.test(String(e && e.message)) ? 'That does not look like SmartDawn curtain lights.' : friendly(e), 4500);
    retryCurtain();
  }
}
function retryCurtain() {
  if (!C.want || !C.device) return;
  clearTimeout(C.retryT);
  const wait = Math.min(15000, 1000 * Math.pow(2, C.retry++));
  C.connecting = true; refreshStatus();
  C.retryT = setTimeout(() => { if (!C.connected && C.want) connectCurtain(C.device, true); }, wait);
}
function setTarget(t) {
  S.target = t; save(); refreshStatus(); renderScenes(); updateInfo();
}

// Silent reconnect to the remembered lights when the page opens (Chrome's getDevices, if available).
async function autoReconnectCurtain() {
  if (!hasBT || !S.curtainId || !navigator.bluetooth.getDevices) return;
  try {
    const dev = (await navigator.bluetooth.getDevices()).find(d => d.id === S.curtainId);
    if (!dev) return;
    C.want = true; C.device = null;
    dev.addEventListener('gattserverdisconnected', () => { C.disconnected(); if (C.want) retryCurtain(); });
    C.device = dev;
    if (dev.watchAdvertisements) {
      const ac = new AbortController();
      dev.addEventListener('advertisementreceived', () => { ac.abort(); if (!C.connected && !C.connecting) connectCurtain(dev, true); }, { once: true });
      try { await dev.watchAdvertisements({ signal: ac.signal }); return; } catch {}
    }
    connectCurtain(dev, true);
  } catch {}
}
async function autoReconnect() {
  autoReconnectCurtain(); autoReconnectFairy();
  const ids = S.strings.map(x => x.id);
  if (!hasBT || !ids.length || !navigator.bluetooth.getDevices) return;
  try {
    const devs = await navigator.bluetooth.getDevices();
    for (const rec of S.strings.slice()) {
      const dev = devs.find(d => d.id === rec.id);
      if (!dev) continue;
      const link = linkOf(dev) || (links().find(l => l.id === rec.id)) || freeLink();
      link.id = rec.id; link.name = rec.name; link.label = rec.label;
      attach(link, dev); link.wantConnected = true;
      if (dev.watchAdvertisements) {
        const ac = new AbortController();
        dev.addEventListener('advertisementreceived', () => { ac.abort(); if (!link.connected && !link.connecting) connectTo(dev, true, link); }, { once: true });
        try { await dev.watchAdvertisements({ signal: ac.signal }); continue; } catch {}
      }
      connectTo(dev, true, link);
    }
  } catch {}
}

/* write queues: one GATT op at a time per string; streaming writes collapse so the newest color wins.
   Each string link has its own queue, so two strings are written side by side. */
const idleLink = (l) => (!l.pumping && !l.queue.length) ? Promise.resolve() : new Promise(r => l.idleWaiters.push(r));
const idle1 = () => Promise.all(links().map(idleLink));
const idle = () => Promise.all([idle1(), C.idle(), F.idle()]);
// steps may be an array, or a function of the link's light type (older TYPE1 vs newer TYPE2 commands).
function queueOn(l, steps, stream) {
  const st = typeof steps === 'function' ? steps(l.type) : steps;
  if (stream) { for (let i = l.queue.length - 1; i >= 0; i--) if (l.queue[i].stream) l.queue.splice(i, 1); }
  l.queue.push({ steps: st, stream }); pump(l);
}
function sendTo(l, steps, stream) { if (!l || !l.connected) return false; queueOn(l, steps, stream); return true; }
// Normal controls go to the selected string(s). Score flashes (flashLock) reach every connected string.
function sendTargets() {
  if (flashLock || flashAll) return toStr() ? links().filter(l => l.connected) : [];
  if (!toStr()) return [];
  return selLinks().filter(l => l.connected);
}
function send(steps, stream) {
  const t = sendTargets();
  if (!t.length) return false;
  t.forEach(l => queueOn(l, steps, stream));
  return true;
}
async function pump(l) {
  if (l.pumping) return; l.pumping = true;
  while (l.queue.length && l.connected) {
    const job = l.queue.shift();
    for (const st of job.steps) {
      try {
        const ch = st.t === 'data' ? l.data : l.cmd; if (!ch) continue;
        const bytes = st.t === 'cmd' ? await P.encryptBlock(st.b) : st.b;
        if (ch.writeValueWithoutResponse) { try { await ch.writeValueWithoutResponse(bytes); } catch { await ch.writeValueWithResponse(bytes); } }
        else await ch.writeValue(bytes);
      } catch (e) { console.warn('write failed', e); }
    }
  }
  l.queue.length = 0; l.pumping = false; l.idleWaiters.splice(0).forEach(r => r());
}
// Ensure connected; if not, start the connect flow from this tap.
// Starting something never needs the lights: the house preview runs regardless. We offer to connect once; if that is
// cancelled (or Bluetooth is not available) it stays a preview until Connect is tapped.
let noPrompt = false;
async function ready() {
  if (anyConn() || !hasBT) return true;
  if ((toStr() && links().some(l => l.connecting)) || (toCur() && C.connecting)) return true;
  if (!noPrompt) { const ok = await userConnect(undefined, true); if (!ok) noPrompt = true; }
  return true;
}
const pend = { str: false, cur: false, fai: false }; // lights that should be switched on once they connect

/* ---------- light actions ---------- */
let lastAction = null;
function setPowerUI() { PV.power(S.power); $('powerBtn').classList.toggle('on', S.power); $('powerLabel').textContent = S.power ? 'Lights on' : 'Lights off'; }
let flashLock = false;
function sendColor(c, bri, stream = true) {
  if (flashLock) return false;
  if (toCur()) curColor(c, bri, stream);
  return sendStrColor(c, bri, stream);
}
function sendStrColor(c, bri, stream = true) { const b = bri == null ? S.bri : bri; pvStr({ solid: c, bri: b }); fairyColor(c, b, stream); return send(t => P.Cmd.color(c[0], c[1], c[2], b, t), stream); }
// Curtain commands: each one updates the house preview, and is sent to the curtain only when it is connected.
let curLast = null;
function cColor(rgb, stream = true) { curLast = () => cColor(rgb, false); pvCur({ solid: rgb }); if (curOn()) C.color(rgb, stream); }
function cColors(list, ms, mode = 3) { curLast = () => cColors(list, ms, mode); pvCur({ cycle: { colors: list, ms, mode } }); if (curOn()) C.colors(list, ms, mode); }
function cScene(e) { curLast = () => cScene(e); pvCur({ scene: { title: e.title, idx: e.id | 0 } }); if (curOn()) C.scene(e); }
function cFrame(px, W, H) { pvCur({ frame: { W, H, px } }); if (curOn()) C.frame(px); }
function cText(o) { curLast = () => cText(o); pvCur({ text: o }); if (curOn()) C.text(o); }
function curGrid() { return C.gridReady ? { W: C.info.width, H: C.info.height } : (S.curDims || { W: 30, H: 30 }); }
const gridOk = () => !C.connected || C.gridReady; // preview assumes a grid until a real curtain says otherwise
// The curtain has its own brightness setting, so a lower "bri" (pulses, breathing) is applied by darkening the color.
function curColor(c, bri, stream = true) { const f = bri == null ? 1 : Math.max(0, Math.min(1, bri / Math.max(1, S.bri))); return cColor(c.map(v => v * f), stream); }
function ensureOn() {
  if (toStr() && !strOn()) pend.str = true; if (toCur() && !curOn()) pend.cur = true; if (toFai() && !fairOn()) pend.fai = true;
  if (!S.power) { S.power = true; save(); setPowerUI(); send(t => P.Cmd.power(true, t)); fairyPower(true); } if (curOn() && !C.on) { C.on = true; C.power(true); }
}

async function solid(c) {
  stopAll(); S.color = c; save();
  lastAction = () => { ensureOn(); sendColor(S.color, S.bri, false); };
  if (await ready()) lastAction();
  updateColorUI(); markPreset(null);
}
// Built-in pattern on the string lights: the preview can only approximate it.
function sendDeviceFx() {
  pvStr({ sim: { id: S.lightsStyle, pal: S.palette.map(hex2rgb), speed: S.speed, reverse: S.reverse }, bri: S.bri });
  send(t => P.Cmd.effect(S.lightsStyle, { speed: S.speed, brightness: S.bri, reverse: S.reverse, palette: S.palette.map(hex2rgb) }, t));
  if (toCur()) cColors(S.palette.map(hex2rgb), swapSeconds() * 1000, 3);
}
function startDeviceFx(id) {
  stopAnim(); stopMusic(false);
  S.lightsStyle = id; save(); current.kind = 'device';
  lastAction = () => { ensureOn(); sendDeviceFx(); };
  lastAction(); renderRunning();
  if (strOn() && selLinks().some(l => l.connected && l.type === 'TYPE1')) toast('Older lights use their own built-in colors for patterns.', 3500);
}

/* ---------- phone-driven animations ---------- */
const anim = { kind: null, t: null, i: 0, phase: 0, gen: 0, st: {} };
const current = { kind: null };
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); }
    if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
  } catch {}
}
function needAwake() { return !!(S.gameDay || anim.kind || music.on || S.sleepUntil > Date.now() || S.onAtEn || S.offAtEn); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(needAwake()); });

const FX = {
  swap:    { name: 'Alternate', desc: 'Jump color to color' },
  fade:    { name: 'Smooth fade', desc: 'Blend between colors' },
  flash:   { name: 'Flash', desc: 'Blink each color' },
  twinkle: { name: 'Random colors', desc: 'Jumps around your colors' },
  rainbow: { name: 'Rainbow fade', desc: 'Every color' },
  candle:  { name: 'Candle', desc: 'Warm flicker' }
};
const PX = new Set(PixelFx.kinds);
const PXS = { ema: 300, limited: false };
function startAnim(kind) {
  stopAnim(); stopMusic(false);
  anim.kind = kind; anim.i = 0; anim.phase = 0; anim.st = {}; anim.gen++; current.kind = 'phone:' + kind;
  lastAction = () => ensureOn();
  ensureOn();
  keepAwake(true); tick(); renderRunning();
}
function startPx(kind) {
  if (selLinks().some(l => l.type === 'TYPE1') && kind !== 'breathing') toast('Older lights may not support per-light effects. If nothing changes, use the Red & Green card.', 5000);
  startAnim(kind);
}
function stopAnim() { clearTimeout(anim.t); anim.gen++; anim.kind = null; PXS.limited = false; noteLimit(); current.kind = null; renderRunning(); keepAwake(needAwake()); }
function stopAll() { fsStop(false); stopAnim(); stopMusic(false); stopScroll(); markPic(false); holdAbort = true; if (curTD.on) { curTD.on = false; renderCurtain(); } }
function tick() {
  if (!anim.kind || flashLock) return;
  clearTimeout(anim.t);
  if (PX.has(anim.kind)) return pixelTick();
  const pal = S.palette.map(hex2rgb), n = pal.length, sec = swapSeconds();
  let wait = sec * 1000;
  switch (anim.kind) {
    case 'swap': sendColor(pal[anim.i % n]); anim.i++; break;
    case 'flash': { const on = anim.phase % 2 === 0; sendColor(on ? pal[anim.i % n] : [0, 0, 0]); if (!on) anim.i++; anim.phase++; wait = Math.max(120, wait / 2); break; }
    case 'twinkle': { let j; do { j = Math.floor(Math.random() * n); } while (n > 1 && j === anim.i); anim.i = j; sendColor(pal[j]); wait = wait * (0.4 + Math.random()); break; }
    case 'fade': { const steps = Math.max(4, Math.round(sec * 8)); const a = pal[anim.i % n], b = pal[(anim.i + 1) % n]; sendColor(mix(a, b, anim.phase / steps)); anim.phase++; if (anim.phase > steps) { anim.phase = 0; anim.i++; } wait = sec * 1000 / steps; break; }
    case 'rainbow': { anim.phase = (anim.phase + 6) % 360; sendColor(hsv(anim.phase, 1, 1)); wait = sec * 1000 / 12; break; }
    case 'candle': { sendColor([255, 120 + Math.random() * 40, 10], S.bri * (0.55 + Math.random() * 0.45)); wait = 90 + Math.random() * 220; break; }
  }
  anim.t = setTimeout(tick, Math.max(80, wait));
}

/* ---------- per-light effects (bulk paint) ---------- */
function pixelTick() {
  const gen = anim.gen, kind = anim.kind;
  const ctx = { n: S.lampCount, pal: S.palette.map(hex2rgb), t: anim.phase++, k: S.stripeK, motion: S.stripeMotion, st: anim.st };
  const r = PixelFx.render(kind, ctx);
  const t0 = performance.now();
  if (r.solid) sendStrColor(r.solid, Math.max(3, S.bri * r.bri), true);
  else { pvStr({ list: r.list, bri: S.bri }); send(P.Cmd.pixels(r.list, S.bri, S.gentle), true); if (toFai() && r.list.length) fairyColor(r.list[ctx.t % r.list.length], S.bri, true); } // Hello Fairy has no per-bulb paint here: it walks through the pattern's colors
  if (toCur()) curtainPixels(kind, ctx);
  drawStrip(ctx.t);
  const step = PixelFx.stepSeconds(kind, ctx, swapSeconds()) * 1000;
  if (!step) { PXS.limited = false; noteLimit(); return; }           // "Still": painted once
  idle().then(() => {
    if (anim.gen !== gen) return;
    const took = performance.now() - t0;
    PXS.ema = PXS.ema * 0.6 + took * 0.4;
    const lim = step < PXS.ema * 1.05;                                // asked for faster than Bluetooth can repaint
    if (lim !== PXS.limited || lim) { PXS.limited = lim; noteLimit(); }
    anim.t = setTimeout(tick, Math.max(30, step - took));
  });
}
function noteLimit() {
  const txt = PXS.limited && PX.has(anim.kind) ? `Bluetooth limit: ${S.lampCount} lights can only repaint about ${(1000 / PXS.ema).toFixed(1)} times a second, so very fast speeds are capped. Fewer lights or a lower speed looks smoother.` : '';
  ['btNote', 'btNote2'].forEach(id => { const el = $(id); el.textContent = txt; el.classList.toggle('hidden', !txt); });
}
function refreshPx() { if (PX.has(anim.kind) && !flashLock) { anim.gen++; clearTimeout(anim.t); tick(); } }
let pxDebounce; const refreshPxSoon = () => { clearTimeout(pxDebounce); pxDebounce = setTimeout(refreshPx, 250); };

/* ---------- hero: Red & Green ---------- */
function heroRunning() { return current.kind === 'phone:swap' || current.kind === 'device'; }
async function heroToggle() {
  if (heroRunning()) { stopAll(); sendColor(hex2rgb(S.palette[0]), S.bri, false); return; }
  if (!(await ready())) return;
  if (S.runWhere === 'lights' && !(S.target === 'fairy')) startDeviceFx(S.lightsStyle); else startAnim('swap');
}
function drawStrip(t) {
  const box = $('altStrip'), pal = S.palette, m = pal.length, k = S.stripeK, mo = S.stripeMotion;
  if (!box.children.length) for (let i = 0; i < 20; i++) box.appendChild(document.createElement('i'));
  const shift = mo === 'still' ? 0 : mo === 'chase' ? (t | 0) : (t | 0) * k;
  [...box.children].forEach((el, i) => el.style.background = pal[Math.floor((((i - shift) % (m * k)) + m * k) % (m * k) / k)]);
}
function renderRunning() {
  drawStrip(anim.kind === 'stripes' ? anim.phase : 0);
  const sr = current.kind === 'phone:stripes';
  $('altGo').textContent = sr ? 'Stop' : 'Start'; $('altGo').classList.toggle('running', sr);
  document.querySelectorAll('#grpBig button,#grpSmall button').forEach(b => b.classList.toggle('sel', +b.dataset.k === S.stripeK));
  document.querySelectorAll('#motion button').forEach(b => b.classList.toggle('sel', b.dataset.v === S.stripeMotion));
  document.querySelectorAll('#pxFx .fx').forEach(b => b.classList.toggle('sel', current.kind === 'phone:' + b.dataset.k));
  const run = heroRunning();
  $('heroGo').textContent = run ? 'Stop' : 'Start';
  $('heroGo').classList.toggle('running', run);
  document.querySelectorAll('#phoneFx .fx').forEach(b => b.classList.toggle('sel', current.kind === 'phone:' + b.dataset.k));
  document.querySelectorAll('#deviceFx .fx').forEach(b => b.classList.toggle('sel', current.kind === 'device' && +b.dataset.k === S.lightsStyle));
  document.querySelectorAll('#lightsStyle .pill').forEach(b => b.classList.toggle('sel', +b.dataset.k === S.lightsStyle));
}
function paletteChanged() {
  save(); renderChips(); renderFx();
  if (current.kind === 'device') startDeviceFx(S.lightsStyle);
  refreshPx();
}
function renderChips() {
  const box = $('heroChips'); box.innerHTML = '';
  S.palette.forEach((h, i) => {
    const b = document.createElement('button'); b.className = 'chip'; b.style.background = h; b.setAttribute('aria-label', 'Change color ' + (i + 1));
    b.onclick = () => pickColor(h, (v) => { S.palette[i] = v; markPreset(null); paletteChanged(); });
    if (S.palette.length > 2) { const x = document.createElement('span'); x.className = 'x'; x.textContent = '×'; x.onclick = (e) => { e.stopPropagation(); S.palette.splice(i, 1); markPreset(null); paletteChanged(); }; b.appendChild(x); }
    box.appendChild(b);
  });
  if (S.palette.length < 7) { const a = document.createElement('button'); a.className = 'chip add'; a.textContent = '+'; a.setAttribute('aria-label', 'Add a color'); a.onclick = () => pickColor('#ffffff', (v) => { S.palette.push(v); markPreset(null); paletteChanged(); }); box.appendChild(a); }
  const rg = S.palette.length === 2 && S.palette[0] === '#ff0000' && S.palette[1] === '#00ff00';
  const pr = PRESETS.find(p => p.id === S.preset);
  document.querySelector('.hero h2').textContent = rg ? 'Red & Green' : (pr && pr.kind !== 'solid' ? pr.name : 'Your colors');
  $('heroSub').textContent = 'Swaps between ' + (S.palette.length === 2 ? 'these 2 colors' : 'these ' + S.palette.length + ' colors') + ' · tap one to change it';
}
function pickColor(start, cb) {
  const inp = $('colorInput'); inp.value = start;
  inp.oninput = null; inp.onchange = () => cb(inp.value.toLowerCase());
  inp.click();
}
function renderSpeed() {
  const s = swapSeconds();
  const txt = S.runWhere === 'lights' && current.kind !== 'phone:swap' ? `${S.speed} of 100` : `every ${s < 1 ? s.toFixed(1) : s.toFixed(1)} s`;
  const word = S.speed <= 25 ? 'Slow' : S.speed <= 60 ? 'Medium' : S.speed <= 85 ? 'Fast' : 'Very fast';
  $('speed3Out').textContent = word; $('speed3').value = S.speed;
  $('speedOut').textContent = txt; $('speed2Out').textContent = word;
  $('speed').value = S.speed; $('speed2').value = S.speed;
}
function renderRunWhere() {
  document.querySelectorAll('#runWhere button').forEach(b => b.classList.toggle('sel', b.dataset.v === S.runWhere));
  $('lightsStyleRow').classList.toggle('hidden', S.runWhere !== 'lights');
  renderSpeed();
}

/* ---------- presets ---------- */
const PRESETS = [
  { id: 'redgreen', name: 'Red & Green', colors: ['#ff0000', '#00ff00'], kind: 'swap' },
  { id: 'candy', name: 'Candy Cane', colors: ['#ff0000', '#ffffff'], kind: 'swap' },
  { id: 'classic', name: 'Old-School Bulbs', colors: ['#ff0000', '#00ff00', '#0000ff', '#ffb000', '#ff00aa'], kind: 'twinkle' },
  { id: 'xmas', name: 'Merry Mix', colors: ['#ff0000', '#00ff00', '#ffffff', '#ffb000'], kind: 'fade' },
  { id: 'icy', name: 'Icy Winter', colors: ['#2050ff', '#ffffff', '#00e5ff'], kind: 'fade' },
  { id: 'silent', name: 'Silent Night', colors: ['#1a2cff', '#7a00ff'], kind: 'fade', speed: 15 },
  { id: 'warm', name: 'Warm White', colors: ['#ffaa50'], kind: 'solid' },
  { id: 'fire', name: 'Fireplace', colors: ['#ff7a00', '#ff3c00'], kind: 'candle' }
];
function renderPresets() {
  const box = $('presets'); box.innerHTML = '';
  PRESETS.forEach(p => {
    const b = document.createElement('button'); b.className = 'preset'; b.dataset.id = p.id;
    b.innerHTML = `<span class="sw">${p.colors.map(c => `<i style="background:${c}"></i>`).join('')}</span><b>${p.name}</b>`;
    b.onclick = () => applyPreset(p);
    box.appendChild(b);
  });
  markPreset(S.preset);
}
function markPreset(id) { if (id !== undefined) { S.preset = id; save(); } document.querySelectorAll('.preset').forEach(b => b.classList.toggle('sel', b.dataset.id === S.preset)); }
async function applyPreset(p) {
  if (!(await ready())) return;
  if (p.kind === 'solid') { await solid(hex2rgb(p.colors[0])); markPreset(p.id); return; }
  S.palette = p.colors.slice(); if (p.speed) S.speed = p.speed;
  markPreset(p.id); save(); renderChips(); renderSpeed(); renderFx();
  if (p.kind === 'swap' && S.runWhere === 'lights') startDeviceFx(S.lightsStyle); else startAnim(p.kind);
  toast(p.name + ' on');
}

/* ---------- effects tab ---------- */
function renderFx() {
  const pal = S.palette;
  const box = $('phoneFx'); box.innerHTML = '';
  Object.entries(FX).forEach(([k, f]) => {
    const cols = k === 'rainbow' ? ['#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f'] : k === 'candle' ? ['#ff7a00', '#ffb347', '#ff3c00'] : pal;
    const b = document.createElement('button'); b.className = 'fx'; b.dataset.k = k;
    b.innerHTML = `<span class="sw">${cols.map(c => `<i style="background:${c}"></i>`).join('')}</span><b>${f.name}</b><span class="sub">${f.desc}</span>`;
    b.onclick = async () => { if (current.kind === 'phone:' + k) return stopAll(); if (await ready()) startAnim(k); };
    box.appendChild(b);
  });
  const px = $('pxFx'); px.innerHTML = '';
  PixelFx.kinds.forEach(k => {
    const cols = k === 'candycane' ? ['#ff0000', '#ffffff'] : k === 'rainbowscroll' ? ['#f00', '#ff0', '#0f0', '#0ff', '#00f', '#f0f'] : pal;
    const b = document.createElement('button'); b.className = 'fx'; b.dataset.k = k;
    b.innerHTML = `<span class="sw">${cols.map(c => `<i style="background:${c}"></i>`).join('')}</span><b>${PixelFx.INFO[k][0]}</b><span class="sub">${PixelFx.INFO[k][1]}</span>`;
    b.onclick = async () => { if (current.kind === 'phone:' + k) { stopAll(); sendColor(hex2rgb(S.palette[0]), S.bri, false); return; } if (await ready()) startPx(k); };
    px.appendChild(b);
  });
  const d = $('deviceFx'); d.innerHTML = '';
  const ls = $('lightsStyle'); ls.innerHTML = '';
  for (let i = 0; i <= P.MAX_EFFECT; i++) {
    const b = document.createElement('button'); b.className = 'fx'; b.dataset.k = i; b.textContent = i + 1; b.setAttribute('aria-label', 'Light pattern ' + (i + 1));
    b.onclick = async () => { if (await ready()) startDeviceFx(i); };
    d.appendChild(b);
    const c = document.createElement('button'); c.className = 'pill'; c.dataset.k = i; c.textContent = i + 1;
    c.onclick = async () => { S.lightsStyle = i; save(); renderRunning(); if (heroRunning() || await ready()) startDeviceFx(i); };
    ls.appendChild(c);
  }
  renderRunning();
}

/* ---------- colors tab ---------- */
const SWATCHES = [['Red', '#ff0000'], ['Orange', '#ff6a00'], ['Gold', '#ffb000'], ['Yellow', '#ffee00'], ['Green', '#00ff00'], ['Teal', '#00ffaa'], ['Ice', '#00e5ff'], ['Blue', '#0030ff'], ['Purple', '#8000ff'], ['Pink', '#ff00aa'], ['Warm', '#ffaa50'], ['White', '#ffffff']];
function renderSwatches() {
  const box = $('swatches'); box.innerHTML = '';
  SWATCHES.forEach(([n, h]) => { const b = document.createElement('button'); b.className = 'swatch'; b.style.background = h; b.textContent = n; b.onclick = () => solid(hex2rgb(h)); box.appendChild(b); });
}
function updateColorUI() {
  $('colorPreview').style.background = rgb2hex(S.color);
  $('hue').value = S.hue; $('sat').value = S.sat;
  $('hueOut').innerHTML = '<span style="display:inline-block;width:22px;height:22px;border-radius:50%;vertical-align:middle;background:' + rgb2hex(hsv(S.hue, 1, 1)) + '"></span>'; $('satOut').textContent = S.sat + '% white';
}
let hueDebounce;
function hueChanged() {
  S.hue = +$('hue').value; S.sat = +$('sat').value;
  const c = mix(hsv(S.hue, 1, 1), [255, 255, 255], S.sat / 100);
  S.color = c.map(Math.round); updateColorUI(); save();
  if (anim.kind || music.on || current.kind === 'device') stopAll();
  clearTimeout(hueDebounce); holdAbort = true;
  ensureOn(); sendColor(S.color);
  markPreset(null);
}

/* ---------- brightness / speed ---------- */
let fxDebounce, briT;
function briChanged(v, init) {
  S.bri = +v; save(); $('bri').value = S.bri; $('bri2').value = S.bri;
  $('briOut').textContent = S.bri + '%'; $('bri2Out').textContent = S.bri + '%';
  PV.bri(S.bri);
  if (init) return;
  if (curOn()) { clearTimeout(briT); briT = setTimeout(() => C.brightness(S.bri), 120); }
  if (current.kind === 'fairy') { clearTimeout(fxDebounce); fxDebounce = setTimeout(() => fairyPreset(S.fairyPreset), 150); }
  else if (current.kind === 'device') { clearTimeout(fxDebounce); fxDebounce = setTimeout(() => startDeviceFx(S.lightsStyle), 250); }
  else if (PX.has(anim.kind)) refreshPxSoon();
  else if (!anim.kind && !music.on) sendColor(S.color);
}
function speedChanged(v) {
  S.speed = +v; save(); renderSpeed(); if (PX.has(anim.kind)) refreshPxSoon();
  if (current.kind === 'fairy' && fairOn()) F.setSpeed(S.speed);
  if (current.kind === 'device') { clearTimeout(fxDebounce); fxDebounce = setTimeout(() => startDeviceFx(S.lightsStyle), 250); }
}

/* ---------- music ---------- */
const music = { on: false, ctx: null, stream: null, an: null, raf: null, avg: 0, last: 0, i: 0, lastSend: 0 };
async function startMusic() {
  if (!(await ready())) return;
  try {
    music.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch { toast('Microphone permission is needed for music mode.', 4000); return; }
  stopAnim();
  music.ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = music.ctx.createMediaStreamSource(music.stream);
  music.an = music.ctx.createAnalyser(); music.an.fftSize = 1024; music.an.smoothingTimeConstant = 0.5;
  src.connect(music.an);
  music.on = true; music.avg = 0; current.kind = 'music'; ensureOn(); keepAwake(true);
  $('musicBtn').textContent = 'Stop listening'; $('musicBtn').classList.add('running');
  const buf = new Uint8Array(music.an.frequencyBinCount);
  const loop = (t) => {
    if (!music.on) return;
    music.an.getByteFrequencyData(buf);
    let bass = 0; for (let i = 1; i < 12; i++) bass += buf[i]; bass /= 11 * 255;   // ~40-500 Hz
    const gain = 0.6 + (S.sens / 100) * 3.4;
    const level = Math.min(1, bass * gain);
    music.avg = music.avg * 0.95 + level * 0.05;
    $('meterBar').style.width = Math.round(level * 100) + '%';
    const pal = S.palette.map(hex2rgb);
    const beat = level > 0.25 && level > music.avg * 1.35 && t - music.last > 180;
    if (beat) { music.last = t; music.i = (music.i + 1) % pal.length; }
    if (t - music.lastSend > 70) { // ~14 updates/s max over BLE
      music.lastSend = t;
      if (S.musicStyle === 'pulse') sendColor(pal[music.i], Math.max(4, Math.round(S.bri * (0.08 + 0.92 * level))));
      else if (beat) sendColor(pal[music.i]);
    }
    music.raf = requestAnimationFrame(loop);
  };
  music.raf = requestAnimationFrame(loop);
}
function stopMusic(restore = true) {
  if (!music.on) return;
  music.on = false; cancelAnimationFrame(music.raf);
  music.stream && music.stream.getTracks().forEach(t => t.stop()); music.ctx && music.ctx.close();
  $('musicBtn').textContent = 'Start listening'; $('musicBtn').classList.remove('running'); $('meterBar').style.width = '0';
  if (current.kind === 'music') current.kind = null;
  keepAwake(needAwake());
  if (restore) sendColor(S.color, S.bri, false);
}

/* ---------- timers (in the app: the protocol has no known on-device timer) ---------- */
async function setPower(on) {
  S.power = on; save(); setPowerUI();
  if (!on) stopAll();
  send(t => P.Cmd.power(on, t));
  fairyPower(on);
  if (curOn()) { C.on = on; C.power(on); }
}
function renderSleep() {
  const box = $('sleepChips'); box.innerHTML = '';
  [[15, '15 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours'], [0, 'Cancel']].forEach(([m, l]) => {
    const b = document.createElement('button'); b.className = 'pill'; b.textContent = l;
    b.onclick = () => { S.sleepUntil = m ? Date.now() + m * 60000 : 0; save(); keepAwake(needAwake()); sleepStatus(); toast(m ? `Lights will turn off in ${l}` : 'Timer cancelled'); };
    box.appendChild(b);
  });
  sleepStatus();
}
function sleepStatus() {
  const left = S.sleepUntil - Date.now();
  $('sleepStatus').textContent = left > 0 ? `Turning off in ${Math.ceil(left / 60000)} min` : 'No timer set';
}
function checkTimers() {
  const now = new Date();
  if (S.sleepUntil && Date.now() >= S.sleepUntil) { S.sleepUntil = 0; save(); setPower(false); toast('Sleep timer: lights off'); }
  const hm = now.toTimeString().slice(0, 5), day = now.toDateString();
  if (S.onAtEn && hm === S.onAt && S.fired.on !== day) { S.fired.on = day; save(); setPower(true); if (lastAction) lastAction(); }
  if (S.offAtEn && hm === S.offAt && S.fired.off !== day) { S.fired.off = day; save(); setPower(false); }
  sleepStatus();
}
setInterval(checkTimers, 15000);

function updateInfo() {
  const a = !S.strings.length ? 'No string lights remembered yet.' : S.strings.map(rec => { const l = links().find(x => x.id === rec.id); const nm = multi() ? rec.label + ' (' + (rec.name || 'string') + ')' : (rec.name || S.deviceName); return `String lights: ${nm}${l && l.fw ? ' · firmware ' + l.fw : ''}${l ? ' · using ' + (l.type === 'TYPE1' ? 'older' : 'newer') + ' light commands' : ''}${multi() ? (l && l.connected ? ' · connected' : ' · not connected') : ''}`; }).join('\n');
  const i = C.info, b = S.curtainName ? `Curtain: ${S.curtainName}${i && i.fv ? ' · firmware ' + i.fv : ''}${C.gridReady ? ` · ${i.width} × ${i.height} grid` : ''}` : 'No curtain remembered yet.';
  const f = S.fairyName ? `Hello Fairy: ${S.fairyName}` : 'No Hello Fairy lights remembered yet.';
  $('devInfo').innerHTML = ''; a.split('\n').concat([b, f]).forEach(t => { const d = document.createElement('div'); d.textContent = t; $('devInfo').appendChild(d); });
}



/* ---------- Themes ---------- */
const THEMES = [
  { id: 'xmas', name: 'Christmas classic', colors: ['#ff0000', '#00ff00', '#ffffff', '#ffb000'], fx: 'stripes', k: 2, motion: 'chase' },
  { id: 'candy', name: 'Candy Cane', colors: ['#ff0000', '#ffffff'], fx: 'candycane' },
  { id: 'hanukkah', name: 'Hanukkah', colors: ['#0044ff', '#ffffff'], fx: 'gradient' },
  { id: 'newyear', name: "New Year's", colors: ['#ffc83a', '#c0c0c0', '#ffffff'], fx: 'sparkle' },
  { id: 'valentine', name: "Valentine's", colors: ['#ff0000', '#ff2a7f', '#ffffff'], fx: 'breathing' },
  { id: 'stpat', name: "St. Patrick's", colors: ['#00c853', '#7ddc1f', '#ffc400'], fx: 'wipe' },
  { id: 'july4', name: '4th of July', colors: ['#ff0000', '#ffffff', '#0033ff'], fx: 'stripes', k: 3, motion: 'chase' },
  { id: 'halloween', name: 'Halloween', colors: ['#ff6a00', '#8a2be2'], fx: 'theater' },
  { id: 'thanks', name: 'Thanksgiving', colors: ['#ff7a00', '#ffb000', '#b5651d'], fx: 'gradient' },
  { id: 'mariners', name: 'Mariners', colors: ['#0c2c56', '#005c5c', '#c4ced4'], fx: 'comet' },
  { id: 'kraken', name: 'Kraken', colors: ['#001628', '#99d9d9', '#e9072b'], fx: 'stripes', k: 3, motion: 'swap' },
  { id: 'sounders', name: 'Sounders', colors: ['#5d9741', '#005695'], fx: 'stripes', k: 3, motion: 'chase' },
  { id: 'huskies', name: 'Huskies', colors: ['#4b2e83', '#ffc82e'], fx: 'wipe' },
  { id: 'cougars', name: 'Cougars', colors: ['#981e32', '#5e6a71'], fx: 'stripes', k: 1, motion: 'swap' }
];
function themeLabel(t) {
  if (t.fx === 'stripes') return `Stripes of ${t.k}, ${t.motion === 'chase' ? 'marching' : 'swapping'}`;
  return PixelFx.INFO[t.fx][0];
}
function renderThemes() {
  const box = $('themes'); box.innerHTML = '';
  THEMES.forEach(t => {
    const b = document.createElement('button'); b.className = 'preset theme'; b.dataset.id = t.id;
    b.innerHTML = `<span class="sw">${t.colors.map(c => `<i style="background:${c}"></i>`).join('')}</span><b>${t.name}</b><span class="sub">${themeLabel(t)}</span>`;
    b.onclick = () => applyTheme(t); box.appendChild(b);
  });
  markTheme();
}
function markTheme() { document.querySelectorAll('.theme').forEach(b => b.classList.toggle('sel', b.dataset.id === S.theme)); }
async function applyTheme(t) {
  if (!(await ready())) return;
  S.palette = t.colors.slice(); if (t.k) { S.stripeK = t.k; S.stripeMotion = t.motion; }
  S.theme = t.id; markPreset(null); save(); renderChips(); renderFx(); renderRunning(); markTheme();
  startPx(t.fx); toast(`${t.name}: ${themeLabel(t)}`);
}

/* ---------- Seahawks theme ---------- */
const SEA = { navy: '#002244', green: '#69be28', gray: '#a5acaf' };
function renderSea() {
  const box = $('seaDots'); box.innerHTML = '';
  [['Navy', SEA.navy], ['Green', SEA.green], ['Gray', SEA.gray]].forEach(([n, c]) => {
    const b = document.createElement('button'); b.style.background = c; b.textContent = n; b.setAttribute('aria-label', 'Solid ' + n);
    b.onclick = () => solid(hex2rgb(c)); box.appendChild(b);
  });
}
async function seaPattern(kind) {
  if (!(await ready())) return;
  S.palette = [SEA.navy, SEA.green]; markPreset(null); save(); renderChips(); renderFx();
  if (kind === 'alt') { S.stripeK = 1; S.stripeMotion = 'swap'; save(); startPx('stripes'); }
  else if (S.runWhere === 'lights') startDeviceFx(S.lightsStyle); else startAnim('swap');
}

/* ---------- Game Day: live Seahawks score from ESPN's public scoreboard ---------- */
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/';
const GD = { game: null, last: null, timer: null, busy: false, queue: [], pollOverride: +new URLSearchParams(location.search).get('poll') || 0 };
function parseGame(ev) {
  const comp = ev.competitions[0], st = comp.status || ev.status || {}, ty = st.type || {};
  const sea = comp.competitors.find(c => c.team.abbreviation === 'SEA'), opp = comp.competitors.find(c => c.team.abbreviation !== 'SEA');
  if (!sea || !opp) return null;
  const sc = (c) => { const s = c.score; const v = s && typeof s === 'object' ? (s.value != null ? s.value : s.displayValue) : s; const n = parseInt(v, 10); return isNaN(n) ? 0 : n; };
  const per = st.period || 0;
  return { id: ev.id, state: ty.state || 'pre', name: ty.name || '', sea: sc(sea), opp: sc(opp), oppAbbr: opp.team.abbreviation, home: sea.homeAway === 'home',
    period: per, clock: st.displayClock || '', date: ev.date, detail: ty.shortDetail || '' };
}
async function fetchJSON(path) { const r = await fetch(ESPN + path); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function getSeahawksGame() {
  const sb = await fetchJSON('scoreboard');
  const ev = (sb.events || []).find(e => e.shortName && /\bSEA\b/.test(e.shortName));
  if (ev) return parseGame(ev);
  // bye week or not on this week's board: use the team schedule (CORS-enabled) to find the next game
  const sc = await fetchJSON('teams/sea/schedule');
  const next = (sc.events || []).find(e => { const t = e.competitions[0].status.type; return t.state !== 'post'; });
  return next ? parseGame(next) : null;
}
function classify(d) { return d >= 6 ? 'td' : d >= 2 ? 'small' : null; } // 6+ touchdown (7/8 with PAT), 2-5 safety/2-pt/field goal, 1 = extra point (no flash)
function processGame(g) {
  GD.game = g; renderGame();
  if (!g) return;
  const L = GD.last;
  if (L && L.id === g.id && g.state === 'in') {
    const ds = g.sea - L.sea, dopp = g.opp - L.opp;
    if (ds > 0) { const k = classify(ds); if (k) flash(k); }
    else if (dopp > 0 && S.gdOpp && classify(dopp)) flash('opp');
  }
  GD.last = { id: g.id, sea: g.sea, opp: g.opp };
}
function gamePeriod(g) { return g.name === 'STATUS_HALFTIME' ? 'Halftime' : g.state === 'in' ? (g.period > 4 ? 'OT' : 'Q' + g.period) + ' · ' + g.clock : ''; }
function renderGame() {
  const g = GD.game, line = $('gdLine'), score = $('gdScore'), sub = $('gdSub');
  if (!S.gameDay) { line.textContent = 'Tap Turn on to follow the Seahawks'; score.textContent = ''; sub.textContent = ''; return; }
  if (!g) { line.textContent = 'No Seahawks game found'; score.textContent = ''; sub.textContent = ''; return; }
  const matchup = g.home ? `${g.oppAbbr} at Seattle` : `Seattle at ${g.oppAbbr}`;
  if (g.state === 'pre') {
    line.textContent = 'Next game: ' + matchup;
    score.textContent = ''; sub.textContent = new Date(g.date).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
  } else {
    line.textContent = g.state === 'in' ? 'Live now: ' + matchup : 'Final: ' + matchup;
    score.innerHTML = `<em>SEA ${g.sea}</em> &ndash; ${g.oppAbbr} ${g.opp}`;
    sub.textContent = g.state === 'in' ? gamePeriod(g) : (g.sea > g.opp ? 'Seahawks win!' : g.sea < g.opp ? 'Seahawks lose' : 'Tie');
  }
}
function nextPollMs(g) {
  if (GD.pollOverride) return GD.pollOverride * 1000;
  if (!g) return 30 * 60e3;
  if (g.state === 'in') return 15e3;
  if (g.state === 'pre') { const m = new Date(g.date) - Date.now(); return m < 3600e3 ? 30e3 : m < 6 * 3600e3 ? 120e3 : 600e3; }
  return 600e3; // final
}
async function gdPoll() {
  clearTimeout(GD.timer);
  if (!S.gameDay) return;
  try { processGame(await getSeahawksGame()); }
  catch (e) { $('gdSub').textContent = 'Could not reach the score service. Trying again…'; console.warn(e); }
  GD.timer = setTimeout(gdPoll, nextPollMs(GD.game));
}
function setGameDay(on) {
  S.gameDay = on; save(); GD.last = null;
  $('gdGo').textContent = on ? 'Turn off' : 'Turn on'; $('gdGo').classList.toggle('running', on);
  keepAwake(needAwake()); renderGame();
  if (on) { $('gdLine').textContent = 'Checking the score…'; gdPoll(); } else clearTimeout(GD.timer);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.gameDay) gdPoll(); });


/* ---------- Hello Fairy: Seahawks theme (phone-run color changes; the Fairy lights show one color at a time) ---------- */
const FS = { kind: null, t: null, i: 0, phase: 0, gen: 0 };
const FS_KINDS = {
  swap:  { name: 'Navy & Green swap', pal: ['navy', 'green'], ms: 1500 },
  cycle: { name: 'Slow 3-color cycle', pal: ['navy', 'green', 'gray'], ms: 4000 },
  pulse: { name: '12th Man pulse', pal: ['green'], ms: 250, period: 14 }   // green breathing, about 3.5 s per breath
};
function fsStep() {
  if (!FS.kind) return;
  const gen = FS.gen, k = FS_KINDS[FS.kind];
  if (FS.kind === 'pulse') {
    const lvl = 0.12 + 0.88 * (0.5 - 0.5 * Math.cos(2 * Math.PI * FS.phase / k.period)); FS.phase++;
    fairySend([hex2rgb(SEA.green)], Math.max(5, S.bri * lvl));
  } else {
    fairySend([hex2rgb(SEA[k.pal[FS.i % k.pal.length]])], S.bri); FS.i++;
  }
  FS.t = setTimeout(() => { if (FS.gen === gen) fsStep(); }, k.ms);
}
// send a color to the Fairy lights only (not the iDeal string or curtain), and show it on the preview
function fairySend(cols, bri) {
  const c = cols[0]; pvStr({ solid: c, bri });
  fairyColor(c, bri, false, true);
}
async function fsStart(kind) {
  if (!(await ready())) return;
  stopAll();
  if (F.connected && !toFai()) addDev('f');
  FS.kind = kind; FS.i = 0; FS.phase = 0; FS.gen++;
  ensureOn(); keepAwake(true);
  fLast = null;
  fsStep(); renderFs();
  if (!F.connected) toast('Preview only. Connect the Hello Fairy lights to see it on them.', 3500);
}
function fsStop(restore) {
  if (!FS.kind) return;
  clearTimeout(FS.t); FS.gen++; FS.kind = null; fLast = null;
  keepAwake(needAwake());
  if (restore) fairySend([S.color], S.bri);
  renderFs();
}
function resumeFs() { if (FS.kind) { clearTimeout(FS.t); FS.gen++; fsStep(); } }
function renderFs() {
  document.querySelectorAll('[data-fs]').forEach(b => b.classList.toggle('sel', b.dataset.fs === FS.kind));
}
async function fsSolid(name) {
  stopAll(); S.color = hex2rgb(SEA[name]); save();
  if (await ready()) { ensureOn(); fairySend([S.color], S.bri); }
  updateColorUI(); markPreset(null);
}
function buildFs() {
  document.querySelectorAll('.fySea').forEach(card => {
    card.querySelectorAll('[data-solid]').forEach(b => b.onclick = () => fsSolid(b.dataset.solid));
    card.querySelectorAll('[data-fs]').forEach(b => b.onclick = () => { if (FS.kind === b.dataset.fs) fsStop(true); else fsStart(b.dataset.fs); });
  });
}

/* flashes: take over the lights, then put everything back */
const PIC_HOLD_MS = 15000;
const FLASH = { td: { ms: 10000, step: 220, bri: 100 }, small: { ms: 4000, step: 330, bri: 100 } };
let flashing = false, holdAbort = false, flashAll = false;
// Score flashes reach the Hello Fairy lights whenever they are connected and the Game Day checkbox allows it, whatever view is selected.
const gdF = () => F.connected && S.gdFairy !== false;
function fRestore(snap) {
  if (!gdF() || !snap) return;
  if (snap.type === 'preset') { F.setPreset(snap.n, S.bri); F.setSpeed(S.speed); fSnap = snap; }
  else if (snap.type === 'off') { F.power(false); fSnap = snap; }
  else F.color(snap.c, snap.bri, false);
}
async function flash(kind) {
  if (flashing) return false;
  flashing = true; flashLock = true; flashAll = true;
  const wasOn = S.power, curWasOn = C.on, prev = { fSnap: fSnap, fs: FS.kind, anim: anim.kind, device: current.kind === 'device', music: music.on, curLook: curLast };
  clearTimeout(anim.t); clearTimeout(FS.t); FS.gen++; curTD.on = false; holdAbort = false; stopScroll();
  const cols = [hex2rgb(SEA.navy), hex2rgb(SEA.green)];
  const cur = toCur(), grid = cur && gridOk() && kind === 'td';
  try {
    if (!wasOn) { PV.power(true); if (gdF() && !S.power) F.power(true); await send1(t => P.Cmd.power(true, t)); }
    if (curOn() && !C.on) C.power(true);
    if (kind === 'opp') {
      const base = S.color; // short dim pulse in the current look
      for (let i = 0; i < 2; i++) {
        if (curOn()) C.brightness(Math.max(5, S.bri * 0.12)); PV.curDim(0.12);
        if (gdF()) F.color(base, 12, false);
        await sc1(base, 12); await sleep(450);
        if (curOn()) C.brightness(S.bri); PV.curDim(1);
        if (gdF()) F.color(base, S.bri, false);
        await sc1(base, S.bri); await sleep(450);
      }
    } else {
      const f = FLASH[kind], t0 = Date.now(); let i = 0;
      while (Date.now() - t0 < f.ms) {
        const c = cols[i % 2];
        if (cur) { if (grid) { const G = curGrid(); cFrame(tdFrame(i, Date.now() - t0), G.W, G.H); } else cColor(c, false); }
        if (gdF()) F.color(c, f.bri, false);
        i++;
        await sc1(c, f.bri); await sleep(f.step);
      }
    }
  } catch (e) { console.warn('flash failed', e); }
  PV.curDim(1);
  if (kind === 'td' && grid && S.gdPic) { // after the touchdown animation, hold the Game Day picture for a while
    try {
      const G = curGrid(), px = picFrame(S.ctPic === 'gohawks' ? 'gohawks' : 'gameday'); cFrame(px, G.W, G.H);
      if (toStr()) await sc1(hex2rgb(SEA.green), Math.min(S.bri, 70));
      if (gdF()) F.color(hex2rgb(SEA.green), Math.min(S.bri, 70), false);
      holdAbort = false; flashLock = false; // the picture is a hold, not a lock: anything Eli starts takes over at once
      for (let t = 0; t < PIC_HOLD_MS && !holdAbort; t += 250) await sleep(250);
    } catch (e) { console.warn('picture hold failed', e); }
  }
  const aborted = holdAbort; holdAbort = false;
  flashLock = false; flashing = false;
  flashAll = !aborted; // putting the strings back reaches every string the flash took over
  if (aborted) return true;
  // back to what it was doing
  if (prev.anim) {
    clearTimeout(anim.t); tick();
    // strings the running effect is not aimed at go back to the plain color instead of staying on the flash color
    if (flashAll && selId() !== 'all') links().filter(l => l.connected && !selLinks().includes(l)).forEach(l => sendTo(l, t => P.Cmd.color(S.color[0], S.color[1], S.color[2], S.bri, t)));
  }
  else if (prev.device) sendDeviceFx();
  else if (!prev.music) sendStrColor(S.color, S.bri, false);
  if (prev.fs) { FS.kind = prev.fs; resumeFs(); }
  else if (gdF()) fRestore(prev.fSnap || { type: 'color', c: S.color, bri: S.bri });
  if (cur && !prev.anim && !prev.device) { if (prev.curLook) prev.curLook(); else if (!prev.music) curColor(S.color, S.bri, false); }
  if (!wasOn) { S.power = false; setPowerUI(); if (gdF()) F.power(false); await send1(t => P.Cmd.power(false, t)); }
  if (curOn() && !curWasOn && !S.power) { C.on = false; C.power(false); }
  if (flashAll) { try { await idle(); } catch {} if (prev.music && music.on) setTimeout(() => { flashAll = false; }, 300); else flashAll = false; }
  return true;
}
async function send1(steps) { send(steps, false); await idle(); }
async function sc1(c, bri) { const b = bri == null ? S.bri : bri; pvStr({ solid: c, bri: b }); send(t => P.Cmd.color(c[0], c[1], c[2], b, t), false); await idle(); }
async function testFlash(kind) { flash(kind); }

/* ---------- curtain: grid effects, words, touchdown, scenes ---------- */
// Per-light effects on the grid: stripes/comets/wipes run across the columns, candy cane and rainbow run diagonally, sparkle uses every light.
function curtainPixels(kind, ctx) {
  if (!gridOk()) { const r = PixelFx.render(kind, Object.assign({}, ctx, { n: 8, st: {} })); if (r.solid) curColor(r.solid, S.bri * r.bri); else curColor(r.list[0]); return; }
  const { W, H } = curGrid(), diag = kind === 'candycane' || kind === 'rainbowscroll', all = kind === 'sparkle';
  const n = all ? W * H : diag ? W + H - 1 : W;
  anim.cst = anim.cst || {};
  const r = PixelFx.render(kind, Object.assign({}, ctx, { n, st: anim.cst }));
  if (r.solid) { curColor(r.solid, S.bri * r.bri); return; }
  const px = new Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = r.list[all ? y * W + x : diag ? x + y : x];
  cFrame(px, W, H);
}
const TEXT_STYLES = { hawks: { fg: ['#69be28'], bg: [0, 20, 60] }, xmas: { fg: ['#ff0000', '#00ff00'], bg: [0, 0, 0] }, white: { fg: ['#ffffff'], bg: [0, 0, 0] } };
// Draw the words in a canvas, then pack them into the 1-bit bitmap the curtain scrolls by itself (same format as the SmartDawn app).
function textBitmap(text, H) {
  const cv = document.createElement('canvas'), cx = cv.getContext('2d');
  let size = Math.max(7, Math.min(64, Math.floor((H - 2) * 0.85))), font, m, w, h;
  for (; size >= 6; size--) {
    font = `bold ${size}px Arial, sans-serif`; cx.font = font; m = cx.measureText(text);
    w = Math.max(1, Math.ceil(m.width) + 1); h = Math.max(1, Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 1);
    if (h <= H) break;
  }
  cv.width = w; cv.height = h; cx.font = font; cx.textBaseline = 'alphabetic'; cx.fillStyle = '#f00';
  cx.fillText(text, 0, Math.round(m.actualBoundingBoxAscent));
  const d = cx.getImageData(0, 0, w, h).data, on = new Array(w * h);
  for (let i = 0; i < w * h; i++) on[i] = d[i * 4] > 90 ? 1 : 0;
  return { width: w, height: h, bitmap: CP.packBitmap(on, w, h) };
}
// Scrolling words. Two ways: "stream" (default) draws the text here and sends shifted pictures to the curtain, like the Touchdown
// animation, so it scrolls at a speed we control and the house preview shows exactly the same frames. "device" sends the curtain its own
// scroll-text command (what the SmartDawn app does) and the curtain scrolls it by itself, even after this page is closed.
const curScroll = { on: false, gen: 0 };
function stopScroll() { if (curScroll.on) { curScroll.on = false; curScroll.gen++; renderCurtain(); keepAwake(needAwake()); } }
const scrollPps = () => 3 + S.ctSpeed * 0.27; // columns per second: 3 (slow) to 30 (fast)
// Render the words as a strip of per-pixel colors, H rows tall, with a gap of one screen width at the end so it loops cleanly.
function scrollStrip(text, W, H, style) {
  const cv = document.createElement('canvas'), cx = cv.getContext('2d');
  let size = Math.max(7, Math.min(64, Math.floor((H - 2) * 0.85))), m, asc, desc;
  for (; size >= 6; size--) { cx.font = `bold ${size}px Arial, sans-serif`; m = cx.measureText(text); asc = m.actualBoundingBoxAscent; desc = m.actualBoundingBoxDescent; if (Math.ceil(asc + desc) + 1 <= H) break; }
  const tw = Math.max(1, Math.ceil(m.width) + 1), sw = tw + Math.max(6, Math.round(W * 0.6));
  cv.width = tw; cv.height = H; cx.font = `bold ${size}px Arial, sans-serif`; cx.textBaseline = 'alphabetic'; cx.fillStyle = '#fff';
  cx.fillText(text, 0, Math.round((H - (asc + desc)) / 2 + asc));
  const d = cx.getImageData(0, 0, tw, H).data, fgs = style.fg.map(hex2rgb), bg = style.bg;
  // which letter does each column belong to (for two-color styles)
  const colorAt = new Array(tw); let acc = 0;
  for (let k = 0; k < text.length; k++) { const w2 = cx.measureText(text.slice(0, k + 1)).width; for (let x = Math.floor(acc); x < Math.min(tw, Math.ceil(w2)); x++) colorAt[x] = fgs[k % fgs.length]; acc = w2; }
  const px = new Array(sw * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < sw; x++) px[y * sw + x] = (x < tw && d[(y * tw + x) * 4 + 3] > 110) ? (colorAt[x] || fgs[0]) : bg;
  return { sw, H, px };
}
function scrollFrame(strip, W, off) { // a W-wide window onto the looping strip, starting at column `off`
  const out = new Array(W * strip.H);
  for (let y = 0; y < strip.H; y++) for (let x = 0; x < W; x++) out[y * W + x] = strip.px[y * strip.sw + ((off + x) % strip.sw)];
  return out;
}
async function runScroll(strip, gen) {
  const G = curGrid(); let pos = 0, prev = Date.now();
  while (curScroll.on && curScroll.gen === gen) {
    const t = Date.now(); pos += scrollPps() * (t - prev) / 1000; prev = t;
    cFrame(scrollFrame(strip, G.W, Math.floor(pos) % strip.sw), G.W, G.H);
    await C.idle(); // paced by how fast the curtain takes pictures; the position follows the clock, so the speed stays right
    await sleep(Math.max(35, 70 - (Date.now() - t)));
  }
}
async function showWords() {
  if (curScroll.on && S.ctMode === 'stream' && $('ctText').value.trim().toUpperCase() === S.ctText) { stopScroll(); curColor(S.color, S.bri, false); return; } // second tap = stop
  S.ctText = ($('ctText').value || '').trim().toUpperCase() || 'GO HAWKS'; save();
  if (!toCur()) addDev('c');
  if (!C.connected && !noPrompt) { if (!(await userConnect('curtain', true))) noPrompt = true; }
  if (!gridOk()) { toast('The curtain did not report its size, so words are not available.', 4000); return; }
  stopAll(); curTD.on = false; ensureOn();
  const st = TEXT_STYLES[S.ctStyle] || TEXT_STYLES.hawks, G = curGrid();
  if (S.ctMode === 'stream') {
    const strip = scrollStrip(S.ctText, G.W, G.H, st);
    curScroll.on = true; const gen = ++curScroll.gen; renderCurtain(); keepAwake(true);
    curLast = () => { if (!curScroll.on) { curScroll.on = true; const g2 = ++curScroll.gen; renderCurtain(); runScroll(strip, g2); } };
    toast(`"${S.ctText}" is scrolling`);
    return runScroll(strip, gen);
  }
  const bm = textBitmap(S.ctText, G.H);
  if (bm.bitmap.length > 3800) { toast('That is too long for the curtain. Try fewer words.'); return; }
  const speed = S.ctSpeed <= 33 ? 1 : S.ctSpeed <= 66 ? 2 : 3;
  cText({ text: S.ctText, width: bm.width, height: bm.height, bitmap: bm.bitmap, colors: st.fg.map(hex2rgb), bg: st.bg, speed, seconds: 3600 });
  toast(`"${S.ctText}" is scrolling on the curtain`);
}
// Touchdown: 12 -> TD flashing -> green rings bursting out. Each frame is a full-grid picture.
const curTD = { on: false, gen: 0 };
const _td = { cv: null };
function tdFrame(i, ms) {
  const { W, H } = curGrid();
  if (!_td.cv) _td.cv = document.createElement('canvas');
  const cv = _td.cv; cv.width = W; cv.height = H; const cx = cv.getContext('2d');
  const navy = 'rgb(0,30,110)', green = '#69be28', gray = '#a5acaf', ph = Math.floor(ms / 2500) % 4;
  cx.fillStyle = navy; cx.fillRect(0, 0, W, H);
  cx.textAlign = 'center'; cx.textBaseline = 'middle';
  if (ph === 0 || ph === 1) {
    const flip = i % 2 === 1, word = ph === 0 ? 'TD' : '12';
    cx.fillStyle = flip ? green : navy; cx.fillRect(0, 0, W, H);
    cx.fillStyle = flip ? navy : green; cx.font = `bold ${Math.floor(Math.min(H * 0.9, W * 0.62))}px Arial, sans-serif`;
    cx.fillText(word, W / 2, H / 2 + 1);
  } else {
    const t = (ms % 2500) / 2500, R = Math.hypot(W, H) / 2;
    for (let k = 0; k < 3; k++) { const r = ((t + k / 3) % 1) * R; cx.strokeStyle = k === 1 ? gray : green; cx.lineWidth = Math.max(2, W / 10); cx.beginPath(); cx.arc(W / 2, H / 2, r, 0, Math.PI * 2); cx.stroke(); }
  }
  // snap anti-aliased edges to the three team colors so every frame stays crisp
  const pal = [[0, 30, 110], [105, 190, 40], [165, 172, 175]];
  const d = cx.getImageData(0, 0, W, H).data, px = new Array(W * H);
  for (let p = 0; p < W * H; p++) {
    let best = pal[0], bd = 1e9;
    for (const c of pal) { const e = (c[0] - d[p * 4]) ** 2 + (c[1] - d[p * 4 + 1]) ** 2 + (c[2] - d[p * 4 + 2]) ** 2; if (e < bd) { bd = e; best = c; } }
    px[p] = best;
  }
  return px;
}
// Game Day picture: original pixel art (a bold 12 or GO HAWKS with a feather plume of our own design) in the three team colors.
const TEAM = [[0, 34, 68], [105, 190, 40], [165, 172, 175]]; // navy #002244, action green #69BE28, wolf grey #A5ACAF
function snapTeam(cx, W, H) {
  const d = cx.getImageData(0, 0, W, H).data, px = new Array(W * H);
  for (let p = 0; p < W * H; p++) {
    let best = TEAM[0], bd = 1e9;
    for (const c of TEAM) { const e = (c[0] - d[p * 4]) ** 2 + (c[1] - d[p * 4 + 1]) ** 2 + (c[2] - d[p * 4 + 2]) ** 2; if (e < bd) { bd = e; best = c; } }
    px[p] = best;
  }
  return px;
}
// Our own feather motif, drawn by hand (Y = grey, G = green): one tall grey feather with a green one each side, each with a quill in the other color.
const FEATHERS = [
  '.........Y.........',
  '........YYY........',
  '.......YYYYY.......',
  '..G....YYGYY....G..',
  '.GGG..YYYGYYY..GGG.',
  '.GYG..YYYGYYY..GYG.',
  'GGYGG.YYYGYYY.GGYGG',
  'GGYGG.YYYGYYY.GGYGG',
  '.GYG...YYGYY...GYG.',
  '.GYG....YGY....GYG.',
  '..Y......G......Y..',
  '.........G.........'
];
function featherArt(px, W, H, top, scale) {
  const FW = FEATHERS[0].length, FH = FEATHERS.length, sw = Math.round(FW * scale), sh = Math.round(FH * scale), x0 = Math.round((W - sw) / 2);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const ch = FEATHERS[Math.min(FH - 1, Math.floor(y / scale))][Math.min(FW - 1, Math.floor(x / scale))], X = x0 + x, Y = top + y;
    if (ch !== '.' && X >= 0 && X < W && Y >= 0 && Y < H) px[Y * W + X] = ch === 'G' ? TEAM[1] : TEAM[2];
  }
}
const _pic = { cv: null };
function picFrame(kind) {
  const { W, H } = curGrid();
  if (!_pic.cv) _pic.cv = document.createElement('canvas');
  const cv = _pic.cv; cv.width = W; cv.height = H; const cx = cv.getContext('2d');
  const u = Math.min(W, H), navy = '#002244', green = '#69be28', gray = '#a5acaf';
  cx.fillStyle = navy; cx.fillRect(0, 0, W, H);
  cx.textAlign = 'center'; cx.textBaseline = 'middle';
  if (kind === 'gohawks') {
    cx.fillStyle = green; cx.font = `bold ${Math.round(u * 0.3)}px Arial, sans-serif`; cx.fillText('GO', W / 2, u * 0.56);
    let fs = Math.round(u * 0.27); cx.fillStyle = gray;
    while (fs > 5 && (cx.font = `bold ${fs}px Arial, sans-serif`, cx.measureText('HAWKS').width > W - 2)) fs--;
    cx.fillText('HAWKS', W / 2, u * 0.84);
  } else {
    cx.fillStyle = green; cx.font = `bold ${Math.round(u * 0.5)}px Arial, sans-serif`; cx.fillText('12', W / 2, u * 0.72);
    cx.fillStyle = gray; cx.fillRect(Math.round(W * 0.2), Math.round(u * 0.97) - 1, Math.round(W * 0.6), 1);
  }
  const px = snapTeam(cx, W, H);
  featherArt(px, W, H, Math.max(1, Math.round(u * (kind === 'gohawks' ? 0.04 : 0.05))), Math.max(0.5, u / 30));
  return px;
}
async function showPicture(kind) {
  S.ctPic = kind; save();
  if (!toCur()) addDev('c');
  if (!C.connected && !noPrompt) { if (!(await userConnect('curtain', true))) noPrompt = true; }
  stopAll(); curTD.on = false; ensureOn();
  const G = curGrid(), px = picFrame(kind);
  curLast = () => cFrame(px, G.W, G.H); curLast();
  markPic();
  toast(kind === 'gohawks' ? 'Go Hawks picture on the curtain' : 'Game Day picture on the curtain');
}
function markPic(on = true) { document.querySelectorAll('#ctPics button').forEach(b => b.classList.toggle('sel', on && b.dataset.v === S.ctPic)); }
async function touchdown() {
  if (!toCur()) addDev('c');
  if (!C.connected && !noPrompt && !curTD.on) { if (!(await userConnect('curtain', true))) noPrompt = true; }
  if (!gridOk()) { flash('td'); return; }
  if (curTD.on) { curTD.on = false; renderCurtain(); if (curLast) curLast(); else curColor(S.color, S.bri, false); return; }
  stopAll(); ensureOn(); curTD.on = true; const gen = ++curTD.gen, t0 = Date.now(); let i = 0; renderCurtain();
  keepAwake(true);
  while (curTD.on && curTD.gen === gen) {
    const t = Date.now(), G = curGrid(); cFrame(tdFrame(i++, t - t0), G.W, G.H); await C.idle();
    await sleep(Math.max(60, 250 - (Date.now() - t)));
  }
  keepAwake(needAwake());
}
function renderScenes() {
  const box = $('scenes'); if (!box) return;
  $('sceneSect').classList.toggle('hidden', !toCur());
  box.innerHTML = '';
  if (!C.effects.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = C.connected ? 'Loading the curtain\'s scenes… Previous and Next work now.' : 'Connect the curtain to see its built-in scenes.'; box.appendChild(p); }
  C.effects.forEach((e, k) => {
    const b = document.createElement('button'); b.className = 'fx'; b.dataset.k = k;
    b.innerHTML = `<b></b><span class="sub">Scene ${k + 1}</span>`; b.querySelector('b').textContent = e.title || ('Scene ' + (k + 1));
    b.onclick = async () => { if (!(await ready())) return; stopAll(); curTD.on = false; ensureOn(); if (curOn()) C.speed(S.speed); cScene(e); markScene(k); };
    box.appendChild(b);
  });
  $('ctScenesSub').textContent = C.effects.length ? `${C.effects.length} on the curtain` : 'the curtain\'s own';
  markScene(S.scene);
}
function markScene(k) { if (k !== undefined) { S.scene = k; save(); } document.querySelectorAll('#scenes .fx').forEach(b => b.classList.toggle('sel', +b.dataset.k === S.scene && C.mode === 'scene')); }
async function sceneStep(back) { if (!C.connected) { toast('Connect the curtain first'); return; } stopAll(); curTD.on = false; ensureOn(); curLast = null; pvCur({ scene: { title: '', idx: (S.sceneN = (S.sceneN || 0) + (back ? -1 : 1)) } }); C.next(back); S.scene = -1; markScene(); }
function renderFairy() {
  const th = $('fySeaThemes'); if (th) th.classList.toggle('hidden', !toFai());
  const card = $('fairyCard'); if (!card) return;
  card.classList.toggle('hidden', !toFai());
  $('fairySub').textContent = F.connected ? (S.fairyName || 'Connected') + ' · connected' : F.connecting ? 'Connecting…' : 'Tap Hello Fairy at the top to connect';
  document.querySelectorAll('#fairyScenes .fx').forEach(b => b.classList.toggle('sel', current.kind === 'fairy' && +b.dataset.n === S.fairyPreset));
  if (document.activeElement !== $('fyNum')) $('fyNum').value = S.fairyPreset || '';
}
function renderFairyLog() {
  const el = $('fyLog'); if (!el) return;
  el.textContent = F.logLines.join('\n') || 'Nothing yet. Tap Hello Fairy at the top, then pick your lights.';
  el.scrollTop = el.scrollHeight;
}
async function fairyScene(n) {
  if (!(await ready())) return;
  stopAll(); ensureOn(); current.kind = 'fairy'; fairyPreset(n); renderRunning();
}
function buildFairy() {
  const box = $('fairyScenes');
  FP.PRESETS.forEach(([name, n]) => {
    const b = document.createElement('button'); b.className = 'fx'; b.dataset.n = n;
    b.innerHTML = '<b></b><span class="sub"></span>'; b.querySelector('b').textContent = name; b.querySelector('.sub').textContent = 'Scene ' + n;
    b.onclick = () => fairyScene(n); box.appendChild(b);
  });
  const step = (d) => fairyScene(((S.fairyPreset || 0) + d - 1 + FP.MAX_PRESET) % FP.MAX_PRESET + 1);
  $('fyPrev').onclick = () => step(-1); $('fyNext').onclick = () => step(1);
  $('fyNum').onchange = (e) => { const n = Math.round(+e.target.value); if (n >= 1 && n <= FP.MAX_PRESET) fairyScene(n); else renderFairy(); };
  $('fyAll').onclick = async () => {
    noPrompt = false;
    try {
      const dev = await pickDevice('fairyAll'); if (!dev) return;
      F.log('You picked "' + (dev.name || '(no name)') + '" id ' + dev.id);
      if (!toFai()) addDev('f');
      F.retry = 0; await connectFairy(dev, false);
    } catch (e) { F.log('Picker closed: ' + (e && e.message || e)); toast(friendly(e), 3500); }
  };
  $('fyCopy').onclick = async () => { try { await navigator.clipboard.writeText(F.logLines.join('\n')); toast('Log copied'); } catch { toast('Could not copy. Select the text instead.'); } };
  $('forgetFairy').onclick = async () => {
    F.want = false; clearTimeout(F.retryT); if (current.kind === 'fairy') stopAll();
    try { F.device && F.device.forget ? await F.device.forget() : F.device && F.device.gatt.disconnect(); } catch {}
    F.disconnected(); F.device = null; S.fairyId = S.fairyName = null;
    S.target = targetOf(new Set([strAnyConn() && 's', C.connected && 'c'].filter(Boolean))); save(); refreshStatus(); updateInfo(); toast('Hello Fairy lights forgotten.');
  };
  renderFairyLog();
}
function renderCurtain() {
  const card = $('curtainCard'); if (!card) return;
  card.classList.toggle('hidden', !toCur());
  const i = C.info;
  $('curtainSub').textContent = C.connected ? (C.gridReady ? `${i.width} × ${i.height} lights · words, pictures and scenes` : 'Connected') : C.connecting ? 'Connecting…' : 'Tap Show or Touchdown to connect';
  $('ctGo').textContent = curScroll.on ? 'Stop' : 'Show'; $('ctGo').classList.toggle('sel', curScroll.on);
  $('ctTD').classList.toggle('sel', curTD.on);
  $('ctTD').firstChild.textContent = curTD.on ? 'Stop touchdown' : 'Touchdown!';
}

/* ---------- outdoor strings: pick, add, rename, forget ---------- */
function renderStrings() {
  const card = $('strCard'); if (!card) return;
  card.classList.toggle('hidden', !(toStr() && S.strings.length));
  if (!(toStr() && S.strings.length)) return;
  const list = $('strList'), sel = selId();
  list.innerHTML = '';
  const mk = (id, label, sub, live, busy) => {
    const b = document.createElement('button'); b.className = 'strPick' + (live ? ' live' : busy ? ' busy' : '');
    b.classList.toggle('sel', sel === id || !multi()); b.dataset.id = id;
    const d = document.createElement('span'); d.className = 'dot'; b.appendChild(d);
    const t = document.createElement('span'); t.textContent = label; if (sub) { const sm = document.createElement('small'); sm.textContent = sub; t.appendChild(sm); } b.appendChild(t);
    b.onclick = () => pickString(id);
    return b;
  };
  if (multi()) list.appendChild(mk('all', 'All strings', S.strings.length + ' strings', links().length > 0 && S.strings.every(r => links().some(l => l.id === r.id && l.connected)), false));
  S.strings.forEach(rec => {
    const l = links().find(x => x.id === rec.id);
    const row = document.createElement('div'); row.className = 'strRow';
    const st = l && l.connected ? (multi() ? rec.name : 'connected') : l && l.connecting ? 'connecting…' : 'tap to connect';
    row.appendChild(mk(rec.id, multi() ? rec.label : rec.label + (rec.name && rec.label !== rec.name ? ' · ' + rec.name : ''), st, l && l.connected, l && l.connecting));
    const e = document.createElement('button'); e.className = 'strEdit'; e.textContent = '✎'; e.setAttribute('aria-label', 'Rename ' + rec.label);
    e.onclick = () => renameString(rec.id); row.appendChild(e);
    if (multi()) { const x = document.createElement('button'); x.className = 'strDrop'; x.textContent = '×'; x.setAttribute('aria-label', 'Forget ' + rec.label); x.onclick = () => forgetString(rec.id); row.appendChild(x); }
    list.appendChild(row);
  });
  $('strSub').textContent = multi() ? (sel === 'all' ? 'Buttons control all strings' : 'Buttons control ' + selLabel() + ' only') : 'Add your second outdoor string here';
  $('strAdd').textContent = '+ Add another string';
}
async function pickString(id) {
  S.strSel = id; save(); refreshStatus();
  if (id === 'all') {
    // reconnect any remembered string that is not connected, without opening the picker
    for (const rec of S.strings) {
      const l = links().find(x => x.id === rec.id);
      if (l && l.device && !l.connected && !l.connecting) { l.retry = 0; connectTo(l.device, true, l); }
    }
    if (!strAnyConn() && !noPrompt) { /* nothing remembered reachable: let Connect handle it */ }
    return;
  }
  const l = links().find(x => x.id === id);
  if (l && l.connected) return;
  if (l && l.device) { l.retry = 0; await connectTo(l.device, false, l); return; }
  // not reachable silently (for example Bluefy has no getDevices): ask the user to pick it
  noPrompt = false;
  const rec = S.strings.find(x => x.id === id);
  toast('Pick ' + (rec ? (rec.name || rec.label) : 'the string') + ' in the list', 3500);
  await userConnect('string');
}
async function addString() {
  noPrompt = false;
  try {
    const dev = await pickDevice('string'); if (!dev) return;
    if (isCurtainDev(dev) || isFairyDev(dev)) { toast('That is not a string light. Pick one whose name starts with ISP- or IDL-.', 4000); return; }
    const had = S.strings.some(x => x.id === dev.id);
    if (!toStr()) addDev('s');
    const link = linkOf(dev) || freeLink(); link.retry = 0;
    await connectTo(dev, false, link);
    if (link.connected && had) toast('That string was already added: ' + labelOf(link));
    if (link.connected) { S.strSel = 'all'; save(); refreshStatus(); }
  } catch (e) {
    if (e && e.name === 'NotFoundError' || /cancel/i.test(String(e && e.message || e))) return;
    toast(friendly(e), 4000);
  }
}
function renameString(id) {
  const rec = S.strings.find(x => x.id === id); if (!rec) return;
  const v = window.prompt('Name for ' + (rec.name || 'this string') + ':', rec.label);
  if (v == null) return;
  const t = v.trim().slice(0, 30); if (!t) return;
  rec.label = t; const l = links().find(x => x.id === id); if (l) l.label = t;
  save(); refreshStatus(); updateInfo();
}
async function forgetString(id) {
  const rec = S.strings.find(x => x.id === id); if (!rec) return;
  if (!window.confirm('Forget ' + rec.label + '? You can add it again later.')) return;
  const l = links().find(x => x.id === id);
  if (l) {
    l.wantConnected = false; clearTimeout(l.retryT);
    try { l.device && l.device.forget ? await l.device.forget() : l.device && l.device.gatt.disconnect(); } catch {}
    if (l.device && l.disc) l.device.removeEventListener('gattserverdisconnected', l.disc);
    l.device = null; l.connected = false; l.connecting = false; l.id = l.name = l.label = null;
    const k = XS.indexOf(l); if (k >= 0) XS.splice(k, 1);
  }
  S.strings = S.strings.filter(x => x.id !== id);
  if (S.strSel === id) S.strSel = 'all';
  syncPrimary(); save(); refreshStatus(); updateInfo(); toast(rec.label + ' forgotten.');
}

/* ---------- wire up ---------- */
function bindSeg(id, key, after) {
  document.querySelectorAll(`#${id} button`).forEach(b => b.onclick = () => { S[key] = b.dataset.v; save(); document.querySelectorAll(`#${id} button`).forEach(x => x.classList.toggle('sel', x === b)); after && after(); });
  document.querySelectorAll(`#${id} button`).forEach(x => x.classList.toggle('sel', x.dataset.v === S[key]));
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  window.scrollTo(0, 0);
});
$('connBtn').onclick = () => userTapConnect();
document.querySelectorAll('#devbar button').forEach(b => b.onclick = async () => {
  const t = b.dataset.t; setTarget(t);
  if (t === 'curtain' && !C.connected && !C.connecting) await userTapConnect('curtain');
  else if (t === 'string' && !strAnyConn() && !links().some(l => l.connecting)) await userTapConnect('string');
  else if (t === 'fairy' && !F.connected && !F.connecting) await userTapConnect('fairy');
});
buildFairy(); buildFs();
$('strAdd').onclick = addString;
$('gdFairy').checked = S.gdFairy !== false; $('gdFairy').onchange = (e) => { S.gdFairy = e.target.checked; save(); };
$('ctText').value = S.ctText; $('ctGo').onclick = showWords;
$('ctText').onchange = () => { if (curScroll.on) { curScroll.on = false; showWords(); } };
bindSeg('ctMode', 'ctMode', () => { if (curScroll.on || C.mode === 'text') { stopScroll(); showWords(); } });
$('ctSpeed').value = S.ctSpeed; $('ctSpeedOut').textContent = S.ctSpeed + '%';
$('ctSpeed').oninput = (e) => { S.ctSpeed = +e.target.value; $('ctSpeedOut').textContent = S.ctSpeed + '%'; save(); };
$('ctSpeed').onchange = () => { if (S.ctMode === 'device' && C.mode === 'text') { curScroll.on = false; showWords(); } }; $('ctText').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); showWords(); } };
bindSeg('ctStyle', 'ctStyle');
$('ctTD').onclick = touchdown;
document.querySelectorAll('#ctPics button').forEach(b => b.onclick = () => { S.ctPic = b.dataset.v; showPicture(b.dataset.v); });
markPic(false);
$('gdPic').checked = S.gdPic; $('gdPic').onchange = (e) => { S.gdPic = e.target.checked; save(); };
$('ctScenes').onclick = () => { document.querySelector('.tabs button[data-tab=effects]').click(); if (!C.connected) toast('Connect the curtain to load its scenes'); };
$('scPrev').onclick = () => sceneStep(true); $('scNext').onclick = () => sceneStep(false);
$('forgetCurtain').onclick = async () => {
  C.want = false; clearTimeout(C.retryT); curTD.on = false; stopScroll();
  try { C.device && C.device.forget ? await C.device.forget() : C.device && C.device.gatt.disconnect(); } catch {}
  C.disconnected(); C.device = null; C.info = null; C.effects = []; S.curtainId = S.curtainName = null; S.target = targetOf(new Set([F.connected && 'f', strAnyConn() && 's'].filter(Boolean))); save(); refreshStatus(); renderScenes(); updateInfo(); toast('Curtain forgotten.');
};
$('powerBtn').onclick = async () => { if (await ready()) setPower(!S.power); };
$('heroGo').onclick = heroToggle;
$('altGo').onclick = async () => {
  if (current.kind === 'phone:stripes') { stopAll(); sendColor(hex2rgb(S.palette[0]), S.bri, false); return; }
  if (!(await ready())) return;
  startPx('stripes');
};
function setGroup(k) { S.stripeK = k; save(); renderRunning(); refreshPx(); }
function setMotion(v) { S.stripeMotion = v; save(); renderRunning(); refreshPx(); }
[1, 2, 3, 5].forEach(k => { const b = document.createElement('button'); b.textContent = k; b.dataset.k = k; b.onclick = () => setGroup(k); $('grpBig').appendChild(b); });
[4, 6, 7, 8, 9, 10].forEach(k => { const b = document.createElement('button'); b.textContent = k; b.dataset.k = k; b.onclick = () => setGroup(k); $('grpSmall').appendChild(b); });
document.querySelectorAll('#motion button').forEach(b => b.onclick = () => setMotion(b.dataset.v));
$('speed3').oninput = (e) => speedChanged(e.target.value);
const setCnt = (v) => { S.lampCount = Math.max(2, Math.min(300, Math.round(+v) || 50)); PV.count(S.lampCount); document.querySelectorAll('.cntIn').forEach(i => i.value = S.lampCount); save(); anim.st = {}; refreshPx(); };
document.querySelectorAll('.cntIn').forEach(i => { i.value = S.lampCount; i.onchange = (e) => setCnt(e.target.value); });
document.querySelectorAll('.cntDn').forEach(b => b.onclick = () => setCnt(S.lampCount - 1)); document.querySelectorAll('.cntUp').forEach(b => b.onclick = () => setCnt(S.lampCount + 1));
$('gentle').checked = S.gentle; $('gentle').onchange = (e) => { S.gentle = e.target.checked; save(); };
bindSeg('runWhere', 'runWhere', () => { renderRunWhere(); if (heroRunning()) { stopAll(); heroToggle(); } });
bindSeg('musicStyle', 'musicStyle');
$('speed').oninput = (e) => speedChanged(e.target.value);
$('speed2').oninput = (e) => speedChanged(e.target.value);
$('bri').oninput = (e) => briChanged(e.target.value);
$('bri2').oninput = (e) => briChanged(e.target.value);
$('hue').oninput = hueChanged; $('sat').oninput = hueChanged;
$('reverse').checked = S.reverse; $('reverse').onchange = (e) => { S.reverse = e.target.checked; save(); if (current.kind === 'device') startDeviceFx(S.lightsStyle); };
$('stopFx').onclick = () => { stopAll(); sendColor(S.color, S.bri, false); };
$('musicBtn').onclick = () => music.on ? stopMusic() : startMusic();
$('sens').value = S.sens; $('sensOut').textContent = S.sens + '%';
$('sens').oninput = (e) => { S.sens = +e.target.value; $('sensOut').textContent = S.sens + '%'; save(); };
['onAt', 'offAt'].forEach(k => { $(k).value = S[k]; $(k).onchange = (e) => { S[k] = e.target.value; save(); }; });
['onAtEn', 'offAtEn'].forEach(k => { $(k).checked = S[k]; $(k).onchange = (e) => { S[k] = e.target.checked; save(); keepAwake(needAwake()); if (e.target.checked) toast('Keep this page open for the timer to work'); }; });
$('lightType').value = S.lightType; $('lightType').onchange = (e) => { S.lightType = e.target.value; save(); links().forEach(l => { l.type = S.lightType === 'auto' ? P.detectType(l.fw) : S.lightType; }); updateInfo(); };
$('forgetBtn').onclick = async () => {
  stopAll();
  for (const l of links()) {
    l.wantConnected = false; clearTimeout(l.retryT);
    try { l.device && l.device.forget ? await l.device.forget() : l.device && l.device.gatt.disconnect(); } catch {}
    l.device = null; l.connected = false; l.connecting = false; l.id = l.name = l.label = null;
  }
  XS.length = 0; S.strings = []; S.strSel = 'all'; syncPrimary(); save(); refreshStatus(); updateInfo(); toast('Forgotten. Tap Connect to pick lights again.');
};

$('gdGo').onclick = () => setGameDay(!S.gameDay);
$('gdOpp').checked = S.gdOpp; $('gdOpp').onchange = (e) => { S.gdOpp = e.target.checked; save(); };
$('gdTest').onclick = () => testFlash('td'); $('gdTestFg').onclick = () => testFlash('small');
$('seaSwap').onclick = () => seaPattern('swap'); $('seaAlt').onclick = () => seaPattern('alt');
renderSea(); renderThemes(); renderScenes();
// house preview: start from the remembered color, then follow whatever the app sends
PV.count(S.lampCount); PV.layout(S.pvLayout); PV.bri(S.bri); if (S.curDims) PV.grid(S.curDims.W, S.curDims.H);
PV.string({ solid: S.color, bri: S.bri }); PV.curtain({ solid: S.color });
function pvFull(on) { $('pv').classList.toggle('full', on); document.body.classList.toggle('pvOpen', on); PV.setFull(on); if (on) history.pushState({ pv: 1 }, ''); }
$('pvCanvas').onclick = () => { if (!$('pv').classList.contains('full')) pvFull(true); };
$('pvExpand').onclick = () => pvFull(true);
$('pvClose').onclick = () => { if ($('pv').classList.contains('full')) { if (history.state && history.state.pv) history.back(); else pvFull(false); } };
window.addEventListener('popstate', () => { if ($('pv').classList.contains('full')) pvFull(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('pv').classList.contains('full')) $('pvClose').click(); });
bindSeg('pvLayout', 'pvLayout', () => PV.layout(S.pvLayout));
setPowerUI(); renderChips(); renderPresets(); renderFx(); renderSwatches(); renderSleep(); renderRunWhere(); updateColorUI(); briChanged(S.bri, true); updateInfo(); refreshStatus();
if (!hasBT) toast('Open this page in Chrome on Android to control your lights.', 5000);
autoReconnect();
if (S.gameDay) setGameDay(true);
window.__px = { PXS, pixelTick, THEMES };
window.__gameDay = { GD, processGame, parseGame, flash, classify };
window.__lightRemote = { S, B, P, C, CP, F, FP, FS, PV, swapSeconds, tdFrame, picFrame, scrollStrip, scrollFrame, curScroll, textBitmap, curtainPixels }; // for testing
})();
