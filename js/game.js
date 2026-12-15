/*
 * Open Hide and Seek — game logic.
 *
 * Plain browser JavaScript, no build step. External libraries (loaded in index.html):
 *   - Leaflet  — maps (Google tiles)
 *   - PeerJS   — WebRTC rooms; the host's browser owns the game state
 *   - Google Maps JS (loaded lazily, without a key) — only for StreetViewService lookups
 *
 * Source strings are Ukrainian; js/i18n.js holds the English and German translations.
 */
(() => {
'use strict';

/* ==========================================================================
   Helpers
   ========================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Thrown to unwind a game flow when the player leaves or cancels. Never shown to the user. */
class Quit extends Error {}

/* ==========================================================================
   Regions: boxes are [west, south, east, north]
   ========================================================================== */
const WORLD = [
  [-123, 30, -75, 47], [-123, 43, -65, 53], [-106, 18, -90, 28], [-53, -30, -35, -5], [-68, -40, -57, -25], [-73, -42, -70, -20],
  [-9, 36, 3, 43], [-5, 43, 8, 50], [-5.5, 50, 1.5, 57], [6, 46, 18, 55], [5, 58, 28, 68], [14, 45, 24, 54], [24, 48, 36, 51], [19, 36, 28, 42], [26, 36, 44, 42],
  [130, 31, 142, 43], [126.5, 34.5, 129.5, 38], [115, -35, 153, -27], [166, -46, 178, -35], [18, -34, 32, -24], [98, 7, 105, 20], [120, 9, 126, 18],
  [105, -8, 115, -6], [-80, -5, -75, 5], [100, 1, 104, 6],
];
/* scale: km at which the score falls to 1/e of 5000; rad: search radius for random panoramas, m */
const REG = {
  world:   { n: 'Увесь світ', scale: 2000, rad: 50000, boxes: WORLD },
  europe:  { n: 'Європа',     scale: 700,  rad: 25000, boxes: [[-9, 36, 24, 60], [24, 44, 30, 51.3], [21, 55.5, 28, 59.5]] },
  usa:     { n: 'США',        scale: 900,  rad: 30000, boxes: [[-123, 30, -75, 47]] },
  ua:      { n: 'Україна',    scale: 200,  rad: 8000,  boxes: [[23.6, 48.4, 26.5, 50.4], [26.5, 48.3, 33, 51.2], [33, 47.8, 36.3, 50.3], [29.6, 46.4, 33.5, 47.8]] },
  cz:      { n: 'Чехія',      scale: 80,   rad: 4000,  boxes: [[12.4, 48.8, 18.6, 50.9]] },
  prague:  { n: 'Прага',      scale: 3,    rad: 300,   boxes: [[14.32, 50.02, 14.62, 50.15]] },
  kyiv:    { n: 'Київ',       scale: 3,    rad: 300,   boxes: [[30.35, 50.38, 30.65, 50.53]] },
  lviv:    { n: 'Львів',      scale: 2,    rad: 300,   boxes: [[23.95, 49.8, 24.1, 49.87]] },
  liberec: { n: 'Ліберець',   scale: 2,    rad: 300,   boxes: [[14.98, 50.72, 15.12, 50.81]] },
};
const COLORS = ['#ff6a3d', '#3a8bff', '#14b8a6', '#f5b400', '#7c5cff', '#f43f6e', '#16a34a', '#0ea5e9', '#d946ef', '#84cc16', '#f97316', '#64748b'];

/* ==========================================================================
   Saved settings (localStorage). Anything malformed falls back to defaults.
   ========================================================================== */
const LS_KEY = 'ohs_v1';
const S = { name: '', units: 'km', region: 'world', best: {}, daily: {} };
try { Object.assign(S, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* ignore */ }
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
if (typeof S.name !== 'string') S.name = '';
if (S.units !== 'mi') S.units = 'km';
if (!REG[S.region]) S.region = 'world';
if (!isObj(S.best)) S.best = {};
if (!isObj(S.daily)) S.daily = {};
const clampLP = v => Math.max(0, Math.min(99999, Math.round(+v || 0)));
S.lp = clampLP(S.lp);
const save = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) { /* private mode */ } };

/* ==========================================================================
   Translations
   ========================================================================== */
const I18N = window.OHS_I18N || { en: {}, de: {} };
const LANGS = ['uk', 'en', 'de'];
const LOC = { uk: 'uk-UA', en: 'en-GB', de: 'de-DE' };
let LANG = LANGS.includes(S.lang) ? S.lang : (() => {
  const n = (navigator.language || '').toLowerCase();
  return n.startsWith('de') ? 'de' : n.startsWith('en') ? 'en' : 'uk';
})();

/** Translate a Ukrainian source string; {0}, {1}… are replaced by the extra arguments. */
function T(s, ...args) {
  const r = (LANG !== 'uk' && I18N[LANG] && I18N[LANG][s]) || s;
  return args.length ? r.replace(/\{(\d)\}/g, (m, i) => args[i]) : r;
}

/* Static markup is translated in place; the original text is remembered so switching back works. */
const ORIG = new WeakMap();
const ATTRS = ['aria-label', 'placeholder', 'title', 'content'];
function applyStatic() {
  document.documentElement.lang = LANG;
  const known = k => k in I18N.en;
  const tr = o => { const k = o.trim(); if (!k) return o; const v = T(k); return v === k ? o : o.replace(k, v); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: n => /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n; (n = w.nextNode());) {
    let o = ORIG.get(n);
    if (o === undefined) {
      const k = n.nodeValue.trim();
      if (!k || !known(k)) continue;
      o = n.nodeValue; ORIG.set(n, o);
    }
    n.nodeValue = tr(o);
  }
  $$('[aria-label],[placeholder],[title],meta[name=description]').forEach(el => {
    let m = ORIG.get(el);
    if (!m) {
      m = {};
      ATTRS.forEach(a => { const v = el.getAttribute(a); if (v && known(v.trim())) m[a] = v; });
      ORIG.set(el, m);
    }
    for (const a in m) el.setAttribute(a, tr(m[a]));
  });
}

/* ==========================================================================
   Small utilities
   ========================================================================== */
let toastTimer;
function toast(t) {
  const e = $('#toast');
  e.textContent = t; e.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 3200);
}

/** Loading overlay. Pass onCancel to show a "Cancel" button. */
let busyCancel = null;
function busy(on, text, onCancel) {
  $('#busy').hidden = !on;
  if (text) $('#busy-t').textContent = text;
  busyCancel = on ? onCancel || null : null;
  $('#busy-x').hidden = !busyCancel;
}
$('#busy-x').onclick = () => { const f = busyCancel; busy(false); if (f) f(); };

/** Great-circle distance in km. */
function hav(a, b) {
  const r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lng - a.lng) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
function fmt(d) {
  if (d == null) return T('без відповіді');
  const n = (v, f) => v.toLocaleString(LOC[LANG], { maximumFractionDigits: f });
  if (S.units === 'mi') {
    const m = d * 0.621371;
    return m < 0.2 ? Math.round(m * 5280) + ' ' + T('фт') : (m < 100 ? n(m, 1) : n(Math.round(m), 0)) + ' ' + T('миль');
  }
  return d < 1 ? Math.round(d * 1000) + ' ' + T('м') : (d < 100 ? n(d, 1) : n(Math.round(d), 0)) + ' ' + T('км');
}
const pts = n => Math.round(n).toLocaleString(LOC[LANG]);
/** Score of guess g for target t: 5000 at 0 km, decays exponentially with the region's scale. */
function score(t, g) {
  if (!g) return { g: null, d: null, p: 0 };
  const d = hav(t, g);
  return { g, d, p: Math.round(5000 * Math.exp(-d / (REG[t.r] || REG.world).scale)) };
}
/* Seeded RNG for the daily hunt */
function mulberry(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function hashStr(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast(T('Скопійовано')); } catch (e) { toast(T('Не вдалося скопіювати')); }
}
const baseURL = () => location.protocol.startsWith('http') ? location.href.split('#')[0] : '';

/* Confetti for records and wins. Tiny canvas particle burst; skipped for reduced motion. */
function confetti() {
  if (reducedMotion.matches) return;
  const cv = document.createElement('canvas'); cv.id = 'confetti'; document.body.append(cv);
  const ctx = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const W = cv.width = innerWidth * dpr, H = cv.height = innerHeight * dpr;
  const cols = ['#ff6a3d', '#14b8a6', '#ffc23d', '#7c5cff', '#f43f6e', '#3a8bff'];
  const P = Array.from({ length: 160 }, (_, i) => ({
    x: W * (i % 2 ? .15 : .85), y: H * .75,
    vx: (i % 2 ? 1 : -1) * (4 + Math.random() * 9) * dpr, vy: -(12 + Math.random() * 14) * dpr,
    s: (5 + Math.random() * 6) * dpr, r: Math.random() * 6, vr: (Math.random() - .5) * .4,
    c: cols[i % cols.length], round: Math.random() < .3,
  }));
  const t0 = performance.now();
  (function frame(now) {
    const age = now - t0;
    ctx.clearRect(0, 0, W, H);
    for (const p of P) {
      p.vy += .45 * dpr; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
      ctx.globalAlpha = Math.max(0, 1 - age / 3200);
      if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.s / 2, 0, 7); ctx.fill(); } else ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (age < 3200) requestAnimationFrame(frame); else cv.remove();
  })(t0);
}

/* ==========================================================================
   Street View without an API key
   Lookup: Google Maps JS without a key (StreetViewService still answers).
   Display: the Google Maps embed iframe, by panorama ID.
   ========================================================================== */
let SVS = null, svState = 0; // 0 — not loaded, 1 — ready, -1 — unavailable
let svPromise = null;
function loadSV() {
  if (svPromise) return svPromise;
  return svPromise = new Promise(res => {
    const fin = ok => { if (svState) return; svState = ok ? 1 : -1; res(); };
    window.__ohsGM = () => { try { SVS = new google.maps.StreetViewService(); fin(true); } catch (e) { fin(false); } };
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?v=weekly&loading=async&callback=__ohsGM';
    s.async = true; s.onerror = () => fin(false);
    document.head.append(s);
    setTimeout(() => fin(false), 12000);
  });
}
/**
 * Nearest outdoor Google panorama. null if none.
 * Strict (random spots): only panoramas with links, so the seeker can walk.
 * Loose (the hider clicked a blue line): also a wider second try and panoramas without links,
 * because the keyless lookup often returns no links for panoramas that are on the coverage layer.
 */
async function getPano(loc, radius, loose = false) {
  await loadSV();
  if (svState < 0) return { pano: '', lat: loc.lat, lng: loc.lng };
  const ask = async r => {
    try {
      const { data: d } = await SVS.getPanorama({
        location: loc, radius: r,
        sources: [google.maps.StreetViewSource.GOOGLE],
        preference: google.maps.StreetViewPreference.NEAREST,
      });
      return d && d.location && d.location.pano && d.location.latLng ? d : null;
    } catch (e) { return null; }
  };
  let d = await ask(radius);
  if (!d && loose) d = await ask(Math.min(50000, radius * 4));
  if (!d || (!loose && !(d.links && d.links.length))) return null;
  return { pano: d.location.pano, lat: d.location.latLng.lat(), lng: d.location.latLng.lng() };
}
/* Fallback spots for when the lookup service can't load at all. */
const SAFE = [[48.8584, 2.2945], [51.5007, -0.1246], [40.758, -73.9855], [35.6595, 139.7005], [41.8902, 12.4922], [52.3731, 4.8926], [-33.8568, 151.2153], [55.6761, 12.5683], [59.3293, 18.0686], [50.0875, 14.4213], [48.2082, 16.3738], [47.4979, 19.0402], [52.2297, 21.0122], [50.4501, 30.5234], [49.8419, 24.0315], [38.7223, -9.1393], [40.4168, -3.7038], [41.3851, 2.1734], [37.9838, 23.7275], [41.0082, 28.9784], [-22.9068, -43.1729], [-34.6037, -58.3816], [19.4326, -99.1332], [43.6532, -79.3832], [34.0522, -118.2437], [-33.9249, 18.4241], [13.7563, 100.5018], [37.5665, 126.978], [-36.8485, 174.7633], [64.1466, -21.9426]];
/** Random panorama in region rk. check() is called between lookups and may throw Quit to cancel. */
async function randomSpot(rk, rng = Math.random, check = () => {}) {
  const R = REG[rk];
  for (let k = 0; k < 40; k++) {
    check();
    const b = R.boxes[Math.floor(rng() * R.boxes.length)];
    const lng = b[0] + rng() * (b[2] - b[0]), lat = b[1] + rng() * (b[3] - b[1]), h = Math.floor(rng() * 8) * 45;
    const d = await getPano({ lat, lng }, R.rad);
    check();
    if (svState < 0) { const p = SAFE[Math.floor(rng() * SAFE.length)]; return { pano: '', lat: p[0], lng: p[1], h, r: 'world' }; }
    if (d) return { ...d, h, r: rk };
  }
  throw new Error(T('Не вдалося знайти панораму — спробуй ще раз'));
}
/* alt: the embed by coordinates instead of by panorama ID — for when an ID shows "no imagery". */
function svSrc(t, alt) {
  return t.pano && !alt
    ? 'https://www.google.com/maps/embed?pb=!4v0!6m8!1m7!1s' + encodeURIComponent(t.pano) + '!2m2!1d' + t.lat + '!2d' + t.lng + '!3f' + (t.h || 0) + '!4f0!5f0.78'
    : 'https://www.google.com/maps?layer=c&cbll=' + t.lat + ',' + t.lng + '&cbp=12,' + (t.h || 0) + ',0,0,0&output=svembed';
}
function panoIn(sel, t, alt = false) {
  const box = $(sel);
  let f = box.querySelector('iframe');
  if (!f) {
    f = document.createElement('iframe');
    f.title = T('Панорама Street View'); f.allow = 'fullscreen'; f.referrerPolicy = 'no-referrer-when-downgrade';
    box.append(f);
  }
  f.src = svSrc(t, alt);
}

/* ==========================================================================
   Maps (Google tiles through Leaflet)
   ========================================================================== */
const TILES = [], TYPE_BTNS = [];
let SAT = false;
try { SAT = localStorage.getItem('ohs_sat') === '1'; } catch (e) { /* ignore */ }
// m — road map, y — satellite with labels
const tileURL = () => 'https://mt{s}.google.com/vt/lyrs=' + (SAT ? 'y' : 'm') + '&hl=' + LANG + '&x={x}&y={y}&z={z}';
function typeLabel(a) {
  a.textContent = T(SAT ? 'Мапа' : 'Супутник');
  a.title = T(SAT ? 'Показати звичайну мапу' : 'Показати супутникові знімки');
}
function setSat(on) {
  SAT = on;
  try { localStorage.setItem('ohs_sat', on ? '1' : '0'); } catch (e) { /* ignore */ }
  TILES.forEach(t => t.setUrl(tileURL()));
  TYPE_BTNS.forEach(typeLabel);
}
const TypeCtl = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const box = L.DomUtil.create('div', 'leaflet-bar maptype');
    const a = L.DomUtil.create('a', '', box);
    a.href = '#'; a.setAttribute('role', 'button');
    typeLabel(a); TYPE_BTNS.push(a);
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.on(a, 'click', e => { L.DomEvent.preventDefault(e); setSat(!SAT); });
    return box;
  },
});
const covURL = () => 'https://mts{s}.googleapis.com/vt?hl=' + LANG + '&lyrs=svv|cb_client:apiv3&style=40,18&x={x}&y={y}&z={z}';
function mkMap(el) {
  const m = L.map(el, { worldCopyJump: true });
  const t = L.tileLayer(tileURL(), { subdomains: '0123', maxZoom: 20, attribution: '&copy; Google' }).addTo(m);
  TILES.push(t);
  new TypeCtl().addTo(m);
  return m;
}
/* Fit a map once its screen is laid out. A hidden map has no size, and fitting it then breaks Leaflet. */
function refit(m, fit, tries = 25) {
  setTimeout(() => {
    const el = m.getContainer();
    if (!el.clientWidth || !el.clientHeight) { if (tries > 0) refit(m, fit, tries - 1); return; }
    m.invalidateSize(); fit();
  }, tries === 25 ? 40 : 200);
}
const dropLayer = l => { try { l.remove(); } catch (e) { /* already gone */ } };
const regBounds = r => L.latLngBounds(REG[r].boxes.flatMap(b => [[b[1], b[0]], [b[3], b[2]]]));
const dot = c => L.divIcon({ className: 'pin', html: '<span style="background:' + esc(c) + '"></span>', iconSize: [24, 24], iconAnchor: [12, 12] });
const flag = L.divIcon({
  className: 'flag', iconSize: [36, 46], iconAnchor: [18, 44],
  html: '<svg width="36" height="46" viewBox="0 0 30 36"><path d="M15 35C15 35 2 21 2 13a13 13 0 0 1 26 0c0 8-13 22-13 22z" fill="#ff6a3d" stroke="#fff" stroke-width="2"/><circle cx="10.5" cy="13" r="3.4" fill="#fff"/><circle cx="19.5" cy="13" r="3.4" fill="#fff"/><circle cx="11.4" cy="13.6" r="1.6" fill="#14234a"/><circle cx="20.4" cy="13.6" r="1.6" fill="#14234a"/></svg>',
});
let MM, HM, RM, WM;               // seek minimap, hide map, result map, watch map
let HCOV = null;                  // Street View coverage overlay on the hide map
let onMM = null, onHM = null;     // current click handlers
let mmMk = null, hmMk = null, rLayer = null, wLayer = null, wMk = {};

/* ==========================================================================
   Screens
   ========================================================================== */
let tmr = null;
function stopTimer() { clearInterval(tmr); tmr = null; document.body.classList.remove('hurry'); }
/* Countdown in el until dl (0 — none). The screen edge blinks red for the last 10 s. onEnd runs once at 0. */
function countdown(el, dl, onEnd) {
  stopTimer();
  if (!dl) { el.hidden = true; return; }
  el.hidden = false;
  let done = false;
  const draw = () => {
    const left = Math.max(0, Math.ceil((dl - Date.now()) / 1000));
    el.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    el.classList.toggle('low', left <= 10);
    document.body.classList.toggle('hurry', left > 0 && left <= 10);
    if (left <= 0 && !done) { done = true; stopTimer(); if (onEnd) onEnd(); }
  };
  draw(); tmr = setInterval(draw, 500);
}
const FULL = ['hide', 'seek', 'res', 'watch'];
function show(id) {
  $$('.scr').forEach(e => { e.hidden = e.id !== id; });
  document.body.classList.toggle('in-full', FULL.includes(id));
  window.scrollTo(0, 0);
}
const visible = id => !$('#' + id).hidden;

function setList(sel, list) {
  $(sel).innerHTML = list.map(p =>
    '<li' + (p.on === false ? ' class="off"' : '') + '>' +
      '<span class="av" style="background:' + esc(p.c) + '">' + esc((p.name || '?')[0].toUpperCase()) + '</span>' +
      '<span class="nm">' + esc(p.name) + (p.lp != null ? badge(p.lp) : '') + '</span>' +
      (p.note ? '<em>' + esc(p.note) + '</em>' : '') +
      (p.ask ? '<button class="btn alt sm ask" data-ask="' + esc(p.id) + '">' + esc(T('Попросити екран')) + '</button>' : '') +
      (p.kick ? '<button class="kick" data-kick="' + esc(p.id) + '" aria-label="' + esc(T('Прибрати {0}', p.name)) + '">×</button>' : '') +
    '</li>').join('');
}
function showWait(title, sub, list) {
  $('#wt-t').textContent = title;
  $('#wt-s').textContent = sub || '';
  setList('#wt-pl', list || []);
  if (!visible('wait')) show('wait');
}

/* --- Hide: pick a panorama on the map --- */
let hideSession = 0; // bumped whenever the hide screen opens or closes, so late lookups are ignored
function showHide(title, rk, dl, cb) {
  const sess = ++hideSession;
  show('hide');
  if (!HM) {
    HM = mkMap($('#hm'));
    HM.on('click', e => onHM && onHM(e.latlng));
    HCOV = L.tileLayer(covURL(), { subdomains: '01', maxZoom: 20, opacity: .85 });
    const setCov = () => {
      try { localStorage.setItem('ohs_cov', $('#h-cov').checked ? '1' : '0'); } catch (e) { /* ignore */ }
      if ($('#h-cov').checked) HCOV.addTo(HM); else HCOV.remove();
    };
    try { $('#h-cov').checked = localStorage.getItem('ohs_cov') !== '0'; } catch (e) { /* ignore */ }
    $('#h-cov').onchange = setCov; setCov();
  }
  $('#h-title').textContent = title;
  $('#hinfo').textContent = T('Клацни на блакитну лінію на карті — там є Street View. Гра візьме найближчу панораму.');
  $('#h-ok').disabled = true;
  $('#hpano').classList.add('empty');
  if (hmMk) { dropLayer(hmMk); hmMk = null; }
  refit(HM, () => HM.fitBounds(regBounds(rk)));

  let spot = null, alt = false;
  const live = () => sess === hideSession && visible('hide');
  const use = d => {
    spot = { ...d, r: rk };
    $('#h-dir').value = String(d.h || 0);
    if (hmMk) dropLayer(hmMk);
    hmMk = L.marker([d.lat, d.lng], { icon: flag }).addTo(HM);
    $('#hpano').classList.remove('empty');
    alt = false; $('#h-alt').hidden = !spot.pano;
    panoIn('#hpano', { ...spot, h: +$('#h-dir').value });
    $('#hinfo').textContent = T('Ось що побачать шукачі. Обери напрямок погляду й підтверди. Не подобається — клацни деінде.');
    $('#h-ok').disabled = false;
  };
  onHM = async ll => {
    ll = ll.wrap();
    const rad = Math.max(50, Math.min(50000, 40000 / 2 ** (HM.getZoom() - 5)));
    busy(true, T('Шукаю панораму поруч…'));
    const d = await getPano({ lat: ll.lat, lng: ll.lng }, rad, true);
    if (!live()) return;
    busy(false);
    if (d) use({ ...d, h: +$('#h-dir').value });
    else toast(T('Тут немає Street View. Клацни ближче до дороги або збільш карту.'));
  };
  $('#h-rand').onclick = async () => {
    let cancelled = false;
    busy(true, T('Шукаю випадкове місце…'), () => { cancelled = true; });
    try {
      const d = await randomSpot(rk, Math.random, () => { if (cancelled || !live()) throw new Quit(); });
      use(d);
      HM.setView([d.lat, d.lng], Math.max(HM.getZoom(), 13));
    } catch (e) {
      if (!(e instanceof Quit)) toast(e.message);
    } finally {
      if (!cancelled && live()) busy(false);
    }
  };
  $('#h-alt').hidden = true;
  $('#h-alt').onclick = () => {
    if (!spot) return;
    alt = !alt; panoIn('#hpano', { ...spot, h: +$('#h-dir').value }, alt);
    // seekers get the same view: without the ID they load the panorama by coordinates
    toast(T(alt ? 'Показ за координатами — шукачі побачать так само' : 'Показ за ID панорами'));
  };
  $('#h-dir').onchange = () => { if (spot) panoIn('#hpano', { ...spot, h: +$('#h-dir').value }, alt); };
  const confirm = () => {
    if (!spot) return;
    onHM = null; hideSession++; stopTimer();
    cb({ pano: alt ? '' : spot.pano, lat: spot.lat, lng: spot.lng, h: +$('#h-dir').value, r: spot.r });
  };
  $('#h-ok').onclick = confirm;
  // out of time: hide where the flag is, or at a random spot if there is none yet
  countdown($('#h-tmr'), dl, async () => {
    if (!live()) return;
    if (spot) { toast(T('Час вийшов — ховаю тут')); return confirm(); }
    toast(T('Час вийшов — ховаю у випадковому місці'));
    busy(true, T('Шукаю випадкове місце…'));
    try {
      const d = await randomSpot(rk, Math.random, () => { if (!live()) throw new Quit(); });
      use(d); confirm();
    } catch (e) {
      if (!(e instanceof Quit)) toast(e.message);
    } finally { busy(false); }
  });
}

/* --- Seek: Street View + minimap. dl = deadline timestamp or 0. onPin streams the pin live. --- */
function showSeek(t, who, label, dl, cb, onPin) {
  show('seek');
  $('#sk-wait').hidden = true;
  $('#sk-ask').hidden = true;
  $('#sk-who').textContent = who;
  $('#sk-round').textContent = label;
  panoIn('#pano', t);
  if (!MM) { MM = mkMap($('#mm-map')); MM.on('click', e => onMM && onMM(e.latlng)); }
  if (mmMk) { dropLayer(mmMk); mmMk = null; }
  $('#mm').classList.remove('big'); $('#mm-size').textContent = T('Більше');
  refit(MM, () => MM.fitBounds(regBounds(t.r)));

  let guess = null, sent = false;
  const go = $('#sk-go');
  go.disabled = true; go.textContent = T('Постав мітку');
  onMM = ll => {
    if (sent) return;
    ll = ll.wrap();
    guess = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) };
    if (mmMk) mmMk.setLatLng(ll); else mmMk = L.marker(ll, { icon: dot('#ff6a3d') }).addTo(MM);
    go.disabled = false; go.textContent = T('Вгадати');
    if (onPin) onPin(guess);
  };
  const finish = () => { if (sent) return; sent = true; stopTimer(); onMM = null; go.disabled = true; cb(guess); };
  go.onclick = finish;

  let alt = false;
  $('#sk-start').onclick = () => panoIn('#pano', t, alt);
  $('#sk-alt').hidden = !t.pano;
  $('#sk-alt').onclick = () => { alt = !alt; panoIn('#pano', t, alt); toast(T('Пробую інший спосіб показу панорами')); };

  countdown($('#tmr'), dl, () => { toast(T(guess ? 'Час вийшов — мітку прийнято' : 'Час вийшов')); finish(); });
}
{ // minimap grows on hover (desktop) or with the button (touch)
  const box = $('#mm'), hov = matchMedia('(hover: hover)');
  const size = big => {
    box.classList.toggle('big', big);
    $('#mm-size').textContent = T(big ? 'Менше' : 'Більше');
    setTimeout(() => MM && MM.invalidateSize(), 220);
  };
  $('#mm-size').onclick = () => size(!box.classList.contains('big'));
  box.addEventListener('mouseenter', () => { if (hov.matches) size(true); });
  box.addEventListener('mouseleave', () => { if (hov.matches) size(false); });
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !visible('seek')) return;
  if (e.target instanceof Element && e.target.closest('input,textarea,select,button')) return;
  const go = $('#sk-go');
  if (!go.disabled && $('#sk-wait').hidden) { e.preventDefault(); go.click(); }
});

/* --- Watch: the hider sees their spot and the seekers' pins live --- */
function showWatch(t, fresh, seekers) {
  if (fresh || !visible('watch')) {
    show('watch');
    if (!WM) WM = mkMap($('#wm'));
    if (wLayer) wLayer.remove();
    wLayer = L.layerGroup().addTo(WM); wMk = {};
    L.marker([t.lat, t.lng], { icon: flag, zIndexOffset: 1000 }).addTo(wLayer);
    refit(WM, () => WM.fitBounds(regBounds(t.r)));
  }
  if (fresh || !tmr) countdown($('#w-tmr'), G.dl);
  $('#w-t').textContent = T('Тебе шукають!');
  $('#w-s').textContent = roundLabel();
  $('#w-i').textContent = T('Мітки шукачів рухаються наживо. Попроси когось показати екран, щоб бачити, як він шукає.');
  const seen = {};
  seekers.forEach(sk => {
    const g = sk.g; seen[sk.id] = 1;
    let m = wMk[sk.id];
    if (!g) { if (m) { m.remove(); delete wMk[sk.id]; } return; }
    if (!m) m = wMk[sk.id] = L.marker([g.lat, g.lng], { icon: dot(sk.c) }).bindTooltip(esc(sk.name), { permanent: true, direction: 'top', offset: [0, -10] }).addTo(wLayer);
    else m.setLatLng([g.lat, g.lng]);
    const el = m.getElement(); if (el) el.classList.toggle('lpin', !sk.fin);
  });
  for (const id in wMk) if (!seen[id]) { wMk[id].remove(); delete wMk[id]; }
  setList('#w-pl', seekers.map(sk => ({
    ...sk,
    note: sk.on === false ? T('офлайн') : sk.fin ? T('вгадав') + (sk.g ? ' · ' + fmt(hav(t, sk.g)) : '') : T('шукає…'),
    ask: sk.cs && sk.on !== false && !sk.fin && !SH.remote.has(sk.id),
  })));
  renderTV();
}
$('#w-pl').addEventListener('click', e => {
  const b = e.target.closest('[data-ask]'); if (!b) return;
  act({ t: 'askview', to: b.dataset.ask }); b.disabled = true; toast(T('Запит надіслано'));
});

/* --- Round result: map with lines from each guess to its target --- */
function showResult(t, res, o) {
  show('res');
  if (!RM) RM = mkMap($('#rm'));
  if (rLayer) rLayer.remove();
  rLayer = L.layerGroup().addTo(RM);
  const all = [], seen = {};
  const pin = x => {
    const k = x.lat + ',' + x.lng; if (seen[k]) return; seen[k] = 1;
    all.push([x.lat, x.lng]);
    L.marker([x.lat, x.lng], { icon: flag, zIndexOffset: 1000 }).addTo(rLayer);
  };
  if (t) pin(t);
  res.forEach(s => { if (s.t) pin(s.t); });
  res.forEach(s => {
    if (!s.g) return;
    const tt = s.t || t; if (!tt) return;
    L.polyline([[tt.lat, tt.lng], [s.g.lat, s.g.lng]], { color: s.c, weight: 4, dashArray: '2 10', lineCap: 'round' }).addTo(rLayer);
    L.marker([s.g.lat, s.g.lng], { icon: dot(s.c) }).bindTooltip(esc(s.name)).addTo(rLayer);
    all.push([s.g.lat, s.g.lng]);
  });
  refit(RM, () => {
    if (all.length > 1) RM.fitBounds(all, { padding: [60, 60], maxZoom: 16 });
    else if (all.length) RM.setView(all[0], 13);
    else RM.fitBounds(regBounds('world'));
  });
  $('#rs-t').textContent = o.title;
  $('#rs-s').textContent = o.sub || '';
  $('#rs-rows').innerHTML = [...res].sort((a, b) => b.p - a.p).map(s =>
    '<div class="rw"><span class="dot" style="background:' + esc(s.c) + '"></span>' +
    '<div><div>' + esc(s.name) + ' · ' + esc(fmt(s.d)) + '</div><div class="bar"><i style="width:' + (s.p / 50) + '%"></i></div></div>' +
    '<b>' + pts(s.p) + '</b></div>').join('');
  $('#rs-x').textContent = o.extra || ''; $('#rs-x').hidden = !o.extra;
  $('#rs-bw').hidden = !o.board;
  if (o.board) {
    $('#rs-board').innerHTML = o.board.map((p, i) =>
      '<div' + (p.on === false ? ' style="opacity:.5"' : '') + '><span>' + (i + 1) + '</span><i style="background:' + esc(p.c) + '"></i>' +
      '<span>' + esc(p.name) + '</span><em>' + (p.d ? '+' + pts(p.d) : '') + '</em><b>' + pts(p.score) + '</b></div>').join('');
  }
  $('#rs-next').hidden = !o.next;
  $('#rs-next').textContent = o.btn || T('Далі');
  $('#rs-next').onclick = o.next || null;
  $('#rs-w').textContent = o.wait || '';
}

function showFinal(players, o) {
  const P = [...players].sort((a, b) => b.score - a.score);
  $('#fn-t').textContent = o.title;
  $('#fn-s').textContent = o.sub || '';
  $('#fn-b').innerHTML = P.map((p, i) =>
    '<div><span class="rk">' + (i + 1) + '</span><span>' + esc(p.name) + (p.lp != null ? ' ' + badge(p.lp) : '') + '</span><b>' + esc(p.label ?? pts(p.score)) + '</b></div>').join('');
  $('#fn-share-row').hidden = !o.share;
  $('#fn-share').value = o.share || '';
  $('#fn-again').hidden = !o.again;
  $('#fn-again').onclick = o.again || null;
  const lg = $('#fn-lg'), L = o.league;
  lg.hidden = !L;
  if (L) {
    const d = L.delta;
    lg.innerHTML = (d == null ? '' : '<p class="lg-d ' + (d >= 0 ? 'up' : 'dn') + '">' + (d >= 0 ? '+' : '−') + esc(T('{0} LP', Math.abs(d))) +
      (L.up ? ' · ' + esc(T('Нова ліга: {0}!', T(tierOf(S.lp).n))) : '') + '</p>') + leagueHTML(S.lp);
  }
  show('fin');
  if (o.party || (L && L.up)) setTimeout(confetti, 250);
}

/* ==========================================================================
   League: a personal rank kept in this browser. League points (LP) go up or down
   after every finished game. There is no server, so it's for bragging rights only.
   ========================================================================== */
const TIERS = [
  { n: 'Новачок', lp: 0, c: '#8a94a8' },
  { n: 'Бронза', lp: 100, c: '#c27a3e' },
  { n: 'Срібло', lp: 300, c: '#8796b0' },
  { n: 'Золото', lp: 600, c: '#d99a00' },
  { n: 'Платина', lp: 1000, c: '#0f9f96' },
  { n: 'Діамант', lp: 1500, c: '#3a7bff' },
  { n: 'Легенда', lp: 2200, c: '#7c5cff' },
];
const tierIdx = lp => { let i = 0; while (i + 1 < TIERS.length && lp >= TIERS[i + 1].lp) i++; return i; };
const tierOf = lp => TIERS[tierIdx(lp || 0)];
const badge = lp => { const t = tierOf(lp); return '<i class="lg" style="--c:' + t.c + '">' + esc(T(t.n)) + '</i>'; };
const shield = c => '<svg class="shield" viewBox="0 0 40 46" aria-hidden="true"><path d="M20 2 37 8v14c0 11-7.5 18.5-17 22C10.5 40.5 3 33 3 22V8z" fill="' + c + '"/><path d="M20 10.5l3.2 6.5 7.1 1-5.2 5 1.3 7.1L20 26.7l-6.4 3.4 1.3-7.1-5.2-5 7.1-1z" fill="#fff" fill-opacity=".92"/></svg>';
function leagueHTML(lp) {
  const i = tierIdx(lp), t = TIERS[i], nx = TIERS[i + 1];
  const pct = nx ? Math.round((lp - t.lp) / (nx.lp - t.lp) * 100) : 100;
  return '<div class="league" style="--c:' + t.c + '">' + shield(t.c) +
    '<div><b>' + esc(T(t.n)) + '</b><span>' + esc(T('{0} LP', pts(lp))) +
    (nx ? ' · ' + esc(T('до ліги «{0}»: {1} LP', T(nx.n), pts(nx.lp - lp))) : '') + '</span>' +
    '<div class="bar"><i style="width:' + pct + '%"></i></div></div></div>';
}
/** Apply an LP change (once per game key). Returns what changed, for the final screen. */
function addLP(delta, key) {
  if (key && S.lastGame === key) return null;
  const before = tierIdx(S.lp);
  delta = Math.max(-S.lp, Math.round(delta));
  S.lp = clampLP(S.lp + delta);
  if (key) S.lastGame = key;
  save();
  const after = tierIdx(S.lp);
  return { delta, up: after > before };
}
/* A solo game of 5 places: 10,000 points is par. */
const soloLP = total => (total - 10000) / 300;

/* ==========================================================================
   Solo modes
   A solo game is an async function. Each wait for the player goes through step(),
   which can be rejected with Quit. soloRun identifies the current game, so a game
   that was left keeps quiet even if a network lookup returns later.
   ========================================================================== */
let cur = null;        // pending step: { rej }
let soloRun = 0;
let soloActive = false;
const step = (f, ...a) => new Promise((res, rej) => { cur = { rej }; f(...a, v => { cur = null; res(v); }); });

async function solo(fn) {
  const id = ++soloRun;
  soloActive = true;
  const alive = () => { if (soloRun !== id) throw new Quit(); };
  try {
    await fn(alive);
  } catch (e) {
    if (soloRun !== id) return;
    busy(false); stopTimer();
    if (!(e instanceof Quit)) { console.error(e); toast(e.message || T('Щось пішло не так')); }
    home();
  } finally {
    if (soloRun === id) soloActive = false;
  }
}
const ME = () => ({ name: T('Ти'), c: COLORS[0] });
async function findSpot(r, alive, rng) {
  busy(true, T('Ховаюся…'), quit);
  try { return await randomSpot(r, rng, alive); } finally { try { alive(); busy(false); } catch (e) { /* game was left */ } }
}
const nextBtn = txt => step(cb => {
  $('#rs-next').hidden = false;
  $('#rs-next').textContent = txt;
  $('#rs-next').onclick = () => cb();
});

async function runQuick(alive) {
  const r = S.region;
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const t = await findSpot(r, alive);
    const g = await step(showSeek, t, T('Соло'), T('Раунд {0} з {1}', i + 1, 5), 0);
    const s = { ...score(t, g), ...ME() };
    total += s.p;
    showResult(t, [s], {
      title: T(s.p >= 4500 ? 'Майже в яблучко!' : s.p >= 2500 ? 'Непогано!' : 'Далеченько…'),
      sub: T('Разом: {0} з {1}', pts(total), pts((i + 1) * 5000)),
    });
    if (s.p >= 4500) confetti();
    await nextBtn(T(i < 4 ? 'Наступний раунд' : 'Підсумок'));
  }
  const k = 'quick_' + r, rec = !(S.best[k] >= total);
  if (rec) { S.best[k] = total; save(); }
  showFinal([{ name: T('Ти'), score: total }], {
    title: T('{0} очок', pts(total)),
    sub: T('Швидка гра') + ' · ' + T(REG[r].n) + (rec ? ' · ' + T('новий рекорд!') : ''),
    share: T('Я набрав {0} з 25 000 в Open Hide and Seek ({1})', pts(total), T(REG[r].n)) + shareLink(),
    again: () => solo(runQuick), party: rec && total > 0, league: addLP(soloLP(total)),
  });
}
async function runDaily(alive) {
  const dk = today();
  const shareTxt = v => T('Щоденне полювання {0}: {1} з 25 000 в Open Hide and Seek', dk, pts(v)) + shareLink();
  if (S.daily[dk] != null) {
    showFinal([{ name: T('Ти'), score: S.daily[dk] }], { title: T('Сьогодні вже зіграно'), sub: T('Повертайся завтра по нові 5 місць.'), share: shareTxt(S.daily[dk]) });
    return;
  }
  const rng = mulberry(hashStr('ohs-' + dk));
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const t = await findSpot('world', alive, rng);
    const g = await step(showSeek, t, T('Щоденне'), T('Місце {0} з {1}', i + 1, 5), 0);
    const s = { ...score(t, g), ...ME() };
    total += s.p;
    showResult(t, [s], { title: fmt(s.d), sub: T('Разом: {0}', pts(total)) });
    await nextBtn(T(i < 4 ? 'Наступне місце' : 'Підсумок'));
  }
  S.daily[dk] = total;
  const ks = Object.keys(S.daily).sort();
  while (ks.length > 30) delete S.daily[ks.shift()];
  const rec = !(S.best.daily >= total);
  if (rec) S.best.daily = total;
  save();
  showFinal([{ name: T('Ти'), score: total }], {
    title: T('{0} очок', pts(total)), sub: T('Щоденне полювання') + ' · ' + dk + (rec ? ' · ' + T('новий рекорд!') : ''),
    share: shareTxt(total), party: rec && total > 0, league: addLP(soloLP(total)),
  });
}
async function runStreak(alive) {
  const r = S.region;
  let thr = REG[r].scale * 1.5, n = 0;
  for (;;) {
    const t = await findSpot(r, alive);
    const g = await step(showSeek, t, T('Серія: {0}', n), T('Ціль: ближче ніж {0}', fmt(thr)), 0);
    const s = { ...score(t, g), ...ME() };
    const ok = s.d != null && s.d < thr;
    if (ok) { n++; thr *= 0.85; }
    showResult(t, [s], {
      title: ok ? T('Знайдено! Серія: {0}', n) : T('Серію завершено'),
      sub: ok ? T('Наступна ціль: ближче ніж {0}', fmt(thr)) : T('Треба було ближче ніж {0}', fmt(thr)),
    });
    await nextBtn(T(ok ? 'Далі' : 'Підсумок'));
    if (!ok) break;
  }
  const k = 'streak_' + r, rec = !(S.best[k] >= n);
  if (rec) { S.best[k] = n; save(); }
  showFinal([{ name: T('Ти'), score: n, label: String(n) }], {
    title: T('Серія: {0}', n), sub: T(REG[r].n) + (rec ? ' · ' + T('новий рекорд!') : ''),
    share: T('Моя серія в Open Hide and Seek ({0}): {1}', T(REG[r].n), n) + shareLink(),
    again: () => solo(runStreak), party: rec && n > 0, league: addLP(n * 6 - 12),
  });
}
const shareLink = () => baseURL() ? ' ' + baseURL() : '';

/* ==========================================================================
   Multiplayer (PeerJS). The host's browser owns the state G and broadcasts it.
   Classic: everyone hides at once, then everyone seeks each hider in turn.
   Players are identified by a persistent pid, so after a drop they come back with their score.
   ========================================================================== */
if (!S.pid) { S.pid = Math.random().toString(36).slice(2, 12); save(); }
const N = {
  peer: null, host: false, conns: new Map(), conn: null, me: '', code: '',
  seen: new Map(), ban: new Set(), bye: false, re: false, last: 0,
  hid: '', hidSpot: null, // the round we hid in (gid:round) and the spot, to resend after a reconnect
  brb: false,             // the host said it is reloading: wait longer for it
};
let G = null, lastKey = '', HT = null, AT = null, HB = null, CHAT = [], unread = 0;
let session = 0; // bumped by leave(), so a room that is still connecting can tell it was abandoned
const roomId = code => 'openhideandseek-' + code.toLowerCase();
const genCode = () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
const MODE = { classic: 'Класичні хованки', all: 'Усі шукають' };
const ROUNDS = { classic: [1, 2, 3], all: [3, 5, 10] };

function openPeer(id) {
  return new Promise((res, rej) => {
    if (!window.Peer) return rej(new Error(T('Не завантажився PeerJS — перевір інтернет')));
    const p = id ? new Peer(id, { debug: 0 }) : new Peer({ debug: 0 });
    let done = false;
    p.on('open', () => { done = true; res(p); });
    p.on('error', e => { if (!done) { done = true; p.destroy(); rej(e); } else onPeerErr(e); });
    setTimeout(() => { if (!done) { done = true; p.destroy(); rej(new Error(T('Сервер з\'єднань не відповідає'))); } }, 12000);
  });
}
function onPeerErr(e) {
  console.warn(e);
  if (N.re || (e.type === 'peer-unavailable' && G)) return;
  if (e.type === 'peer-unavailable') toast(T('Кімнату не знайдено — перевір код'));
  else if (e.type === 'network' || e.type === 'server-error') toast(T('Проблема з мережею'));
}

/* --- Notifications: a short chime and a dot in the tab title --- */
let AC = null;
function notify(msg) {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
    o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(990, t + .12);
    g.gain.setValueAtTime(.07, t); g.gain.exponentialRampToValueAtTime(.0001, t + .4);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + .42);
  } catch (e) { /* audio blocked */ }
  if (document.hidden) document.title = '● ' + msg;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = 'Open Hide and Seek'; });
function net(msg) { $('#net').hidden = !msg; $('#net').textContent = msg || ''; }

/* --- Chat --- */
function renderChat() {
  $('#chat').hidden = !G;
  $('#ch-log').innerHTML = CHAT.length
    ? CHAT.map(m => '<div><b style="color:' + esc(m.c) + '">' + esc(m.n) + '</b> ' + esc(m.x) + '</div>').join('')
    : '<p>' + esc(T('Тут поки тихо. Привітайся!')) + '</p>';
  $('#ch-log').scrollTop = 1e9;
  $('#ch-n').hidden = !unread;
  $('#ch-n').textContent = unread > 9 ? '9+' : String(unread);
}
function addChat(m) { CHAT.push(m); if (CHAT.length > 60) CHAT.shift(); if ($('#ch-box').hidden) unread++; renderChat(); }
$('#ch-btn').onclick = () => {
  const open = $('#ch-box').hidden;
  $('#ch-box').hidden = !open;
  $('#ch-btn').setAttribute('aria-expanded', open);
  if (open) { unread = 0; renderChat(); $('#ch-in').focus(); }
};
$('#ch-f').onsubmit = e => {
  e.preventDefault();
  const x = $('#ch-in').value.trim(); if (!x) return;
  act({ t: 'chat', x }); $('#ch-in').value = '';
};

/* --- Screen sharing (WebRTC via PeerJS): the hider can watch the seeker look for them --- */
const SH = { stream: null, calls: new Map(), remote: new Map() };
const canShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
function renderShareBtn() {
  const b = $('#sh-btn');
  b.hidden = !canShare || !G;
  b.textContent = T(SH.stream ? 'Зупинити трансляцію' : 'Показати мій екран');
}
async function startShare() {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 12, max: 15 }, width: { max: 1280 } }, audio: false,
      preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude',
    });
    SH.stream = s; s.getVideoTracks()[0].onended = stopShare;
    gateShare(); callAll(); renderShareBtn();
    toast(T('Суперник бачитиме твій екран, поки ти його шукаєш'));
  } catch (e) { toast(T('Трансляцію екрана скасовано')); }
}
function stopShare() {
  if (SH.stream) SH.stream.getTracks().forEach(t => t.stop());
  SH.stream = null;
  SH.calls.forEach(c => { try { c.close(); } catch (e) { /* ignore */ } });
  SH.calls.clear(); renderShareBtn();
}
$('#sh-btn').onclick = () => { if (SH.stream) stopShare(); else startShare(); };
/* While you are hiding the stream is blanked, so nobody sees your hiding spot. */
/* It is also blanked while you are the one being sought: your screen shows your own spot. */
function gateShare() {
  if (!SH.stream) return;
  const on = !!G && G.phase !== 'hiding' && !(G.phase === 'seeking' && G.hider === N.me);
  SH.stream.getVideoTracks().forEach(t => { t.enabled = on; });
}
/* The hider asked (or the room is set up) to watch this seeker: offer a one-click share. */
function askShare(from) {
  if (!canShare || SH.stream || !visible('seek')) return;
  $('#sk-ask-t').textContent = T('{0} хоче бачити, як ти шукаєш', from);
  $('#sk-ask').hidden = false;
}
$('#sk-ask-ok').onclick = () => { $('#sk-ask').hidden = true; startShare(); };
$('#sk-ask-no').onclick = () => { $('#sk-ask').hidden = true; };
function callAll() {
  if (!SH.stream || !G || !N.peer) return;
  for (const p of G.players) {
    if (p.id === N.me || p.on === false || !p.peer) continue;
    const c = SH.calls.get(p.id); if (c && !c._dead && c.peer === p.peer) continue;
    try {
      const call = N.peer.call(p.peer, SH.stream, { metadata: { pid: N.me } }); if (!call) continue;
      call.on('close', () => { call._dead = true; }); call.on('error', () => { call._dead = true; });
      SH.calls.set(p.id, call);
    } catch (e) { /* ignore */ }
  }
}
function onCall(call) {
  const pid = call.metadata && String(call.metadata.pid || ''); if (!pid || !G) return;
  try { call.answer(); } catch (e) { return; }
  call.on('stream', s => { SH.remote.set(pid, { s, call }); if (G) render(); else renderTV(); });
  call.on('close', () => { const r = SH.remote.get(pid); if (r && r.call === call) { SH.remote.delete(pid); renderTV(); } });
}
/* Show only the screens of the people who are looking for YOU right now. */
function renderTV() {
  // on the watch screen the videos sit in the side panel, elsewhere they float
  const docked = visible('watch');
  const box = docked ? $('#w-tv') : $('#tv'), other = docked ? $('#tv') : $('#w-tv');
  [...other.children].forEach(f => box.append(f));
  other.hidden = true;
  let ids = [];
  if (G && G.mode === 'classic' && G.phase === 'seeking' && G.assign) ids = Object.keys(G.assign).filter(id => G.assign[id] === N.me && SH.remote.has(id));
  box.hidden = !ids.length;
  [...box.children].forEach(f => { if (!ids.includes(f.dataset.pid)) f.remove(); });
  ids.forEach(id => {
    let f = box.querySelector('[data-pid="' + CSS.escape(id) + '"]');
    if (!f) {
      f = document.createElement('figure'); f.dataset.pid = id;
      f.innerHTML = '<video autoplay muted playsinline></video><figcaption></figcaption>';
      f.onclick = () => f.classList.toggle('big'); box.append(f);
    }
    const v = f.querySelector('video'), st = SH.remote.get(id).s;
    if (v.srcObject !== st) v.srcObject = st;
    if (v.paused) v.play().catch(() => {});
    f.querySelector('figcaption').textContent = T('{0} шукає тебе', nameOf(id));
  });
}

/* ---------------------------- Host side ---------------------------- */
async function hostRoom(mode) {
  const my = ++session;
  busy(true, T('Створюю кімнату…'), leave);
  try {
    let p = null, code = '';
    for (let i = 0; i < 5 && !p; i++) {
      code = genCode();
      try { p = await openPeer(roomId(code)); } catch (e) { if (e.type !== 'unavailable-id') throw e; }
      if (my !== session) { if (p) p.destroy(); return; }
    }
    if (!p) throw new Error(T('Не вдалося створити кімнату'));
    Object.assign(N, { peer: p, host: true, me: 'host', code, bye: false, hid: '', hidSpot: null });
    N.ban.clear(); N.conns.clear(); CHAT = []; unread = 0;
    hostPeer(p);
    G = {
      code, mode, gid: '', phase: 'lobby', season: {},
      players: [{ id: 'host', name: S.name, score: 0, c: COLORS[0], on: true, peer: p.id, cs: canShare, lp: S.lp }],
      set: { region: S.region, rounds: mode === 'classic' ? 1 : 5, timer: 120, htimer: 120, auto: 0, live: 1 },
      round: 0, total: 0, sub: 0, hider: null, t: null, spots: {}, order: [], P: [], assign: {}, pins: {}, guesses: {},
      res: null, dl: 0, adl: 0, cidx: 1,
    };
    busy(false);
    bc();
  } catch (e) {
    if (my !== session) return;
    busy(false);
    toast(e.message || T('Не вдалося створити кімнату'));
    leave();
  }
}
function hostPeer(p) {
  p.on('connection', c => {
    c.on('data', d => onHostData(c, d));
    c.on('close', () => lost(c));
    c.on('error', () => lost(c));
  });
  p.on('call', onCall);
  p.on('disconnected', () => { try { if (!p.destroyed) p.reconnect(); } catch (e) { /* ignore */ } });
  clearInterval(HB); HB = setInterval(heartbeat, 4000);
}
/* After the host reloads the page: take the same room id again and carry on from the saved state. */
async function restoreHost(saved) {
  const my = ++session;
  busy(true, T('Відновлюю кімнату…'), leave);
  try {
    let p = null;
    for (let i = 0; i < 12 && !p; i++) { // the old tab's id can take a few seconds to be released
      try { p = await openPeer(roomId(saved.G.code)); } catch (e) { if (e.type !== 'unavailable-id' && i > 2) throw e; await sleep(1500); }
      if (my !== session) { if (p) p.destroy(); return; }
    }
    if (!p) throw new Error(T('Не вдалося відновити кімнату'));
    Object.assign(N, { peer: p, host: true, me: 'host', code: saved.G.code, bye: false, hid: saved.hid || '', hidSpot: saved.hidSpot || null });
    N.ban = new Set(saved.ban || []); N.conns.clear(); N.seen.clear();
    CHAT = Array.isArray(saved.chat) ? saved.chat : []; unread = 0;
    hostPeer(p);
    G = saved.G;
    const me = G.players.find(x => x.id === 'host');
    if (me) Object.assign(me, { peer: p.id, on: true, lp: S.lp, cs: canShare });
    // the others get 30 s to reconnect before they count as offline
    setTimeout(() => {
      if (!G || N.peer !== p) return;
      G.players.forEach(x => { if (x.id !== 'host' && !N.conns.has(x.id)) offline(x.id); });
    }, 30000);
    const now = Date.now();
    if (G.phase === 'hiding' && G.dl) HT = setTimeout(hideOver, Math.max(0, G.dl - now) + HIDE_GRACE);
    if (G.phase === 'seeking' && G.dl) HT = setTimeout(() => { if (G && G.phase === 'seeking') reveal(); }, Math.max(0, G.dl - now) + 2500);
    if (G.phase === 'reveal' && G.adl) AT = setTimeout(() => { if (G && G.phase === 'reveal') advance(); }, Math.max(0, G.adl - now));
    busy(false); lastKey = '';
    toast(T('Кімнату відновлено'));
    if (G.phase === 'prep') { G.round--; nextRound(); } else bc();
  } catch (e) {
    if (my !== session) return;
    busy(false);
    toast(e.message || T('Не вдалося відновити кімнату'));
    leave();
  }
}
function onHostData(c, d) {
  if (!G || !d || typeof d !== 'object') return;
  if (d.t === 'join') {
    const id = String(d.pid || c.peer).replace(/[^a-z0-9-]/gi, '').slice(0, 24) || c.peer;
    if (id === 'host' || N.ban.has(id)) { try { c.send({ t: 'kick' }); } catch (e) { /* ignore */ } setTimeout(() => c.close(), 400); return; }
    const old = N.conns.get(id);
    if (old && old !== c) { old._gone = true; try { old.close(); } catch (e) { /* ignore */ } }
    c._pid = id; N.conns.set(id, c); N.seen.set(id, Date.now());
    const p = G.players.find(x => x.id === id);
    if (p) {
      if (!p.on) toast(T('{0} повернувся', p.name));
      Object.assign(p, { on: true, peer: c.peer, cs: !!d.cs, lp: clampLP(d.lp) });
    } else {
      let name = String(d.name || T('Гравець')).slice(0, 20).trim() || T('Гравець');
      const base = name; let k = 2;
      while (G.players.some(x => x.name === name)) name = base + ' ' + (k++);
      G.players.push({ id, name, score: 0, c: COLORS[G.cidx++ % COLORS.length], on: true, peer: c.peer, cs: !!d.cs, lp: clampLP(d.lp) });
      toast(T('{0} приєднався', name));
    }
    try { c.send({ t: 'chatlog', m: CHAT }); } catch (e) { /* ignore */ }
    return bc();
  }
  if (!c._pid || N.conns.get(c._pid) !== c) return;
  N.seen.set(c._pid, Date.now());
  if (d.t !== 'pong') hostMsg(c._pid, d);
}
function lost(c) {
  if (c._gone || !G || !c._pid || N.conns.get(c._pid) !== c) return;
  N.conns.delete(c._pid); offline(c._pid);
}
function heartbeat() {
  if (!G) return;
  const now = Date.now();
  for (const [id, c] of [...N.conns]) {
    if (now - (N.seen.get(id) || 0) > 13000) {
      c._gone = true; try { c.close(); } catch (e) { /* ignore */ }
      N.conns.delete(id); offline(id);
    } else try { c.send({ t: 'ping' }); } catch (e) { /* ignore */ }
  }
}
function offline(id) {
  const p = G && G.players.find(x => x.id === id);
  if (!p || !p.on) return;
  if (G.phase === 'lobby') { G.players = G.players.filter(x => x.id !== id); toast(T('{0} вийшов', p.name)); return bc(); }
  p.on = false; toast(T('{0} відключився', p.name));
  if (G.phase === 'hiding') return checkHidden();
  if (G.phase === 'seeking') return checkAll();
  bc();
}
function sendAll(m) { for (const c of N.conns.values()) { try { if (c.open) c.send(m); } catch (e) { /* ignore */ } } }
/* Each player gets only their own hiding spot and the one they are seeking right now. */
function pub(rid) {
  const o = { ...G }, now = Date.now();
  o.left = G.dl ? Math.max(1, G.dl - now) : 0;
  o.aleft = G.adl ? Math.max(1, G.adl - now) : 0;
  if (G.mode === 'classic' && (G.phase === 'hiding' || G.phase === 'seeking')) {
    const s = {};
    for (const id in G.spots) s[id] = (id === rid || (G.phase === 'seeking' && G.assign[rid] === id)) ? G.spots[id] : 1;
    o.spots = s;
    if (rid !== G.hider) { o.pins = {}; const gg = {}; for (const k in G.guesses) gg[k] = 1; o.guesses = gg; }
  }
  return o;
}
let pinTimer = null;
function pinBc() { if (pinTimer) return; pinTimer = setTimeout(() => { pinTimer = null; if (G && G.phase === 'seeking') bc(); }, 350); }
function bc() {
  for (const [id, c] of N.conns) { try { if (c.open) c.send({ t: 'state', G: pub(id) }); } catch (e) { /* ignore */ } }
  saveSession();
  render();
}
const validLL = g => g && isFinite(g.lat) && isFinite(g.lng) && Math.abs(g.lat) <= 90;
function hostMsg(id, d) {
  if (!G || !d) return;
  const me = G.players.find(x => x.id === id);
  if (d.t === 'hide' && G.phase === 'hiding' && G.order.includes(id) && !G.spots[id] && validLL(d.spot)) {
    const s = d.spot;
    G.spots[id] = { pano: String(s.pano || '').slice(0, 200), lat: +s.lat, lng: +s.lng, h: +s.h || 0, r: REG[s.r] ? s.r : G.set.region };
    checkHidden();
  } else if (d.t === 'guess' && G.phase === 'seeking' && (G.mode === 'classic' ? id in G.assign : true) && !(id in G.guesses)) {
    G.guesses[id] = validLL(d.g) ? { lat: +d.g.lat, lng: +d.g.lng } : null;
    checkAll();
  } else if (d.t === 'pin' && G.phase === 'seeking' && G.mode === 'classic' && id in G.assign && !(id in G.guesses)) {
    if (!validLL(d.g)) return;
    G.pins[id] = { lat: +d.g.lat, lng: +d.g.lng }; pinBc();
  } else if (d.t === 'askview' && G.phase === 'seeking' && G.hider === id && G.assign[d.to] === id) {
    const from = pl(id).name; // relay the hider's request to that seeker
    if (d.to === 'host') askShare(from);
    else { const c = N.conns.get(d.to); try { if (c && c.open) c.send({ t: 'askview', from }); } catch (e) { /* ignore */ } }
  } else if (d.t === 'lp' && me) {
    me.lp = clampLP(d.lp);
  } else if (d.t === 'chat' && me) {
    const x = String(d.x || '').slice(0, 200).trim(); if (!x) return;
    const m = { n: me.name, c: me.c, x }; sendAll({ t: 'chat', m }); addChat(m);
  } else if (id === 'host') {
    if (d.t === 'set' && G.phase === 'lobby') {
      const s = d.set || {};
      if (REG[s.region]) G.set.region = s.region;
      if (ROUNDS[G.mode].includes(+s.rounds)) G.set.rounds = +s.rounds;
      if ('timer' in s) G.set.timer = Math.max(0, Math.min(600, +s.timer || 0));
      if ('htimer' in s) G.set.htimer = Math.max(0, Math.min(600, +s.htimer || 0));
      if ('auto' in s) G.set.auto = Math.max(0, Math.min(60, +s.auto || 0));
      if ('live' in s) G.set.live = +s.live ? 1 : 0;
      bc();
    } else if (d.t === 'start' && G.phase === 'lobby') startGame();
    else if (d.t === 'next' && G.phase === 'reveal') advance();
    else if (d.t === 'lobby') {
      clearTimeout(HT); clearTimeout(AT);
      G.players = G.players.filter(p => p.on);
      G.phase = 'lobby'; G.round = 0; G.dl = G.adl = 0; bc();
    } else if (d.t === 'kick' && d.id !== 'host') {
      const c = N.conns.get(d.id); N.ban.add(d.id);
      if (c) {
        c._gone = true; try { c.send({ t: 'kick' }); } catch (e) { /* ignore */ }
        setTimeout(() => { try { c.close(); } catch (e) { /* ignore */ } }, 400);
        N.conns.delete(d.id);
      }
      const p = G.players.find(x => x.id === d.id);
      if (p && G.phase !== 'lobby') offline(d.id);
      G.players = G.players.filter(x => x.id !== d.id); bc();
    }
  }
}
const online = () => G.players.filter(p => p.on !== false);
function startGame() {
  G.players = online();
  if (G.mode === 'classic' && G.players.length < 2) return toast(T('Для класики потрібно щонайменше двоє гравців'));
  G.players.forEach(p => { p.score = 0; });
  G.gid = Math.random().toString(36).slice(2, 8); // a fresh id per game, so "play again" starts clean
  G.round = 0; G.total = G.set.rounds;
  nextRound();
}
async function nextRound() {
  clearTimeout(HT); clearTimeout(AT);
  G.round++; G.sub = 0; G.guesses = {}; G.t = null; G.res = null; G.dl = 0; G.adl = 0;
  G.assign = {}; G.pins = {}; G.hider = null; G.spots = {};
  if (G.round > G.total) return finishGame();
  if (G.mode === 'classic') {
    G.order = online().map(p => p.id);
    if (G.order.length < 2) { G.phase = 'final'; toast(T('Для класики потрібно щонайменше двоє гравців')); return bc(); }
    G.phase = 'hiding';
    const ht = +G.set.htimer || 0;
    if (ht) { G.dl = Date.now() + ht * 1000; HT = setTimeout(hideOver, ht * 1000 + HIDE_GRACE); }
    bc();
  } else {
    G.phase = 'prep'; bc();
    const r = G.round, game = G;
    let t = null;
    for (let i = 0; i < 3 && !t; i++) { try { t = await randomSpot(G.set.region, Math.random, () => { if (G !== game) throw new Quit(); }); } catch (e) { if (e instanceof Quit) return; } }
    if (G !== game || G.round !== r) return;
    if (!t) { toast(T('Не вдалося знайти місце')); G.phase = 'lobby'; return bc(); }
    G.t = { pano: String(t.pano || ''), lat: +t.lat, lng: +t.lng, h: +t.h || 0, r: REG[t.r] ? t.r : G.set.region };
    beginSeek();
  }
}
/* End of a full game: record it in the room's running table (wins, games, points). */
function finishGame() {
  G.phase = 'final';
  G.season = G.season || {};
  [...G.players].sort((a, b) => b.score - a.score).forEach((p, i) => {
    const s = G.season[p.id] || (G.season[p.id] = { w: 0, g: 0, s: 0 });
    Object.assign(s, { n: p.name, c: p.c });
    s.g++; s.s += p.score;
    if (i === 0 && p.score > 0) s.w++;
  });
  bc();
}
/* Players hide by themselves when their time runs out; whoever still hasn't after the grace period sits the round out. */
const HIDE_GRACE = 20000;
function hideOver() { if (G && G.phase === 'hiding') checkHidden(true); }
function checkHidden(force = false) {
  const ready = G.order.filter(id => G.spots[id]);
  const waiting = G.order.filter(id => !G.spots[id] && pl(id).on !== false);
  if (waiting.length && !force) return bc();
  clearTimeout(HT);
  G.P = ready;
  if (G.P.length < 2) { G.phase = 'final'; toast(T('Для класики потрібно щонайменше двоє гравців')); return bc(); }
  startSub(1);
}
/* Sub-round k: everyone seeks the k-th hider, who watches their pins. */
function startSub(k) {
  G.sub = k; G.assign = {}; G.pins = {};
  G.hider = G.P[k - 1];
  G.P.forEach(id => { if (id !== G.hider) G.assign[id] = G.hider; });
  beginSeek();
}
function beginSeek() {
  G.guesses = {}; G.res = null; G.phase = 'seeking';
  G.dl = G.set.timer ? Date.now() + G.set.timer * 1000 : 0;
  clearTimeout(HT);
  if (G.set.timer) HT = setTimeout(() => { if (G && G.phase === 'seeking') reveal(); }, G.set.timer * 1000 + 2500);
  bc();
}
const seekerIds = () => G.mode === 'classic' ? Object.keys(G.assign) : G.players.map(p => p.id);
const pl = id => G.players.find(p => p.id === id) || { id, name: T('Гравець'), c: '#888', on: false };
function checkAll() {
  if (seekerIds().filter(id => pl(id).on !== false).every(id => id in G.guesses)) reveal(); else bc();
}
function reveal() {
  clearTimeout(HT);
  const ids = seekerIds().filter(id => pl(id).on !== false || id in G.guesses);
  G.res = ids.map(id => {
    const p = pl(id), hid = G.mode === 'classic' ? G.assign[id] : null, t = hid ? G.spots[hid] : G.t;
    const s = score(t, G.guesses[id] || null);
    if (p.score != null) p.score += s.p;
    let b = 0;
    if (hid) { // the hider earns a share of what each seeker missed
      b = Math.round((5000 - s.p) / 2 / Math.max(1, ids.length));
      const h = pl(hid); if (h.score != null) h.score += b;
    }
    return { ...s, id, c: p.c, name: p.name, hid, b, t: hid ? t : undefined };
  });
  G.phase = 'reveal'; G.dl = 0; G.adl = 0;
  if (G.set.auto) {
    G.adl = Date.now() + G.set.auto * 1000;
    clearTimeout(AT); AT = setTimeout(() => { if (G && G.phase === 'reveal') advance(); }, G.set.auto * 1000);
  }
  bc();
}
const lastStep = () => G.round >= G.total && (G.mode !== 'classic' || G.sub >= G.P.length);
function advance() { clearTimeout(AT); if (G.mode === 'classic' && G.sub < G.P.length) startSub(G.sub + 1); else nextRound(); }

/* ---------------------------- Player side ---------------------------- */
async function joinRoom(code, re, resume) {
  const my = re ? session : ++session;
  if (!re) busy(true, T('Під\'єднуюся до кімнати…'), leave);
  let p = null;
  try {
    p = await openPeer();
    if (my !== session) { p.destroy(); if (re) throw new Quit(); return; }
    Object.assign(N, { peer: p, host: false, me: S.pid, code, bye: false });
    if (!re) N.brb = false;
    p.on('call', onCall);
    const c = p.connect(roomId(code), { reliable: true });
    N.conn = c;
    await new Promise((res, rej) => {
      c.on('open', res);
      p.on('error', e => { if (e.type === 'peer-unavailable' && !c.open) rej(new Error(T('Кімнату {0} не знайдено', code))); });
      setTimeout(() => rej(new Error(T('Кімната не відповідає'))), 12000);
    });
    if (my !== session) { p.destroy(); if (re) throw new Quit(); return; }
    c.on('data', d => {
      if (N.conn !== c || !d) return;
      N.last = Date.now();
      if (d.t === 'state') { G = d.G; G.dl = G.left ? Date.now() + G.left : 0; G.adl = G.aleft ? Date.now() + G.aleft : 0; saveSession(); render(); }
      else if (d.t === 'ping') c.send({ t: 'pong' });
      else if (d.t === 'chat') addChat(d.m);
      else if (d.t === 'chatlog') { CHAT = Array.isArray(d.m) ? d.m : []; renderChat(); }
      else if (d.t === 'kick') { N.bye = true; toast(T('Ведучий прибрав тебе з кімнати')); leave(); }
      else if (d.t === 'bye') { N.bye = true; toast(T('Ведучий закрив кімнату')); leave(); }
      else if (d.t === 'brb') N.brb = true;
      else if (d.t === 'askview') askShare(String(d.from || ''));
    });
    c.on('close', () => { if (N.conn === c) connLost(); });
    if (!re) { CHAT = []; unread = 0; }
    if (!re && !resume) { N.hid = ''; N.hidSpot = null; }
    N.last = Date.now();
    c.send({ t: 'join', name: S.name, pid: S.pid, cs: canShare, lp: S.lp });
    saveSession();
    SH.calls.clear();
    clearInterval(HB);
    HB = setInterval(() => { if (N.conn && !N.re && Date.now() - N.last > 14000) connLost(); }, 3000);
    if (!re) busy(false);
  } catch (e) {
    if (re) throw e;
    if (my !== session) return;
    busy(false);
    toast(e.message || T('Не вдалося під\'єднатися'));
    leave();
  }
}
async function connLost() {
  if (N.bye || N.re || N.host) return;
  N.re = true;
  const old = N.peer; N.conn = null;
  try { if (old) old.destroy(); } catch (e) { /* ignore */ }
  // if the host said it is reloading, give it about a minute to come back
  for (let i = 1, max = N.brb ? 25 : 10; i <= max && !N.bye; i++) {
    net(N.brb ? T('Ведучий оновлює сторінку. Чекаємо… ({0})', i) : T('Зв\'язок втрачено. Перепідключення… ({0}/{1})', i, max));
    await sleep(N.brb ? 2500 : Math.min(4000, 1000 + i * 500));
    if (N.bye) break;
    try {
      await joinRoom(N.code, true);
      N.re = false; N.brb = false; net(''); lastKey = ''; toast(T('Знову в грі'));
      return;
    } catch (e) { try { if (N.peer) N.peer.destroy(); } catch (x) { /* ignore */ } }
  }
  N.re = false; net('');
  if (!N.bye) { toast(T(N.brb ? 'Ведучий не повернувся' : 'Не вдалося повернутися в кімнату')); leave(); }
}
function leave() {
  session++;
  if (N.host && G) sendAll({ t: 'bye' });
  dropSession();
  N.bye = true; stopTimer(); clearTimeout(HT); clearTimeout(AT); clearInterval(HB); net(''); stopShare(); busy(false);
  SH.remote.forEach(r => { try { r.call.close(); } catch (e) { /* ignore */ } });
  SH.remote.clear();
  const p = N.peer, wasHost = N.host;
  N.peer = null; N.conn = null; N.conns.clear(); N.host = false;
  G = null; lastKey = ''; CHAT = []; unread = 0;
  $('#ch-box').hidden = true; renderChat(); renderTV(); renderShareBtn();
  // give the "bye" message a moment to leave before closing the connections
  if (p) setTimeout(() => { try { p.destroy(); } catch (e) { /* ignore */ } }, wasHost ? 300 : 0);
  history.replaceState(null, '', location.href.split('#')[0]);
  home();
}
function act(d) {
  if (N.host) hostMsg('host', d);
  else if (N.conn && N.conn.open) N.conn.send(d);
  else toast(T('Проблема з мережею'));
}

/* ---------------------------- Rendering the room state (everyone) ---------------------------- */
const nameOf = id => (G.players.find(p => p.id === id) || {}).name || T('Гравець');
const roundLabel = () => T('Раунд {0} з {1}', G.round, G.total) + (G.mode === 'classic' && G.P && G.sub ? ' · ' + T('пошук {0} з {1}', G.sub, G.P.length) : '');
function board() {
  const delta = {};
  (G.res || []).forEach(s => { delta[s.id] = (delta[s.id] || 0) + s.p; if (s.hid) delta[s.hid] = (delta[s.hid] || 0) + s.b; });
  return [...G.players].sort((a, b) => b.score - a.score).map(p => ({ ...p, d: delta[p.id] || 0 }));
}
function render() {
  if (!G) return;
  renderChat(); renderShareBtn(); gateShare(); callAll();
  const key = G.gid + ':' + G.phase + ':' + G.round + ':' + (G.sub || 0);
  const fresh = key !== lastKey; lastKey = key;
  const me = N.me, host = N.host;
  if (G.phase !== 'seeking' && G.phase !== 'reveal' && G.phase !== 'hiding') stopTimer();
  renderTV();

  if (G.phase === 'lobby') return renderLobby(fresh);

  if (G.phase === 'hiding') {
    if (fresh) stopTimer();
    const list = G.order.map(id => ({ ...pl(id), note: pl(id).on === false ? T('офлайн') : T(G.spots[id] ? 'сховався' : 'ховається…') }));
    const hk = G.gid + ':' + G.round;
    if (G.order.includes(me) && !G.spots[me]) {
      if (N.hid === hk && N.hidSpot) {
        // we already hid; after a reconnect the host may have missed it, so send it again
        if (fresh) act({ t: 'hide', spot: N.hidSpot });
        showWait(T('Чекаємо, поки всі сховаються'), roundLabel(), list);
      } else if (fresh) {
        notify(T('Твоя черга ховатися'));
        showHide(T('Ти ховаєшся!') + ' ' + roundLabel(), G.set.region, G.dl, spot => {
          N.hid = hk; N.hidSpot = spot;
          showWait(T('Чекаємо, поки всі сховаються'), roundLabel(), list);
          act({ t: 'hide', spot });
        });
      }
    } else showWait(T('Чекаємо, поки всі сховаються'), T('Не підглядай!') + ' ' + roundLabel(), list);
    return;
  }

  if (G.phase === 'prep') return showWait(T('Гра ховає місце…'), roundLabel());

  if (G.phase === 'seeking') {
    const ids = seekerIds();
    const list = ids.map(id => ({ ...pl(id), note: pl(id).on === false ? T('офлайн') : T((id in G.guesses) ? 'вгадав' : 'шукає…') }));
    let t = G.t, label = T('Усі шукають');
    if (G.mode === 'classic' && G.hider === me && typeof G.spots[me] === 'object') {
      if (fresh) notify(T('Тебе шукають!'));
      return showWatch(G.spots[me], fresh, ids.map(id => {
        const p = pl(id), fin = id in G.guesses;
        return { ...p, fin, g: fin ? G.guesses[id] : (G.pins || {})[id] || null };
      }));
    }
    if (G.mode === 'classic') {
      const tid = G.assign[me];
      t = tid && typeof G.spots[tid] === 'object' ? G.spots[tid] : null;
      label = T('Шукаємо: {0}', nameOf(tid));
    }
    if (!t) return showWait(T('Інші шукають'), roundLabel(), list);
    if (fresh) {
      notify(T('Шукай!'));
      let lastPin = 0;
      showSeek(t, label, roundLabel(), G.dl, g => { act({ t: 'guess', g }); $('#sk-wait').hidden = false; },
        G.mode === 'classic' ? g => { const n = Date.now(); if (n - lastPin < 250) return; lastPin = n; act({ t: 'pin', g }); } : null);
      if (G.mode === 'classic' && G.set.live) askShare(nameOf(G.assign[me]));
    }
    if (me in G.guesses) { $('#sk-wait').hidden = false; onMM = null; stopTimer(); }
    const wait = ids.filter(id => pl(id).on !== false && !(id in G.guesses)).map(nameOf);
    $('#sk-wt').textContent = wait.length ? T('Ще шукають: {0}', wait.join(', ')) : T('Усі відповіли');
    return;
  }

  if (G.phase === 'reveal') {
    const last = lastStep();
    if (fresh) {
      notify(T('Результати раунду'));
      showResult(G.mode === 'classic' ? null : G.t, G.res, {
        title: G.mode === 'classic' ? T('Шукали: {0}', nameOf(G.hider)) : T('Ось де це було'),
        sub: roundLabel(),
        extra: G.mode === 'classic' ? T('{0} отримує бонус, якщо його погано знайшли.', nameOf(G.hider)) : '',
        next: host ? () => act({ t: 'next' }) : null,
        btn: T(last ? 'Підсумок' : 'Далі'),
        wait: host ? '' : T('Чекаємо на ведучого…'),
        board: board(),
      });
      stopTimer();
      if (G.adl) {
        const tick = () => { const s = Math.max(0, Math.ceil((G.adl - Date.now()) / 1000)); $('#rs-w').textContent = T(last ? 'Підсумок через {0} с' : 'Далі через {0} с', s); };
        tick(); tmr = setInterval(tick, 500);
      }
    }
    return;
  }

  if (G.phase === 'final') {
    if (!fresh) return;
    notify(T('Підсумок'));
    const P = G.players.map(p => ({ name: p.name, score: p.score, lp: p.lp }));
    const ranked = [...G.players].sort((a, b) => b.score - a.score);
    const win = ranked[0], n = ranked.length, r = ranked.findIndex(p => p.id === me) + 1;
    // LP: winner +30, last place −15, the rest in between; alone it depends on the average score
    let league = null;
    if (r > 0 && G.gid) {
      league = addLP(n > 1 ? 30 - 45 * (r - 1) / (n - 1) : (win.score / Math.max(1, G.total) - 2000) / 150, G.code + ':' + G.gid) || { delta: null };
      act({ t: 'lp', lp: S.lp });
    }
    showFinal(P, {
      title: T('Переміг {0}', win ? win.name : ''),
      sub: T(MODE[G.mode]) + ' · ' + T(REG[G.set.region].n),
      again: host ? () => act({ t: 'lobby' }) : null, party: true, league,
    });
  }
}
function renderLobby(fresh) {
  if (fresh) show('lobby');
  const host = N.host;
  $('#lb-mode').textContent = T(MODE[G.mode]);
  if ($('#lb-code').dataset.code !== G.code) { // re-rendering the letters would replay their animation
    $('#lb-code').dataset.code = G.code;
    $('#lb-code').innerHTML = [...G.code].map(ch => '<span>' + esc(ch) + '</span>').join('');
  }
  $('#lb-clink').hidden = !baseURL();
  $('#lb-n').textContent = '· ' + G.players.length;
  setList('#lb-pl', G.players.map(p => ({
    ...p, kick: host && p.id !== 'host',
    note: [p.id === 'host' ? T('ведучий') : '', p.id === N.me ? T('ти') : ''].filter(Boolean).join(' · ') || offNote(p),
  })));
  const rs = $('#lb-rnd');
  rs.innerHTML = ROUNDS[G.mode].map(n => '<option value="' + n + '">' + esc(T('Раундів: {0}', n)) + '</option>').join('');
  $('#lb-reg').innerHTML = Object.entries(REG).map(([k, v]) => '<option value="' + k + '">' + esc(T(v.n)) + '</option>').join('');
  $('#lb-reg').value = G.set.region; rs.value = String(G.set.rounds);
  $('#lb-tm').value = String(G.set.timer); $('#lb-ht').value = String(G.set.htimer || 0); $('#lb-htf').hidden = G.mode !== 'classic';
  $('#lb-auto').value = String(G.set.auto || 0);
  $('#lb-live').value = String(G.set.live ? 1 : 0);
  $('#lb-livef').hidden = G.mode !== 'classic';
  ['#lb-reg', '#lb-rnd', '#lb-tm', '#lb-ht', '#lb-auto', '#lb-live'].forEach(s => { $(s).disabled = !host; });
  const season = Object.entries(G.season || {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.w - a.w || b.s - a.s);
  $('#lb-sw').hidden = !season.length;
  $('#lb-season').innerHTML = season.map((v, i) =>
    '<div><span>' + (i + 1) + '</span><i style="background:' + esc(v.c) + '"></i><span>' + esc(v.n) + '</span>' +
    '<em>' + esc(T('ігор: {0} · очок: {1}', v.g, pts(v.s))) + '</em><b>' + esc(T('перемог: {0}', v.w)) + '</b></div>').join('');
  $('#lb-go').hidden = !host;
  $('#lb-who').textContent = T(host
    ? (G.mode === 'classic' && G.players.length < 2 ? 'Надішли код друзям — для класики потрібно щонайменше двоє.' : 'Коли всі зайдуть — тисни «Почати гру».')
    : 'Правила обирає ведучий. Чекаємо, поки він почне гру…')
    + (canShare && G.mode === 'classic' ? ' ' + T('Натисни «Показати мій екран», щоб суперник бачив, як ти його шукаєш.') : '');
}
const offNote = p => p.on === false ? T('офлайн') : '';
$('#lb-reg').onchange = () => act({ t: 'set', set: { region: $('#lb-reg').value } });
$('#lb-rnd').onchange = () => act({ t: 'set', set: { rounds: +$('#lb-rnd').value } });
$('#lb-tm').onchange = () => act({ t: 'set', set: { timer: +$('#lb-tm').value } });
$('#lb-ht').onchange = () => act({ t: 'set', set: { htimer: +$('#lb-ht').value } });
$('#lb-auto').onchange = () => act({ t: 'set', set: { auto: +$('#lb-auto').value } });
$('#lb-live').onchange = () => act({ t: 'set', set: { live: +$('#lb-live').value } });
$('#lb-go').onclick = () => act({ t: 'start' });
$('#lb-ccode').onclick = () => copy(G.code);
$('#lb-clink').onclick = () => copy(baseURL() + '#' + G.code);
$('#lb-pl').addEventListener('click', e => { const k = e.target.closest('[data-kick]'); if (k && N.host) act({ t: 'kick', id: k.dataset.kick }); });

/* ==========================================================================
   Home, dialogs, navigation
   ========================================================================== */
function renderBests() {
  const rn = T(REG[S.region].n);
  const b = [
    [T('Швидка гра') + ' · ' + rn, S.best['quick_' + S.region], T('з 25 000')],
    [T('Серія') + ' · ' + rn, S.best['streak_' + S.region], T('місць поспіль')],
    [T('Щоденне сьогодні'), S.daily[today()], T('з 25 000')],
    [T('Найкраще щоденне'), S.best.daily, T('з 25 000')],
  ];
  $('#league').innerHTML = leagueHTML(S.lp);
  $('#bests').innerHTML = b.map(x => '<div class="card"><b>' + (x[1] == null ? '—' : pts(x[1])) + '</b><span>' + esc(x[0]) + ' · ' + esc(x[2]) + '</span></div>').join('');
}
function home() { cur = null; hideSession++; stopTimer(); renderBests(); show('home'); }
const inGame = () => !!G || soloActive;

/** Ask for a name (and a room code). Resolves to the code, true, or null when cancelled. */
function ask(title, needCode, code) {
  return new Promise(res => {
    const d = $('#dlg');
    if (d.open) return res(null);
    let done = false;
    const end = v => { if (done) return; done = true; if (d.open) d.close(); res(v); };
    $('#dlg-t').textContent = title;
    $('#dlg-name').value = S.name;
    $('#dlg-cf').hidden = !needCode;
    $('#dlg-code').value = code || '';
    $('#dlg-code').required = needCode;
    $('#dlg-f').onsubmit = e => {
      e.preventDefault();
      const name = $('#dlg-name').value.trim();
      let c = $('#dlg-code').value.trim().toUpperCase();
      const i = c.lastIndexOf('#'); if (i >= 0) c = c.slice(i + 1); // a pasted link works too
      if (!name) return toast(T('Введи ім\'я'));
      if (needCode && !/^[A-Z0-9]{5}$/.test(c)) return toast(T('Код — 5 символів'));
      S.name = name; save();
      end(c || true);
    };
    $('#dlg-x').onclick = () => end(null);
    d.onclose = () => end(null); // Esc
    d.showModal();
    (needCode && S.name ? $('#dlg-code') : $('#dlg-name')).focus();
  });
}

const ACT = {
  'host-classic': async () => { if (await ask(T('Створити кімнату'), false)) hostRoom('classic'); },
  'host-all': async () => { if (await ask(T('Створити кімнату'), false)) hostRoom('all'); },
  join: async () => { const c = await ask(T('Увійти за кодом'), true); if (c) joinRoom(c); },
  quick: () => solo(runQuick),
  daily: () => solo(runDaily),
  streak: () => solo(runStreak),
};
function quit() {
  stopTimer(); busy(false);
  if (G || N.peer) { leave(); return; }
  soloRun++; soloActive = false;
  if (cur) { const c = cur; cur = null; c.rej(new Quit()); }
  home();
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-a]');
  if (a) { ACT[a.dataset.a](); return; }
  if (e.target.closest('[data-quit]')) { quit(); return; }
  const g = e.target.closest('[data-go]');
  if (g) {
    if (visible('home') === false) { if (inGame()) return toast(T('Спершу вийди з гри')); home(); }
    document.getElementById(g.dataset.go).scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }
});
$('#logo').onclick = () => { if (inGame()) return toast(T('Щоб вийти, натисни «Вийти»')); home(); };
$('#fn-copy').onclick = () => copy($('#fn-share').value);
$('#units').value = S.units;
$('#units').onchange = () => { S.units = $('#units').value; save(); };
$('#dnum').textContent = new Date().getDate();
function fillSoloReg() {
  $('#soloreg').innerHTML = Object.entries(REG).map(([k, v]) => '<option value="' + k + '">' + esc(T(v.n)) + '</option>').join('');
  $('#soloreg').value = S.region;
}
fillSoloReg();
$('#soloreg').onchange = () => { S.region = $('#soloreg').value; save(); renderBests(); };
$('#lang').value = LANG;
$('#lang').onchange = () => {
  LANG = $('#lang').value; S.lang = LANG; save();
  applyStatic(); fillSoloReg(); renderBests();
  TILES.forEach(t => t.setUrl(tileURL())); TYPE_BTNS.forEach(typeLabel);
  if (HCOV) HCOV.setUrl(covURL());
  $('#mm-size').textContent = T($('#mm').classList.contains('big') ? 'Менше' : 'Більше');
  if (G && G.phase === 'lobby') renderLobby(false);
  renderChat(); renderShareBtn();
};
applyStatic();
/* ==========================================================================
   Surviving a page reload. The room is kept in this tab's sessionStorage:
   the host restores it under the same code, a player rejoins automatically.
   ========================================================================== */
const HOST_KEY = 'ohs_host', GUEST_KEY = 'ohs_guest', SESSION_TTL = 15 * 60 * 1000;
function saveSession() {
  if (!G) return;
  try {
    if (N.host) sessionStorage.setItem(HOST_KEY, JSON.stringify({ at: Date.now(), G, chat: CHAT, ban: [...N.ban], hid: N.hid, hidSpot: N.hidSpot }));
    else sessionStorage.setItem(GUEST_KEY, JSON.stringify({ at: Date.now(), code: N.code, hid: N.hid, hidSpot: N.hidSpot }));
  } catch (e) { /* storage full or blocked */ }
}
function dropSession() { try { sessionStorage.removeItem(HOST_KEY); sessionStorage.removeItem(GUEST_KEY); } catch (e) { /* ignore */ } }
function resumeSession() {
  const read = k => { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const h = read(HOST_KEY), g = read(GUEST_KEY);
  if (h && h.G && h.G.code && Date.now() - h.at < SESSION_TTL) { restoreHost(h); return true; }
  if (g && g.code && S.name && Date.now() - g.at < SESSION_TTL) {
    N.hid = g.hid || ''; N.hidSpot = g.hidSpot || null;
    joinRoom(g.code, false, true);
    return true;
  }
  dropSession();
  return false;
}
/* Leaving the page: the host tells everyone it may be back soon (a reload), instead of closing the room. */
window.addEventListener('pagehide', () => {
  if (!G) return;
  saveSession();
  if (N.host) sendAll({ t: 'brb' });
});

/* Room links look like …/#ABCDE */
function joinFromHash() {
  const h = location.hash.slice(1).toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(h) || inGame()) return;
  ask(T('Увійти до кімнати {0}', h), true, h).then(c => { if (c) joinRoom(c); });
}
window.addEventListener('hashchange', joinFromHash);

home();
loadSV();
if (!resumeSession()) joinFromHash();
})();
