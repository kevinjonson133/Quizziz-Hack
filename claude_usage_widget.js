// =============================================================
// Claude Usage Widget — for Scriptable on iOS
// =============================================================
//
// SETUP (one-time, 5 steps):
//
//  1. Install "Scriptable" from the App Store (free).
//
//  2. Open Scriptable, tap "+" and create a new script.
//     Paste this entire file into the script editor.
//
//  3. Store your Anthropic API key securely in the iOS Keychain.
//     In the Scriptable editor, temporarily add this line at the
//     top, tap the Run button (▶), then DELETE the line:
//
//       Keychain.set('anthropic_api_key', 'sk-ant-api03-YOUR-KEY')
//
//     Your key is now saved — it survives app reinstalls.
//
//  4. Add a medium Scriptable widget to your home screen:
//       • Long-press home screen → "+" → Scriptable → Medium
//       • Long-press the new widget → Edit Widget
//       • Set "Script" to this script name
//
//  5. Done! The widget auto-refreshes every 5 minutes.
//
// WHAT IS SHOWN:
//   The widget makes a minimal API call (1 token) to read the
//   rate-limit headers Anthropic returns on every response:
//     • Requests remaining / limit  (per-minute or per-day)
//     • Tokens remaining / limit    (per-minute or per-day)
//     • Input / Output token limits (if reported separately)
//   Color coding: green ▶ yellow ▶ red as usage climbs.
// =============================================================

// ── Config ─────────────────────────────────────────────────────
const REFRESH_MS = 5 * 60 * 1000; // cache/refresh interval

// API key: widget parameter takes priority over Keychain
let API_KEY = '';
if (args.widgetParameter && args.widgetParameter.startsWith('sk-')) {
  API_KEY = args.widgetParameter;
} else {
  try { API_KEY = Keychain.get('anthropic_api_key'); } catch (_) {}
}

// ── Palette ────────────────────────────────────────────────────
const C = {
  bg:     new Color('#0D1117'),
  barBg:  new Color('#21262D'),
  text:   Color.white(),
  muted:  new Color('#8B949E'),
  purple: new Color('#A855F7'),
  blue:   new Color('#3B82F6'),
  green:  new Color('#22C55E'),
  yellow: new Color('#F59E0B'),
  red:    new Color('#EF4444'),
};

// ── Utilities ──────────────────────────────────────────────────
function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'K';
  return String(n);
}

function pctColor(p) {
  if (p > 0.5) return C.green;
  if (p > 0.2) return C.yellow;
  return C.red;
}

function countdown(iso) {
  if (!iso) return '';
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'now';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// ── Progress bar image ─────────────────────────────────────────
function makeBar(pct, fillColor, w = 300, h = 9) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const r = h / 2;

  // Track (background)
  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, w, h), r, r);
  dc.addPath(track);
  dc.setFillColor(C.barBg);
  dc.fillPath();

  // Fill
  const fillW = Math.max(h, w * Math.min(Math.max(pct, 0), 1));
  const fill = new Path();
  fill.addRoundedRect(new Rect(0, 0, fillW, h), r, r);
  dc.addPath(fill);
  dc.setFillColor(fillColor);
  dc.fillPath();

  return dc.getImage();
}

// ── Cache ──────────────────────────────────────────────────────
const CACHE_PATH = FileManager.local().joinPath(
  FileManager.local().cacheDirectory(),
  'claude_usage_v1.json'
);

function loadCache() {
  try {
    const fm = FileManager.local();
    if (!fm.fileExists(CACHE_PATH)) return null;
    const d = JSON.parse(fm.readString(CACHE_PATH));
    if (Date.now() - d.ts < REFRESH_MS) return d;
  } catch (_) {}
  return null;
}

function saveCache(d) {
  try {
    FileManager.local().writeString(CACHE_PATH, JSON.stringify(d));
  } catch (_) {}
}

// ── API call ───────────────────────────────────────────────────
async function fetchUsage() {
  const req = new Request('https://api.anthropic.com/v1/messages');
  req.method = 'POST';
  req.headers = {
    'x-api-key': API_KEY,
    'anthropic-version': '2023-06-01',
    'content-type': 'application/json',
  };
  // Cheapest possible call: 1 token, fastest model
  req.body = JSON.stringify({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1,
    messages: [{ role: 'user', content: '.' }],
  });

  try {
    await req.load();
    const h = req.response.headers;
    const int = k => parseInt(h[k] || '0') || 0;
    const str = k => h[k] || null;

    const d = {
      ts:       Date.now(),
      err:      null,
      reqLimit: int('anthropic-ratelimit-requests-limit'),
      reqLeft:  int('anthropic-ratelimit-requests-remaining'),
      reqReset: str('anthropic-ratelimit-requests-reset'),
      tokLimit: int('anthropic-ratelimit-tokens-limit'),
      tokLeft:  int('anthropic-ratelimit-tokens-remaining'),
      tokReset: str('anthropic-ratelimit-tokens-reset'),
      inLimit:  int('anthropic-ratelimit-input-tokens-limit'),
      inLeft:   int('anthropic-ratelimit-input-tokens-remaining'),
      outLimit: int('anthropic-ratelimit-output-tokens-limit'),
      outLeft:  int('anthropic-ratelimit-output-tokens-remaining'),
    };
    saveCache(d);
    return d;
  } catch (e) {
    return { ts: Date.now(), err: String(e) };
  }
}

// ── Widget row (label + bar + reset) ──────────────────────────
function addProgressRow(widget, label, left, limit, resetStr) {
  const pct = limit > 0 ? left / limit : 0;
  const color = pctColor(pct);

  const col = widget.addStack();
  col.layoutVertically();
  col.spacing = 2;

  // Label row
  const top = col.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  const lbl = top.addText(label);
  lbl.font = Font.mediumSystemFont(11);
  lbl.textColor = C.text;
  top.addSpacer();
  const cnt = top.addText(`${fmt(left)} / ${fmt(limit)}`);
  cnt.font = Font.systemFont(10);
  cnt.textColor = C.muted;

  // Bar
  const img = col.addImage(makeBar(pct, color));
  img.imageSize = new Size(300, 9);

  // Reset countdown
  if (resetStr) {
    const bot = col.addStack();
    bot.layoutHorizontally();
    bot.addSpacer();
    const rt = bot.addText('resets in ' + countdown(resetStr));
    rt.font = Font.systemFont(9);
    rt.textColor = C.muted;
  }
}

// ── Build the full widget ──────────────────────────────────────
async function buildWidget(d) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(14, 16, 12, 16);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MS);

  // ── No API key state ────────────────────────────────────────
  if (!API_KEY) {
    const t = w.addText('Claude Usage');
    t.font = Font.boldSystemFont(15);
    t.textColor = C.purple;
    w.addSpacer(8);
    const m = w.addText(
      'API key not found.\n\n' +
      'In Scriptable, run once:\n' +
      "Keychain.set('anthropic_api_key', 'sk-ant-…')"
    );
    m.font = Font.systemFont(11);
    m.textColor = C.muted;
    m.minimumScaleFactor = 0.7;
    return w;
  }

  // ── Error state ─────────────────────────────────────────────
  if (d && d.err) {
    const t = w.addText('Claude Usage');
    t.font = Font.boldSystemFont(15);
    t.textColor = C.purple;
    w.addSpacer(8);
    const e = w.addText('Error: ' + d.err);
    e.font = Font.systemFont(11);
    e.textColor = C.red;
    e.minimumScaleFactor = 0.5;
    return w;
  }

  // ── Header ───────────────────────────────────────────────────
  const hdr = w.addStack();
  hdr.layoutHorizontally();
  hdr.centerAlignContent();

  const ttl = hdr.addText('Claude Usage');
  ttl.font = Font.boldSystemFont(15);
  ttl.textColor = C.purple;
  hdr.addSpacer();

  const ts = new Date(d.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const upd = hdr.addText(ts);
  upd.font = Font.systemFont(10);
  upd.textColor = C.muted;

  w.addSpacer(10);

  // ── Progress rows ────────────────────────────────────────────
  let rows = 0;

  if (d.reqLimit > 0) {
    addProgressRow(w, 'Requests', d.reqLeft, d.reqLimit, d.reqReset);
    rows++;
  }
  if (d.tokLimit > 0) {
    if (rows) w.addSpacer(8);
    addProgressRow(w, 'Tokens', d.tokLeft, d.tokLimit, d.tokReset);
    rows++;
  }
  // Show input/output breakdowns only if reported separately
  if (d.inLimit > 0 && d.inLimit !== d.tokLimit) {
    if (rows) w.addSpacer(8);
    addProgressRow(w, 'Input Tokens', d.inLeft, d.inLimit, null);
    rows++;
  }
  if (d.outLimit > 0) {
    if (rows) w.addSpacer(8);
    addProgressRow(w, 'Output Tokens', d.outLeft, d.outLimit, null);
    rows++;
  }

  if (rows === 0) {
    const none = w.addText(
      'No rate-limit headers returned.\n' +
      'Free-tier keys may not expose usage data.'
    );
    none.font = Font.systemFont(11);
    none.textColor = C.muted;
    none.minimumScaleFactor = 0.7;
  }

  w.addSpacer();

  // Footer
  const foot = w.addText('Auto-updates every 5 min · anthropic.com');
  foot.font = Font.systemFont(9);
  foot.textColor = C.muted;
  foot.centerAlignText();

  return w;
}

// ── Entry point ────────────────────────────────────────────────
async function run() {
  let data = loadCache();
  if (!data && API_KEY) {
    data = await fetchUsage();
  }

  const widget = await buildWidget(data || { ts: Date.now(), err: null });

  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    // Running interactively in the Scriptable app — show preview
    await widget.presentMedium();
  }

  Script.complete();
}

await run();
