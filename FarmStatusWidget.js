// Farm Status — Large iPhone Home Screen Widget (Scriptable)
const FEED_URL = "https://raw.githubusercontent.com/__FARM_P_GH_USER__/farm-watch-status/main/farm_status.json";
const FEED_BACKUP_URL = "https://api.github.com/repos/__FARM_P_GH_USER__/farm-watch-status/contents/farm_status.json?ref=main";
const FEED_BACKUP_ACCEPT = "application/vnd.github.raw+json";
const FEED_TIMEOUTS_S = [8, 6, 6];

if (!config.runsInWidget && typeof args !== "undefined" && args && args.queryParameters && args.queryParameters.view === "oakleychat") {
Safari.open(oakleyChatLink());
Script.complete();
return;
}
const fm = FileManager.local();
function oakleyChatLink(){return "__FARM_P_CHAT_URL__";}
const cachePath = fm.joinPath(fm.documentsDirectory(), "farm_status_cache.json");
function isFarmFeed(data) {
if (!data || typeof data !== "object" || Array.isArray(data)) return false;
if (data.message && data.updated_iso == null && data.updated_pt == null && data.rigs == null) return false;
const hasStamp = typeof data.updated_iso === "string" || typeof data.updated_pt === "string";
const hasFarm = data.rigs != null && typeof data.rigs === "object";
return hasStamp && hasFarm;
}
async function fetchFeedOnce(url, timeoutS, accept) {
const req = new Request(url + (url.indexOf("?") >= 0 ? "&" : "?") + "t=" + Date.now());
req.timeoutInterval = timeoutS;
req.headers = { "Cache-Control": "no-cache", "Accept": accept || "application/json" };
const data = await req.loadJSON();
const status = req.response && req.response.statusCode;
if (status != null && (status < 200 || status >= 300)) {
const err = new Error("feed http " + status);
err.status = Number(status);
throw err;
}
if (!isFarmFeed(data)) throw new Error("bad feed");
return data;
}
async function fetchLiveFeed() {
const attempts = [
{ url: FEED_URL, accept: "application/json" },
{ url: FEED_URL, accept: "application/json" },
{ url: FEED_BACKUP_URL, accept: FEED_BACKUP_ACCEPT },
];
let lastErr = null;
for (let i = 0; i < attempts.length; i++) {
try {
return await fetchFeedOnce(attempts[i].url, FEED_TIMEOUTS_S[i], attempts[i].accept);
} catch (e) {
lastErr = e;
}
}
throw lastErr || new Error("feed unavailable");
}
function feedUpdatedMs(data) {
if (!data || typeof data.updated_iso !== "string") return null;
const ms = Date.parse(data.updated_iso);
return Number.isFinite(ms) ? ms : null;
}
function readCachedFeed() {
if (!fm.fileExists(cachePath)) return null;
try {
const cachedData = JSON.parse(fm.readString(cachePath));
return isFarmFeed(cachedData) ? cachedData : null;
} catch (e) {
return null;
}
}
function cachedIsNewer(cachedData, liveData) {
const cachedMs = feedUpdatedMs(cachedData);
const liveMs = feedUpdatedMs(liveData);
return cachedMs != null && liveMs != null && cachedMs > liveMs;
}
const REFRESH_ACTION_ID = "refresh_feed";
function widgetActionId() {
try {
const a = (typeof args !== "undefined" && args) ? args.widgetAction : null;
if (!a) return "";
if (typeof a === "string") return a;
return typeof a.id === "string" ? a.id : "";
} catch (e) {
return "";
}
}
function urlRefreshRequested() {
try {
return !config.runsInWidget && !!ALERT_LAUNCH_PARAMS && ALERT_LAUNCH_PARAMS.kind === REFRESH_ACTION_ID;
} catch (e) {
return false;
}
}
const MANUAL_REFRESH = widgetActionId() === REFRESH_ACTION_ID;
const FEED_API_BUDGET_PATH = fm.joinPath(fm.documentsDirectory(), "farm_feed_api_budget.json");
const FEED_API_AUTO_PER_HOUR = 30;
const FEED_API_BACKOFF_MS = 15 * 60 * 1000;
function feedApiBudgetState() {
const st = readJsonFile(FEED_API_BUDGET_PATH);
return st && typeof st === "object" ? st : {};
}
function automaticApiAllowed(nowMs) {
const now = nowMs == null ? Date.now() : nowMs;
const st = feedApiBudgetState();
if (Number(st.blocked_until) > now) return false;
const calls = Array.isArray(st.calls) ? st.calls.filter(t => now - Number(t) < 3600000 && Number(t) <= now + 60000) : [];
return calls.length < FEED_API_AUTO_PER_HOUR;
}
function noteAutomaticApiCall(rateLimited) {
try {
const now = Date.now();
const st = feedApiBudgetState();
const calls = Array.isArray(st.calls) ? st.calls.filter(t => now - Number(t) < 3600000) : [];
calls.push(now);
const next = { calls: calls };
if (rateLimited) next.blocked_until = now + FEED_API_BACKOFF_MS;
else if (Number(st.blocked_until) > now) next.blocked_until = Number(st.blocked_until);
fm.writeString(FEED_API_BUDGET_PATH, JSON.stringify(next));
} catch (e) {}
}
function newerFeed(a, b) {
if (!a) return b || null;
if (!b) return a;
const am = feedUpdatedMs(a);
const bm = feedUpdatedMs(b);
if (bm != null && (am == null || bm > am)) return b;
return a;
}
function rejectedRateLimited(result) {
if (!result || result.status !== "rejected") return false;
const code = result.reason && Number(result.reason.status);
return code === 403 || code === 429;
}
async function fetchAutomaticFeed() {
const useApi = automaticApiAllowed();
const jobs = [fetchFeedOnce(FEED_URL, 8, "application/json")];
if (useApi) jobs.push(fetchFeedOnce(FEED_BACKUP_URL, 8, FEED_BACKUP_ACCEPT));
const settled = await Promise.allSettled(jobs);
const raw = settled[0].status === "fulfilled" ? settled[0].value : null;
let api = null;
if (useApi) {
const apiResult = settled[1];
api = apiResult && apiResult.status === "fulfilled" ? apiResult.value : null;
noteAutomaticApiCall(rejectedRateLimited(apiResult));
}
const best = newerFeed(api, raw);
if (best) return best;
return await fetchLiveFeed();
}
async function fetchManualRefreshFeed() {
const settled = await Promise.allSettled([
fetchFeedOnce(FEED_BACKUP_URL, 8, FEED_BACKUP_ACCEPT),
fetchFeedOnce(FEED_URL, 8, "application/json"),
]);
let best = null;
for (const r of settled) {
if (r.status !== "fulfilled" || !r.value) continue;
if (!best) { best = r.value; continue; }
const ms = feedUpdatedMs(r.value);
const bestMs = feedUpdatedMs(best);
if (ms != null && (bestMs == null || ms > bestMs)) best = r.value;
}
if (best) return best;
return await fetchLiveFeed();
}
const FULL_REFRESH_KIND = "full_refresh";
const SHUNT_CAMERA_KIND = "shunt_camera_check";
const POWER_TRANSFER_KIND = "power_transfer";
const refreshStatusPath = fm.joinPath(fm.documentsDirectory(), "farm_refresh_status.json");
const publicPricePath = fm.joinPath(fm.documentsDirectory(), "farm_public_prices.json");
function refreshClockPt(ms) {
try {
return new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
} catch (e) {
return "";
}
}
function readJsonFile(path) {
try {
if (!fm.fileExists(path)) return null;
return JSON.parse(fm.readString(path));
} catch (e) {
return null;
}
}
function writeRefreshStatus(st) {
try { fm.writeString(refreshStatusPath, JSON.stringify(st)); } catch (e) {}
}
function compactRefreshMark(text) {
const s = String(text || "");
if (s.indexOf("AI✕") === 0 || s.indexOf("AI×") === 0) return "AI✕";
if (s.indexOf("AI✓") === 0) return "AI✓";
if (s.indexOf("✕") === 0 || s.indexOf("×") === 0) return "✕";
if (s.indexOf("✓") === 0) return /\bnew\b/.test(s) ? "✓new" : "✓";
return s;
}
function refreshStatusNote(nowMs) {
const st = readJsonFile(refreshStatusPath);
if (!st || !st.checked_ms || !st.text) return null;
const age = (nowMs == null ? Date.now() : nowMs) - st.checked_ms;
if (age < -60000 || age > 30 * 60000) return null;
return { text: String(st.text), color: st.ok === false ? C.red : (st.changed ? C.greenBright : C.blue) };
}
function reloadFarmWidgets() {
try {
if (typeof Widget !== "undefined" && Widget && typeof Widget.reloadTimelines === "function") {
Widget.reloadTimelines(alertThisScriptName());
} else if (typeof Widget !== "undefined" && Widget && typeof Widget.reloadAll === "function") {
Widget.reloadAll();
}
} catch (e) {}
}
async function fetchPublicPrices() {
const out = { fetched: Date.now(), btc: null, prl: null };
try {
const req = new Request("https://api.coinbase.com/v2/prices/BTC-USD/spot?t=" + Date.now());
req.timeoutInterval = 6;
const j = await req.loadJSON();
const v = Number(j && j.data && j.data.amount);
if (Number.isFinite(v) && v > 0) out.btc = Math.round(v);
} catch (e) {}
try {
const req = new Request("https://api.coingecko.com/api/v3/simple/price?ids=pearl-2&vs_currencies=usd&t=" + Date.now());
req.timeoutInterval = 6;
const j = await req.loadJSON();
const v = Number(j && j["pearl-2"] && j["pearl-2"].usd);
if (Number.isFinite(v) && v > 0) out.prl = v;
} catch (e) {}
return out;
}
function applyPublicPrices(data) {
if (!data) return data;
const o = readJsonFile(publicPricePath);
if (!o || !o.fetched) return data;
const feedMs = feedUpdatedMs(data);
if (feedMs != null && o.fetched <= feedMs) return data;
if (Date.now() - o.fetched > 60 * 60000) return data;
const copy = Object.assign({}, data);
if (o.btc != null) copy.btc_price_usd = o.btc;
if (o.prl != null) { copy.prl_price = o.prl; copy.prl_price_num = o.prl; }
return copy;
}
function urlKindIs(kind) {
try {
return !config.runsInWidget && !!ALERT_LAUNCH_PARAMS && ALERT_LAUNCH_PARAMS.kind === kind;
} catch (e) {
return false;
}
}
function returnToHomeScreen() {
try { Safari.open("shortcuts://run-shortcut?name=Go%20Home"); } catch (e) {}
}
async function basicRefreshMain() {
const before = readCachedFeed();
const beforeMs = feedUpdatedMs(before);
const checkedMs = Date.now();
const checked = refreshClockPt(checkedMs);
let fresh = null;
try { fresh = await fetchManualRefreshFeed(); } catch (e) { fresh = null; }
let shown = before;
let failed = false;
let changed = false;
if (fresh) {
if (cachedIsNewer(before, fresh)) {
shown = before;
} else {
try { fm.writeString(cachePath, JSON.stringify(fresh)); } catch (e) {}
shown = fresh;
const freshMs = feedUpdatedMs(fresh);
changed = beforeMs != null && freshMs != null && freshMs > beforeMs;
}
} else {
failed = true;
}
const prices = await fetchPublicPrices();
if (prices.btc != null || prices.prl != null) {
try { fm.writeString(publicPricePath, JSON.stringify(prices)); } catch (e) {}
}
const feedPt = shown && shown.updated_pt ? String(shown.updated_pt) : "?";
const lines = [];
let note;
if (failed) {
lines.push("Could not download the farm feed. Showing the saved copy from " + feedPt + ".");
note = "✕" + checked.replace(/\s?[AP]M$/, "");
} else if (changed) {
lines.push("New farm data: feed updated from " + (before.updated_pt || "?") + " to " + feedPt + ".");
note = "✓" + checked.replace(/\s?[AP]M$/, "") + " new";
} else {
lines.push("No newer farm data published. Latest feed is from " + feedPt + ".");
note = "✓" + checked.replace(/\s?[AP]M$/, "");
}
const priceBits = [];
if (prices.prl != null) priceBits.push("PRL $" + prices.prl.toFixed(2) + " (CoinGecko)");
if (prices.btc != null) priceBits.push("BTC $" + Math.round(prices.btc).toLocaleString("en-US") + " (Coinbase)");
lines.push(priceBits.length ? "Live prices: " + priceBits.join(", ") + "." : "Live prices could not be loaded.");
lines.push("");
lines.push("Rig hashrates, temperatures and battery voltages come from the published feed. For fresh readings of everything, use the AI button.");
writeRefreshStatus({ checked_ms: checkedMs, text: note, ok: !failed, changed: changed, mode: "feed" });
reloadFarmWidgets();
if (failed) {
await alertSay("Refresh failed", lines.join("\n"));
} else {
returnToHomeScreen();
}
}
async function fullRefreshMain() {
const c = new Alert();
c.title = "Full refresh (uses AI credits)";
c.message = "Ask Oakley to check EG4 voltages, solar and transfer load, HiveOS hashrates, temperatures, power, Print Room voltage, prices and charging estimates, then publish the latest feed?\n\nThis uses AI credits. Miners are not changed.";
c.addAction("Check everything");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) {
returnToHomeScreen();
return;
}
if (!alertWebhookConfigured()) {
await alertSay("Not sent", "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.");
const s = new Alert();
s.title = "Webhook not saved";
s.message = "Set it up now?";
s.addAction("Set up");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const cachedFeed = readCachedFeed();
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-refresh",
v: 1,
kind: "full_refresh",
action: "refresh_feed_readonly",
read_only: true,
change_miners: false,
requested: ["eg4_voltages", "solar", "transfer_eps_load", "hiveos_hashrates", "temperatures", "power", "printroom_voltage", "prices", "charging_estimates"],
feed_updated_iso: cachedFeed && cachedFeed.updated_iso ? cachedFeed.updated_iso : null,
tapped_iso: new Date().toISOString(),
nonce: nonce,
};
let code = 0;
try { code = await alertPostWebhook(payload); } catch (e) { code = 0; }
const checkedMs = Date.now();
const checked = refreshClockPt(checkedMs);
const ok = code >= 200 && code < 300;
writeRefreshStatus({ checked_ms: checkedMs, text: ok ? "AI✓" + checked.replace(/\s?[AP]M$/, "") : "AI✕" + checked.replace(/\s?[AP]M$/, ""), ok: ok, changed: false, mode: "full" });
reloadFarmWidgets();
if (ok) {
returnToHomeScreen();
} else {
await alertSay("Full refresh not sent", "The webhook returned " + (code || "no response") + ". Nothing was requested.");
}
}
async function powerTransferActionMain() {
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
if (!data) {
try { data = readCachedFeed(); } catch (e) { data = null; }
}
const pt = (data && data.power_transfer && typeof data.power_transfer === "object") ? data.power_transfer : {};
const isOn = pt.is_on === true ? true : (pt.is_on === false ? false : null);
const statusLine = isOn === true ? "Power Transfer is currently ON" : (isOn === false ? "Power Transfer is currently OFF" : "Power Transfer switch state is unknown");
const reason = pt.reason ? String(pt.reason) : "No recommendation is available yet.";
const a = new Alert();
a.title = "Power Transfer";
a.message = statusLine + ".\n\n" + reason;
const choices = [];
if (isOn === false || isOn === null) {
a.addAction("Turn ON Power Transfer");
choices.push("on");
}
if (isOn === true || isOn === null) {
a.addAction("Turn OFF Power Transfer");
choices.push("off");
}
a.addAction("Open Smart Life app");
choices.push("app");
a.addCancelAction("Cancel");
const pick = await a.presentAlert();
if (pick < 0 || pick >= choices.length) {
returnToHomeScreen();
return;
}
const chosen = choices[pick];
if (chosen === "app") {
try { Safari.open("smartlife://"); } catch (e) {}
return;
}
if (!alertWebhookConfigured()) {
await alertSay("Not sent", "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.");
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-alert-bar",
v: 1,
kind: "tuya_power_transfer",
action: "tuya_power_transfer",
switch: "power_transfer",
target_state: chosen,
confirmed_by___FARM_P_OWNER_LC__: true,
tapped_iso: new Date().toISOString(),
nonce: nonce,
};
let code = 0;
try { code = await alertPostWebhook(payload); } catch (e) { code = 0; }
if (code >= 200 && code < 300) {
returnToHomeScreen();
} else {
await alertSay("Not sent", "The webhook returned " + (code || "no response") + ". Power Transfer was not changed.");
}
}
async function shuntCameraCheckMain() {
const c = new Alert();
c.title = "Check shunt cameras (uses AI credits)";
c.message = "Ask Oakley to check the Nest shunt cameras and update the widget with those battery readings?\n\nThis uses AI credits. Miners are not changed.";
c.addAction("Check cameras");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) {
returnToHomeScreen();
return;
}
if (!alertWebhookConfigured()) {
await alertSay("Not sent", "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.");
const s = new Alert();
s.title = "Webhook not saved";
s.message = "Set it up now?";
s.addAction("Set up");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-refresh",
v: 1,
kind: "shunt_camera_check",
action: "check_shunt_cameras_readonly",
read_only: true,
change_miners: false,
tapped_iso: new Date().toISOString(),
nonce: nonce,
};
let code = 0;
try { code = await alertPostWebhook(payload); } catch (e) { code = 0; }
const checked = refreshClockPt(Date.now());
const ok = code >= 200 && code < 300;
if (ok) {
returnToHomeScreen();
} else {
await alertSay("Shunt camera check not sent", "The webhook returned " + (code || "no response") + ". Nothing was requested.");
}
}
async function loadData() {
try {
const data = MANUAL_REFRESH ? await fetchManualRefreshFeed() : await fetchAutomaticFeed();
const cachedData = readCachedFeed();
if (cachedIsNewer(cachedData, data)) {
return { data: cachedData, cached: false, refreshSoon: false };
}
try { fm.writeString(cachePath, JSON.stringify(data)); } catch (e) {}
return { data, cached: false, refreshSoon: false };
} catch (e) {
if (fm.fileExists(cachePath)) {
try {
const cachedData = JSON.parse(fm.readString(cachePath));
if (isFarmFeed(cachedData)) return { data: cachedData, cached: true, refreshSoon: true };
} catch (e2) {}
}
return { data: null, cached: false, refreshSoon: true };
}
}
function parseTrends(farmStr) {
const s = farmStr || "";
const w = (s.match(/W([+-])/) || [])[1] || "";
const p = (s.match(/P([+-])/) || [])[1] || "";
const prl = (s.match(/PRL([+-])/) || [])[1] || "";
return { w, p, prl };
}
const C = {
muted: new Color("#8B949E"),
dim: new Color("#6E7681"),
text: new Color("#C9D1D9"),
bright: new Color("#E6EDF3"),
green: new Color("#3FB950"),
greenBright: new Color("#52D681"),
amber: new Color("#FFB020"),
red: new Color("#FF6B6B"),
blue: new Color("#58A6FF"),
card: "#161B22",
};
function tempColor(c) {
if (c == null) return C.muted;
if (c >= 82) return C.red;
if (c >= 80) return C.amber;
return C.green;
}
function voltColor(v, warn, crit) {
if (v == null) return C.muted;
if (v <= crit) return C.red;
if (v <= warn) return C.amber;
return C.green;
}
async function loadPrlVolume() {
const path = fm.joinPath(fm.documentsDirectory(), "prl_coingecko_volume_trend_cache.json");
let prev = null;
try {
if (fm.fileExists(path)) prev = JSON.parse(fm.readString(path));
} catch (e) {}
const age = prev && prev.fetched ? Date.now() - prev.fetched : Infinity;
const valid = prev && num(prev.volume) != null && age >= 0;
if (valid && age < 15 * 60000) return prev;
try {
const req = new Request("https://api.coingecko.com/api/v3/coins/pearl-2/market_chart?vs_currency=usd&days=2");
req.timeoutInterval = 8;
const result = await req.loadJSON();
const pts = (result && Array.isArray(result.total_volumes) ? result.total_volumes : [])
.filter(p => Array.isArray(p) && num(p[0]) != null && num(p[1]) != null && num(p[1]) >= 0)
.sort((x, y) => x[0] - y[0]);
if (pts.length) {
const last = pts[pts.length - 1];
const target = last[0] - 24 * 3600000;
let closest = null;
for (const p of pts) {
if (!closest || Math.abs(p[0] - target) < Math.abs(closest[0] - target)) closest = p;
}
let change = null;
if (closest && Math.abs(closest[0] - target) <= 2 * 3600000 && closest[1] > 0) {
change = (last[1] - closest[1]) / closest[1] * 100;
}
const out = { volume: Number(last[1]), change: change, fetched: Date.now() };
try { fm.writeString(path, JSON.stringify(out)); } catch (e) {}
return out;
}
} catch (e) {}
if (valid && age < 2 * 3600000) return prev;
try {
const req = new Request("https://api.coingecko.com/api/v3/simple/price?ids=pearl-2&vs_currencies=usd&include_24hr_vol=true");
req.timeoutInterval = 5;
const result = await req.loadJSON();
const v = result && result["pearl-2"] ? num(result["pearl-2"].usd_24h_vol) : null;
if (v != null && v >= 0) return { volume: v, change: null };
} catch (e) {}
return null;
}
let poolShareData = null;
async function loadPrlSliceTrend() {
const path = fm.joinPath(fm.documentsDirectory(), "prl_slice_trend_cache.json");
let prev = null;
try {
if (fm.fileExists(path)) prev = JSON.parse(fm.readString(path));
} catch (e) {}
const age = prev && prev.fetched ? Date.now() - prev.fetched : Infinity;
const valid = prev && num(prev.change) != null && age >= 0;
const poolValid = prev && num(prev.poolHashrate) != null && age >= 0;
if (valid && poolValid && prev.shareCountsVersion === 1 && age < 10 * 60000) {
poolShareData = { hashrate: num(prev.poolHashrate), workerHashrates: prev.poolWorkerHashrates || null, acceptedPct: num(prev.acceptedPct), fetched: prev.fetched };
return num(prev.change);
}
async function get(url) {
const req = new Request(url);
req.timeoutInterval = 8;
return await req.loadJSON();
}
try {
const results = await Promise.all([
get("https://pearl.herominers.com/api/stats"),
get("https://pearl.herominers.com/api/stats_address?address=__FARM_P_POOL_ADDR__")
]);
const network = results[0].charts.network_hashrate;
const farm = results[1].charts.hashrate;
const now = Date.now() / 1000;
const pool = results[1].stats || {};
const poolHr = num(pool.hashrate_1h) ?? num(pool.hashrate);
const workerKeys = {
"170HX_YURT": "yurt",
"170-HX_PRINT_ROOM": "printroom",
"170HX-01_WILDCAT": "wildcat1",
"170HX-02_WILDCAT": "wildcat2"
};
let workerHashrates = null;
if (Array.isArray(results[1].workers)) {
workerHashrates = {};
for (const wk of results[1].workers) {
if (!wk || !workerKeys[String(wk.name || "")]) continue;
const k = workerKeys[String(wk.name || "")];
workerHashrates[k] = (workerHashrates[k] || 0) + (num(wk.hashrate_1h) ?? num(wk.hashrate) ?? 0);
}
}
let accepted = 0, submitted = 0;
if (Array.isArray(farm)) {
for (const p of farm) {
if (!Array.isArray(p) || num(p[0]) == null) continue;
if (p[0] < now - 24 * 3600 || p[0] > now + 600) continue;
const good = num(p[3]), stale = num(p[4]), invalid = num(p[5]);
if (good == null || stale == null || invalid == null || good < 0 || stale < 0 || invalid < 0) continue;
accepted += good;
submitted += good + stale + invalid;
}
}
const acceptedPct = submitted > 0 ? accepted / submitted * 100 : null;
if (poolHr != null && poolHr >= 0) {
poolShareData = { hashrate: poolHr, workerHashrates: workerHashrates, acceptedPct: acceptedPct, fetched: Date.now() };
}
function average(arr, fromH, toH) {
if (!Array.isArray(arr)) return null;
const vals = arr.filter(p => Array.isArray(p) && num(p[0]) != null &&
num(p[1]) != null && num(p[1]) >= 0 &&
p[0] >= now - fromH * 3600 && p[0] < now - toH * 3600)
.map(p => Number(p[1]));
return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
function share(fromH, toH) {
const f = average(farm, fromH, toH);
const n = average(network, fromH, toH);
return f != null && n != null && n > 0 ? f / n : null;
}
const recent = share(1, -0.1);
const earlier = share(24.5, 23);
const change = recent != null && earlier != null && earlier > 0
? (recent - earlier) / earlier * 100 : null;
if (change != null || poolShareData) {
try {
fm.writeString(path, JSON.stringify({
change: change,
poolHashrate: poolShareData ? poolShareData.hashrate : null,
poolWorkerHashrates: poolShareData ? (poolShareData.workerHashrates || null) : null,
acceptedPct: poolShareData ? poolShareData.acceptedPct : null,
shareCountsVersion: 1,
fetched: Date.now()
}));
} catch (e) {}
return change;
}
} catch (e) {}
if (!poolShareData && poolValid && age < 30 * 60000) {
poolShareData = { hashrate: num(prev.poolHashrate), workerHashrates: prev.poolWorkerHashrates || null, acceptedPct: num(prev.acceptedPct), fetched: prev.fetched };
}
return valid && age < 2 * 3600000 ? num(prev.change) : null;
}
async function loadQuantusSellSignal() {
const path = fm.joinPath(fm.documentsDirectory(), "quantus_sell_signal_cache.json");
let prev = null;
try {
if (fm.fileExists(path)) prev = JSON.parse(fm.readString(path));
} catch (e) {}
const age = prev && prev.fetched ? Date.now() - prev.fetched : Infinity;
if (prev && age >= 0 && age < 15 * 60000) return prev.sell === true;
try {
const req = new Request("https://api.coingecko.com/api/v3/coins/quantus/market_chart?vs_currency=usd&days=14");
req.timeoutInterval = 8;
const result = await req.loadJSON();
const cutoff = Date.now() - 14 * 86400000;
const pts = (result && Array.isArray(result.prices) ? result.prices : [])
.filter(p => Array.isArray(p) && num(p[0]) != null && p[0] >= cutoff &&
num(p[1]) != null && p[1] > 0)
.sort((a, b) => a[0] - b[0]);
if (pts.length >= 10 && Date.now() - pts[pts.length - 1][0] < 3 * 3600000) {
const vals = pts.map(p => Number(p[1]));
const latest = vals[vals.length - 1];
const sorted = vals.slice().sort((a, b) => a - b);
const p75 = sorted[Math.floor(sorted.length * 0.75)];
const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
const good = latest >= p75 || latest >= avg * 1.05;
try { fm.writeString(path, JSON.stringify({ sell: good, fetched: Date.now() })); } catch (e) {}
return good;
}
} catch (e) {}
return false;
}
function num(v) {
if (v == null || v === "") return null;
const n = Number(v);
return isFinite(n) ? n : null;
}
function fixed(v, d, suffix = "") {
const n = num(v);
return n == null ? "n/a" : n.toFixed(d) + suffix;
}
function commas(v) {
const n = num(v);
if (n == null) return "n/a";
return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
function signed(v, d, suffix = "") {
const n = num(v);
if (n == null) return "n/a";
return (n > 0 ? "+" : "") + n.toFixed(d) + suffix;
}
function makeCard(parent, pad = 7, bg = C.card) {
const card = parent.addStack();
card.layoutVertically();
card.backgroundColor = new Color(bg);
card.cornerRadius = 12;
card.setPadding(pad, pad, pad, pad);
const fill = card.addStack();
fill.layoutHorizontally();
fill.addSpacer();
return card;
}
function bankSocText(v) {
const p = num(v);
if (p == null) return null;
return Math.round(Math.max(0, Math.min(100, p))) + "%";
}
function bankCardWidthImage() {
const dc = new DrawContext();
dc.size = new Size(86, 1);
dc.opaque = false;
dc.respectScreenScale = false;
return dc.getImage();
}
const BANK_MORNING_RIGS = { wildcat: ["wildcat1", "wildcat2"], printroom: ["printroom"], yurt: ["yurt"] };
const BANK_MORNING_FLOOR_W = 160;
const YURT_INVERTER_MULT = 1.125;
function bankFloorSavingsKw(data, bankKey) {
const rigs = (data && data.rigs) || {};
let saved = 0;
for (const key of (BANK_MORNING_RIGS[bankKey] || [])) {
const r = rigs[key] || {};
if (r.online === false || r.power_off === true) continue;
const kw = num(r.power_kw) ?? (num(r.power_w) != null ? num(r.power_w) / 1000 : null);
if (kw == null || kw <= 0) continue;
let limits = (Array.isArray(r.power_limits_w) ? r.power_limits_w : []).map(num).filter(v => v != null && v > 0);
if (!limits.length) {
const pl = parseAvgPl(r.pl_text, null);
if (pl != null) limits = [pl];
}
if (!limits.length) continue;
const remain = limits.reduce((a, pl) => a + Math.min(1, BANK_MORNING_FLOOR_W / pl), 0) / limits.length;
saved += kw * (1 - remain);
}
if (bankKey === "yurt") saved *= YURT_INVERTER_MULT;
return saved;
}
function bankMorningLevel(data, bankKey, now) {
if (!data) return null;
const dir = String(data[bankKey + "_batt_direction"] || "");
const rate = num(data[bankKey + "_batt_rate_kw"]);
if (!dir && rate == null) return null;
if (dir ? dir !== "discharging" : rate >= -0.05) return "green";
let runway = num(data[bankKey + "_hours_to_empty"]);
if (runway == null) return null;
const ageMin = feedAgeMinutes(data);
if (ageMin != null) runway -= Math.min(3, ageMin / 60);
const sr = nextSunriseInfo(now || new Date());
if (!sr || sr.hours == null) return null;
if (runway >= sr.hours) return "green";
const discharge = rate != null ? -rate : null;
if (discharge == null || discharge <= 0) return "red";
const saved = bankFloorSavingsKw(data, bankKey);
if (saved <= 0.01) return "red";
const reduced = discharge - saved;
if (reduced <= 0.05) return "yellow";
const floorRunway = Math.max(0, runway) * discharge / reduced;
return floorRunway >= sr.hours ? "yellow" : "red";
}
function bankMorningColor(data, bankKey, now) {
const lvl = bankMorningLevel(data, bankKey, now);
if (lvl === "green") return C.greenBright;
if (lvl === "yellow") return C.amber;
if (lvl === "red") return C.red;
return null;
}
function bankModeLabelColor(data, bankKey) {
const syms = rigStatusSymbols(data);
const byKey = { yurt: syms[0], printroom: syms[1], wildcat1: syms[2], wildcat2: syms[3] };
if (bankKey !== "wildcat") return rigModeLabelColor(byKey[bankKey]);
const pair = [byKey.wildcat1, byKey.wildcat2];
const running = pair.filter(x => x === "☀️" || x === SINGLE_LEAF);
if (running.length) return rigModeLabelColor(running.indexOf(SINGLE_LEAF) >= 0 ? SINGLE_LEAF : "☀️");
if (pair.indexOf("⚠️") >= 0) return rigModeLabelColor("⚠️");
if (pair.indexOf("💤") >= 0) return rigModeLabelColor("💤");
return rigModeLabelColor("☁️");
}
const GROK_LOGO_PATHS = [[[0.4165,0.5977],[0.766,0.2461],[0.766,0.2465],[0.867,0.1454],[0.8665,0.1461],[0.8659,0.1469],[0.8654,0.1477],[0.8648,0.1484],[0.8643,0.1492],[0.8637,0.1499],[0.8632,0.1507],[0.8627,0.1514],[0.8621,0.1522],[0.8616,0.153],[0.8398,0.1832],[0.8205,0.211],[0.8039,0.2371],[0.7902,0.2624],[0.7795,0.2876],[0.772,0.3135],[0.7679,0.3408],[0.7673,0.3705],[0.7704,0.4033],[0.7774,0.4399],[0.7773,0.4397],[0.7822,0.4664],[0.7845,0.4934],[0.7842,0.5206],[0.7811,0.5478],[0.7754,0.5746],[0.7668,0.601],[0.7555,0.6266],[0.7413,0.6514],[0.7242,0.675],[0.7042,0.6972],[0.6756,0.7222],[0.6442,0.7428],[0.6105,0.7588],[0.575,0.77],[0.5382,0.7762],[0.5005,0.7773],[0.4624,0.7731],[0.4244,0.7633],[0.387,0.7478],[0.3506,0.7264],[0.4335,0.6879],[0.4565,0.6956],[0.4797,0.7007],[0.5029,0.7031],[0.5261,0.7029],[0.5489,0.7],[0.5713,0.6945],[0.593,0.6862],[0.6138,0.6752],[0.6336,0.6614],[0.6522,0.6449],[0.6687,0.6262],[0.6825,0.6061],[0.6935,0.5849],[0.7018,0.5628],[0.7074,0.54],[0.7103,0.5169],[0.7105,0.4937],[0.708,0.4705],[0.703,0.4478],[0.6953,0.4257],[0.6932,0.4219],[0.6906,0.4187],[0.6875,0.4161],[0.684,0.4143],[0.6802,0.413],[0.6763,0.4125],[0.6722,0.4126],[0.6682,0.4135],[0.6642,0.4151],[0.6605,0.4173],[0.4165,0.5977],[0.4165,0.5977]],[[0.3661,0.6415],[0.366,0.6416],[0.133,0.85],[0.1375,0.844],[0.1423,0.8379],[0.1472,0.832],[0.1522,0.826],[0.1574,0.8202],[0.1627,0.8143],[0.168,0.8085],[0.1735,0.8027],[0.1789,0.7969],[0.1844,0.7911],[0.1998,0.7748],[0.2147,0.7584],[0.2285,0.7418],[0.2409,0.7248],[0.2513,0.7072],[0.2592,0.689],[0.2641,0.67],[0.2655,0.6501],[0.263,0.6291],[0.256,0.607],[0.2454,0.576],[0.2387,0.5443],[0.2359,0.5122],[0.2367,0.4802],[0.2413,0.4486],[0.2494,0.4177],[0.261,0.3878],[0.276,0.3594],[0.2944,0.3328],[0.316,0.3083],[0.3413,0.286],[0.3685,0.2672],[0.3972,0.2521],[0.4273,0.2406],[0.4582,0.2328],[0.4897,0.2286],[0.5214,0.228],[0.5529,0.2311],[0.584,0.2378],[0.6143,0.2483],[0.6208,0.2508],[0.6271,0.2535],[0.6332,0.2564],[0.6391,0.2594],[0.6449,0.2625],[0.6504,0.2657],[0.6557,0.269],[0.6608,0.2723],[0.6656,0.2755],[0.6702,0.2788],[0.5875,0.3171],[0.5641,0.309],[0.5403,0.304],[0.5163,0.302],[0.4926,0.3029],[0.4692,0.3065],[0.4465,0.3127],[0.4248,0.3213],[0.4044,0.3323],[0.3855,0.3454],[0.3683,0.3606],[0.3482,0.384],[0.3319,0.41],[0.3196,0.438],[0.3115,0.4675],[0.3079,0.4978],[0.309,0.5284],[0.3152,0.5586],[0.3266,0.5879],[0.3435,0.6158],[0.3661,0.6415],[0.3661,0.6415]]];
function grokLogoIcon() {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const bg = new Path();
const r = 0.226 * S;
const W = S;
const H = 509.641 / 512 * S;
const steps = 6;
const corner = (cx, cy, a0) => {
for (let k = 0; k <= steps; k++) {
const a = a0 + (Math.PI / 2) * (k / steps);
bg.addLine(new Point(cx + r * Math.cos(a), cy + r * Math.sin(a)));
}
};
bg.move(new Point(r, 0));
bg.addLine(new Point(W - r, 0));
corner(W - r, r, -Math.PI / 2);
bg.addLine(new Point(W, H - r));
corner(W - r, H - r, 0);
bg.addLine(new Point(r, H));
corner(r, H - r, Math.PI / 2);
bg.addLine(new Point(0, r));
corner(r, r, Math.PI);
bg.closeSubpath();
dc.addPath(bg);
dc.setFillColor(new Color("#0A0A0A"));
dc.fillPath();
dc.setFillColor(Color.white());
for (const sub of GROK_LOGO_PATHS) {
const p = new Path();
p.move(new Point(sub[0][0] * S, sub[0][1] * S));
for (let k = 1; k < sub.length; k++) p.addLine(new Point(sub[k][0] * S, sub[k][1] * S));
p.closeSubpath();
dc.addPath(p);
dc.fillPath();
}
return dc.getImage();
}
function addGrokLogoIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(grokLogoIcon());
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\uD83D\uDCAC");
t.font = Font.systemFont(12);
t.lineLimit = 1;
return t;
}
function batteryPctIcon(pct, color) {
const dc = new DrawContext();
const W = 120, H = 56;
dc.size = new Size(W, H);
dc.opaque = false;
dc.respectScreenScale = true;
const c = color || C.bright;
const hex = c && c.hex ? c.hex : null;
const rr = (path, x, y, w, h, r, rev) => {
const k = 0.5523 * r;
if (!rev) {
path.move(new Point(x + r, y));
path.addLine(new Point(x + w - r, y));
path.addCurve(new Point(x + w, y + r), new Point(x + w - r + k, y), new Point(x + w, y + r - k));
path.addLine(new Point(x + w, y + h - r));
path.addCurve(new Point(x + w - r, y + h), new Point(x + w, y + h - r + k), new Point(x + w - r + k, y + h));
path.addLine(new Point(x + r, y + h));
path.addCurve(new Point(x, y + h - r), new Point(x + r - k, y + h), new Point(x, y + h - r + k));
path.addLine(new Point(x, y + r));
path.addCurve(new Point(x + r, y), new Point(x, y + r - k), new Point(x + r - k, y));
} else {
path.move(new Point(x + r, y));
path.addCurve(new Point(x, y + r), new Point(x + r - k, y), new Point(x, y + r - k));
path.addLine(new Point(x, y + h - r));
path.addCurve(new Point(x + r, y + h), new Point(x, y + h - r + k), new Point(x + r - k, y + h));
path.addLine(new Point(x + w - r, y + h));
path.addCurve(new Point(x + w, y + h - r), new Point(x + w - r + k, y + h), new Point(x + w, y + h - r + k));
path.addLine(new Point(x + w, y + r));
path.addCurve(new Point(x + w - r, y), new Point(x + w, y + r - k), new Point(x + w - r + k, y));
path.addLine(new Point(x + r, y));
}
path.closeSubpath();
};
const bx = 2, by = 3, bw = 104, bh = 50, br = 13, t = 5;
dc.setFillColor(c);
const ring = new Path();
rr(ring, bx, by, bw, bh, br, false);
rr(ring, bx + t, by + t, bw - 2 * t, bh - 2 * t, br - t, true);
dc.addPath(ring);
dc.fillPath();
const nub = new Path();
rr(nub, bx + bw + 3, 19, 9, 18, 4, false);
dc.addPath(nub);
dc.fillPath();
const p = Math.max(0, Math.min(100, pct));
const ix = bx + t + 3, iy = by + t + 3, iw = bw - 2 * t - 6, ih = bh - 2 * t - 6;
const fw = iw * p / 100;
if (fw >= 1) {
dc.setFillColor(hex ? new Color(hex, 0.42) : c);
const bar = new Path();
rr(bar, ix, iy, fw, ih, Math.min(6, fw / 2), false);
dc.addPath(bar);
dc.fillPath();
}
const txt = String(Math.round(p));
const fs = txt.length >= 3 ? 31 : 36;
dc.setFont(Font.boldSystemFont(fs));
dc.setTextColor(Color.white());
dc.setTextAlignedCenter();
dc.drawTextInRect(txt, new Rect(bx, by + bh / 2 - fs * 0.62, bw, fs * 1.3));
return dc.getImage();
}
function addBankSocText(row, value, size, color) {
const txt = bankSocText(value);
row.addSpacer();
if (!txt) return;
if (typeof DrawContext === "function") {
try {
const img = row.addImage(batteryPctIcon(num(value), color));
img.imageSize = new Size(34, 16);
img.imageOpacity = 1;
return;
} catch (e) {}
}
const t = row.addText(txt);
t.font = Font.boldSystemFont(size || 15);
t.textColor = color || C.bright;
t.lineLimit = 1;
t.minimumScaleFactor = 0.7;
}
function pickaxeIcon(size, color) {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const c = color || new Color("#FFD60A");
dc.setFillColor(c);
dc.setStrokeColor(c);
const P = (x, y) => new Point(x * S, y * S);
const handle = new Path();
handle.move(P(0.09, 0.87));
handle.addLine(P(0.15, 0.93));
handle.addLine(P(0.73, 0.35));
handle.addLine(P(0.67, 0.29));
handle.closeSubpath();
dc.addPath(handle);
dc.fillPath();
const headPts = [[0.339,0.115],[0.386,0.108],[0.427,0.108],[0.464,0.111],[0.5,0.116],[0.534,0.123],[0.566,0.131],[0.596,0.141],[0.625,0.152],[0.653,0.165],[0.68,0.179],[0.704,0.194],[0.728,0.211],[0.75,0.229],[0.771,0.249],[0.791,0.27],[0.809,0.292],[0.826,0.316],[0.841,0.34],[0.855,0.367],[0.868,0.395],[0.879,0.424],[0.889,0.454],[0.897,0.486],[0.904,0.52],[0.909,0.556],[0.912,0.593],[0.912,0.634],[0.905,0.681],[0.889,0.656],[0.875,0.63],[0.862,0.603],[0.848,0.576],[0.834,0.55],[0.819,0.524],[0.804,0.499],[0.788,0.474],[0.772,0.45],[0.755,0.427],[0.737,0.404],[0.718,0.383],[0.699,0.361],[0.679,0.341],[0.659,0.321],[0.637,0.302],[0.616,0.283],[0.593,0.265],[0.57,0.248],[0.546,0.232],[0.521,0.216],[0.496,0.201],[0.47,0.186],[0.444,0.172],[0.417,0.158],[0.39,0.145],[0.364,0.131]];
const head = new Path();
head.move(P(headPts[0][0], headPts[0][1]));
for (let i = 1; i < headPts.length; i++) head.addLine(P(headPts[i][0], headPts[i][1]));
head.closeSubpath();
dc.addPath(head);
dc.fillPath();
return dc.getImage();
}
const SINGLE_LEAF = "singleleaf";
function singleLeafIcon() {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const c = new Color("#52D681");
dc.setFillColor(c);
const P = (x, y) => new Point(x / 64 * S, y / 64 * S);
const leaf = new Path();
leaf.move(P(14, 52));
leaf.addCurve(P(46, 10), P(10, 34), P(18, 16));
leaf.addCurve(P(22, 54), P(50, 28), P(42, 48));
leaf.addCurve(P(14, 52), P(18, 55), P(15, 54));
leaf.closeSubpath();
dc.addPath(leaf);
dc.fillPath();
const stem = new Path();
stem.move(P(11, 59));
stem.addLine(P(15, 55));
stem.addLine(P(19, 49));
stem.addLine(P(16, 47));
stem.addLine(P(12, 53));
stem.closeSubpath();
dc.addPath(stem);
dc.fillPath();
dc.setFillColor(new Color("#0D1117"));
const vein = new Path();
const pts = [];
for (let k = 0; k <= 16; k++) {
const t = k / 16;
const x = 17 + (45 - 17) * t;
const y = 53 + (13 - 53) * t;
pts.push([x, y]);
}
vein.move(P(pts[0][0] - 1.1, pts[0][1]));
for (let i = 1; i < pts.length; i++) vein.addLine(P(pts[i][0] - 1.1, pts[i][1]));
for (let i = pts.length - 1; i >= 0; i--) vein.addLine(P(pts[i][0] + 1.1, pts[i][1]));
vein.closeSubpath();
dc.addPath(vein);
dc.fillPath();
return dc.getImage();
}
function addSingleLeafIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(singleLeafIcon());
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\uD83C\uDF31");
t.font = Font.systemFont(size);
t.lineLimit = 1;
return t;
}
const HEAT_WAVES = "heatwaves";
function heatWavesIcon() {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
dc.setFillColor(new Color("#FF9F43"));
for (const x of [0.24, 0.50, 0.76]) {
const steps = 28;
const left = [];
const right = [];
const amp = 0.07;
const half = 0.055;
const y0 = 0.12;
const y1 = 0.88;
for (let k = 0; k <= steps; k++) {
const t = k / steps;
const y = y0 + (y1 - y0) * t;
const xx = x + amp * Math.sin(2 * Math.PI * t);
const dx = amp * 2 * Math.PI * Math.cos(2 * Math.PI * t);
const dy = y1 - y0;
const len = Math.hypot(dx, dy) || 1;
const nx = dy / len;
const ny = -dx / len;
left.push([xx + nx * half, y + ny * half]);
right.push([xx - nx * half, y - ny * half]);
}
const p = new Path();
p.move(new Point(left[0][0] * S, left[0][1] * S));
for (let i = 1; i < left.length; i++) p.addLine(new Point(left[i][0] * S, left[i][1] * S));
for (let i = right.length - 1; i >= 0; i--) p.addLine(new Point(right[i][0] * S, right[i][1] * S));
p.closeSubpath();
dc.addPath(p);
dc.fillPath();
}
return dc.getImage();
}
function addHeatWavesIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(heatWavesIcon());
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\u224B");
t.font = Font.boldSystemFont(size);
t.textColor = new Color("#FF9F43");
t.lineLimit = 1;
return t;
}
function cameraIcon(color, lensColor) {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const c = color || new Color("#7FE3D4");
const lens = lensColor || new Color("#143A3A");
const P = (x, y) => new Point(x * S, y * S);
dc.setFillColor(c);
const hump = new Path();
hump.move(P(0.33, 0.31));
hump.addLine(P(0.38, 0.19));
hump.addLine(P(0.62, 0.19));
hump.addLine(P(0.67, 0.31));
hump.closeSubpath();
dc.addPath(hump);
dc.fillPath();
const x0 = 0.06, x1 = 0.94, y0 = 0.28, y1 = 0.86, r = 0.09;
const body = new Path();
const arc = (cx, cy, a0, a1) => {
for (let k = 0; k <= 6; k++) {
const a = a0 + (a1 - a0) * k / 6;
const pt = P(cx + r * Math.cos(a), cy + r * Math.sin(a));
if (k === 0 && cx === x0 + r && cy === y0 + r) body.move(pt); else body.addLine(pt);
}
};
arc(x0 + r, y0 + r, Math.PI, 1.5 * Math.PI);
arc(x1 - r, y0 + r, 1.5 * Math.PI, 2 * Math.PI);
arc(x1 - r, y1 - r, 0, 0.5 * Math.PI);
arc(x0 + r, y1 - r, 0.5 * Math.PI, Math.PI);
body.closeSubpath();
dc.addPath(body);
dc.fillPath();
const circle = (cx, cy, rad) => {
const p = new Path();
for (let k = 0; k <= 32; k++) {
const a = 2 * Math.PI * k / 32;
const pt = P(cx + rad * Math.cos(a), cy + rad * Math.sin(a));
if (k === 0) p.move(pt); else p.addLine(pt);
}
p.closeSubpath();
return p;
};
dc.setFillColor(lens);
dc.addPath(circle(0.50, 0.575, 0.215));
dc.fillPath();
dc.setFillColor(c);
dc.addPath(circle(0.50, 0.575, 0.115));
dc.fillPath();
dc.setFillColor(lens);
dc.addPath(circle(0.82, 0.39, 0.04));
dc.fillPath();
return dc.getImage();
}
function powerTransferIcon(hex) {
const dc = new DrawContext();
const S = 64;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const P = (x, y) => new Point(x * S, y * S);
const poly = (pts) => {
const p = new Path();
pts.forEach((pt, i) => { if (i === 0) p.move(P(pt[0], pt[1])); else p.addLine(P(pt[0], pt[1])); });
p.closeSubpath();
return p;
};
dc.setFillColor(new Color(hex));
dc.addPath(poly([
[0.50, 0.04], [0.16, 0.56], [0.38, 0.56], [0.30, 0.96],
[0.66, 0.40], [0.44, 0.40], [0.56, 0.04],
]));
dc.fillPath();
dc.addPath(poly([
[0.62, 0.70], [0.80, 0.70], [0.80, 0.60], [0.98, 0.78],
[0.80, 0.96], [0.80, 0.86], [0.62, 0.86],
]));
dc.fillPath();
return dc.getImage();
}
function addPowerTransferIcon(row, size, hex) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(powerTransferIcon(hex));
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\u21c4");
t.font = Font.boldSystemFont(size);
t.textColor = new Color(hex);
t.lineLimit = 1;
return t;
}
const XFER_ICON_PALETTES = {
wc_ps: { glow: "#00E5FF", glowA: 0.32, bolt: "#35FFC0", arrow: "#62F4FF" },
ps_yurt: { glow: "#F472B6", glowA: 0.34, bolt: "#FF6EC7", arrow: "#FFB3E6" },
};
function powerTransferActiveIcon(dir, palette) {
const pal = XFER_ICON_PALETTES[palette] || XFER_ICON_PALETTES.wc_ps;
const dc = new DrawContext();
const S = 72;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const P = (x, y) => new Point(x * S, y * S);
const poly = (pts) => {
const p = new Path();
pts.forEach((pt, i) => { if (i === 0) p.move(P(pt[0], pt[1])); else p.addLine(P(pt[0], pt[1])); });
p.closeSubpath();
return p;
};
const xf = (pts, sx, sy, dx, dy) => pts.map(p => [p[0] * sx + dx, p[1] * sy + dy]);
const BOLT = [[0.50, 0.02], [0.10, 0.56], [0.36, 0.56], [0.27, 0.98], [0.70, 0.40], [0.44, 0.40], [0.58, 0.02]];
const arrow = (x0, x1, cy, shaft, head) => {
const hx = x1 - head;
return [[x0, cy - shaft / 2], [hx, cy - shaft / 2], [hx, cy - shaft * 1.3], [x1, cy],
[hx, cy + shaft * 1.3], [hx, cy + shaft / 2], [x0, cy + shaft / 2]];
};
const out = dir !== "in";
const bolt = out ? xf(BOLT, 0.98, 0.96, -0.07, 0.02) : xf(BOLT, 0.98, 0.96, 0.27, 0.02);
const arr = out ? arrow(0.66, 1.0, 0.52, 0.18, 0.19) : arrow(0.0, 0.34, 0.52, 0.18, 0.19);
dc.setFillColor(new Color(pal.glow, pal.glowA));
dc.addPath(poly(xf(bolt, 1.12, 1.06, out ? -0.03 : -0.07, -0.03)));
dc.fillPath();
dc.setFillColor(new Color(pal.bolt));
dc.addPath(poly(bolt));
dc.fillPath();
dc.setFillColor(new Color(pal.arrow));
dc.addPath(poly(arr));
dc.fillPath();
return dc.getImage();
}
function addPowerTransferActiveIcon(row, size, dir, palette) {
const pal = XFER_ICON_PALETTES[palette] || XFER_ICON_PALETTES.wc_ps;
if (typeof DrawContext === "function") {
try {
const img = row.addImage(powerTransferActiveIcon(dir, palette));
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\u21c4");
t.font = Font.boldSystemFont(size);
t.textColor = new Color(pal.bolt);
t.lineLimit = 1;
return t;
}
function h2oHeaterOnIcon() {
const dc = new DrawContext();
const S = 72;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const P = (x, y) => new Point(x * S, y * S);
const glow = new Path();
for (let k = 0; k <= 32; k++) {
const a = 2 * Math.PI * k / 32;
const pt = P(0.40 + 0.39 * Math.cos(a), 0.62 + 0.37 * Math.sin(a));
if (k === 0) glow.move(pt); else glow.addLine(pt);
}
glow.closeSubpath();
dc.setFillColor(new Color("#FF7A2F", 0.42));
dc.addPath(glow);
dc.fillPath();
const drop = new Path();
drop.move(P(0.38, 0.03));
drop.addCurve(P(0.66, 0.58), P(0.44, 0.22), P(0.66, 0.40));
drop.addCurve(P(0.38, 0.95), P(0.66, 0.80), P(0.54, 0.95));
drop.addCurve(P(0.10, 0.58), P(0.22, 0.95), P(0.10, 0.80));
drop.addCurve(P(0.38, 0.03), P(0.10, 0.40), P(0.32, 0.22));
drop.closeSubpath();
dc.setFillColor(new Color("#3CC8FF"));
dc.addPath(drop);
dc.fillPath();
const hl = new Path();
hl.move(P(0.24, 0.50));
hl.addCurve(P(0.22, 0.70), P(0.20, 0.56), P(0.19, 0.64));
dc.setStrokeColor(new Color("#D8F6FF"));
dc.setLineWidth(4.5);
dc.addPath(hl);
dc.strokePath();
dc.setStrokeColor(new Color("#FFA24A"));
dc.setLineWidth(5.5);
for (const x of [0.77, 0.93]) {
const wv = new Path();
wv.move(P(x, 0.62));
wv.addCurve(P(x, 0.20), P(x - 0.07, 0.49), P(x + 0.07, 0.35));
dc.addPath(wv);
dc.strokePath();
}
return dc.getImage();
}
function addH2oHeaterOnIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(h2oHeaterOnIcon());
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("\uD83D\uDCA7");
t.font = Font.systemFont(size);
t.lineLimit = 1;
return t;
}
function addCameraIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(cameraIcon());
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("📷");
t.font = Font.systemFont(size);
t.lineLimit = 1;
return t;
}
function solarHarvestSunIcon(kwh) {
const dc = new DrawContext();
const S = 96;
dc.size = new Size(S, S);
dc.opaque = false;
dc.respectScreenScale = true;
const cx = S / 2, cy = S / 2;
const circle = (x, y, r) => {
const k = 0.5523 * r;
const p = new Path();
p.move(new Point(x + r, y));
p.addCurve(new Point(x, y + r), new Point(x + r, y + k), new Point(x + k, y + r));
p.addCurve(new Point(x - r, y), new Point(x - k, y + r), new Point(x - r, y + k));
p.addCurve(new Point(x, y - r), new Point(x - r, y - k), new Point(x - k, y - r));
p.addCurve(new Point(x + r, y), new Point(x + k, y - r), new Point(x + r, y - k));
p.closeSubpath();
return p;
};
const rays = new Path();
const n = 8, rIn = 30, rOut = 47, halfW = 4.6;
for (let i = 0; i < n; i++) {
const a = (Math.PI * 2 * i) / n;
const ux = Math.cos(a), uy = Math.sin(a);
const px = -uy, py = ux;
const tipR = rOut - 3;
rays.move(new Point(cx + ux * rIn + px * halfW, cy + uy * rIn + py * halfW));
rays.addLine(new Point(cx + ux * tipR + px * halfW * 0.8, cy + uy * tipR + py * halfW * 0.8));
rays.addLine(new Point(cx + ux * rOut, cy + uy * rOut));
rays.addLine(new Point(cx + ux * tipR - px * halfW * 0.8, cy + uy * tipR - py * halfW * 0.8));
rays.addLine(new Point(cx + ux * rIn - px * halfW, cy + uy * rIn - py * halfW));
rays.closeSubpath();
}
dc.setFillColor(new Color("#FFB020"));
dc.addPath(rays);
dc.fillPath();
const disc = circle(cx, cy, 34);
dc.setFillColor(new Color("#FFD23F"));
dc.addPath(disc);
dc.fillPath();
dc.setStrokeColor(new Color("#F0A000"));
dc.setLineWidth(3);
dc.addPath(circle(cx, cy, 33));
dc.strokePath();
const txt = String(Math.round(kwh));
const fs = txt.length >= 3 ? 34 : 44;
dc.setFont(Font.boldSystemFont(fs));
dc.setTextColor(new Color("#2B1A00"));
dc.setTextAlignedCenter();
dc.drawTextInRect(txt, new Rect(cx - 34, cy - fs * 0.62, 68, fs * 1.3));
return dc.getImage();
}
function propaneGeneratorIcon() {
const dc = new DrawContext();
const K = 3;
dc.size = new Size(40 * K, 30 * K);
dc.opaque = false;
dc.respectScreenScale = true;
const P = (x, y) => new Point(x * K, y * K);
const poly = (pts, close = true) => {
const p = new Path();
pts.forEach((q, i) => { if (i === 0) p.move(P(q[0], q[1])); else p.addLine(P(q[0], q[1])); });
if (close) p.closeSubpath();
return p;
};
const fill = (path, hex) => { dc.setFillColor(new Color(hex)); dc.addPath(path); dc.fillPath(); };
const stroke = (path, hex, width = 1.8) => {
dc.setStrokeColor(new Color(hex)); dc.setLineWidth(width * K); dc.addPath(path); dc.strokePath();
};
const rect = (x, y, w, h) => poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]]);
const circle = (x, y, r) => {
const pts = [];
for (let i = 0; i < 28; i++) {
const a = i * 2 * Math.PI / 28;
pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
}
return poly(pts);
};
fill(rect(10, 1.2, 6, 3), "#FFE2A8");
fill(poly([[5,4],[32,4],[36,7.5],[36,11],[33,13.5],[5,13.5],[3,11],[3,6.5]]), "#FF9F2E");
stroke(poly([[8,8.5],[30,8.5]], false), "#FFD28A", 1.2);
fill(rect(7, 14.5, 10, 8), "#E6EDF3");
for (const y of [16.5, 19, 21.5]) stroke(poly([[8,y],[16,y]], false), "#161B22", 0.9);
fill(circle(21.5, 18.5, 5), "#FF9F2E");
fill(circle(21.5, 18.5, 2), "#161B22");
fill(rect(28, 14.5, 8, 8.5), "#58A6FF");
fill(rect(30, 16.8, 1.2, 2.5), "#0D1117");
fill(rect(32.8, 16.8, 1.2, 2.5), "#0D1117");
stroke(poly([[2,26],[2,5],[5,2.8],[35,2.8],[38,6],[38,26]], false), "#FFC46B", 1.9);
stroke(poly([[2,24.5],[38,24.5]], false), "#FFC46B", 1.9);
fill(circle(9, 25, 4.2), "#0D1117");
stroke(circle(9, 25, 3.2), "#E6EDF3", 1.5);
fill(circle(9, 25, 1.1), "#E6EDF3");
fill(rect(33, 25, 6, 3), "#E6EDF3");
return dc.getImage();
}
function propaneCompactNumber(v, decimals, thousands = 1000) {
if (v >= 1000000) return (v / 1000000).toFixed(1) + "M";
if (v >= thousands) return (v / 1000).toFixed(v >= 10000 ? 0 : 1) + "k";
return v.toFixed(decimals);
}
function propaneOdometerIcon(label, fontSize) {
const chars = label.split("");
const K = 3;
const cellW = (ch) => (ch === "." || ch === ",") ? 3.5 : 7.2;
const height = 14;
const width = 3 + chars.reduce((a, ch) => a + cellW(ch), 0);
const dc = new DrawContext();
dc.size = new Size(width * K, height * K);
dc.opaque = false;
dc.respectScreenScale = true;
const box = (x, y, w, h, hex) => {
const p = new Path();
p.move(new Point(x*K,y*K)); p.addLine(new Point((x+w)*K,y*K));
p.addLine(new Point((x+w)*K,(y+h)*K)); p.addLine(new Point(x*K,(y+h)*K));
p.closeSubpath();
dc.setFillColor(new Color(hex)); dc.addPath(p); dc.fillPath();
};
box(0, 0, width, height, "#484F58");
box(0.7, 0.7, width-1.4, height-1.4, "#0D1117");
dc.setFont(Font.boldSystemFont(fontSize * K));
dc.setTextAlignedCenter();
dc.setTextColor(new Color("#E6EDF3"));
let x = 1.5;
chars.forEach((ch, i) => {
const w = cellW(ch);
if (i > 0 && ch !== "." && chars[i-1] !== ".") box(x, 1, 0.4, height-2, "#30363D");
dc.drawTextInRect(ch, new Rect((x-1)*K, 2*K, (w+2)*K, 11*K));
x += w;
});
return { image: dc.getImage(), width: width, height: height };
}
function addPropaneEquivalentStrip(w, data) {
const hasCombinedToday = data.propane_combined_today_usd !== undefined;
const todayKwh = hasCombinedToday
? (num(data.power_transfer_today_kwh) || 0) + (num(data.h2o_heater_today_kwh) || 0)
: num(data.power_transfer_today_kwh);
const todayUsd = num(hasCombinedToday ? data.propane_combined_today_usd : data.propane_equiv_today_usd);
const hasCombinedLife = data.propane_combined_lifetime_usd !== undefined;
const lifeKwh = hasCombinedLife
? (num(data.power_transfer_lifetime_kwh) || 0) + (num(data.h2o_heater_lifetime_kwh) || 0)
: num(data.power_transfer_lifetime_kwh);
const lifeUsd = num(hasCombinedLife ? data.propane_combined_lifetime_usd : data.propane_equiv_lifetime_usd);
const lifeH = num(data.power_transfer_lifetime_generator_h);
const day = ptYmd(new Date());
const currentDay = !data.power_transfer_today_date || data.power_transfer_today_date === day;
const showToday = currentDay && todayKwh != null && todayKwh > 0 && todayUsd != null;
const showLife = lifeKwh != null && lifeKwh > 0 && lifeUsd != null && lifeH != null;
const g = data.generator && typeof data.generator === "object" ? data.generator : {};
const gt = g.today && typeof g.today === "object" ? g.today : null;
if (!gt && !showToday && !showLife) return;
const card = w.addStack();
card.layoutVertically();
card.setPadding(1, 5, 1, 5);
card.backgroundColor = new Color(C.card);
card.cornerRadius = 6;
card.url = farmViewUrl(FARM_VIEW_SUMMARY);
const row = () => {
const r = card.addStack();
r.layoutHorizontally();
r.centerAlignContent();
return r;
};
const text = (parent, value, size, color, bold = false) => {
const t = parent.addText(value);
t.font = bold ? Font.boldSystemFont(size) : Font.mediumSystemFont(size);
t.textColor = color;
t.lineLimit = 1;
t.minimumScaleFactor = 0.5;
return t;
};
const money = v => "$" + (v < 1000 ? v.toFixed(2) : propaneCompactNumber(v, 1));
const sep = " \u00B7 ";
if (gt) {
const actual = row();
try {
const icon = actual.addImage(propaneGeneratorIcon());
icon.imageSize = new Size(20, 15);
} catch (e) {}
actual.addSpacer(3);
const h = num(gt.run_h), cost = num(gt.cost_usd), gal = num(gt.gal);
if (gt.date !== day) {
if (gt.date && gt.date < day && !g.running) text(actual, "Generator today: off" + sep + "$0", 10, C.bright, true);
else text(actual, "Generator today: waiting for update", 9.5, C.muted);
} else if (h != null && cost != null) {
if (h <= 0 && cost <= 0 && !g.running) text(actual, "Generator today: off" + sep + "$0", 10, C.bright, true);
else {
text(actual, "Generator today " + h.toFixed(1) + " h" + sep + money(cost), 10.5, C.bright, true);
if (gal != null && typeof config !== "undefined" && config.widgetFamily !== "small") {
actual.addSpacer();
text(actual, gal.toFixed(2) + " gal", 9.5, C.muted);
}
}
} else text(actual, "Generator today: waiting for update", 9.5, C.muted);
}
if (showToday || showLife || !gt) {
const savings = (hasCombinedToday ? data.h2o_heater_today_kwh : 0);
const water = num(savings) > 0 || (num(data.h2o_heater_lifetime_kwh) || 0) > 0;
const suffix = water && showToday && (num(savings) || 0) > 0 ? " + solar" : "";
const label = showToday ? "Transfer savings" + suffix + " " + money(todayUsd) + " today" : "Transfer savings";
const small = typeof config !== "undefined" && config.widgetFamily === "small";
const strip = row();
text(strip, label, 9.5, C.amber, true);
if (showLife) {
const life = small ? row() : strip;
if (!small) life.addSpacer();
const lifetimeLabel = "lifetime saved ";
const m = "$" + (lifeUsd < 10000 ? lifeUsd.toFixed(2) : propaneCompactNumber(lifeUsd, 0, 10000));
text(life, (small ? "" : sep) + lifetimeLabel, 9, C.muted);
try {
const odo = propaneOdometerIcon(m, 9.5);
const im = life.addImage(odo.image);
im.imageSize = new Size(odo.width, odo.height);
im.imageOpacity = 1;
} catch (e) {
text(life, m, 10, C.bright, true);
}
text(life, sep + propaneCompactNumber(lifeH, lifeH < 100 ? 1 : 0) + "h avoided", 9, C.text);
}
}
w.addSpacer(3);
}
const SUN_KWH_PT = 17;
const XFER_ACTIVE_PT = 11;
const H2O_ON_PT = 13;
function addPickaxeIcon(row, size) {
if (typeof DrawContext === "function") {
try {
const img = row.addImage(pickaxeIcon(size));
img.imageSize = new Size(size, size);
img.imageOpacity = 1;
return img;
} catch (e) {}
}
const t = row.addText("⛏️");
t.font = Font.mediumSystemFont(12.5);
t.textColor = new Color("#FFD60A");
return t;
}
function line(card, text, font, color, align = "left") {
const row = card.addStack();
row.layoutHorizontally();
row.centerAlignContent();
if (align === "center") row.addSpacer();
const t = row.addText(String(text));
t.font = font;
t.textColor = color;
t.lineLimit = 1;
t.minimumScaleFactor = 0.5;
if (align === "center" || align === "left") row.addSpacer();
return t;
}
function label(card, text, align = "left") {
return line(card, text, Font.semiboldSystemFont(10), C.muted, align);
}
function feedAgeMinutes(data) {
if (!data || !data.updated_iso) return null;
const t = new Date(data.updated_iso).getTime();
if (!isFinite(t)) return null;
return Math.max(0, (Date.now() - t) / 60000);
}
function alertRank(level) {
if (level === "crit") return 3;
if (level === "warn") return 2;
if (level === "info") return 1;
return 0;
}
const ALERT_KC_URL = "farm_alert_webhook_url";
const ALERT_KC_KEY = "farm_alert_webhook_key";
const ALERT_PL_FLOOR_W = 160;      // __FARM_P_OWNER__'s lowest normal per-card limit (Cloudy profile)
const ALERT_PL_MAX_W = 250;        // sunny baseline
const ALERT_MAX_FEED_AGE_MIN = 45; // same threshold as the widget's stale warning
function alertThisScriptName() {
try {
const n = Script.name();
if (n && String(n).trim()) return String(n);
} catch (e) {}
return "Farm Status";
}
function alertLaunchParams() {
try {
if (typeof args !== "undefined" && args && args.queryParameters) return args.queryParameters;
} catch (e) {}
return {};
}
function alertKcGet(k) {
try { return Keychain.contains(k) ? Keychain.get(k) : null; } catch (e) { return null; }
}
function alertWebhookConfigured() {
const u = alertKcGet(ALERT_KC_URL), k = alertKcGet(ALERT_KC_KEY);
return !!(u && k && /^https:\/\//.test(u));
}
function alertLiveSunriseTrim(data, nowMs) {
const pvNowKw = num(data.wildcat_pv_kw) ?? 0;
if (!(data.weather_is_day === false && pvNowKw <= 0.05)) return { active: false, reason: "it is daytime now" };
const srInfo = nextSunriseInfo(new Date(nowMs));
if (!srInfo) return { active: false, reason: "no sunrise time" };
const st = sunriseStatus(data, srInfo);
if (!st || !st.isRed || !st.fullNote) return { active: false, reason: "the banks now make it to sunrise" };
let wc = (st.fullNote.match(/Trim Wildcat to (\d+)W\/card/) || [])[1];
let pr = (st.fullNote.match(/Trim Print Room to (\d+)W\/card/) || [])[1];
if (!wc && !pr) return { active: false, reason: "nothing to trim" };
const rigs = data.rigs || {};
let wcCur = null, prCur = null;
const w1 = rigs.wildcat1 || {}, w2 = rigs.wildcat2 || {};
const prRig = rigs.printroom || {};
if (wc && w1.online === false && w2.online === false) wc = null;
if (pr && prRig.online === false) pr = null;
if (!wc && !pr) return { active: false, reason: "the rigs named in the trim are stopped" };
if (wc) {
const pls = [];
if (w1.online === true) pls.push(parseAvgPl(w1.pl_text, 220));
if (w2.online === true) pls.push(parseAvgPl(w2.pl_text, 220));
if (pls.length) wcCur = Math.round(pls.reduce((a, b) => a + b, 0) / pls.length);
}
if (pr) prCur = Math.round(parseAvgPl(prRig.pl_text, 250));
const noteParts = [];
if (wc) noteParts.push("Trim Wildcat to " + wc + "W/card");
if (pr) noteParts.push("Trim Print Room to " + pr + "W/card");
return {
active: true, srHours: srInfo.hours, note: noteParts.join(" · ") + " to make sunrise",
wc: wc ? Number(wc) : null, pr: pr ? Number(pr) : null, wcCur, prCur,
};
}
function alertAppliedW(target, cur) {
if (target == null) return null;
if (target >= ALERT_PL_FLOOR_W) return target;
if (cur != null && cur <= ALERT_PL_FLOOR_W) return cur;
return ALERT_PL_FLOOR_W;
}
function alertEvaluateTap(params, data, nowMs) {
if (!params || params.v !== "1" || params.kind !== "sunrise_trim") {
return { ok: false, reason: "This tap did not carry a recognized suggestion." };
}
if (!data || typeof data !== "object") return { ok: false, reason: "The farm feed could not be loaded, so nothing was sent." };
const age = feedAgeMinutes(data);
if (age == null || age > ALERT_MAX_FEED_AGE_MIN) {
return { ok: false, reason: "The farm feed is stale" + (age != null ? " (" + Math.round(age) + " min old)" : "") + ", so nothing was sent." };
}
if (!alertLevelAllowsSunriseTrim(data)) {
return { ok: false, reason: "The alert bar now shows a different alert (" + String(data.alert_text || data.alert_level) + "), so the trim suggestion is no longer current. Nothing was sent." };
}
const live = alertLiveSunriseTrim(data, nowMs);
if (!live.active) {
return { ok: false, reason: "The sunrise trim suggestion is no longer current (" + live.reason + "). Nothing was sent." };
}
const shownWc = num(params.wc), shownPr = num(params.pr);
const plan = {
wc: live.wc, pr: live.pr, wcCur: live.wcCur, prCur: live.prCur,
wcApply: alertAppliedW(live.wc, live.wcCur), prApply: alertAppliedW(live.pr, live.prCur),
note: live.note, srHours: live.srHours,
shownWc, shownPr,
changed: (live.wc ?? null) !== (shownWc ?? null) || (live.pr ?? null) !== (shownPr ?? null),
};
return { ok: true, plan };
}
function alertConfirmText(plan) {
const lines = [];
const row = (name, cur, target, apply) => {
let s = name + ": " + (cur != null ? cur + "W" : "?") + " → " + apply + "W per card";
if (target != null && apply !== target) {
s += " (suggested " + target + "W is below the " + ALERT_PL_FLOOR_W + "W floor" +
(apply === cur ? "; already at " + cur + "W, no change" : "") + ")";
}
return s;
};
if (plan.wc != null) lines.push(row("Wildcat (W1 + W2)", plan.wcCur, plan.wc, plan.wcApply));
if (plan.pr != null) lines.push(row("Print Room", plan.prCur, plan.pr, plan.prApply));
if (plan.changed) {
const shown = [plan.shownWc != null ? "Wildcat " + plan.shownWc + "W" : null, plan.shownPr != null ? "Print Room " + plan.shownPr + "W" : null].filter(Boolean).join(", ");
lines.push("");
lines.push("Updated from the live feed" + (shown ? " (the widget showed " + shown + ")" : "") + ".");
}
lines.push("");
lines.push("Send this to Oakley to apply?");
return lines.join("\n");
}
function alertBuildPayload(plan, data, nowMs, nonce) {
return {
source: "farm-widget-alert-bar",
v: 1,
kind: "sunrise_trim",
wildcat_target_w: plan.wc,
printroom_target_w: plan.pr,
wildcat_apply_w: plan.wcApply,
printroom_apply_w: plan.prApply,
wildcat_current_w: plan.wcCur,
printroom_current_w: plan.prCur,
suggestion: plan.note,
hours_to_sunrise: plan.srHours != null ? Number(plan.srHours.toFixed(2)) : null,
feed_updated_iso: data.updated_iso || null,
tapped_iso: new Date(nowMs).toISOString(),
nonce: nonce,
};
}
async function alertSay(title, msg) {
const a = new Alert();
a.title = title;
a.message = msg || "";
a.addAction("OK");
await a.presentAlert();
}
async function alertPostWebhook(payload) {
const post = new Request(alertKcGet(ALERT_KC_URL));
post.method = "POST";
post.timeoutInterval = 20;
post.headers = { "Authorization": "Bearer " + alertKcGet(ALERT_KC_KEY), "Content-Type": "application/json" };
post.body = JSON.stringify(payload);
await post.loadString();
return post.response ? post.response.statusCode : 0;
}
async function alertWebhookSetup(manage) {
const have = alertWebhookConfigured();
let pick = 0;
if (manage && have) {
const m = new Alert();
m.title = "Alert bar webhook";
m.message = "A webhook is saved on this phone.";
m.addAction("Replace webhook");
m.addDestructiveAction("Remove webhook");
m.addAction("Send test ping");
m.addCancelAction("Cancel");
pick = await m.presentAlert();
if (pick === -1) return;
}
if (pick === 0) {
const a = new Alert();
a.title = "Alert bar webhook";
a.message = "Paste the routine's \"POST to\" URL and its key (Routine page → Webhook). They are stored only in this phone's Keychain.";
a.addTextField("https://…", have ? (alertKcGet(ALERT_KC_URL) || "") : "");
a.addSecureTextField("key", "");
a.addAction("Save");
a.addCancelAction("Cancel");
if ((await a.presentAlert()) !== 0) return;
const url = String(a.textFieldValue(0) || "").trim();
const key = String(a.textFieldValue(1) || "").trim().replace(/^Authorization:\s*Bearer\s*/i, "");
if (!/^https:\/\/\S+$/.test(url) || key.length < 8) {
await alertSay("Not saved", "Need an https URL and the key.");
return;
}
Keychain.set(ALERT_KC_URL, url);
Keychain.set(ALERT_KC_KEY, key);
await alertSay("Saved", "Tapping the alert bar can now send confirmed suggestions to Oakley.");
} else if (pick === 1) {
if (Keychain.contains(ALERT_KC_URL)) Keychain.remove(ALERT_KC_URL);
if (Keychain.contains(ALERT_KC_KEY)) Keychain.remove(ALERT_KC_KEY);
await alertSay("Removed", "Webhook details deleted from this phone.");
} else if (pick === 2) {
let msg;
try {
const code = await alertPostWebhook({ source: "farm-widget-alert-bar", v: 1, kind: "test", tapped_iso: new Date().toISOString() });
msg = "HTTP " + code + (code >= 200 && code < 300 ? " — webhook reached." : " — not accepted.");
} catch (e) { msg = "Failed: " + (e && e.message ? e.message : e); }
await alertSay("Test ping", msg);
}
}
async function alertManualSetupPrompt() {
if (!alertWebhookConfigured()) {
const flag = fm.joinPath(fm.documentsDirectory(), "farm_alert_setup_later.txt");
try { if (fm.fileExists(flag)) return; } catch (e) {}
const a = new Alert();
a.title = "Set up alert-bar actions?";
a.message = "To let a tap on the alert bar send the sunrise trim suggestion to Oakley, save the webhook URL and key once.";
a.addAction("Set up now");
a.addCancelAction("Later");
if ((await a.presentAlert()) === 0) await alertWebhookSetup(false);
else { try { fm.writeString(flag, "later"); } catch (e) {} }
return;
}
let p = "";
try { p = String(args.widgetParameter || "").trim().toLowerCase(); } catch (e) {}
if (p === "setup") await alertWebhookSetup(true);
}
function powerSaveTapUrl(shownText) {
const q = ["v=1", "kind=power_save", "shown=" + encodeURIComponent(String(shownText || ""))];
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
function powerSaveConfirmText() {
return [
"Start power save?",
"",
"Stop these miners with HiveOS Stop miner:",
"• 170HX-01 WILDCAT",
"• 170HX-02 WILDCAT",
"• 170-HX PRINT ROOM",
"",
"170HX YURT keeps running.",
"The machines stay powered on. Only the miners stop.",
"",
"Send this to Oakley?"
].join("\n");
}
function powerSaveBuildPayload(params, data, nowMs, nonce) {
return {
source: "farm-widget-alert-bar",
v: 1,
kind: "power_save",
action: "stop_miners_except_yurt",
stop_rigs: ["170HX-01 WILDCAT", "170HX-02 WILDCAT", "170-HX PRINT ROOM"],
keep_running: ["170HX YURT"],
stop_method: "Stop miner",
power_off: false,
hold_until___FARM_P_OWNER_LC___clears: true,
shown_text: params && params.shown ? String(params.shown) : null,
feed_updated_iso: data && data.updated_iso ? data.updated_iso : null,
tapped_iso: new Date(nowMs).toISOString(),
nonce: nonce,
};
}
function reduceLimitText(limits) {
if (!limits || !limits.length) return "?";
const lo = Math.min.apply(null, limits), hi = Math.max.apply(null, limits);
return lo === hi ? lo + "W" : limits.join("/") + "W";
}
function weatherPlanTimePt(iso) {
const ms = iso ? Date.parse(iso) : NaN;
if (!Number.isFinite(ms)) return null;
try {
return new Date(ms).toLocaleString("en-US", {
timeZone: "America/Los_Angeles",
weekday: "short",
month: "short",
day: "numeric",
hour: "numeric",
minute: "2-digit",
}) + " PT";
} catch (e) {
return null;
}
}
function isWeather14d(data) {
return !!(data && String(data.power_save_goal || "") === "weather_14d");
}
function reducePowerMondayConfirm(data) {
const ceiling = num(data.power_save_reduce_ceiling_w) || 160;
const lines = [];
const weather = isWeather14d(data);
if (weather) {
lines.push("Apply the power settings planned for the next 14 days of weather.");
lines.push("No miner is stopped by this tap.");
} else {
lines.push("Lower power so the batteries can charge toward full by Monday sunset.");
lines.push("This does not stop any miner.");
}
lines.push("");
const rigs = Array.isArray(data.power_save_reduce_rigs) ? data.power_save_reduce_rigs : [];
for (const r of rigs) {
if (r.online === false) {
lines.push((r.name || r.key) + ": not mining, left as is");
continue;
}
lines.push((r.name || r.key) + ": " + reduceLimitText(r.current_limits_w) + " → " + reduceLimitText(r.target_limits_w) + " per card");
}
lines.push("");
if (weather) {
lines.push("Planned setting now: " + ceiling + "W, not below 160W.");
lines.push("170HX YURT stays in heat mode.");
const hold = weatherPlanTimePt(data.power_save_reduce_hold_until_iso);
if (hold) lines.push("These settings hold until " + hold + ".");
else lines.push("These settings hold until the next planned change.");
lines.push("Later adjustments will follow the forecast and shunt readings.");
const stopAt = weatherPlanTimePt(data.weather_plan_future_stop_iso);
if (stopAt) {
lines.push("");
lines.push("The plan expects a later stop around " + stopAt + ". Stopping still requires a separate tap.");
}
lines.push("");
lines.push("Send these settings to Oakley?");
} else {
lines.push("Smallest reduction planned now: ceiling " + ceiling + "W, not below 160W.");
lines.push("170HX YURT is not changed.");
lines.push("The lower limits hold until Monday sunset. Temperature tuning may lower a hot card but will not raise these cards above the new limits before then.");
lines.push("");
lines.push("When the farm is committed to power save, this same button will instead ask to stop both Wildcats and Print Room.");
lines.push("");
lines.push("Send this power reduction to Oakley?");
}
return lines.join("\n");
}
async function reducePowerMondayMain(params, data) {
const c = new Alert();
c.title = isWeather14d(data) ? "Apply 14-day weather settings?" : "Lower power to charge for Monday?";
c.message = reducePowerMondayConfirm(data);
c.addAction("Send to Oakley");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) {
if (isWeather14d(data)) returnToHomeScreen();
return;
}
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-alert-bar",
v: 1,
kind: "reduce_power_monday",
action: "lower_power_limits_for_monday_full",
ceiling_w: num(data.power_save_reduce_ceiling_w) || 160,
floor_w: 160,
core_offset: 220,
rigs: Array.isArray(data.power_save_reduce_rigs) ? data.power_save_reduce_rigs : [],
never_change_rig_ids: [__FARM_P_RIG_YURT__],
stop_miners: false,
hold_until_iso: data.power_save_reduce_hold_until_iso || data.power_save_goal_iso || null,
goal: data.power_save_goal,
shown_text: params && params.shown ? String(params.shown) : null,
feed_updated_iso: data.updated_iso || null,
tapped_iso: new Date().toISOString(),
confirmed_by___FARM_P_OWNER_LC__: true,
nonce: nonce,
};
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
if (isWeather14d(data)) {
const hold = weatherPlanTimePt(data.power_save_reduce_hold_until_iso);
const stopAt = weatherPlanTimePt(data.weather_plan_future_stop_iso);
let sent = "Oakley will apply the power settings planned for the next 14 days of weather.";
if (hold) sent += " These settings hold until " + hold + ".";
sent += " Later adjustments will follow the forecast and shunt readings.";
if (stopAt) sent += " The plan expects a later stop around " + stopAt + ". Stopping still requires a separate tap.";
sent += " No miner is stopped by this tap, and 170HX YURT stays in heat mode.";
await alertSay("Sent to Oakley", sent);
returnToHomeScreen();
} else {
await alertSay("Sent to Oakley", "Oakley will lower power limits on the Wildcat and Print Room rigs so the batteries can charge. No miner will be stopped, and 170HX YURT stays unchanged.");
}
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
const FORECAST_STOP_CHOICES = [
{ key: "wildcat1", short: "W1", name: "170HX-01 WILDCAT", id: __FARM_P_RIG_W1__, method: "Stop miner" },
{ key: "wildcat2", short: "W2", name: "170HX-02 WILDCAT", id: __FARM_P_RIG_W2__, method: "Stop miner" },
{ key: "printroom", short: "PR", name: "170-HX PRINT ROOM", id: __FARM_P_RIG_PRINT__, method: "Stop miner" },
];
const FORECAST_ALLOW_SHUTDOWN_RIG_IDS = [__FARM_P_RIG_W1__];
function forecastStopMethod(rig) {
if (rig && rig.method === "Shutdown" && Number(rig.id) === __FARM_P_RIG_W1__) return "Shutdown";
return "Stop miner";
}
function forecastStopVerb(rig) {
return forecastStopMethod(rig) === "Shutdown" ? "Shut down" : "Stop miner on";
}
function forecastStopPhrase(rigs) {
return rigs.map(r => forecastStopVerb(r) + " " + r.name).join(" and ");
}
function forecastStopShortLabel(rigs) {
return rigs.map(r => (forecastStopMethod(r) === "Shutdown" ? "Shut " : "Stop ") + r.short).join(" + ");
}
function forecastRigMining(data, key) {
const r = ((data && data.rigs) || {})[key];
if (!r || typeof r !== "object") return false;
return r.online !== false && r.power_off !== true;
}
function forecastSettingsMatch(data) {
if (data && typeof data.power_save_settings_match === "boolean") return data.power_save_settings_match;
const rigs = Array.isArray(data && data.power_save_reduce_rigs) ? data.power_save_reduce_rigs : [];
if (!rigs.length) return false;
for (const r of rigs) {
if (r.online === false) continue;
const a = Array.isArray(r.current_limits_w) ? r.current_limits_w : [];
const b = Array.isArray(r.target_limits_w) ? r.target_limits_w : [];
if (a.length !== b.length) return false;
for (let i = 0; i < a.length; i++) if (Number(a[i]) !== Number(b[i])) return false;
}
return true;
}
function forecastStopRigs(data) {
const listed = Array.isArray(data && data.weather_plan_stop_rigs) ? data.weather_plan_stop_rigs : null;
const out = [];
if (listed) {
for (const r of listed) {
const known = FORECAST_STOP_CHOICES.find(c => c.key === r.key);
if (known && forecastRigMining(data, known.key)) out.push(known);
}
return out;
}
return out;
}
function forecastStopDueNow(data) {
if (data && data.power_save_stop_now === true) return forecastStopRigs(data).length > 0;
if (data && data.power_save_stop_now === false) return false;
const iso = data && (data.weather_plan_stop_from_iso || data.weather_plan_future_stop_iso);
const ms = iso ? Date.parse(iso) : NaN;
return Number.isFinite(ms) && ms <= Date.now() && forecastStopRigs(data).length > 0;
}
function forecastButtonLabel(data) {
if (!isWeather14d(data)) return null;
if (String(data.power_save_phase || "") === "shutdown") return null;
if (typeof data.power_save_button_text === "string" && data.power_save_button_text) return data.power_save_button_text;
const match = forecastSettingsMatch(data);
const due = forecastStopDueNow(data);
if (due) {
const shorts = forecastStopRigs(data).map(r => r.short).join("+");
return (match ? "Stop " : "Save+Stop ") + shorts;
}
if (match) return "OK";
return String(data.weather_plan_action_text || data.weather_plan_text || data.power_save_text || "Hold 160W");
}
function forecastMenuStatus(data) {
const lines = [];
const match = forecastSettingsMatch(data);
const ceiling = num(data.power_save_reduce_ceiling_w) || 160;
lines.push(match
? "Current power settings already match the forecast (" + ceiling + "W planned now)."
: "The forecast calls for a power change now (" + ceiling + "W planned).");
const rigs = Array.isArray(data.power_save_reduce_rigs) ? data.power_save_reduce_rigs : [];
for (const r of rigs) {
if (r.online === false) {
lines.push((r.name || r.key) + ": not mining, left as is");
continue;
}
lines.push((r.name || r.key) + ": " + reduceLimitText(r.current_limits_w) + (forecastLimitsEqual(r) ? "" : " → " + reduceLimitText(r.target_limits_w)) + " per card");
}
const hold = weatherPlanTimePt(data.power_save_reduce_hold_until_iso);
if (hold) lines.push("Planned settings hold until " + hold + ".");
const stopRigs = forecastStopRigs(data);
const stopAt = weatherPlanTimePt(data.weather_plan_stop_from_iso || data.weather_plan_future_stop_iso);
const stopUntil = weatherPlanTimePt(data.weather_plan_stop_until_iso);
if (stopRigs.length && stopAt) {
const names = forecastStopPhrase(stopRigs);
const overnight = String(data.weather_plan_stop_option || "") === "both_wildcats_daytime_only" ? " overnight" : "";
if (forecastStopDueNow(data)) lines.push("The forecast recommends: " + names + overnight + ", now" + (stopUntil ? ", until " + stopUntil : "") + ".");
else lines.push("The forecast recommends: " + names + overnight + ", from " + stopAt + (stopUntil ? " until " + stopUntil : "") + ".");
lines.push("Stop miner only. Both Wildcat rigs stay powered on and can be restarted remotely. Wildcat 2 and Print Room are never powered off.");
lines.push("Stopping is never automatic.");
} else if (stopAt && !stopRigs.length) {
lines.push("The rigs the forecast recommends stopping are already stopped.");
}
const res = data.weather_plan_wildcat_reserve;
if (res && num(res.wildcat_reserve_pct) != null) {
lines.push("Wildcat reserve floor: " + Math.round(res.wildcat_reserve_pct) + "% (" + res.reserve_kwh + " kWh), including " + res.transfer_reserve_pct + "% kept for transfers to the Power Station.");
}
lines.push("170HX YURT stays in heat mode.");
return lines.join("\n");
}
function forecastLimitsEqual(r) {
const a = Array.isArray(r.current_limits_w) ? r.current_limits_w : [];
const b = Array.isArray(r.target_limits_w) ? r.target_limits_w : [];
return a.length === b.length && a.every((v, i) => Number(v) === Number(b[i]));
}
async function forecastStopConfirmAndSend(params, data, rigs, fromForecast) {
if (!rigs.length) {
await alertSay("Nothing to stop", "Those rigs are not mining right now. Nothing was sent.");
return;
}
const c = new Alert();
const anyShutdown = rigs.some(r => forecastStopMethod(r) === "Shutdown");
const anyStopMiner = rigs.some(r => forecastStopMethod(r) !== "Shutdown");
c.title = forecastStopPhrase(rigs) + "?";
const methodLines = [];
if (anyShutdown) methodLines.push("170HX-01 WILDCAT: optional HiveOS Shutdown. It powers off completely (~0 W) and needs a manual power-on later.");
if (anyStopMiner) methodLines.push("HiveOS Stop miner only for " + rigs.filter(r => forecastStopMethod(r) !== "Shutdown").map(r => r.name).join(" and ") + ". The machines stay powered on, so they can be restarted remotely. Wildcat 2 and Print Room are never powered off.");
c.message = [
"Oakley will:",
...rigs.map(r => "• " + forecastStopVerb(r) + " " + r.name),
"",
...methodLines,
"170HX YURT keeps running in heat mode.",
fromForecast ? "This matches the 14-day weather forecast recommendation." : "You chose these rigs.",
"Nothing restarts automatically.",
"",
"Send this to Oakley?",
].join("\n");
c.addDestructiveAction(anyShutdown && !anyStopMiner ? "Shut down" : (anyShutdown ? "Shut down / Stop miner" : "Stop miner"));
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) {
returnToHomeScreen();
return;
}
if (!alertWebhookConfigured()) {
await alertSay("Not sent", "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.");
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-alert-bar",
v: 1,
kind: "forecast_stop_miners",
action: "stop_miner_forecast_rigs",
stop_method: (anyShutdown && anyStopMiner) ? "per_rig" : (anyShutdown ? "Shutdown" : "Stop miner"),
power_off: false,
stop_rigs: rigs.map(r => r.name),
stop_rig_keys: rigs.map(r => r.key),
stop_rig_ids: rigs.map(r => r.id),
stop_methods: rigs.map(r => forecastStopMethod(r)),
stop_rig_methods: rigs.reduce((acc, r) => { acc[String(r.id)] = forecastStopMethod(r); return acc; }, {}),
shutdown_rig_ids: rigs.filter(r => forecastStopMethod(r) === "Shutdown").map(r => r.id),
stop_miner_rig_ids: rigs.filter(r => forecastStopMethod(r) !== "Shutdown").map(r => r.id),
allow_shutdown_rig_ids: FORECAST_ALLOW_SHUTDOWN_RIG_IDS.slice(),
never_power_off_rig_ids: [__FARM_P_RIG_W2__, __FARM_P_RIG_PRINT__, __FARM_P_RIG_YURT__],
keep_running: ["170HX YURT"],
never_stop_rig_ids: [__FARM_P_RIG_YURT__],
forecast_recommended: !!fromForecast,
forecast_option: data.weather_plan_stop_option || null,
forecast_stop_from_iso: data.weather_plan_stop_from_iso || data.weather_plan_future_stop_iso || null,
forecast_stop_until_iso: data.weather_plan_stop_until_iso || null,
goal: data.power_save_goal || null,
shown_text: params && params.shown ? String(params.shown) : null,
feed_updated_iso: data.updated_iso || null,
tapped_iso: new Date().toISOString(),
confirmed_by___FARM_P_OWNER_LC__: true,
nonce: nonce,
};
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
await alertSay("Sent to Oakley", "Oakley will " + forecastStopPhrase(rigs).replace(/^Shut down/, "shut down").replace(/^Stop miner on/, "stop miner on") + ". 170HX YURT keeps running.");
returnToHomeScreen();
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
async function forecastChooseRigsToStop(params, data) {
const mining = FORECAST_STOP_CHOICES.filter(r => forecastRigMining(data, r.key));
if (!mining.length) {
await alertSay("Nothing to stop", "No Wildcat or Print Room rig is mining right now. Nothing was sent.");
returnToHomeScreen();
return;
}
const sheet = new Alert();
sheet.title = "Choose rigs to stop";
sheet.message = "Stop miner only by default, so both Wildcat rigs stay powered on and can be restarted remotely. Wildcat 2 and Print Room are never powered off. An optional full shutdown of Wildcat 1 is listed last. You will confirm the exact rigs next. 170HX YURT is not offered because it heats the yurt.";
const options = mining.map(r => [r]);
if (mining.some(r => r.key === "wildcat1") && mining.some(r => r.key === "wildcat2")) {
options.push(mining.filter(r => r.key === "wildcat1" || r.key === "wildcat2"));
}
for (const o of options) {
if (o.length > 1) sheet.addAction("Stop miner on W1 + W2");
else sheet.addAction("Stop miner on " + o[0].short + " (" + o[0].name + ")");
}
const w1 = mining.find(r => r.key === "wildcat1");
if (w1) options.push([{ key: w1.key, short: w1.short, name: w1.name, id: w1.id, method: "Shutdown" }]);
if (w1) sheet.addDestructiveAction("Shut down W1 (0W, manual power-on)");
sheet.addCancelAction("Cancel");
const pick = await sheet.presentSheet();
if (pick < 0 || pick >= options.length) {
returnToHomeScreen();
return;
}
await forecastStopConfirmAndSend(params, data, options[pick], false);
}
async function forecastPowerMenuMain(params, data) {
const sheet = new Alert();
sheet.title = "Forecast power settings";
sheet.message = forecastMenuStatus(data);
const actions = [];
if (!forecastSettingsMatch(data)) actions.push("apply");
const stopRigs = forecastStopRigs(data);
if (stopRigs.length) actions.push("forecast_stop");
actions.push("choose_stop");
for (const a of actions) {
if (a === "apply") sheet.addAction("Apply forecast power settings");
else if (a === "forecast_stop") {
const overnight = String(data.weather_plan_stop_option || "") === "both_wildcats_daytime_only" ? " overnight" : "";
const shorts = stopRigs.map(r => r.short).join(" + ");
sheet.addDestructiveAction("Stop " + shorts + overnight + " now (forecast)");
} else sheet.addAction("Choose rigs to stop…");
}
sheet.addCancelAction("Cancel");
const pick = await sheet.presentSheet();
if (pick < 0 || pick >= actions.length) {
returnToHomeScreen();
return;
}
const chosen = actions[pick];
if (chosen === "apply") {
await reducePowerMondayMain(params, data);
return;
}
if (chosen === "forecast_stop") {
await forecastStopConfirmAndSend(params, data, stopRigs, true);
return;
}
await forecastChooseRigsToStop(params, data);
}
async function powerSaveActionMain(params) {
if (!params || params.v !== "1" || params.kind !== "power_save") {
await alertSay("Nothing to apply", "This tap did not carry a recognized power-save request. Nothing was sent.");
return;
}
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
if (!data || typeof data !== "object") {
await alertSay("Nothing to apply", "The live farm feed could not be loaded, so nothing was sent.");
return;
}
const phase = String(data.power_save_phase || "");
if (phase === "ok" || String(data.power_save_text || "") === "Full Mon OK") {
await alertSay("No change needed", "Both batteries are projected to be full by Monday sunset without lowering power or stopping miners. Nothing was sent.");
return;
}
if (isWeather14d(data) && phase !== "shutdown") {
await forecastPowerMenuMain(params, data);
return;
}
if (phase === "reduce" || String(data.power_save_tap_action || "") === "reduce_power") {
await reducePowerMondayMain(params, data);
return;
}
const c = new Alert();
c.title = "Start power save?";
c.message = powerSaveConfirmText();
c.addAction("Send to Oakley");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) return;
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = powerSaveBuildPayload(params, data, Date.now(), nonce);
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
await alertSay("Sent to Oakley", "Oakley will stop the miners on 170HX-01 WILDCAT, 170HX-02 WILDCAT, and 170-HX PRINT ROOM with Stop miner, and leave 170HX YURT running. You'll get a message with the result.");
} else if (code === 401 || code === 403) {
const r = new Alert();
r.title = "Not sent";
r.message = "The webhook rejected the key (HTTP " + code + "). Nothing was applied.";
r.addAction("Replace webhook");
r.addCancelAction("OK");
if ((await r.presentAlert()) === 0) await alertWebhookSetup(false);
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
const RESTART_RIGS = [
{ key: "yurt", short: "YURT", name: "170HX YURT", id: __FARM_P_RIG_YURT__ },
{ key: "printroom", short: "PRINT", name: "170-HX PRINT ROOM", id: __FARM_P_RIG_PRINT__ },
{ key: "wildcat1", short: "W1", name: "170HX-01 WILDCAT", id: __FARM_P_RIG_W1__ },
{ key: "wildcat2", short: "W2", name: "170HX-02 WILDCAT", id: __FARM_P_RIG_W2__ },
];
function restartOfflineRigs(data) {
const rigs = data && data.rigs && typeof data.rigs === "object" ? data.rigs : {};
const out = [];
for (const r of RESTART_RIGS) {
const d = rigs[r.key];
if (d && typeof d === "object" && d.online === false && !rigIntentionalOff(data, r.key)) out.push(r);
}
return out;
}
function restartBarShowsOffline(alert) {
const t = String(alert && alert.text || "");
return /\boffline\b/i.test(t) || /\bstopped\b/i.test(t);
}
function restartTapAction(data, alert, feedAgeMin, cached) {
if (!data || cached) return null;
if (feedAgeMin == null || feedAgeMin > ALERT_MAX_FEED_AGE_MIN) return null;
if (!restartBarShowsOffline(alert)) return null;
const offline = restartOfflineRigs(data);
if (!offline.length) return null;
const q = [
"v=1",
"kind=restart_miners",
"rigs=" + encodeURIComponent(offline.map(r => r.key).join(",")),
"shown=" + encodeURIComponent(String(alert.text || "")),
"feed=" + encodeURIComponent(String(data.updated_iso || "")),
];
return { url: "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&") };
}
function restartShownKeys(params) {
const raw = params && params.rigs ? String(params.rigs) : "";
return raw.split(",").map(s => s.trim()).filter(Boolean);
}
function restartEvaluateTap(params, data, nowMs) {
if (!params || params.v !== "1" || params.kind !== "restart_miners") {
return { ok: false, reason: "This tap did not carry a recognized restart request. Nothing was sent." };
}
if (!data || typeof data !== "object") {
return { ok: false, reason: "The live farm feed could not be loaded, so nothing was sent." };
}
const age = feedAgeMinutes(data);
if (age == null || age > ALERT_MAX_FEED_AGE_MIN) {
return { ok: false, reason: "The farm feed is stale" + (age != null ? " (" + Math.round(age) + " min old)" : "") + ", so nothing was sent." };
}
const offline = restartOfflineRigs(data);
if (!offline.length) {
return { ok: false, reason: "No rig is offline on the live feed now, so nothing was sent." };
}
const shown = restartShownKeys(params);
const liveKeys = offline.map(r => r.key);
const changed = shown.length > 0 && (shown.slice().sort().join(",") !== liveKeys.slice().sort().join(","));
return { ok: true, offline, shown, changed };
}
function restartConfirmText(res) {
const lines = ["Restart stopped miners?", ""];
lines.push(res.offline.length === 1 ? "This rig is offline on the live feed:" : "These rigs are offline on the live feed:");
for (const r of res.offline) lines.push("• " + r.name);
lines.push("");
lines.push("Oakley will check battery voltage first, then start only these stopped miners.");
lines.push("Rigs that are already running stay as they are.");
lines.push("Power limits are not changed.");
if (res.changed) {
lines.push("");
lines.push("The offline rigs changed since the widget was drawn, so this list is from the live feed.");
}
lines.push("");
lines.push("Send this to Oakley?");
return lines.join("\n");
}
function restartBuildPayload(res, params, data, nowMs, nonce) {
return {
source: "farm-widget-alert-bar",
v: 1,
kind: "restart_miners",
action: "start_stopped_miners",
start_rigs: res.offline.map(r => r.name),
start_rig_keys: res.offline.map(r => r.key),
start_rig_ids: res.offline.map(r => r.id),
start_method: "Start miner",
power_off: false,
confirmed_by___FARM_P_OWNER_LC__: true,
shown_text: params && params.shown ? String(params.shown) : null,
shown_rig_keys: restartShownKeys(params),
feed_updated_iso: data && data.updated_iso ? data.updated_iso : null,
tapped_iso: new Date(nowMs).toISOString(),
nonce: nonce,
};
}
async function restartActionMain(params) {
if (!params || params.v !== "1" || params.kind !== "restart_miners") {
await alertSay("Nothing to restart", "This tap did not carry a recognized restart request. Nothing was sent.");
return;
}
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
if (data && cachedIsNewer(readCachedFeed(), data)) {
await alertSay("Nothing to restart", "The live farm feed is older than the copy already saved on this phone, so nothing was sent.");
return;
}
const res = restartEvaluateTap(params, data, Date.now());
if (!res.ok) { await alertSay("Nothing to restart", res.reason); return; }
const c = new Alert();
c.title = "Restart stopped miners?";
c.message = restartConfirmText(res);
c.addAction("Send to Oakley");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) return;
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = restartBuildPayload(res, params, data, Date.now(), nonce);
const names = res.offline.map(r => r.name).join(", ");
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
await alertSay("Sent to Oakley", "Oakley will check voltage and start only the stopped miner" + (res.offline.length === 1 ? "" : "s") + ": " + names + ". You'll get a message with the result.");
} else if (code === 401 || code === 403) {
const r = new Alert();
r.title = "Not sent";
r.message = "The webhook rejected the key (HTTP " + code + "). Nothing was applied.";
r.addAction("Replace webhook");
r.addCancelAction("OK");
if ((await r.presentAlert()) === 0) await alertWebhookSetup(false);
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
async function alertPreviewMain() {
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
const offline = data ? restartOfflineRigs(data) : [];
const menu = new Alert();
menu.title = "Widget action test";
menu.message = "Preview only. Nothing is sent, and no rig is changed.";
menu.addAction("Preview power adjustment");
menu.addAction("Preview restart miners");
menu.addCancelAction("Close");
const pick = await menu.presentAlert();
if (pick === 0) {
const plan = {
wc: 185, pr: null, wcCur: 205, prCur: null,
wcApply: 185, prApply: null,
note: "Trim Wildcat to 185W/card to make sunrise",
srHours: 4, shownWc: 185, shownPr: null, changed: false,
};
const c = new Alert();
c.title = "Preview: power adjustment";
c.message = "Preview only. This is the overnight power-adjustment confirmation. Nothing will be sent.\n\n" + alertConfirmText(plan).replace("Send this to Oakley to apply?", "A real tap would ask this before sending.") + "\n\nThis adjustment only lowers power on running rigs. It does not restart a stopped rig.";
c.addAction("Close preview");
await c.presentAlert();
return;
}
if (pick === 1) {
const names = offline.length ? offline : [{ name: "170-HX PRINT ROOM" }];
const res = { offline: names, changed: false };
const c = new Alert();
c.title = "Preview: restart miners";
c.message = "Preview only. This is the restart confirmation. Nothing will be sent.\n\n" + restartConfirmText(res).replace("Send this to Oakley?", "A real tap would ask this before sending.");
c.addAction("Close preview");
await c.presentAlert();
}
}
const HOT_CARD_RIGS = {
YURT: { key: "yurt", name: "170HX YURT", id: __FARM_P_RIG_YURT__ },
PRINT: { key: "printroom", name: "170-HX PRINT ROOM", id: __FARM_P_RIG_PRINT__ },
W1: { key: "wildcat1", name: "170HX-01 WILDCAT", id: __FARM_P_RIG_W1__ },
W2: { key: "wildcat2", name: "170HX-02 WILDCAT", id: __FARM_P_RIG_W2__ },
};
function parseHotCardAlert(text) {
const t = String(text || "").replace(/^[\u26a0\s]+/, "").trim();
const m = t.match(/^(YURT|PRINT|W1|W2)\s+G(\d+)\s+(\d+)\s*°C\b/i);
if (!m) return null;
const short = m[1].toUpperCase();
const rig = HOT_CARD_RIGS[short];
if (!rig) return null;
return {
short: short,
key: rig.key,
name: rig.name,
id: rig.id,
gpu: Number(m[2]),
temp: Number(m[3]),
floorFault: /160W floor/i.test(t),
text: t,
};
}
function hotCardTrimW(tempC) {
if (tempC >= 85) return 10;
if (tempC >= 82) return 5;
return 0;
}
function hotCardPlan(data, shown) {
const liveAlert = parseHotCardAlert(data && data.alert_text);
if (!liveAlert) return { ok: false, reason: "The alert bar is no longer showing a hot-card warning. Nothing was sent." };
if (shown && (shown.short !== liveAlert.short || shown.gpu !== liveAlert.gpu)) {
return { ok: false, reason: "The hot-card warning changed to " + liveAlert.text + ". Nothing was sent. Tap the alert bar again." };
}
const rig = ((data && data.rigs) || {})[liveAlert.key] || {};
if (rig.online === false) return { ok: false, reason: liveAlert.name + " is offline, so its power limit was not changed." };
const pls = Array.isArray(rig.power_limits_w) ? rig.power_limits_w : [];
const cur = num(pls[liveAlert.gpu]);
if (cur == null) return { ok: false, reason: "The current power limit for " + liveAlert.short + " GPU " + liveAlert.gpu + " is not in the feed. Nothing was sent." };
const trim = hotCardTrimW(liveAlert.temp);
if (trim <= 0) return { ok: false, reason: liveAlert.short + " GPU " + liveAlert.gpu + " is " + liveAlert.temp + "°C, below the 82°C trim point. Nothing was sent." };
if (cur <= ALERT_PL_FLOOR_W || liveAlert.floorFault) {
return {
ok: false,
fault: true,
reason: liveAlert.short + " GPU " + liveAlert.gpu + " is " + liveAlert.temp + "°C at the " + Math.round(cur) + "W floor. A card stuck at 160W and still too hot is a fault (airflow or fan), not a normal trim. Nothing was sent.",
};
}
const target = Math.max(ALERT_PL_FLOOR_W, Math.round(cur) - trim);
return { ok: true, card: liveAlert, cur: Math.round(cur), trim: trim, target: target };
}
function alertExplainUrl(kind, text) {
const q = ["v=1", "kind=alert_explain", "topic=" + encodeURIComponent(kind), "shown=" + encodeURIComponent(String(text || ""))];
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
function hotCardTapUrl(card, data) {
const q = [
"v=1",
"kind=hot_card_trim",
"rig=" + encodeURIComponent(card.short),
"gpu=" + encodeURIComponent(String(card.gpu)),
"shown=" + encodeURIComponent(card.text),
"feed=" + encodeURIComponent(String((data && data.updated_iso) || "")),
];
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
function dynamicAlertTap(data, alert, srStatus, feedAgeMin, cached) {
if (data) return { url: farmViewUrl(farmBarIsAllClear(alert) ? FARM_VIEW_SUMMARY : FARM_VIEW_ALERT) };
const existing = alertTapAction(data, alert, srStatus, feedAgeMin, cached) || restartTapAction(data, alert, feedAgeMin, cached);
if (existing) return existing;
if (!data || cached) return null;
const text = String((alert && alert.text) || "");
const bare = text.replace(/^[\u26a0\u2713\s]+/, "").trim();
if (!bare || /^all clear$/i.test(bare)) return null;
if (feedAgeMin == null || feedAgeMin > ALERT_MAX_FEED_AGE_MIN) {
return { url: alertExplainUrl("stale", bare) };
}
if (/hiveos issue/i.test(bare)) return null;
const hot = parseHotCardAlert(bare);
if (hot) return { url: hotCardTapUrl(hot, data) };
if (/near .*cut/i.test(bare) || /\b\d+\.\d+V\b/.test(bare)) return { url: alertExplainUrl("voltage", bare) };
if (/power save/i.test(bare)) return { url: alertExplainUrl("powersave", bare) };
if (/sell zone/i.test(bare) || /PRL/i.test(bare)) return { url: alertExplainUrl("sell", bare) };
if (/stale/i.test(bare)) return { url: alertExplainUrl("stale", bare) };
return { url: alertExplainUrl("other", bare) };
}
function alertExplainMessage(topic, shown, data) {
const live = data && data.alert_text ? String(data.alert_text) : shown;
if (topic === "stale") {
return "The farm feed is stale, so the alert bar does not send a miner action. " + (live ? "Shown: " + live + "." : "");
}
if (topic === "voltage") {
return (live || shown || "Battery voltage alert") + "\n\nThis is a low-voltage warning. Tapping it does not stop or restart a miner. Print Room cutoff is 47.5V, measured as the lowest in-use PSU input. Wildcat cutoff stays 49.0V.";
}
if (topic === "powersave") {
return (live || shown || "Power save") + "\n\nPower save is indicated here. Starting or ending it stays on the power-save countdown, which asks for confirmation. This alert does not change miners by itself.";
}
if (topic === "sell") {
return (live || shown || "PRL sell zone") + "\n\nPearl is in the sell zone. This alert does not sell anything. Review the PRL price before deciding.";
}
return (live || shown || "Alert") + "\n\nThis alert has no automatic miner action. Nothing was sent.";
}
async function alertExplainMain(params) {
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
const topic = params && params.topic ? String(params.topic) : "other";
const shown = params && params.shown ? String(params.shown) : "";
await alertSay("Alert", alertExplainMessage(topic, shown, data));
}
async function hotCardActionMain(params) {
if (!params || params.v !== "1" || params.kind !== "hot_card_trim") {
await alertSay("Nothing to change", "This tap did not carry a recognized hot-card request. Nothing was sent.");
return;
}
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
if (!data || typeof data !== "object") {
await alertSay("Nothing to change", "The live farm feed could not be loaded, so nothing was sent.");
return;
}
if (cachedIsNewer(readCachedFeed(), data)) {
await alertSay("Nothing to change", "The live farm feed is older than the copy already saved on this phone, so nothing was sent.");
return;
}
const age = feedAgeMinutes(data);
if (age == null || age > ALERT_MAX_FEED_AGE_MIN) {
await alertSay("Nothing to change", "The farm feed is stale" + (age != null ? " (" + Math.round(age) + " min old)" : "") + ", so nothing was sent.");
return;
}
const shown = parseHotCardAlert(params.shown || ((params.rig || "") + " G" + (params.gpu || "") + " 0°C"));
const plan = hotCardPlan(data, shown && params.rig ? { short: String(params.rig).toUpperCase(), gpu: Number(params.gpu) } : shown);
if (!plan.ok) {
await alertSay(plan.fault ? "Hot card at 160W floor" : "Nothing to change", plan.reason);
return;
}
const c = new Alert();
c.title = "Lower " + plan.card.short + " GPU " + plan.card.gpu + "?";
c.message = [
plan.card.name + " GPU " + plan.card.gpu + " is " + plan.card.temp + "°C.",
"",
"Power limit: " + plan.cur + "W → " + plan.target + "W",
"Trim " + plan.trim + "W (" + (plan.card.temp >= 85 ? "10W at 85°C or hotter" : "5W at 82°C or hotter") + ").",
"Floor 160W. Only this GPU is changed.",
"",
"Send this to Oakley to apply?",
].join("\n");
c.addAction("Send to Oakley");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) return;
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = {
source: "farm-widget-alert-bar",
v: 1,
kind: "hot_card_trim",
action: "lower_gpu_power_limit",
rig_key: plan.card.key,
rig_name: plan.card.name,
rig_id: plan.card.id,
gpu_index: plan.card.gpu,
gpu_temp_c: plan.card.temp,
current_pl_w: plan.cur,
trim_w: plan.trim,
target_pl_w: plan.target,
floor_w: 160,
core_offset: 220,
confirmed_by___FARM_P_OWNER_LC__: true,
shown_text: params.shown ? String(params.shown) : plan.card.text,
feed_updated_iso: data.updated_iso || null,
tapped_iso: new Date().toISOString(),
nonce: nonce,
};
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
await alertSay("Sent to Oakley", "Oakley will lower " + plan.card.name + " GPU " + plan.card.gpu + " from " + plan.cur + "W to " + plan.target + "W if it is still hot. You'll get a message with the result.");
} else if (code === 401 || code === 403) {
const r = new Alert();
r.title = "Not sent";
r.message = "The webhook rejected the key (HTTP " + code + "). Nothing was applied.";
r.addAction("Replace webhook");
r.addCancelAction("OK");
if ((await r.presentAlert()) === 0) await alertWebhookSetup(false);
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
const CHARGE_BANKS = {
wildcat: {
label: "Wildcat",
rigs: [
{ key: "wildcat1", name: "170HX-01 WILDCAT", id: __FARM_P_RIG_W1__ },
{ key: "wildcat2", name: "170HX-02 WILDCAT", id: __FARM_P_RIG_W2__ },
],
},
printroom: {
label: "Print",
rigs: [{ key: "printroom", name: "170-HX PRINT ROOM", id: __FARM_P_RIG_PRINT__ }],
},
};
const CHARGE_STEP_W = 5;
const CHARGE_FARM_MIN_PH = 4.0;
function chargeTapUrl(bank, data) {
const q = [
"v=1",
"kind=charge_to_full",
"bank=" + encodeURIComponent(bank),
"shown=" + encodeURIComponent(String((data && data[bank + "_full_text"]) || "")),
"feed=" + encodeURIComponent(String((data && data.updated_iso) || "")),
];
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
function chargeRigLimits(data, key) {
const rig = ((data && data.rigs) || {})[key] || {};
const arr = Array.isArray(rig.power_limits_w) ? rig.power_limits_w : [];
return arr.map(v => num(v)).filter(v => v != null && v > 0).map(v => Math.round(v));
}
function chargeApplyCeiling(limits, ceiling) {
return limits.map(w => {
if (w <= ALERT_PL_FLOOR_W) return w;
if (w <= ceiling) return w;
return Math.max(ALERT_PL_FLOOR_W, ceiling);
});
}
function chargeSum(a) { return a.reduce((s, v) => s + v, 0); }
function chargePeakSoc(bank, loadKw) {
const soc = num(bank.soc_pct);
const cap = num(bank.cap_kwh);
const inputs = Array.isArray(bank.input_kw) ? bank.input_kw : [];
const stepH = (num(bank.step_min) || 10) / 60;
if (soc == null || !cap || !inputs.length) return null;
let acc = 0, best = 0;
for (const inp of inputs) {
acc += ((num(inp) || 0) - loadKw) * stepH;
if (acc > best) best = acc;
}
return soc + best / cap * 100;
}
function chargeFmtPct(p) {
if (p == null) return "?";
return Math.round(Math.min(100, p)) + "%";
}
function chargeFmtLimits(limits) {
if (!limits || !limits.length) return "?";
const lo = Math.min.apply(null, limits), hi = Math.max.apply(null, limits);
return lo === hi ? lo + "W" : limits.join("/") + "W";
}
function chargePlan(data, bankKey, nowMs) {
const spec = CHARGE_BANKS[bankKey];
if (!spec) return { ok: false, reason: "This tap did not name a battery bank. Nothing was sent." };
if (data.weather_is_day !== true) return { ok: false, reason: "It is no longer daytime, so the daytime full-charge estimate does not apply. Nothing was sent." };
const text = String(data[bankKey + "_full_text"] || "");
if (text !== "Not full today") {
return { ok: false, reason: spec.label + " now shows \"" + (text || "no estimate") + "\" instead of \"Not full today\". Nothing was sent." };
}
const model = data.charge_model;
const bank = model && model.banks ? model.banks[bankKey] : null;
if (!bank || !Array.isArray(bank.input_kw) || !bank.input_kw.length || num(bank.soc_pct) == null || num(bank.load_kw) == null) {
return { ok: false, reason: "The live feed does not include the daytime charge model for " + spec.label + ". Nothing was sent." };
}
const fullPct = num(model.full_pct) || 98;
const load = num(bank.load_kw);
const rigsNow = data.rigs || {};
const rigs = [];
for (const r of spec.rigs) {
const d = rigsNow[r.key] || {};
const limits = chargeRigLimits(data, r.key);
const online = d.online === true;
const sum = chargeSum(limits);
let kw = num(d.power_kw);
if (kw == null || kw <= 0) kw = sum * 1.08 / 1000;
rigs.push({ key: r.key, name: r.name, id: r.id, online, limits, sum, kw, hr: num(d.hashrate_ph) });
}
const running = rigs.filter(r => r.online && r.limits.length);
if (!running.length) {
return { ok: false, reason: spec.rigs.map(r => r.name).join(" and ") + " is not mining, so there is no power limit to lower. Nothing was sent. Stopped miners are not started from here." };
}
const canLower = running.some(r => r.limits.some(w => w > ALERT_PL_FLOOR_W));
const peakNow = chargePeakSoc(bank, load);
const evaluate = (ceiling) => {
let savedKw = 0, hrDrop = 0;
const out = rigs.map(r => {
const target = (r.online && r.limits.length) ? chargeApplyCeiling(r.limits, ceiling) : r.limits.slice();
const newSum = chargeSum(target);
if (r.online && r.sum > 0 && newSum < r.sum) {
savedKw += r.kw * (r.sum - newSum) / r.sum;
if (r.hr != null) hrDrop += r.hr * (r.sum - newSum) / r.sum;
}
return { key: r.key, name: r.name, id: r.id, online: r.online, current: r.limits.slice(), target, changed: chargeSum(target) !== r.sum || target.some((w, i) => w !== r.limits[i]) };
});
const peak = chargePeakSoc(bank, Math.max(0, load - savedKw));
return { ceiling, rigs: out, savedKw, hrDrop, peak };
};
const maxLimit = Math.max.apply(null, running.map(r => Math.max.apply(null, r.limits)));
let chosen = null;
for (let c = Math.floor((maxLimit - 1) / CHARGE_STEP_W) * CHARGE_STEP_W; c >= ALERT_PL_FLOOR_W; c -= CHARGE_STEP_W) {
const ev = evaluate(c);
if (ev.savedKw <= 0.001) continue;
if (ev.peak != null && ev.peak >= fullPct) { chosen = ev; break; }
}
const floorEval = evaluate(ALERT_PL_FLOOR_W);
const reachesFull = !!chosen;
const pick = chosen || floorEval;
const farmNow = num(data.farm_ph);
const farmAfter = farmNow != null ? farmNow - pick.hrDrop : null;
return {
ok: true,
bank: bankKey,
label: spec.label,
reachesFull,
canLower,
nothingToLower: !reachesFull && floorEval.savedKw <= 0.001,
fullPct,
socNow: num(bank.soc_pct),
peakNow,
peakAfter: pick.peak,
peakAtFloor: floorEval.peak,
ceiling: pick.ceiling,
rigs: pick.rigs,
savedKw: pick.savedKw,
farmNow,
farmAfter,
below4: farmAfter != null && farmAfter < CHARGE_FARM_MIN_PH,
dayEndIso: bank.day_end_iso || null,
canLowerAny: canLower,
};
}
function chargeSunsetText(iso) {
const ms = iso ? Date.parse(iso) : NaN;
if (!Number.isFinite(ms)) return "sunset";
try {
return "about " + new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT";
} catch (e) { return "sunset"; }
}
function chargeConfirmText(plan) {
const lines = [];
lines.push(plan.label + " is estimated at " + chargeFmtPct(plan.socNow) + " now and projected to peak near " +
chargeFmtPct(plan.peakNow) + " before sunset at the current power limits.");
lines.push("");
if (plan.reachesFull) {
lines.push("Smallest reduction that reaches full today:");
} else {
lines.push("Even at the 160W floor, " + plan.label + " is projected to peak near " + chargeFmtPct(plan.peakAtFloor) +
", not full. Lowering to 160W would still help it charge more.");
}
for (const r of plan.rigs) {
if (!r.online) { lines.push(r.name + ": not mining, left as is"); continue; }
if (!r.changed) { lines.push(r.name + ": " + chargeFmtLimits(r.current) + " per card, no change"); continue; }
lines.push(r.name + ": " + chargeFmtLimits(r.current) + " → " + chargeFmtLimits(r.target) + " per card");
}
lines.push("Projected peak: " + chargeFmtPct(plan.peakAfter) + (plan.reachesFull ? " (full)" : " (not full)"));
if (plan.farmAfter != null) {
lines.push("Farm hashrate: about " + plan.farmNow.toFixed(2) + " → " + plan.farmAfter.toFixed(2) + " PH" +
(plan.below4 ? " — below 4 PH" : ""));
}
lines.push("");
lines.push("Only power limits are lowered. No miner is stopped or started, and 170HX YURT is not changed. The lower limits hold until " +
chargeSunsetText(plan.dayEndIso) + "; temperature tuning can still trim a hot card but will not raise these cards above the new limits before then.");
lines.push("");
lines.push(plan.reachesFull ? "Send this to Oakley to apply?" : "Apply the 160W floor anyway?");
return lines.join("\n");
}
function chargeBuildPayload(plan, data, nowMs, nonce) {
return {
source: "farm-widget-alert-bar",
v: 1,
kind: "charge_to_full",
action: "lower_power_limits_to_charge",
bank: plan.bank,
reaches_full: plan.reachesFull,
accept_below_full: !plan.reachesFull,
ceiling_w: plan.ceiling,
rigs: plan.rigs.filter(r => r.online).map(r => ({
rig_key: r.key, rig_name: r.name, rig_id: r.id,
current_limits_w: r.current, target_limits_w: r.target,
})),
never_change_rig_ids: [__FARM_P_RIG_YURT__],
soc_now_pct: plan.socNow != null ? Number(plan.socNow.toFixed(1)) : null,
projected_peak_now_pct: plan.peakNow != null ? Number(Math.min(100, plan.peakNow).toFixed(1)) : null,
projected_peak_after_pct: plan.peakAfter != null ? Number(Math.min(100, plan.peakAfter).toFixed(1)) : null,
projected_peak_at_floor_pct: plan.peakAtFloor != null ? Number(Math.min(100, plan.peakAtFloor).toFixed(1)) : null,
full_threshold_pct: plan.fullPct,
farm_ph_now: plan.farmNow,
farm_ph_after: plan.farmAfter != null ? Number(plan.farmAfter.toFixed(2)) : null,
farm_below_4ph: plan.below4,
floor_w: 160,
core_offset: 220,
hold_until_iso: plan.dayEndIso,
confirmed_by___FARM_P_OWNER_LC__: true,
feed_updated_iso: data.updated_iso || null,
tapped_iso: new Date(nowMs).toISOString(),
nonce: nonce,
};
}
async function chargeActionMain(params) {
if (!params || params.v !== "1" || params.kind !== "charge_to_full" || !CHARGE_BANKS[params.bank]) {
await alertSay("Nothing to change", "This tap did not carry a recognized battery request. Nothing was sent.");
return;
}
let data = null;
try { data = await fetchLiveFeed(); } catch (e) { data = null; }
if (!data || typeof data !== "object") {
await alertSay("Nothing to change", "The live farm feed could not be loaded, so nothing was sent.");
return;
}
if (cachedIsNewer(readCachedFeed(), data)) {
await alertSay("Nothing to change", "The live farm feed is older than the copy already saved on this phone, so nothing was sent.");
return;
}
const age = feedAgeMinutes(data);
if (age == null || age > ALERT_MAX_FEED_AGE_MIN) {
await alertSay("Nothing to change", "The farm feed is stale" + (age != null ? " (" + Math.round(age) + " min old)" : "") + ", so nothing was sent.");
return;
}
const plan = chargePlan(data, String(params.bank), Date.now());
if (!plan.ok) { await alertSay("Nothing to change", plan.reason); return; }
if (plan.nothingToLower || !plan.rigs.some(r => r.changed)) {
await alertSay("Already at 160W", plan.label + " cannot reach full today, and its rigs are already at the 160W floor (projected peak " +
chargeFmtPct(plan.peakAtFloor) + "). Nothing was sent.");
return;
}
const c = new Alert();
c.title = plan.reachesFull ? "Charge " + plan.label + " to full today?" : plan.label + " cannot reach full today";
c.message = chargeConfirmText(plan);
c.addAction(plan.reachesFull ? "Send to Oakley" : "Apply 160W");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) return;
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley. Nothing was sent.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) === 0) await alertWebhookSetup(false);
return;
}
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = chargeBuildPayload(plan, data, Date.now(), nonce);
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
const changed = plan.rigs.filter(r => r.changed).map(r => r.name + " " + chargeFmtLimits(r.current) + " → " + chargeFmtLimits(r.target)).join(", ");
await alertSay("Sent to Oakley", "Oakley will re-check " + plan.label + " and apply: " + changed + " per card. You'll get a message with the result.");
} else if (code === 401 || code === 403) {
const r = new Alert();
r.title = "Not sent";
r.message = "The webhook rejected the key (HTTP " + code + "). Nothing was applied.";
r.addAction("Replace webhook");
r.addCancelAction("OK");
if ((await r.presentAlert()) === 0) await alertWebhookSetup(false);
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied.");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
function minerUpdateInfo(d) {
if (!d || d.miner_update_available !== true) return null;
const v = typeof d.miner_update_version === "string" ? d.miner_update_version.trim() : "";
if (!/^\d+(\.\d+)+$/.test(v)) return null;
return {
version: v,
name: (typeof d.miner_update_name === "string" && d.miner_update_name.trim()) || "OneZeroMiner",
installed: typeof d.miner_installed_version === "string" ? d.miner_installed_version.trim() : "",
summary: typeof d.miner_update_summary === "string" ? d.miner_update_summary.trim() : "",
notes: typeof d.miner_update_notes === "string" ? d.miner_update_notes.trim() : "",
url: typeof d.miner_update_url === "string" ? d.miner_update_url.trim() : "",
};
}
function minerUpdateTapUrl(info) {
const q = ["v=1", "kind=miner_update", "ver=" + encodeURIComponent(info.version)];
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
async function minerUpdateInfoMain(params) {
let d = null;
try { d = (await loadData()).data; } catch (e) { d = null; }
const info = minerUpdateInfo(d) || {
version: String((params && params.ver) || ""), name: "OneZeroMiner", installed: "", summary: "", notes: "", url: "",
};
const a = new Alert();
a.title = "⬆ Miner update: " + info.name + " " + info.version;
const lines = [];
if (info.installed) lines.push("Installed on the rigs: " + info.name + " " + info.installed);
lines.push("Available in HiveOS as a custom miner package.");
if (info.summary) lines.push("Why it matters for the CMP 170HX Pearl rigs: " + info.summary);
if (info.notes) lines.push("", "Release notes:", info.notes);
lines.push("", "Nothing is installed automatically.");
a.message = lines.join("\n");
const releaseUrl = /^https:\/\/github\.com\/OneZeroMiner\/onezerominer\/releases\//.test(info.url)
? info.url : "https://github.com/OneZeroMiner/onezerominer/releases";
a.addAction("Release notes");
a.addAction("Open HiveOS");
a.addCancelAction("Close");
const pick = await a.presentAlert();
if (pick === 0) Safari.openInApp(releaseUrl, false);
else if (pick === 1) Safari.openInApp("https://the.hiveos.farm/farms/__FARM_P_HIVE_FARM__/", false);
}
async function alertActionMain(params) {
if (params.kind === "setup") { await alertWebhookSetup(true); return; }
if (params.kind === "power_save") { await powerSaveActionMain(params); return; }
if (params.kind === "restart_miners") { await restartActionMain(params); return; }
if (params.kind === "hot_card_trim") { await hotCardActionMain(params); return; }
if (params.kind === "charge_to_full") { await chargeActionMain(params); return; }
if (params.kind === "alert_explain") { await alertExplainMain(params); return; }
if (params.kind === "alert_test") { await alertPreviewMain(); return; }
if (params.kind === "miner_update") { await minerUpdateInfoMain(params); return; }
let data = null;
try {
data = await fetchLiveFeed();
} catch (e) { data = null; }
if (data && cachedIsNewer(readCachedFeed(), data)) {
await alertSay("Nothing to apply", "The live farm feed is older than the copy already saved on this phone, so nothing was sent.");
return;
}
const res = alertEvaluateTap(params, data, Date.now());
if (!res.ok) { await alertSay("Nothing to apply", res.reason); return; }
if (!alertWebhookConfigured()) {
const s = new Alert();
s.title = "Webhook not set up";
s.message = "Save the webhook URL and key once so taps can reach Oakley.";
s.addAction("Set up now");
s.addCancelAction("Cancel");
if ((await s.presentAlert()) !== 0) return;
await alertWebhookSetup(false);
if (!alertWebhookConfigured()) return;
}
const c = new Alert();
c.title = "Apply suggested change?";
c.message = alertConfirmText(res.plan);
c.addAction("Send to Oakley");
c.addCancelAction("Cancel");
if ((await c.presentAlert()) !== 0) return;
const nonce = (typeof UUID !== "undefined" && UUID.string) ? UUID.string() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
const payload = alertBuildPayload(res.plan, data, Date.now(), nonce);
try {
const code = await alertPostWebhook(payload);
if (code >= 200 && code < 300) {
const applied = [
res.plan.wc != null ? "Wildcat " + res.plan.wcApply + "W" : null,
res.plan.pr != null ? "Print Room " + res.plan.prApply + "W" : null,
].filter(Boolean).join(", ");
await alertSay("Sent to Oakley", "Oakley will re-check the farm and apply: " + applied + " per card. You'll get a message with the result.");
} else if (code === 401 || code === 403) {
const r = new Alert();
r.title = "Not sent";
r.message = "The webhook rejected the key (HTTP " + code + "). Nothing was applied.";
r.addAction("Replace webhook");
r.addCancelAction("OK");
if ((await r.presentAlert()) === 0) await alertWebhookSetup(false);
} else {
await alertSay("Not sent", "The webhook answered HTTP " + code + ". Nothing was applied. If the key changed, replace it by running this script with its Parameter set to \"setup\".");
}
} catch (e) {
await alertSay("Not sent", "Could not reach the webhook: " + (e && e.message ? e.message : e));
}
}
function alertIsOfflineAlert(data) {
const t = String(data && data.alert_text || "");
if (/\boffline\b/i.test(t) || /\bstopped\b/i.test(t) || /rigs online/i.test(t)) return true;
return false;
}
function alertLevelAllowsSunriseTrim(data) {
if (String(data && data.alert_level || "none") === "none") return true;
return alertIsOfflineAlert(data);
}
function overnightTrimForDisplay(data, srStatus) {
if (!srStatus || !srStatus.isRed || !srStatus.fullNote) return null;
if (!alertLevelAllowsSunriseTrim(data)) return null;
const rigs = data.rigs || {};
const w1 = rigs.wildcat1 || {}, w2 = rigs.wildcat2 || {};
const prRig = rigs.printroom || {};
let wc = (srStatus.fullNote.match(/Trim Wildcat to (\d+)W\/card/) || [])[1] || null;
let pr = (srStatus.fullNote.match(/Trim Print Room to (\d+)W\/card/) || [])[1] || null;
if (wc && w1.online === false && w2.online === false) wc = null;
if (pr && prRig.online === false) pr = null;
if (!wc && !pr) return null;
const fullParts = [];
const shortParts = [];
if (wc) {
const piece = (srStatus.fullNote.split(" · ").find(x => x.indexOf("Trim Wildcat") === 0)) || ("Trim Wildcat to " + wc + "W/card to make sunrise");
fullParts.push(piece);
shortParts.push("WC → " + wc + "W");
}
if (pr) {
const piece = (srStatus.fullNote.split(" · ").find(x => x.indexOf("Trim Print Room") === 0)) || ("Trim Print Room to " + pr + "W/card to make sunrise");
fullParts.push(piece);
shortParts.push("PR → " + pr + "W");
}
return {
wc: wc ? Number(wc) : null,
pr: pr ? Number(pr) : null,
fullNote: fullParts.join(" · "),
shortNote: shortParts.join(" · "),
};
}
function sunriseTrimTapUrl(data, trim) {
const q = ["v=1", "kind=sunrise_trim"];
if (trim.wc != null) q.push("wc=" + trim.wc);
if (trim.pr != null) q.push("pr=" + trim.pr);
q.push("feed=" + encodeURIComponent(String(data.updated_iso || "")));
q.push("shown=" + encodeURIComponent(String(trim.fullNote || "")));
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&");
}
function alertTapAction(data, alert, srStatus, feedAgeMin, cached) {
if (!data || cached) return null;
if (feedAgeMin == null || feedAgeMin > 45) return null;
if (String(data.alert_level || "none") !== "none") return null;
if (!srStatus || !srStatus.isRed || !srStatus.fullNote) return null;
if (String(alert.text || "").indexOf(srStatus.fullNote) < 0) return null; // bar must show the suggestion
const wc = (srStatus.fullNote.match(/Trim Wildcat to (\d+)W\/card/) || [])[1];
const pr = (srStatus.fullNote.match(/Trim Print Room to (\d+)W\/card/) || [])[1];
if (!wc && !pr) return null;
const q = ["v=1", "kind=sunrise_trim"];
if (wc) q.push("wc=" + wc);
if (pr) q.push("pr=" + pr);
q.push("feed=" + encodeURIComponent(String(data.updated_iso || "")));
q.push("shown=" + encodeURIComponent(String(srStatus.fullNote)));
return {
url: "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?" + q.join("&"),
wc: wc ? Number(wc) : null,
pr: pr ? Number(pr) : null,
};
}
function grokUsageText(data) {
if (!data || typeof data !== "object") return null;
const pct = num(data.grok_usage_pct);
if (pct == null || !Number.isFinite(pct) || pct < 0) return null;
const resetMs = Date.parse(String(data.grok_usage_reset_iso || ""));
if (Number.isFinite(resetMs) && Date.now() >= resetMs) {
const obsMs = Date.parse(String(data.grok_usage_observed_iso || ""));
if (!Number.isFinite(obsMs) || obsMs < resetMs) return null;
}
if (pct >= 100) {
const credits = data.grok_usage_credits_left_usd;
const linked = data.grok_usage_credits_observed_iso;
if (typeof credits === "number" && Number.isFinite(credits) && credits >= 0 &&
linked && data.grok_usage_observed_iso === linked) {
return "$" + credits.toFixed(2);
}
}
return Math.round(pct) + "%";
}
function grokUsageRunoutText(data) {
const shown = grokUsageText(data);
if (!shown) return null;
const f = data.grok_usage_runout;
if (!f || typeof f !== "object") return null;
if (!data.grok_usage_observed_iso || f.observed_iso !== data.grok_usage_observed_iso ||
f.reset_iso !== data.grok_usage_reset_iso) return null;
const pct = num(data.grok_usage_pct);
if (pct < 100) {
if (f.basis !== "included") return null;
} else {
if (f.basis !== "credits" || shown.charAt(0) !== "$" ||
!(data.grok_usage_credits_left_usd > 0)) return null;
}
const now = Date.now();
const observed = Date.parse(String(data.grok_usage_observed_iso || ""));
if (!Number.isFinite(observed) || now - observed > 24 * 3600000 ||
observed - now > 5 * 60000) return null;
if (f.state === "lasts") return "lasts";
if (f.state !== "depletes" || !f.at_iso) return null;
const end = Date.parse(String(f.at_iso));
if (!Number.isFinite(end)) return null;
const reset = Date.parse(String(data.grok_usage_reset_iso || ""));
if (Number.isFinite(reset) && end >= reset) return "lasts";
const remaining = end - now;
if (remaining <= 0) return "~0m";
const minutes = Math.max(1, Math.round(remaining / 60000));
if (minutes < 60) return "~" + minutes + "m";
const hours = remaining / 3600000;
if (hours < 9.95) return "~" + (Math.round(hours * 10) / 10).toFixed(1).replace(/\.0$/, "") + "h";
if (hours < 47.5) return "~" + Math.round(hours) + "h";
return "~" + Math.round(hours / 24) + "d";
}
function fvStaleLimit() {
let h;
try { h = Number(new Intl.DateTimeFormat("en-US", {timeZone:"America/Los_Angeles",hour:"2-digit",hourCycle:"h23"}).format(new Date())); }
catch (e) { h = new Date().getHours(); }
return h >= 22 || h < 7 ? 90 : 45;
}
function fvStaleCritical(age) { const l=fvStaleLimit(); return age > (l===90 ? 135 : 90); }
function alertDisplay(data, ageMin) {
let level = String(data.alert_level || "none");
let text = String(data.alert_text || "");
if (!text) {
level = "none";
text = "All clear";
}
if (ageMin != null && ageMin > fvStaleLimit()) {
const staleLevel = fvStaleCritical(ageMin) ? "crit" : "warn";
if (alertRank(staleLevel) >= alertRank(level)) {
level = staleLevel;
text = "Feed stale (" + Math.round(ageMin) + "m)";
}
}
if (level === "crit") return { text: "\u26a0 " + text, color: new Color("#FF7B72"), bg: "#5C1A1B" };
if (level === "warn") return { text: "\u26a0 " + text, color: C.amber, bg: "#4A3410" };
if (level === "info") return { text: text, color: C.greenBright, bg: "#1B4332" };
return { text: "\u2713 All clear", color: new Color("#3FB950"), bg: "#12261A" };
}
const FARM_RIG_KEYS = ["yurt", "printroom", "wildcat1", "wildcat2"];
const FARM_STALE_MIN = 45;
function farmRigOfflineState(data) {
const rigs = data && data.rigs && typeof data.rigs === "object" ? data.rigs : null;
const intentional = Array.isArray(data && data.intentional_stopped_rigs) ? data.intentional_stopped_rigs : null;
const unexpectedList = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : null;
let offline = 0, unexpected = 0, intentionalCount = 0, missing = false, onlineNotHashing = false;
if (!rigs) return { missing: true, offline: 0, unexpected: 0, intentional: 0, onlineNotHashing: false };
for (const key of FARM_RIG_KEYS) {
const d = rigs[key];
if (!d || typeof d !== "object" || typeof d.online !== "boolean") { missing = true; continue; }
if (d.online) {
const hr = num(d.hashrate_ph);
if (hr != null && hr <= 0) onlineNotHashing = true;
continue;
}
offline++;
let kind = d.stop_kind;
if (kind == null && intentional && intentional.indexOf(key) >= 0) kind = "intentional";
if (kind == null && unexpectedList && unexpectedList.indexOf(key) >= 0) kind = "unexpected";
if (kind === "intentional") intentionalCount++;
else unexpected++;
}
return { missing, offline, unexpected, intentional: intentionalCount, onlineNotHashing };
}
function anyRigOffline(data) {
const s = farmRigOfflineState(data);
return s.offline > 0;
}
function farmHashrateStatus(data, feedAgeMin) {
if (!data || typeof data !== "object") return "red";
if (feedAgeMin == null || feedAgeMin > fvStaleLimit()) return "red";
const s = farmRigOfflineState(data);
if (s.missing || s.unexpected > 0 || s.onlineNotHashing) return "red";
const farmPh = num(data.farm_ph);
if (farmPh == null) return "red";
const rigs = data.rigs || {};
const anyOnline = FARM_RIG_KEYS.some(k => rigs[k] && rigs[k].online === true);
if (anyOnline && farmPh <= 0) return "red";
if (s.intentional > 0) return "yellow";
return "green";
}
function farmHashrateColor(data, feedAgeMin) {
const st = farmHashrateStatus(data, feedAgeMin);
if (st === "green") return C.greenBright;
if (st === "yellow") return C.amber;
return C.red;
}
function solarKwColor(data, feedAgeMin) {
const neutral = new Color("#F2CC60");
if (!data) return neutral;
const c = String(data.solar_color || "").toLowerCase();
if (c === "green") return C.greenBright;
if (c === "yellow") return C.amber;
if (c === "red") return C.red;
return neutral;
}
function batterySlotDisplay(data, bankKey, nightRun) {
const isDay = data && data.weather_is_day === true;
if (isDay) {
const text = data[bankKey + "_full_text"];
const hours = num(data[bankKey + "_hours_to_full"]);
if (text) {
let color = C.blue;
if (String(text) === "Full") color = C.greenBright;
else if (/not full|not charging|no soc/i.test(String(text))) color = C.amber;
else if (hours != null && hours > 6) color = C.amber;
return { text: String(text), color: color, estimated: true };
}
return { text: "", color: C.dim, estimated: false };
}
if (!nightRun || !nightRun.estimated) return { text: "", color: C.dim, estimated: false };
return nightRun;
}
function clearRecoveredOfflineAlert(data) {
if (!data || typeof data !== "object") return data;
const text = String(data.alert_text || "");
const looksOffline = /\boffline\b/i.test(text) || /\bstopped\b/i.test(text) || /rigs online/i.test(text);
if (!looksOffline) return data;
const s = farmRigOfflineState(data);
if (s.missing || s.offline > 0) return data;
const rigs = data.rigs || {};
const allOnline = FARM_RIG_KEYS.every(k => rigs[k] && rigs[k].online === true);
if (!allOnline) return data;
data.alert_text = "All clear";
data.alert_level = "none";
return data;
}
const ALERT_RIG_SHORT_W = { yurt: "YURT", printroom: "PRINT", wildcat1: "W1", wildcat2: "W2" };
function rigIntentionalOff(data, key) {
const rigs = (data && data.rigs) || {};
const d = rigs[key] || {};
if (d.online !== false) return false;
const intentional = Array.isArray(data && data.intentional_stopped_rigs) ? data.intentional_stopped_rigs : [];
const unexpected = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : [];
if (d.stop_kind === "unexpected" || unexpected.indexOf(key) >= 0) return false;
return d.stop_kind === "intentional" || intentional.indexOf(key) >= 0 || d.power_off === true || d.manual_hold === true;
}
function hiveosIssueRigKeys(data) {
const rigs = (data && data.rigs) || {};
const listed = Array.isArray(data && data.hiveos_issue_rigs) ? data.hiveos_issue_rigs : [];
return FARM_RIG_KEYS.filter(k => {
const d = rigs[k] || {};
return d.online === true && (d.hiveos_issue === true || d.hiveos_offline_mining === true || listed.indexOf(k) >= 0);
});
}
function hiveosIssueAlertText(keys) {
return "HiveOS issue: " + keys.map(k => ALERT_RIG_SHORT_W[k] || k).join(", ") + " still mining";
}
function smartenAlertBar(data) {
if (!data || typeof data !== "object") return data;
const text = String(data.alert_text || "");
const looksOffline = /\boffline\b/i.test(text) || /\bstopped\b/i.test(text) || /rigs online/i.test(text);
if (!looksOffline) return data;
const rigs = data.rigs || {};
const hive = hiveosIssueRigKeys(data);
const shortToKey = { YURT: "yurt", PRINT: "printroom", "PRINT ROOM": "printroom", W1: "wildcat1", W2: "wildcat2" };
const parts = text.split(/\s+\u00b7\s+/).map(x => x.trim()).filter(Boolean);
const kept = [];
let dropped = false;
let namedUnexpected = false;
for (const part of parts) {
const m = part.match(/^(YURT|PRINT ROOM|PRINT|W1|W2)\b.*\b(offline|stopped)\b/i);
if (!m) {
if (/rigs online/i.test(part)) {
const anyUnexpected = FARM_RIG_KEYS.some(k => (rigs[k] || {}).online === false && !rigIntentionalOff(data, k));
if (!anyUnexpected) { dropped = true; continue; }
}
kept.push(part);
continue;
}
const key = shortToKey[m[1].toUpperCase()];
if (rigIntentionalOff(data, key) || hive.indexOf(key) >= 0 || (rigs[key] || {}).online === true) {
dropped = true;
continue;
}
namedUnexpected = true;
kept.push(part);
}
if (!dropped) return data;
if (kept.length) {
data.alert_text = kept.join(" \u00b7 ");
if (!namedUnexpected && !kept.some(p => /\boffline\b|\bstopped\b/i.test(p))) {
}
return data;
}
if (hive.length) {
data.alert_text = hiveosIssueAlertText(hive);
data.alert_level = "warn";
return data;
}
data.alert_text = "All clear";
data.alert_level = "none";
return data;
}
function bankRateDisplay(data, bankKey) {
const rate = num(data ? data[bankKey + "_batt_rate_kw"] : null);
const dir = String((data && data[bankKey + "_batt_direction"]) || "");
if (rate == null || !dir) return { text: "rate n/a", color: C.dim, estimated: false, dir: "" };
const mag = Math.round(Math.abs(rate) * 1000) + "W";
const fmtH = (h) => (h < 10 ? h.toFixed(1) : String(Math.round(h))) + "h";
let arrow = "";
let color = C.muted;
let time = "";
if (dir === "charging") {
arrow = "↑";
color = C.greenBright;
const t = String(data[bankKey + "_rate_time_text"] || "");
const h = num(data[bankKey + "_rate_hours_to_full"]);
if (t === "Full" || (h != null && h <= 0)) time = "Full";
else if (/not full/i.test(t)) time = "n/full";
else if (h != null) time = fmtH(h);
else time = "—";
} else if (dir === "discharging") {
arrow = "↓";
color = C.blue;
const h = num(data[bankKey + "_hours_to_empty"]);
time = h != null ? fmtH(h) : "—";
if (h != null && h <= 1.5) color = C.red;
else if (h != null && h <= 3) color = C.amber;
} else {
time = "steady";
}
return { text: arrow + mag + (time ? " " + time : ""), color: color, estimated: true, dir: dir };
}
function printTrendDisplay(data, trend) {
if (trend !== "+") return trend;
const pr = (data && data.rigs && data.rigs.printroom) || {};
const off = pr.power_off === true || pr.online === false;
const discharging = String((data && data.printroom_batt_direction) || "") === "discharging";
if (off || discharging) return "";
return trend;
}
function wildcatVoltageInfo(data) {
data = data || {};
const now = Date.now();
const parse = v => {
const t = v ? Date.parse(v) : NaN;
return isFinite(t) ? t : null;
};
const eg4 = data.eg4_readings && typeof data.eg4_readings === "object" ? data.eg4_readings : {};
let eg4Times = [];
for (const key of ["wildcat1", "wildcat2"]) {
const r = eg4[key];
if (r && num(r.battery_v) != null) {
const t = parse(r.read_iso);
if (t != null) eg4Times.push(t);
}
}
const explicit = parse(data.wildcat_eg4_v_iso);
const eg4Time = explicit != null ? explicit : (eg4Times.length ? Math.min(...eg4Times) : null);
const shuntTime = parse(data.wildcat_shunt_v_iso);
const shuntV = num(data.wildcat_shunt_v);
const stale = eg4Time == null || now - eg4Time > 60 * 60 * 1000;
const original = num(data.wildcat_v_num) ?? num(data.wildcat_v);
const useShunt = stale && shuntV != null && shuntTime != null && (eg4Time == null || shuntTime > eg4Time);
return { volts: useShunt ? shuntV : original, stale, eg4Time, shuntTime };
}
function wildcatTrendDisplay(data, trend) {
data = data || {};
const info = wildcatVoltageInfo(data);
const rate = num(data.wildcat_batt_rate_kw);
const dir = String(data.wildcat_batt_direction || "");
const amps = num(data.wildcat_shunt_amps);
const shuntCurrent = amps != null && info.shuntTime != null &&
(Date.now() - info.shuntTime <= 60 * 60 * 1000 || info.eg4Time == null || info.shuntTime >= info.eg4Time);
const discharging = dir === "discharging" || (rate != null && rate < 0) || (shuntCurrent && amps < 0);
if (discharging || info.stale) return "";
const charging = (dir === "charging" || (rate != null && rate > 0) || (shuntCurrent && amps > 0)) &&
!(shuntCurrent && amps === 0 && !(rate > 0));
if (trend === "+" && !charging) return "";
return trend;
}
function runtimeDisplay(hours, etaText, cutLabel) {
const h = num(hours);
if (h == null) return { text: cutLabel + " cut", color: C.dim, estimated: false };
let text = etaText ? String(etaText) : "~" + h.toFixed(1) + "h to " + cutLabel;
let color = C.blue;
if (h <= 1.5) color = C.red;
else if (h <= 3) color = C.amber;
return { text: text, color: color, estimated: true };
}
function powerSaveDisplay(data) {
const goalText = String(data.power_save_text || "");
const phase = String(data.power_save_phase || "");
if (phase === "reduce") {
const startIso = data.power_save_start_iso || data.power_save_reduce_latest_iso;
const start = startIso ? new Date(startIso).getTime() : NaN;
if (!isFinite(start)) return { text: "\u26a1 " + (goalText || "Reduce"), color: C.amber };
const msLeft = start - Date.now();
if (data.power_save_active === true || msLeft <= 0) return { text: "\u26a1 Reduce NOW", color: C.amber };
const totalMin = Math.floor(msLeft / 60000);
const totalH = Math.floor(totalMin / 60);
const d = Math.floor(totalH / 24);
const h = totalH % 24;
let label;
if (d > 0) label = "Reduce " + d + "d " + h + "h";
else if (totalH >= 1) label = "Reduce " + totalH + "h";
else label = "Reduce " + totalMin + "m";
return { text: "\u26a1 " + label, color: msLeft <= 24 * 3600 * 1000 ? C.amber : C.blue };
}
if (phase !== "reduce" && (data.power_save_feasible === false || /can.t full mon/i.test(goalText))) {
return { text: "⚡ Save NOW", color: C.red };
}
if (goalText === "Full Mon OK") {
return { text: "⚡ Full Mon OK", color: C.green };
}
const startIso = data.power_save_start_iso;
const reason = String(data.power_save_reason || "");
const day = reason ? reason.split(" ")[0] : "";
const nowWord = "\u26a1 Save NOW" + (day && day !== "Clear" ? " (" + day + ")" : "");
if (!startIso) {
if (reason.indexOf("Clear") === 0 || String(data.power_save_text || "").indexOf("Clear") === 0) {
return { text: "\u2600\ufe0f Clear 7d+", color: C.green };
}
return { text: "\u26a1 Save \u2014", color: C.muted };
}
const start = new Date(startIso).getTime();
if (!isFinite(start)) return { text: "\u26a1 Save \u2014", color: C.muted };
const msLeft = start - Date.now();
if (data.power_save_active === true || msLeft <= 0) {
return { text: nowWord, color: C.amber };
}
const totalMin = Math.floor(msLeft / 60000);
const totalH = Math.floor(totalMin / 60);
const d = Math.floor(totalH / 24);
const h = totalH % 24;
let label;
if (d > 0) label = "Save " + d + "d " + h + "h";
else if (totalH >= 1) label = "Save " + totalH + "h";
else label = "Save " + totalMin + "m";
const soon = msLeft <= 24 * 3600 * 1000;
return { text: "\u26a1 " + label, color: soon ? C.amber : C.blue };
}
const prlVolumePromise = loadPrlVolume();
const quantusSellPromise = loadQuantusSellSignal();
const prlSliceTrendPromise = loadPrlSliceTrend();
const FARM_VIEW_SUMMARY = "summary24";
const FARM_VIEW_ALERT = "alert";
const FARM_VIEW_PRLNET = "prlnet";
function farmViewRequested() {
try {
if (config.runsInWidget || !ALERT_LAUNCH_PARAMS) return "";
const v = String(ALERT_LAUNCH_PARAMS.view || "");
if (v === FARM_VIEW_SUMMARY || v === FARM_VIEW_ALERT || v === FARM_VIEW_FLOW || v === FARM_VIEW_MINE || v === FARM_VIEW_PRLNET) return v;
} catch (e) {}
return "";
}
function farmViewUrl(view) {
return "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&view=" + view;
}
function farmBarIsAllClear(alert) {
const bare = String((alert && alert.text) || "").replace(/^[\u26a0\u2713\s]+/, "").trim();
return !bare || /^all clear$/i.test(bare);
}
function pfn(v){return typeof v==="number"&&isFinite(v)?v:null;}
function pfCap(b,k){var c=pfn(b&&b.capacity_kwh);return c!==null&&c>0?c:({wildcat:60,printroom:90,yurt:27.3})[k];}
function pfVolt(b,k){var v=pfn(b&&b.voltage_v);if(v===null||!b||!isFinite(Date.parse(b.voltage_iso||"")))return null;if(b.voltage_source&&b.voltage_source!=="shunt"&&b.voltage_source!=="eg4")return null;return (k==="yurt"?v>=24&&v<=48:v>=36&&v<=64)?v:null;}
function pfTime(ms){try{var d=new Date(ms);return new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",weekday:"short"}).format(d)+" "+new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hour:"numeric",minute:"2-digit",hour12:true}).format(d);}catch(e){return null;}}
function pfNormalize(d){
 var g=d&&d.generator;if(!g||typeof g!=="object"||Array.isArray(g))return;
 var l=pfn(g.fuel_left_gal),b=pfn(g.running===true?g.burn_gal_h:g.projection_burn_gal_h);
 var h=l!==null&&b!==null&&b>0?Math.max(0,l)/b:null;
 if(g.running===true){
  if(h!==null){
   var u=Date.parse(g.updated_iso||d.updated_iso||""),e=Date.parse(g.empty_at_iso||"");
   g.hours_left=h;g.empty_runtime_h=h;
   if(isFinite(u)){
    var calc=u+h*3600000;
    if(!isFinite(e)||Math.abs(e-calc)>120000||!g.empty_at_pt){g.empty_at_iso=new Date(calc).toISOString();g.empty_at_pt=pfTime(calc);}
   }else if(isFinite(e)){g.empty_at_pt=pfTime(e);}
  }else{g.hours_left=null;g.empty_runtime_h=null;g.empty_at_iso=null;g.empty_at_pt=null;}
 }else{
  if(h!==null)g.empty_runtime_h=h;
  g.hours_left=null;g.empty_at_iso=null;g.empty_at_pt=null;
 }
}
function pfYurt(d){
 d=d||{};var y=(d.rigs||{}).yurt||{},r=((d.power_flow||{}).rigs||{}).yurt||{};
 if(d.powerflow_yurt_hold===true||d.yurt_hold===true||(d.yurt_hold&&d.yurt_hold.active))return false;
 return y.online===true&&y.stop_kind!=="intentional"&&r.online!==false&&["hold","stopped","offline","off"].indexOf(r.state)<0;
}
function pfAfter(d){
 d=d||{};var g=d.generator||{},p=d.power_flow||{},ps=p.power_station||{},on=pfYurt(d);
 if(typeof g.after_shutdown_text==="string"&&g.after_shutdown_text){
  if(on||!/yurt rig|170hx|mining rig/i.test(g.after_shutdown_text)){
   var atxt=g.after_shutdown_text.replace(/^After shut-off, batteries carry /,"").replace(/^Batteries carry /,"");
   return (g.running===false?"Batteries carry ":"After shut-off, batteries carry ")+atxt;
  }
 }
 var a=["the house"];
 if(pfn(ps.heat_pump_kw)===null||ps.heat_pump_kw>0.02)a.push("the yurt heat pump");
 a.push("the idle loads");
 if(d.powerflow_gaming&&d.powerflow_gaming.active)a.push("the gaming PCs");
 if(on)a.push("the Yurt rig");
 var c=p.shed_charger||{};
 if(c.on===true&&(pfn(c.ac_kw)||0)>0.02)a.push("the Hot Water Shed charger");
 return (g.running===false?"Batteries carry ":"After shut-off, batteries carry ")+a.slice(0,-1).join(", ")+" and "+a[a.length-1]+".";
}
function pfClean(d,t){return t&&(!pfYurt(d))&&/yurt rig|170hx|yurt stop|yurt restart|mining rig/i.test(String(t))?"":t;}
function pfMoney(v){return pfn(v)===null?"n/a":"$"+v.toFixed(2);}
function pfPlay(d){var p=d&&d.powerflow_gaming;return p&&p.ended?"Gaming ended at "+(p.last_end_pt||"last session"):"";}
function pfGameLine(d,at){
 var p=d&&d.powerflow_gaming;
 if(p&&p.ended)return pfPlay(d)+" PT";
 if(p&&p.active)return "Gaming now ("+Number(p.pcs||0)+" PCs): covered by the generator"+(at?" until "+at:"");
 if(p)return "Gaming PCs off";
 return "Gaming tonight: covered by the generator"+(at?" until "+at:"");
}
function pfPlayerName(v){v=String(v||"Player");return /3080|2080|3070|3008wfp|dell|rtx/i.test(v)?"Player":v;}
function pfCostLines(d){
 var g=d&&d.generator,a=[];
 if(!g||pfn(g.gaming_cost_session_usd)===null)return a;
 if(!(pfn(g.gaming_kwh_session)>0))return a;
 a.push("Gaming cost "+pfMoney(g.gaming_cost_session_usd)+": "+g.gaming_kwh_session.toFixed(2)+(pfn(g.output_kwh_session)!==null?" of "+g.output_kwh_session.toFixed(2):"")+" kWh (PC energy only)");
 if(typeof g.gaming_players_text==="string"&&g.gaming_players_text){a.push(g.gaming_players_text);}else{
 (Array.isArray(g.gaming_per_pc)?g.gaming_per_pc:[]).forEach(function(p){
  a.push(pfPlayerName(p.label)+": "+pfMoney(p.cost_usd)+(pfn(p.kwh)!==null?" ("+p.kwh.toFixed(2)+" kWh, "+Number(p.hours||0).toFixed(2)+" h)":""));
 });
 }
 return a;
}
function pfCostHtml(d){
 var a=pfCostLines(d);if(!a.length)return "";
 return "<div class='pf-gaming-cost' style='grid-column:1/-1;width:100%;box-sizing:border-box;display:flex;flex-wrap:wrap;gap:3px 16px;align-items:center;margin:6px 0;padding:6px 8px;background:#10151d;border-radius:6px;font-size:12px;line-height:1.35;color:#c9d1d9'>"+
 a.map(function(t,i){return "<div"+(i===0?" style='font-weight:700;color:#e6edf3'":"")+">"+fvEsc(t)+"</div>";}).join("")+
 "<div style='color:#9ca7b3;font-size:11px'>Includes propane, oil, wear and tax. Excludes battery charging.</div></div>";
}
function pfAddCost(lines,d,running){
 var p=d&&d.powerflow_gaming;
 for(var i=lines.length-1;i>=0;i--){
  var t=lines[i].t||"";
  if(p&&/covered by the generator/.test(t)){
   if(!p.active){lines.splice(i,1);}else{lines[i]={t:pfGameLine(d,d.generator&&d.generator.stop_at_pt),c:lines[i].c,s:lines[i].s,w:lines[i].w};}
  }else if(!pfYurt(d)&&/yurt rig|170hx|yurt stop/i.test(t)){lines.splice(i,1);}
 }
 if(p&&p.ended)lines.unshift({t:pfGameLine(d,null),c:"#c9d1d9",s:11,w:700});
 pfCostLines(d).forEach(function(t){lines.push({t:t,c:"#c9d1d9",s:10.5,w:500});});
 if(pfCostLines(d).length)lines.push({t:"Full operating cost per kWh; battery charging excluded.",c:"#9ca7b3",s:9.5,w:500});
}
function pfNow(d,key){var b=d&&d.power_flow&&d.power_flow.banks&&d.power_flow.banks[key];return b&&pfn(b.soc_pct)!==null?b.soc_pct.toFixed(1)+"%":"n/a";}
function fvEsc(s) {
return String(s == null ? "" : s).replace(/&/g, "\u0026amp;").replace(/</g, "\u0026lt;").replace(/>/g, "\u0026gt;").replace(/"/g, "&" + "quot;");
}
function fvNum(v, d, suffix) {
const n = num(v);
if (n == null) return "\u2014";
return n.toFixed(d) + (suffix || "");
}
function fvMoney(v) {
const n = num(v);
return n == null ? "\u2014" : "$" + n.toFixed(2);
}
function fvDur(min) {
const n = num(min);
if (n == null) return "\u2014";
const h = Math.floor(n / 60), m = Math.round(n % 60);
return h > 0 ? h + "h " + (m < 10 ? "0" : "") + m + "m" : m + "m";
}
const FV_CSS = "body{margin:0;background:#0d1117;color:#e6edf3;font-family:-apple-system,system-ui,sans-serif;font-size:15px;-webkit-text-size-adjust:100%}" +
".wrap{padding:18px 14px 40px;max-width:520px;margin:0 auto}" +
"h1{font-size:22px;margin:0 0 2px}.sub{color:#8b949e;font-size:13px;margin-bottom:14px}" +
".card{background:#161b22;border:1px solid #30363d;border-radius:14px;padding:12px 12px 10px;margin:0 0 12px}" +
".card h2{font-size:15px;margin:0 0 8px;letter-spacing:.2px}" +
".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}" +
".grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}" +
".kpi{background:#0d1117;border-radius:10px;padding:8px 9px}" +
".kpi .l{color:#8b949e;font-size:11px}.kpi .v{font-size:18px;font-weight:600;margin-top:2px}" +
".g{color:#3fb950}.y{color:#d29922}.r{color:#ff7b72}.b{color:#58a6ff}.m{color:#8b949e}" +
"table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px}" +
"th{color:#8b949e;font-weight:500;text-align:right;padding:4px 2px;border-bottom:1px solid #30363d}" +
"td{text-align:right;padding:6px 2px;border-bottom:1px solid #21262d;white-space:nowrap}" +
"th:first-child,td:first-child{text-align:left}" +
".row{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #21262d;font-size:14px}" +
".row:last-child{border-bottom:0}.row .m{font-size:12px}" +
".ev{display:flex;gap:10px;padding:5px 0;border-bottom:1px solid #21262d;font-size:13.5px}.ev:last-child{border-bottom:0}" +
".ev .t{color:#8b949e;min-width:92px;white-space:nowrap}" +
".note{color:#8b949e;font-size:11.5px;margin-top:6px;line-height:1.35}" +
".btn{display:block;text-align:center;padding:12px;border-radius:12px;margin:10px 0 0;font-weight:600;text-decoration:none;font-size:15px}" +
".btn.act{background:#1f3b5c;color:#79c0ff;border:1px solid #388bfd66}" +
".btn.sum{background:#12261a;color:#3fb950;border:1px solid #238636}" +
".btn.back{background:#21262d;color:#c9d1d9;border:1px solid #30363d}" +
".lvl{display:inline-block;font-size:11px;font-weight:700;padding:2px 7px;border-radius:8px;margin-right:6px;vertical-align:1px}" +
".lvl.crit{background:#5c1a1b;color:#ff7b72}.lvl.warn{background:#4a3410;color:#d29922}.lvl.info{background:#1b4332;color:#56d364}" +
".alert h3{font-size:16px;margin:0 0 6px}.lab{color:#8b949e;font-size:11.5px;text-transform:uppercase;letter-spacing:.4px;margin-top:8px}" +
"ul{margin:4px 0 0 18px;padding:0}li{margin:3px 0;line-height:1.35}" +
".rd{font-size:13px;color:#c9d1d9}";
function fvPage(title, body) {
return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>" +
"<title>" + fvEsc(title) + "</title><style>" + FV_CSS + "</style></head><body><div class='wrap'>" + body + "</div></body></html>";
}
function fvKpi(label, value, cls) {
return "<div class='kpi'><div class='l'>" + fvEsc(label) + "</div><div class='v " + (cls || "") + "'>" + value + "</div></div>";
}
function buildSummary24Html(data, acceptedPct) {
const s = data && data.summary_24h;
if (!s || typeof s !== "object") {
return fvPage("Last 24 hours", "<h1>Last 24 hours</h1><div class='sub'>Feed from " + fvEsc(data && data.updated_pt || "?") + "</div>" +
"<div class='card'>The 24-hour summary is not in the published feed yet. Tap the blue refresh button on the widget in a few minutes.</div>" +
"<a class='btn back' href='farmview://close'>Done</a>");
}
const m = s.mining || {};
const so = s.solar || {};
let h = "<h1>Last 24 hours</h1><div class='sub'>" + fvEsc(s.from_pt || "") + " \u2192 " + fvEsc(s.built_pt || "") +
" PT \u00b7 feed " + fvEsc(data.updated_pt || "?") + "</div>";
h += "<div class='card'><h2>\u26cf\ufe0f Mining</h2><div class='grid'>";
h += fvKpi("Farm avg hashrate 24h", fvNum(m.avg_ph, 2, " PH/s"), "b");
h += fvKpi("Uptime 24h (rig-hours)", fvNum(m.uptime_pct, 1, "%"));
h += fvKpi("PRL mined 24h", fvNum(m.prl, 1, " PRL"), "g");
h += fvKpi("Earned 24h", fvMoney(m.usd), "g");
h += fvKpi("Lost 24h", fvMoney(m.lost_usd), "y");
h += fvKpi("Accepted shares 24h", acceptedPct == null ? "\u2014" : (Math.floor(acceptedPct * 100 + 1e-8) / 100).toFixed(2) + "%", "g");
h += "</div>";
h += "<table><tr><th>Rig</th><th>Avg PH/s</th><th>Up</th><th style='padding-left:10px;padding-right:8px'>Mode</th><th>kWh</th><th>Mined</th><th>Lost</th></tr>";
for (const r of (Array.isArray(m.rigs) ? m.rigs : [])) {
const up = num(r.up_pct);
const upCls = up == null ? "" : up >= 99 ? "g" : up >= 90 ? "y" : "r";
const causeKind = String(r.cause_kind || ({"eco mode":"eco","unplanned downtime":"outage"}[r.cause] || ""));
const causeEco = causeKind === "eco" && !!r.cause && r.cause !== "none";
const causeText = r.cause === "none" ? "" : (r.cause || "");
const upText = up == null ? "—" : (up > 0 && Math.round(up) === 0 ? "<1" : (up < 100 && Math.round(up) === 100 ? "99" : String(Math.round(up)))) + "%";
h += "<tr><td>" + fvEsc(r.n) + "</td><td>" + fvNum(r.avg_ph, 3) + "</td><td class='" + upCls + "'>" + upText +
"</td><td style='white-space:normal;font-size:11px;padding-left:10px;padding-right:8px'>" + fvEsc(r.mode || "\u2014") + "</td><td>" + fvNum(r.kwh, 1) + "</td><td>" + fvMoney(r.usd) +
"<div class='m' style='font-size:10.5px'>" + fvNum(r.prl, 1, " PRL") + "</div></td><td class='" + (causeEco ? "g" : causeKind === "outage" ? "r" : "y") + "'>" + fvMoney(r.lost_usd) +
"<div class='" + (causeEco ? "g" : causeKind === "outage" ? "r" : "m") + "' style='font-size:10.5px;white-space:normal'>" + (causeEco ? "🍃 " : "") + fvEsc(causeText) + "</div></td></tr>";
}
h += "</table>";
h += "<div class='grid' style='margin-top:8px'>";
h += fvKpi("Farm energy used today", fvNum(m.kwh, 1, " kWh"));
h += fvKpi("Efficiency 24h", fvNum(m.eff_th_w, 2, " TH/W"));
h += fvKpi("Earned per kWh", m.earn_per_kwh == null ? "\u2014" : "$" + Number(m.earn_per_kwh).toFixed(3));
h += fvKpi("SDG&E rate / cost", (m.sdge_rate == null ? "\u2014" : "$" + Number(m.sdge_rate).toFixed(3)) + " <span class='m' style='font-size:12px'>" + fvMoney(m.sdge_cost) + "</span>");
h += "</div><div class='note'>kWh is HiveOS energy used since midnight. Lost $ compares each rig with its normal full-power hashrate. Per-rig mined $ is the pool's 24h payout split by each rig's actual 24h hashrate contribution (average hashrate and uptime).</div></div>";
h += "<div class='card'><h2>\u2600\ufe0f Solar harvested</h2><div class='grid'>";
h += fvKpi("Homestead today", fvNum(so.today_kwh, 1, " kWh"), "y");
h += fvKpi("Wildcat last 24h (EG4)", fvNum(so.wc_24h_kwh, 1, " kWh"), "y");
h += "</div><div style='margin-top:6px'>";
h += "<div class='row'><span>Wildcat today (EG4 exact)</span><b>" + fvNum(so.wc_today_kwh, 1, " kWh") + "</b></div>";
h += "<div class='row'><span>Print Room / Power Station today</span><b>\u2248" + fvNum(so.pr_today_kwh, 1, " kWh") + "</b></div>";
h += "<div class='row'><span>Yurt / Hot Water Shed today</span><b>\u2248" + fvNum(so.yurt_today_kwh, 1, " kWh") + "</b></div>";
h += "<div class='row'><span>Wildcat peak solar today</span><b>" + fvNum(so.wc_peak_kw, 2, " kW") + " <span class='m'>" + fvEsc(so.wc_peak_pt || "") + "</span></b></div>";
if (so.pr_peak_kw != null) h += "<div class='row'><span>Power Station peak solar today</span><b>" + fvNum(so.pr_peak_kw, 2, " kW") + " <span class='m'>" + fvEsc(so.pr_peak_pt || "") + "</span></b></div>";
if (so.yurt_peak_kw != null) h += "<div class='row'><span>Hot Water Shed peak solar today</span><b>" + fvNum(so.yurt_peak_kw, 2, " kW") + " <span class='m'>" + fvEsc(so.yurt_peak_pt || "") + "</span></b></div>";
h += "</div>";
h += "<table><tr><th>Battery</th><th>Now</th><th>24h ago</th><th>Low</th><th>High</th></tr>";
for (const b of (Array.isArray(so.banks) ? so.banks : [])) {
const ago = b.ago == null ? "\u2014" : Math.round(b.ago) + "%<div class='m' style='font-size:10.5px'>" + fvEsc((b.ago_day === "yday" ? "yday " : "") + (b.ago_pt || "")) + "</div>";
const low = b.low == null ? "\u2014" : Math.round(b.low) + "%<div class='m' style='font-size:10.5px'>" + fvEsc(b.low_pt || "") + "</div>";
const high = b.high == null ? "\u2014" : Math.round(b.high) + "%<div class='m' style='font-size:10.5px'>" + fvEsc(b.high_pt || "") + "</div>";
h += "<tr><td>" + fvEsc(b.n) + "</td><td><b>" + (b.now == null ? "\u2014" : Math.round(b.now) + "%") + "</b></td><td>" + ago + "</td><td>" + low + "</td><td>" + high + "</td></tr>";
}
h += "</table><div class='note'>24h ago, low and high come from the shunt gauge readings logged in the window (low/high are the lowest/highest logged readings).</div>";
h += "<div style='margin-top:6px'>";
const shedChg = num(so.shed_charger_today_kwh ?? s.shed_charger_today_kwh);
if (shedChg != null) {
h += "<div class='row'><span>PS \u2192 shed charger</span><b><span class='m'>\u2248" + fvNum(shedChg, 1, " kWh") + " today</span></b></div>";
}
h += "<div class='row'><span>\u26a1\u2192 Power Transfer on-time</span><b>" + fvDur(so.xfer_on_min) + " <span class='m'>\u2248" + fvNum(so.xfer_kwh, 1, " kWh") + (so.xfer_energy_basis === "received_at_power_station" ? " received" : "") + "</span>" + (so.xfer_on_now ? " <span class='g'>ON</span>" : "") + "</b></div>";
if (s.propane_equiv_usd !== undefined) {
const propPrice = num(s.propane_usd_per_gal);
const propRate = num(s.propane_kwh_per_gal);
h += "<div class='row'><span>Propane equivalent \u2248 " + fvMoney(s.propane_equiv_usd) +
" (\u2248" + fvNum(s.propane_equiv_gal, 2) + " gal at " + fvMoney(propPrice) + ", " +
fvEsc(propRate == null ? "\u2014" : String(propRate)) + " kWh/gal)</span></div>";
}
if (s.propane_combined_24h_usd !== undefined) {
h += "<div class='row'><span>Power Transfer \u2248 " + fvMoney(s.propane_equiv_usd) +
" (" + fvNum(s.propane_equiv_gal, 2, " gal") + ", " +
fvNum(s.power_transfer_24h_generator_h, 1, " h generator") + ")</span></div>";
h += "<div class='row'><span>Solar water heating \u2248 " + fvMoney(s.water_propane_equiv_24h_usd) +
" (" + fvNum(s.water_propane_equiv_24h_gal, 3, " gal propane") + ")" +
"<div class='m' style='font-size:11.5px'>" + fvNum(s.h2o_heater_24h_kwh, 2, " kWh") +
" at " + fvEsc(String(num(s.water_propane_kwh_per_gal) ?? "\u2014")) +
" kWh per gallon of propane for the tankless water heater.</div></span></div>";
h += "<div class='row'><b>Combined propane saved, 24h \u2248 " + fvMoney(s.propane_combined_24h_usd) +
" (" + fvNum(s.propane_combined_24h_gal, 2, " gal") + ")</b></div>";
}
if (num(s.power_transfer_lifetime_kwh) != null) {
const propDate = (value) => {
const raw = String(value || "");
const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
return parts ? months[Number(parts[2]) - 1] + " " + Number(parts[3]) + ", " + parts[1] : raw;
};
const lifeDate = String(s.power_transfer_lifetime_since || data.power_transfer_lifetime_since || "");
const sinceLabel = propDate(lifeDate);
h += "<div class='row'><span>Lifetime since " + fvEsc(sinceLabel) + ": " +
fvNum(s.power_transfer_lifetime_kwh, 1, " kWh") + " \u2248 " +
fvNum(s.propane_equiv_lifetime_gal, 2, " gal") + " \u2248 " +
fvMoney(s.propane_equiv_lifetime_usd) + " \u2248 " +
fvNum(s.power_transfer_lifetime_generator_h, 1, " h generator runtime") +
"<div class='m' style='font-size:11.5px'>Power Transfer. Generator runtime assumes " +
fvEsc(String(num(s.generator_charge_kw) ?? "\u2014")) + " kW into the batteries.</div></span></div>";
if (s.propane_combined_lifetime_usd !== undefined) {
h += "<div class='row'><span>Lifetime solar water heating since " +
fvEsc(propDate(s.h2o_heater_lifetime_since)) + ": " +
fvNum(s.h2o_heater_lifetime_kwh, 1, " kWh") + " \u2248 " +
fvNum(s.water_propane_equiv_lifetime_gal, 3, " gal propane") + " \u2248 " +
fvMoney(s.water_propane_equiv_lifetime_usd) + "</span></div>";
h += "<div class='row'><b>Lifetime combined propane saved \u2248 " +
fvMoney(s.propane_combined_lifetime_usd) + " (" +
fvNum(s.propane_combined_lifetime_gal, 2, " gal") + ")</b></div>";
}
}
h += "<div class='row'><span>\ud83d\udca7 H2O Heater on-time</span><b>" + fvDur(so.h2o_on_min) + " <span class='m'>\u2248" + fvNum(so.h2o_kwh, 1, " kWh") + "</span>" + (so.h2o_on_now ? " <span class='g'>ON</span>" : "") + "</b></div>";
const boosts = Array.isArray(so.boosts) ? so.boosts : [];
h += "<div class='row'><span>Wildcat boost (160\u2192250W)</span><b>" + (boosts.length ? boosts.map(b => fvEsc(b.start) + "\u2013" + fvEsc(b.end || "now") + " <span class='m'>" + fvDur(b.min) + "</span>").join("<br>") : "none") + "</b></div>";
h += "</div><div class='note'>\u2248 marks estimates: Print Room and Yurt solar from shunt readings, transfer kWh from Wildcat 1 EPS load" + (so.xfer_energy_basis === "received_at_power_station" ? " less transfer losses (energy received by the Power Station)" : "") + ", heater at 2.25 kW.</div></div>";
const net = num(s.net_kwh);
h += "<div class='card'><h2>\u2696\ufe0f Net energy today</h2><div class='grid3'>";
h += fvKpi("Solar in", fvNum(so.today_kwh, 1, " kWh"), "y");
h += fvKpi("Mining used", fvNum(m.kwh, 1, " kWh"));
h += fvKpi("Net", net == null ? "\u2014" : (net >= 0 ? "+" : "\u2212") + Math.abs(net).toFixed(1) + " kWh", net == null ? "" : net >= 0 ? "g" : "r");
h += "</div><div class='note'>Since midnight. Other loads (transfer, heater, shed loads) are not subtracted.</div></div>";
h += "<div class='card'><h2>\ud83d\udd52 Notable events</h2>";
const evs = Array.isArray(s.events) ? s.events : [];
if (!evs.length) h += "<div class='m'>No logged events in the last 24 hours.</div>";
for (const e of evs) h += "<div class='ev'><span class='t'>" + fvEsc(e.t) + "</span><span>" + fvEsc(e.e) + "</span></div>";
h += "</div>";
h += "<a class='btn back' href='farmview://close'>Done</a>";
return fvPage("Last 24 hours", h);
}
function fvAlertFallback(data, shownText) {
const t = String(shownText || (data && data.alert_text) || "Alert");
return { level: String((data && data.alert_level) || "warn"), title: t, wrong: t, readings: [], why: "", fixes: [] };
}
function buildAlertHtml(data, shownText, extra, actions) {
let list = data && Array.isArray(data.alerts_detail) ? data.alerts_detail.slice() : [];
const shown = String(shownText || "").replace(/^[\u26a0\u2713\s]+/, "").trim();
list = list.filter(a => {
const mm = String(a && a.title || "").match(/^(Yurt|Print Room|Wildcat 1|Wildcat 2) offline$/);
if (!mm) return true;
const key = { "Yurt": "yurt", "Print Room": "printroom", "Wildcat 1": "wildcat1", "Wildcat 2": "wildcat2" }[mm[1]];
const r = (data.rigs || {})[key] || {};
return r.online === false && !rigIntentionalOff(data, key);
});
for (const x of (extra || [])) list.push(x);
if (!list.length) list.push(fvAlertFallback(data, shown));
let h = "<h1>Farm alerts</h1><div class='sub'>Bar shows: " + fvEsc(shown || "?") + " \u00b7 feed " + fvEsc((data && data.updated_pt) || "?") + "</div>";
list.forEach((a, i) => {
const lvl = ["crit", "warn", "info"].indexOf(String(a.level)) >= 0 ? String(a.level) : "warn";
h += "<div class='card alert'><h3><span class='lvl " + lvl + "'>" + lvl.toUpperCase() + "</span>" + fvEsc(a.title || "Alert") + "</h3>";
if (a.wrong) h += "<div>" + fvEsc(a.wrong) + "</div>";
const rd = Array.isArray(a.readings) ? a.readings.filter(Boolean) : [];
if (rd.length) {
h += "<div class='lab'>Key readings</div>";
for (const r of rd) h += "<div class='rd'>\u2022 " + fvEsc(r) + "</div>";
}
if (a.why) h += "<div class='lab'>Why it matters</div><div class='rd'>" + fvEsc(a.why) + "</div>";
const fx = Array.isArray(a.fixes) ? a.fixes.filter(Boolean) : [];
if (fx.length) {
h += "<div class='lab'>Suggested fixes</div><ul>";
for (const f of fx) h += "<li>" + fvEsc(f) + "</li>";
h += "</ul>";
}
if (a.action && a.action.kind) {
const idx = actions.length;
actions.push(a.action);
h += "<a class='btn act' href='farmview://action?i=" + idx + "'>" + fvEsc(a.action.label || "Take action") + " (asks to confirm)</a>";
}
h += "</div>";
});
for (const act of (extra && extra.actions) || []) {
const idx = actions.length;
actions.push(act);
h += "<a class='btn act' href='farmview://action?i=" + idx + "'>" + fvEsc(act.label) + " (asks to confirm)</a>";
}
h += "<a class='btn sum' href='farmview://summary'>See the last 24 hours of mining \u0026amp; solar</a>";
h += "<a class='btn back' href='farmview://close'>Done</a>";
return fvPage("Farm alerts", h);
}
const FARM_VIEW_FLOW = "flow";
function flowModel(data) {
const pf = data && data.power_flow && typeof data.power_flow === "object" ? data.power_flow : null;
const rigs = (data && data.rigs) || {};
const pt = (data && data.power_transfer && typeof data.power_transfer === "object") ? data.power_transfer : {};
const rigFallback = (key) => {
const d = rigs[key] || {};
let kw = num(d.power_w) != null ? num(d.power_w) / 1000 : num(d.power_kw);
let approx = false, state = "running";
if (d.power_off === true) { state = d.stop_reason === "manual_hold" ? "hold" : "off"; kw = 0; }
else if (d.online === false || d.miner_stopped === true) {
state = "stopped";
if (key === "wildcat1" && d.power_approx === true && num(d.power_standby_est_w) != null) { kw = num(d.power_standby_est_w) / 1000; approx = true; }
else if (kw == null || kw <= 0.02) kw = null;
}
return { kw: kw, approx: approx, state: state };
};
const bankFallback = (key, socKey) => ({
soc_pct: num(data[socKey]), rate_kw: num(data[key + "_batt_rate_kw"]), direction: data[key + "_batt_direction"] || "",
hours_to_empty: num(data[key + "_hours_to_empty"]), hours_to_full: num(data[key + "_rate_hours_to_full"]),
time_text: data[key + "_rate_time_text"] || null
});
if (pf) {
return {
solar: pf.solar || {}, banks: pf.banks || {}, rigs: pf.rigs || {}, transfer: pf.transfer || {},
charger: pf.shed_charger || {}, ps: pf.power_station || {}, heater: pf.heater || {}, source: "power_flow"
};
}
const wcPv = num(data.wildcat_total_pv_w) != null ? num(data.wildcat_total_pv_w) / 1000 : num(data.wildcat_pv_kw);
const prPv = num(data.printroom_pv_kw) ?? (num(data.printroom_pv_w) != null ? num(data.printroom_pv_w) / 1000 : null);
const yPv = num(data.yurt_pv_kw) ?? (num(data.yurt_pv_w) != null ? num(data.yurt_pv_w) / 1000 : null);
const tot = num(data.farm_pv_kw) ?? num(data.total_pv_kw);
const on = pt.is_on === true;
const adj = (data.power_transfer_rate_adjust && typeof data.power_transfer_rate_adjust === "object") ? data.power_transfer_rate_adjust : {};
const recv = on ? num(adj.received_kw) : 0;
const sent = on ? num(adj.sent_kw) : 0;
const banks = { wildcat: bankFallback("wildcat", "wildcat_soc_est_pct"), printroom: bankFallback("printroom", "printroom_soc_est_pct"), yurt: bankFallback("yurt", "yurt_soc_est_pct") };
const chgAc = num(data.shed_charger_ac_kw), chgDc = num(data.shed_charger_dc_kw);
const rr = { wildcat1: rigFallback("wildcat1"), wildcat2: rigFallback("wildcat2"), printroom: rigFallback("printroom"), yurt: rigFallback("yurt") };
let psLoad = null;
if (banks.printroom.rate_kw != null && (!on || recv != null)) psLoad = Math.max(0, (prPv || 0) + (recv || 0) - banks.printroom.rate_kw);
const house = (psLoad == null || chgAc == null) ? null : Math.max(0, psLoad - (rr.printroom.kw || 0) - chgAc);
const hOn = pt.h2o_heater_on === true;
return {
solar: { wildcat_kw: wcPv, printroom_kw: prPv, yurt_kw: yPv, total_kw: tot, night: (tot != null && tot <= 0.05) && data.weather_is_day === false, printroom_approx: true, yurt_approx: true },
banks: banks, rigs: rr,
transfer: { on: on, sent_kw: sent, received_kw: recv },
charger: { ac_kw: chgAc, dc_kw: chgDc },
ps: { load_kw: psLoad, house_kw: house },
heater: { on: hOn, kw: hOn ? 2.25 : 0, rated_kw: 2.25 },
source: "fallback"
};
}
function flowKw(kw, approx) {
const n = num(kw);
if (n == null) return "n/a";
const a = Math.abs(n);
const t = a < 1 ? Math.round(a * 1000) + "W" : a.toFixed(a < 10 ? 2 : 1).replace(/\.?0+$/, "") + " kW";
return (approx ? "\u2248" : "") + t;
}
function flowHours(h) {
const n = num(h);
if (n == null) return "";
return (n < 10 ? n.toFixed(1) : String(Math.round(n))) + "h";
}
function flowSocColor(soc) {
const n = num(soc);
if (n == null) return "#8b949e";
if (n >= 40) return "#3fb950";
if (n >= 20) return "#ffb020";
return "#ff6b6b";
}
function flowArrowDefs() {
return "<defs>" + ["#f2cc60", "#39d0d8", "#ff9f43", "#a78bfa", "#58a6ff", "#f472b6", "#56d4c8"].map(c => "<marker id='ah-" + c.slice(1) + "' viewBox='0 0 10 10' refX='7' refY='5' markerUnits='userSpaceOnUse' markerWidth='11' markerHeight='11' orient='auto'><path d='M0,0 L10,5 L0,10 z' fill='" + c + "'/></marker>").join("") + "</defs>";
}
function flowShedName(text, replacement) {
return String(text == null ? "" : text).replace(/\b(?:hot[ -]water|hw)[ -]shed\b|\bshed\b/gi, function(match) {
return /^shed$/i.test(match) ? (replacement || "Hot Water Shed") : match;
});
}
function shedCountdownTick(root, nowMs) {
var now = typeof nowMs === "number" ? nowMs : Date.now();
var esc = function(v) {
return String(v == null ? "" : v).replace(/&/g, "\u0026amp;").replace(/</g, "\u0026lt;")
.replace(/>/g, "\u0026gt;").replace(/"/g, "\u0026quot;").replace(/'/g, "\u0026#39;");
};
var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var when = function(ts) {
var year = new Date(ts).getUTCFullYear();
var nthSunday = function(month, n) {
var first = new Date(Date.UTC(year, month, 1)).getUTCDay();
return 1 + ((7 - first) % 7) + (n - 1) * 7;
};
var dstStart = Date.UTC(year, 2, nthSunday(2, 2), 10);
var dstEnd = Date.UTC(year, 10, nthSunday(10, 1), 9);
var offset = ts >= dstStart && ts < dstEnd ? -7 : -8;
var d = new Date(ts + offset * 3600000);
var h = d.getUTCHours();
var m = d.getUTCMinutes();
return days[d.getUTCDay()] + " " + (h % 12 || 12) + ":" + (m < 10 ? "0" : "") + m + " " + (h >= 12 ? "PM" : "AM");
};
var describe = function(it) {
var status = it.status;
var text = "n/a", color = "#8b949e";
if (status === "on_already_off") {
text = it.key === "yurt_stop" ? "\u2713 stopped" : "\u2713 off";
color = "#3fb950";
} else if (status === "not_needed") {
text = "Not needed";
} else if (status === "countdown") {
var ts = Date.parse(it.deadline_iso);
if (isFinite(ts)) {
var left = ts - now;
if (left <= 0) {
text = "Past the point \u2014 generator likely";
color = "#ff6b6b";
} else {
var mins = Math.ceil(left / 60000);
var hours = Math.floor(mins / 60);
var rest = mins % 60;
var duration = hours >= 100 ? Math.floor(hours / 24) + "d " + (hours % 24) + "h" :
(hours > 0 ? hours + "h " + (rest < 10 ? "0" : "") + rest + "m" : rest + "m");
text = "by " + when(ts) + " \u00b7 " + duration;
color = left < 6 * 3600000 ? "#ff6b6b" : "#f2b84b";
}
}
} else if (status === "not_enough_alone") {
text = it.past_point ? "Past the point \u2014 generator likely" :
(it.key === "best_combo" ? "not enough" : "not enough alone");
color = it.past_point ? "#ff6b6b" : "#a0aab7";
}
return {text:text, color:color};
};
var fit = function(row) {
var label = row.querySelector(".shed-label");
var value = row.querySelector(".shed-value");
var icon = row.querySelector(".shed-icon");
if (!label || !value) return;
try {
      var saving = row.querySelector(".shed-saving");
      if (saving && row.getAttribute("data-custom") !== "1") {
        var availSaving = 348;
        saving.setAttribute("font-size","8.5");
        var swSaving=saving.getComputedTextLength();
        if(swSaving>availSaving)saving.setAttribute("font-size",String(8.5*availSaving/swSaving));
      }

label.setAttribute("font-size", label.getAttribute("data-size"));
value.setAttribute("font-size", value.getAttribute("data-size"));
var game = row.querySelector(".shed-game");
var main = label.querySelector(".shed-name");
if (main && main.textContent !== main.getAttribute("data-full")) main.textContent = main.getAttribute("data-full");
if (game) {
var big = row.getAttribute("data-primary") === "1";
var labelRoom = big ? 342 : 348;
if (main && label.getComputedTextLength() > labelRoom) {
main.textContent = main.getAttribute("data-full").replace(/Hot Water Shed/g, "HW Shed");
}
lw = label.getComputedTextLength();
if (lw > labelRoom) label.setAttribute("font-size", String(parseFloat(label.getAttribute("data-size")) * labelRoom / lw * 0.98));
vw = value.getComputedTextLength();
game.setAttribute("font-size", game.getAttribute("data-size"));
var gw = game.getComputedTextLength();
var room = (big ? 338 : 348) - 10;
if (vw + gw > room) {
var scale = room / (vw + gw) * 0.98;
value.setAttribute("font-size", String(parseFloat(value.getAttribute("data-size")) * scale));
game.setAttribute("font-size", String(parseFloat(game.getAttribute("data-size")) * scale));
}
return;
}
var lw = label.getComputedTextLength(), vw = value.getComputedTextLength();
if (row.getAttribute("data-primary") === "1") {
if (lw > 342) label.setAttribute("font-size", String(parseFloat(label.getAttribute("data-size")) * 342 / lw * 0.98));
if (vw > 342) value.setAttribute("font-size", String(parseFloat(value.getAttribute("data-size")) * 342 / vw * 0.98));
return;
}
var available = 348 - 8;
if (lw + vw > available) {
var factor = available / (lw + vw) * 0.98;
label.setAttribute("font-size", String(parseFloat(label.getAttribute("data-size")) * factor));
value.setAttribute("font-size", String(parseFloat(value.getAttribute("data-size")) * factor));
}
} catch (e) {}
};
Array.prototype.forEach.call((root && root.querySelectorAll ? root.querySelectorAll(".shed-row") : []), function(row) {
var it;
try { it = JSON.parse(row.getAttribute("data-shed")); } catch (e) { return; }
var view = describe(it);
var value = row.querySelector(".shed-value");
var icon = row.querySelector(".shed-icon");
var ok = row.querySelector(".shed-ok");
if (value) {
if (value.textContent !== view.text) value.textContent = view.text;
value.setAttribute("fill", view.color);
}
if (icon) icon.setAttribute("stroke", view.color);
fit(row);
});
return {esc:esc, describe:describe};
}
const OAK350_H = 60;
function oak350Gas(data, harvestText) {
var v = data && data.generator;
var g = v && typeof v === "object" && !Array.isArray(v) ? v : {};
var on = g.running === true;
var kw = oak346Num(g.output_kw);
var value = on ? (kw == null ? "n/a" : (kw < 0 ? "" : "+") + kw.toFixed(1) + " kW") : "Off";
var edge = "#c6b9a6", orange = "#ff9f43";
var p = "<g class='gas-plant' data-running='" + on + "'" + (on ? "" : " opacity='.6'") + ">";
if (on) p += "<defs><radialGradient id='gas-glow'><stop offset='0' stop-color='#ff9f43' stop-opacity='.48'/><stop offset='1' stop-color='#ff9f43' stop-opacity='0'/></radialGradient></defs><ellipse cx='171' cy='173' rx='62' ry='26' fill='url(#gas-glow)'/>";
p += "<g class='gas-art' transform='translate(140 146)'>";
if (on) {
p += "<g class='gas-puffs'>";
for (var i = 0; i < 3; i++) {
var x = i === 1 ? 28 : 16, y = i === 1 ? 19 : 14;
p += "<circle cx='" + x + "' cy='" + y + "' r='2.6' fill='#f0e6d8' opacity='.65'>" +
"<animate attributeName='cy' values='" + y + ";" + (y - 11) + "' dur='3s' begin='-" + i + "s' repeatCount='indefinite'/>" +
"<animate attributeName='cx' values='" + x + ";" + (x + 5) + "' dur='3s' begin='-" + i + "s' repeatCount='indefinite'/>" +
"<animate attributeName='r' values='2.8;5' dur='3s' begin='-" + i + "s' repeatCount='indefinite'/>" +
"<animate attributeName='opacity' values='0;.75;0' dur='3s' begin='-" + i + "s' repeatCount='indefinite'/>" +
"</circle>";
}
p += "</g>";
}
p += "<g fill='" + (on ? "#8c6b50" : "#6e7681") + "' stroke='" + (on ? edge : "#8b949e") + "' stroke-width='.9' stroke-linejoin='round'>" +
"<path d='M12,34V14H21V34Z M24,34V19H32V34Z'/>" +
"<path d='M11,14H22V17H11Z M23,19H33V22H23Z' fill='" + (on ? "#c98b52" : "#8b949e") + "'/>" +
"<path d='M5,43V29L22,20V29L39,20V29L56,20V43Z' fill='" + (on ? "#765742" : "#4b5159") + "'/>" +
"<path d='M10,30h8v6h-8Z M23,30h8v6h-8Z M36,30h8v6h-8Z' fill='" + (on ? "#ffcf80" : "#6e7681") + "' stroke='none'/>" +
"<path d='M47,33h6v10h-6Z' fill='#30363d' stroke='none'/>" +
"</g>" +
"<path d='M2,44H60' stroke='" + (on ? "#b78a60" : "#59616b") + "' stroke-width='1.5' stroke-linecap='round'/></g>";
var tx = function(x, y, t, c, size, weight, anchor) {
return "<text x='" + x + "' y='" + y + "' text-anchor='" + (anchor || "start") + "' font-size='" + size + "' font-weight='" + weight + "' fill='" + c + "'>" + t + "</text>";
};
p += tx(216, 160, "GENERATOR", on ? "#e6edf3" : "#a0a6ad", 11, 700) +
tx(216, 174, value, on ? orange : "#a0a6ad", 13, 700) + "</g>";
var fp = oak346Num(g.fuel_pct), fg = oak346Num(g.fuel_left_gal);
if (fp != null) fp = Math.max(0, Math.min(100, fp));
var fc = fp != null && fp < 10 ? "#f85149" : fp != null && fp < 25 ? "#e3b341" : "#39c6c0";
var pipeCol = on ? "#9fb3c3" : "#6e7681";
var tanks = [[44, 21, 158], [70, 18, 162], [94, 18, 162]];
p += "<g class='propane-tanks' data-fuel-pct='" + (fp == null ? "" : fp) + "'>";
var branches = "";
tanks.forEach(function(t, i) {
var c = t[0], w = t[1], top = t[2], l = c - w / 2, rr = c + w / 2;
var shape = "M" + (l + 2) + ",184 Q" + l + ",184 " + l + ",181 V" + (top + 5) + " Q" + l + "," + top + " " + (l + 5) + "," + top + " H" + (rr - 5) + " Q" + rr + "," + top + " " + rr + "," + (top + 5) + " V181 Q" + rr + ",184 " + (rr - 2) + ",184 Z";
p += "<g class='propane-tank' data-lb='" + (i ? 20 : 30) + "'><defs><clipPath id='propane-clip-" + i + "'><path d='" + shape + "'/></clipPath></defs>" +
"<path d='" + shape + "' fill='#26303b'/>";
if (fp != null) {
var fh = 184 - top;
p += "<rect class='propane-fill' x='" + l + "' y='" + (184 - fh * fp / 100).toFixed(2) + "' width='" + w + "' height='" + (fh * fp / 100).toFixed(2) + "' fill='" + fc + "' fill-opacity='.82' clip-path='url(#propane-clip-" + i + ")'/>";
}
p += "<path d='" + shape + "' fill='none' stroke='#c2ccd4' stroke-width='1'/>" +
"<path d='M" + (c - 4) + "," + top + " V" + (top - 5) + " H" + (c + 4) + " V" + top + " M" + (l + 3) + ",184 V187 H" + (rr - 3) + " V184' fill='none' stroke='#aab4be' stroke-width='1.2' stroke-linejoin='round'/>" +
"<path d='M" + c + "," + (top - 3) + " V" + (top - 7) + " M" + (c - 2) + "," + (top - 7) + " H" + (c + 2) + "' fill='none' stroke='#d0d7de' stroke-width='1.2'/></g>";
branches += "M" + c + ",187 V191 ";
});
var gasPath = "M44,191 H127 V177 H145";
var allGas = branches + gasPath;
p += "<path d='" + allGas + "' fill='none' stroke='#3b4652' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'/>" +
"<path class='propane-pipe' d='" + allGas + "' fill='none' stroke='" + pipeCol + "' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/>";
if (on) p += "<path class='propane-flow' d='" + allGas + "' fill='none' stroke='#d0deed' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' stroke-dasharray='1.5 5'><animate attributeName='stroke-dashoffset' from='6.5' to='0' dur='1s' repeatCount='indefinite'/></path>";
p += "<circle class='propane-regulator' cx='113' cy='191' r='3.4' fill='" + (on ? "#c2ccd4" : "#8b949e") + "' stroke='#161b22' stroke-width='1.2'/>";
p += tx(69, 203, "Propane", "#b1bac5", 9.5, 600, "middle");
var fuelParts = [];
if (fg != null && fg >= 0) fuelParts.push(fg.toFixed(1) + " gal");
if (typeof g.empty_at_pt === "string" && g.empty_at_pt.trim()) fuelParts.push("empty " + g.empty_at_pt.trim());
if (fuelParts.length) p += "<g class='propane-remaining'>" + tx(216, 187, fvEsc(fuelParts.join(" · ")), fp != null && fp < 25 ? fc : "#b1bac5", 9.5, 500) + "</g>";
p += "</g>";
var end = 217 + OAK350_H;
var width = on ? Math.min(7, 1.6 + Math.max(0, kw || 0) * .75).toFixed(1) : "1.4";
var attr = " fill='none' stroke='" + (on ? orange : "#8b949e") + "' stroke-opacity='" + (on ? ".55" : ".9") + "' stroke-width='" + width + "' stroke-linecap='round'";
var line = "<defs><mask id='gas-harvest-mask' maskUnits='userSpaceOnUse' x='0' y='0' width='390' height='300'>" +
"<rect x='0' y='0' width='390' height='300' fill='#ffffff'/>" +
"<g fill='#000000' stroke='#000000' stroke-width='6' stroke-linejoin='round'>" +
"<text x='12' y='" + (164 + OAK350_H) + "' font-size='11.5' font-weight='700'>Farm-wide solar harvested today</text>" +
"<text x='378' y='" + (164 + OAK350_H) + "' text-anchor='end' font-size='13' font-weight='800'>" + fvEsc(harvestText) + "</text>" +
"</g></mask></defs><g class='gas-feed' mask='url(#gas-harvest-mask)'" + (on ? "" : " opacity='.5'") + ">" +
"<path id='p-gas-ps' d='M190,190 V195 H234 V" + end + "'" + attr + (on ? " marker-end='url(#ah-ff9f43)'" : "") + " stroke-linejoin='round'/>";
if (on) {
var dur = Math.max(.7, Math.min(3.2, 2.6 / Math.sqrt(Math.max(kw || 0, .05))));
var count = (kw || 0) >= 3 ? 3 : ((kw || 0) >= .8 ? 2 : 1);
for (var j = 0; j < count; j++) line += "<circle class='gas-dot' r='3.2' fill='#ff9f43'><animateMotion dur='" + dur.toFixed(2) + "s' begin='-" + (dur * j / count).toFixed(2) + "s' repeatCount='indefinite'><mpath href='#p-gas-ps'/></animateMotion></circle>";
}
line += "</g>";
return {art:p, line:line};
}
function oak346Num(v) {
if (typeof v === "number") return isFinite(v) ? v : null;
if (typeof v === "string" && v.trim() !== "") { var x = Number(v); return isFinite(x) ? x : null; }
return null;
}
function oak346GenRunning(data) {
var g = data && data.generator;
return !!(g && typeof g === "object" && !Array.isArray(g) && g.running === true);
}
function oak346YurtHeld(data) {
var y = data && data.rigs && data.rigs.yurt;
return !!(y && typeof y === "object" && y.stop_kind === "intentional");
}
function oak346YurtStop(it) {
if (!it || typeof it !== "object") return false;
if (it.key === "yurt_stop") return true;
return Array.isArray(it.actions) && it.actions.indexOf("yurt_stop") >= 0;
}
function oak346Wrap(text, max) {
var words = String(text || "").split(/\s+/), out = [], cur = "";
for (var i = 0; i < words.length; i++) {
var next = cur ? cur + " " + words[i] : words[i];
if (next.length > max && cur) { out.push(cur); cur = words[i]; } else cur = next;
}
if (cur) out.push(cur);
return out;
}
function oak346RunPlanPanel(data, top) {
pfNormalize(data);
var g = (data && data.generator) || {};
var lines = [];
var at = typeof g.stop_at_pt === "string" && g.stop_at_pt ? g.stop_at_pt : null;
var soc = oak346Num(g.stop_target_soc);
var mins = oak346Num(g.stop_in_min);
var head = at ? ("Shut off at " + at) : "Shut-off time not set yet";
if (at && mins != null) {
if (mins <= 0 || g.stop_status === "now") head += " \u00b7 good time to turn it off now";
else head += " \u00b7 in " + (mins >= 60 ? Math.floor(mins / 60) + " h " + (mins % 60) + " min" : mins + " min");
}
if (soc != null) head += " \u00b7 target " + (Math.round(soc * 10) / 10) + "%";
lines.push({ t: head, c: "#f2cc60", s: 12.5, w: 700 });
if (typeof g.stop_reason === "string" && g.stop_reason && pfClean(data,g.stop_reason)) oak346Wrap(g.stop_reason, 60).forEach(function(t) { lines.push({ t: t, c: "#c9d1d9", s: 10.5, w: 500 }); });
lines.push({ t: pfGameLine(data,at), c: "#8fd19e", s: 11, w: 700 });
if (typeof g.yurt_plan === "string" && g.yurt_plan && pfYurt(data)) oak346Wrap("Yurt: " + g.yurt_plan, 60).forEach(function(t) { lines.push({ t: t, c: "#ffd8a8", s: 10.5, w: 600 }); });
var after = pfAfter(data);
var sav = oak346Num(g.savings_vs_run_long_usd);
if (sav != null && sav > 0) after += " \u00b7 saves about $" + Math.round(sav) + " vs running long";
oak346Wrap(after, 60).forEach(function(t) { lines.push({ t: t, c: "#c9d1d9", s: 10.5, w: 500 }); });
var fuel = oak346Num(g.fuel_left_gal), empty = typeof g.empty_at_pt === "string" && g.empty_at_pt ? g.empty_at_pt : null;
if (fuel != null) lines.push({ t: "Propane left " + fuel.toFixed(1) + " gal" + (empty ? " \u00b7 tanks empty ~" + empty + " if left running" : ""), c: "#8b949e", s: 10, w: 500 });
var height = 30 + lines.length * 16 + 8;
var out = "<g class='shed-panel generator-run-plan'><rect class='shed-node' x='2' y='" + (top + 5) + "' width='386' height='" + height +
"' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>" +
"<text class='shed-title' x='12' y='" + (top + 23) + "' font-size='12' font-weight='700' fill='#e6edf3'>Generator run plan</text>" +
"<text class='shed-title-note' x='378' y='" + (top + 23) + "' text-anchor='end' font-size='9' fill='#8b949e'>generator running \u0026middot; Pacific time</text>";
lines.forEach(function(ln, i) {
out += "<text class='run-plan-line' x='12' y='" + (top + 41 + i * 16) + "' font-size='" + ln.s + "' font-weight='" + ln.w + "' fill='" + ln.c + "'>" + fvEsc(ln.t) + "</text>";
});
out += "</g>";
return { svg: out, height: height + 10 };
}
function oak346GenPanel(data) {
pfNormalize(data);
try {
var g = data && data.generator;
if (!g || typeof g !== "object" || Array.isArray(g)) return "";
var N = oak346Num;
var esc = function(s) { return fvEsc(s == null ? "" : String(s)); };
var F = function(v, d) { v = N(v); return v == null ? "\u2014" : v.toFixed(d || 0); };
var money = function(v, d) { v = N(v); if (v == null) return "\u2014"; if (d == null) d = 2; return (v < 0 ? "-" : "") + "$" + Math.abs(v).toFixed(d); };
var dur = function(h) { h = N(h); if (h == null) return "\u2014"; var m = Math.max(0, Math.round(h * 60)); return m < 60 ? m + "m" : Math.floor(m / 60) + "h " + (m % 60) + "m"; };
var tm = function(v) { if (typeof v !== "string" || !v) return null; var t = Date.parse(v); return isFinite(t) ? t : null; };
var str = function(v) { return typeof v === "string" ? v.trim() : ""; };
var now = Date.now();
var running = g.running === true;
var left = N(g.fuel_left_gal), full = N(g.fuel_full_gal), burn = running ? N(g.burn_gal_h) : N(g.projection_burn_gal_h);
var pct = N(g.fuel_pct);
if (pct == null && left != null && full != null && full > 0) pct = left / full * 100;
if (pct != null) pct = Math.max(0, Math.min(100, pct));
var fuelColor = pct != null && pct <= 15 ? "#ff7b72" : pct != null && pct <= 30 ? "#ffb020" : "#39c5d2";
var tank = function(i) {
var h = pct == null ? 0 : 40 * pct / 100;
var id = "gpw-tank-" + i;
return "<svg class='gpw-tank" + (i ? "" : " gpw-tank0") + "' viewBox='0 0 36 64' aria-hidden='true'><defs><clipPath id='" + id + "'><rect x='4' y='12' width='28' height='40' rx='4'/></clipPath></defs>" +
"<rect x='12' y='2' width='12' height='7' rx='2' fill='#6e7681'/><rect x='3' y='8' width='30' height='48' rx='6' fill='#0d1117' stroke='#8b949e' stroke-width='1.6'/>" +
"<rect x='4' y='" + (52 - h).toFixed(1) + "' width='28' height='" + h.toFixed(1) + "' fill='" + fuelColor + "' opacity='0.85' clip-path='url(#" + id + ")'/></svg>";
};
var tanks = "<span class='gpw-tanks'>" + tank(0) + tank(1) + tank(2) + "</span>";
var hm = N(g.hour_meter), last = N(g.oil_last_hm), interval = N(g.oil_interval_h), dueIn = N(g.oil_due_in_h);
var dueHm = last != null && interval != null ? last + interval : (hm != null && dueIn != null ? hm + dueIn : null);
if (dueIn == null && hm != null && dueHm != null) dueIn = dueHm - hm;
var day = function(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v)); if (!m) return null; var mo = Number(m[2]); if (mo < 1 || mo > 12) return null; return Date.UTC(Number(m[1]), mo - 1, Number(m[3])); };
var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var dueDate = day(g.oil_due_date), lastDate = day(g.oil_last_date), oim = N(g.oil_interval_months);
if (dueDate == null && lastDate != null && oim != null) {
var ld = new Date(lastDate), yy = ld.getUTCFullYear(), mm = ld.getUTCMonth() + Math.round(oim);
dueDate = Date.UTC(yy, mm, Math.min(ld.getUTCDate(), new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()));
}
var days = null;
if (dueDate != null) {
var today = null;
try {
var pp = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
var po = {}; pp.forEach(function(x) { po[x.type] = x.value; });
today = Date.UTC(Number(po.year), Number(po.month) - 1, Number(po.day));
} catch (e) { var dd = new Date(); today = Date.UTC(dd.getFullYear(), dd.getMonth(), dd.getDate()); }
days = Math.round((dueDate - today) / 86400000);
}
var oilCls = "", oilSfx = "";
if ((dueIn != null && dueIn <= 0) || (days != null && days <= 0)) { oilCls = " gpw-due"; oilSfx = " \u00b7 NOW"; }
else if ((dueIn != null && dueIn <= Math.max(2, (interval || 20) * 0.2)) || (days != null && days <= 3)) { oilCls = " gpw-warn"; oilSfx = " \u00b7 Soon"; }
var oilParts = [];
if (dueHm != null) oilParts.push(F(dueHm, dueHm % 1 ? 1 : 0) + " h");
if (dueDate != null) { var od = new Date(dueDate); oilParts.push(months[od.getUTCMonth()] + " " + od.getUTCDate() + ", " + od.getUTCFullYear()); }
var life = N(g.cost_lifetime_usd), lifeRate = N(g.cost_lifetime_per_h_usd);
var lifeHtml = "<span class='gpw-life'>Lifetime (est.) " + money(life, life != null && Math.abs(life) >= 1000 ? 0 : 2) + " \u00b7 " + money(lifeRate) + "/h incl. purchase</span>";
var maint = "<div class='gpw-maint'><span>Hour meter <b>" + F(hm, 1) + (hm != null ? " h" : "") + "</b></span><span class='gpw-oil" + oilCls + "'>Oil due " + (oilParts.length ? oilParts.join(" or ") : "\u2014") + oilSfx + "</span></div>";
var upd = tm(g.updated_iso);
var stale = upd != null && now - upd > 15 * 60000 ? "<div class='gpw-stale'>Generator readings are over 15 minutes old.</div>" : "";
var avoided = N(g.generator_h_avoided_session);
var saved = avoided != null && avoided >= 0 ? "<div class='gpw-saved'>Transfer saved " + Math.round(avoided * 60) + " min of run time</div>" : "";
var pctTxt = pct == null ? "\u2014" : F(pct, 0) + "%";
var html;
if (!running) {
var rt = N(g.empty_runtime_h);
if (rt == null && left != null && burn != null && burn > 0) rt = left / burn;
html = "<div class='gpw-idle'><div class='gpw-head'><div class='gpw-title'>Generator <span class='gpw-model'>DuroMax XP13000EH</span></div><span class='gpw-badge gpw-idlebadge'>" + (g.running === false ? "Idle" : "Status unknown") + "</span></div>" +
"<div class='gpw-row'>" + tanks + "<div class='gpw-fi'><span class='gpw-l'>Propane left</span><span class='gpw-v'>" + F(left, 1) + (left != null ? " <small>gal</small>" : "") + " <small>\u00b7 " + pctTxt + "</small></span>" +
"<span class='gpw-l'>" + (rt != null ? F(Math.max(0, rt), 1) : "\u2014") + " h of run time left" + (burn != null ? " at " + F(burn, 2) + " gal/h (next run, 4.25 kW)" : "") + "</span></div></div>" +
"<div class='gpw-costs'><span>Session " + (N(g.run_h) != null ? dur(g.run_h) + " \u00b7 " : "") + money(g.cost_session_usd) + "</span>" + lifeHtml + "</div>" + saved + maint + stale + "</div>";
} else {
var kw = N(g.output_kw), amps = N(g.charge_a), temp = N(g.outdoor_f);
var pf = data.power_flow && typeof data.power_flow === "object" ? data.power_flow : {};
var banks = pf.banks && typeof pf.banks === "object" ? pf.banks : {};
var bank = banks.printroom && typeof banks.printroom === "object" ? banks.printroom : {};
var charging = bank.direction === "charging" || (bank.direction == null && data.printroom_batt_direction === "charging");
var kwText = kw == null ? "\u2014 kW" : (charging && kw > 0 ? "+" : "") + F(kw, 1) + " kW";
var src = g.output_source === "estimate" ? "estimated" : g.output_source === "measured" ? "measured" : "";
var sub = [src, amps != null ? F(amps, 0) + " A" : ""].filter(Boolean).join(" \u00b7 ");
var run = N(g.run_h), start = tm(g.start_iso);
if (start != null && now >= start) run = (now - start) / 3600000;
else if (run != null && upd != null && now > upd) run = run + (now - upd) / 3600000;
var startTxt = str(g.start_pt);
var emptyAt = str(g.empty_at_pt), emptyIso = tm(g.empty_at_iso);
if (!emptyAt && emptyIso != null) {
try { emptyAt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short" }).format(new Date(emptyIso)) + " " + new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(emptyIso)); } catch (e) {}
}
var rem = N(g.hours_left);
if (rem == null) rem = N(g.empty_runtime_h);
if (rem == null && left != null && burn != null && burn > 0) rem = left / burn;
var used = N(g.fuel_used_gal);
var status = str(g.stop_status), at = str(g.stop_at_pt), stopIso = tm(g.stop_at_iso), mins = N(g.stop_in_min);
if (stopIso != null) mins = Math.ceil((stopIso - now) / 60000);
else if (mins != null && upd != null && now > upd) mins -= Math.floor((now - upd) / 60000);
if (status !== "now" && status !== "soon" && status !== "keep") status = "";
var stopHtml = "";
if (status || mins != null || at || str(g.stop_reason) || N(g.stop_target_soc) != null) {
if (mins != null && mins <= 0) status = "now";
else if (status !== "now" && mins != null && mins <= 15) status = "soon";
var title;
if (status === "now") title = "OK to turn off now";
else if (at) title = (status === "soon" ? "Shut off soon: " : "Good time to shut off: ") + esc(at) + (mins != null ? " (in " + dur(mins / 60) + ")" : "");
else if (mins != null) title = (status === "soon" ? "Shut off soon" : "Good time to shut off") + " in " + dur(mins / 60);
else title = status === "soon" ? "Shut off soon" : status === "keep" ? "Keep generator running" : "Generator shutoff advice";
var target = N(g.stop_target_soc), reason = str(g.stop_reason);
var detail = (target != null ? "<b>Target " + F(target, 0) + "%</b>" : "") + (target != null && reason ? " \u00b7 " : "") + esc(reason);
stopHtml = "<div class='gpw-stop gpw-" + status + "'><div class='gpw-stopt'>" + title + "</div>" + (detail ? "<div class='gpw-stopd'>" + detail + "</div>" : "") + "</div>";
}
var metric = function(l, v) { return "<div class='gpw-m'><span class='gpw-l'>" + l + "</span><span class='gpw-v'>" + v + "</span></div>"; };
html = "<div class='gpw-head'><div class='gpw-title'>Generator <span class='gpw-model'>DuroMax XP13000EH</span></div><span class='gpw-badge'><i class='gpw-dot'></i>Running" + (startTxt ? " since " + esc(startTxt) : "") + "</span></div>" +
"<div class='gpw-power'><span class='gpw-kw'>" + kwText + "</span><span class='gpw-arrow'>\u2192</span><span class='gpw-to'>into Power Station" + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</span><span class='gpw-rt'><span class='gpw-l'>Run time</span><b>" + dur(run) + "</b></span></div>" +
"<div class='gpw-row'>" + tanks + "<div class='gpw-fi'><span class='gpw-l'>Propane left</span><span class='gpw-v gpw-big'>" + F(left, 1) + (left != null ? " <small>gal</small>" : "") + "</span>" +
"<span class='gpw-bar'><i style='width:" + (pct == null ? 0 : pct).toFixed(1) + "%;background:" + fuelColor + "'></i></span>" +
"<span class='gpw-l'>" + pctTxt + (full != null ? " of " + F(full, full % 1 ? 1 : 0) + " gal" : "") + " \u00b7 used " + (used == null ? "\u2014" : F(used, 2) + " gal") + "</span></div>" +
"<div class='gpw-empty'><span class='gpw-l'>Tanks empty</span><b>" + (emptyAt ? "~" + esc(emptyAt) : "\u2014") + "</b><span class='gpw-l'>" + (rem != null ? "(" + F(Math.max(0, rem), 1) + " h left)" : "") + "</span></div></div>" +
stopHtml +
"<div class='gpw-metrics'>" + metric("Burn rate" + (temp != null ? " \u00b7 " + F(temp, 0) + "\u00b0F" : ""), burn == null ? "\u2014" : F(burn, 2) + " <small>gal/h</small>") +
metric("Cost per hour", money(g.cost_per_h_usd) + (N(g.cost_per_h_usd) != null ? "<small>/h</small>" : "")) +
metric("Session cost", money(g.cost_session_usd)) + "</div>" +
saved + "<div class='gpw-costs'>" + lifeHtml + "</div>" + maint + stale;
}
return "<section class='gpw " + (running ? "gpw-running" : "gpw-isidle") + "' aria-label='Generator'>" + html + pfCostHtml(data) + "</section>";
} catch (e) {
return "";
}
}
var OAK346_GPW_CSS = ".gpw{margin:2px 6px 8px;padding:8px 9px 7px;border:1px solid #8a5a2b;border-radius:12px;background:linear-gradient(160deg,#211d19 0%,#161b22 38%,#121a22 100%);color:#e6edf3;font-size:12px}" +
".gpw-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}.gpw-title{font-size:15px;font-weight:750;white-space:nowrap}.gpw-model{font-size:11px;color:#a0aab7;font-weight:500}" +
".gpw-badge{display:inline-flex;align-items:center;gap:5px;border-radius:20px;padding:3px 8px;background:#133723;color:#62e392;font-size:11px;font-weight:750;white-space:nowrap}.gpw-idlebadge{background:#21262d;color:#b1bac5}" +
".gpw-dot{width:7px;height:7px;border-radius:50%;background:currentColor;animation:gpw-pulse 1.8s ease-in-out infinite}@keyframes gpw-pulse{0%,100%{opacity:1}50%{opacity:.35}}" +
".gpw-power{display:flex;align-items:center;gap:8px;background:#0e141b;border:1px solid #2c3945;border-radius:9px;padding:5px 9px;margin-bottom:6px}" +
".gpw-kw{color:#62e392;font-size:22px;font-weight:800;white-space:nowrap}.gpw-arrow{color:#62e392;font-size:18px}.gpw-to{display:flex;flex-direction:column;font-size:12px;font-weight:600;color:#d0d7de;min-width:0}.gpw-to small{font-size:10px;color:#9da7b3;font-weight:500}" +
".gpw-rt{margin-left:auto;display:flex;flex-direction:column;align-items:flex-end}.gpw-rt b{font-size:15px}" +
".gpw-row{display:flex;align-items:center;gap:8px;background:#10161e;border:1px solid #2b3541;border-radius:8px;padding:5px 8px;margin-bottom:6px}" +
".gpw-tanks{display:flex;align-items:flex-end;gap:2px;flex:none}.gpw-tank{width:22px;height:40px}.gpw-tank0{width:26px;height:46px}" +
".gpw-fi{display:flex;flex-direction:column;min-width:0;flex:1}.gpw-l{display:block;color:#a0aab7;font-size:10.5px;line-height:1.25}.gpw-v{display:block;font-size:15px;font-weight:750;line-height:1.2;white-space:nowrap}.gpw-big{font-size:19px;font-weight:800}" +
".gpw small{font-size:11px;font-weight:600;color:#b1bac5}.gpw-bar{display:block;height:6px;border-radius:3px;background:#21262d;margin:3px 0;overflow:hidden}.gpw-bar i{display:block;height:100%;border-radius:3px}" +
".gpw-empty{display:flex;flex-direction:column;align-items:flex-end;text-align:right;flex:none}.gpw-empty b{font-size:14px;color:#f0f3f6;white-space:nowrap}" +
".gpw-stop{border:1px solid #315d86;background:#132538;border-radius:8px;padding:5px 8px;color:#dceeff;margin-bottom:6px}.gpw-stopt{font-size:13.5px;font-weight:750;line-height:1.2}.gpw-stopd{font-size:11.5px;line-height:1.3;margin-top:2px}" +
".gpw-soon{background:#3b2c0e;border-color:#c99422;color:#ffd779}.gpw-now{background:#145c32;border-color:#3fb950;color:#e8ffee}" +
".gpw-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:6px}.gpw-m{background:#10161e;border:1px solid #2b3541;border-radius:8px;padding:4px 7px;min-width:0}" +
".gpw-costs,.gpw-maint{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;font-size:11px;color:#b1bac5;margin-top:3px}.gpw-maint b{color:#e6edf3}" +
".gpw-saved{font-size:11px;color:#8fd19e;margin-top:3px}.gpw-oil.gpw-warn{color:#ffd779}.gpw-oil.gpw-due{color:#ff7b72}.gpw-stale{font-size:11px;color:#ffb020;margin-top:3px}" +
"@media(max-width:350px){.gpw-model{display:none}.gpw-kw{font-size:19px}}@media (prefers-reduced-motion:reduce){.gpw-dot{animation:none}}";
function stormPropanePanel(data, top) {
try {
const sp = data && data.storm_propane && typeof data.storm_propane === "object" ? data.storm_propane : null;
if (!sp || sp.error || sp.needed == null) return { svg: "", height: 0 };
const n = v => (typeof v === "number" && isFinite(v)) ? v : null;
const esc = s => String(s).replace(/&/g, "\u0026amp;").replace(/</g, "\u0026lt;").replace(/>/g, "\u0026gt;");
const gal = n(sp.gallons), usd = n(sp.full_cost_usd);
const wg = sp.with_gaming && typeof sp.with_gaming === "object" ? sp.with_gaming : null;
const through = sp.through_label ? String(sp.through_label) : "";
let title, main, sub = "";
if (sp.needed === true && gal != null && usd != null) {
title = "Storm propane" + (through ? " \u00b7 through " + through : "");
main = gal.toFixed(1) + " gal \u00b7 $" + Math.round(usd) + " full cost";
if (wg && n(wg.gallons) != null && n(wg.full_cost_usd) != null && wg.generator_hours > 0) {
sub = "With gaming on generator: " + Number(wg.gallons).toFixed(1) + " gal \u00b7 $" + Math.round(wg.full_cost_usd);
}
} else {
title = "Storm propane";
main = "None needed \u00b7 0 gal \u00b7 $0";
if (wg && n(wg.generator_hours) != null && wg.generator_hours > 0) {
sub = "With gaming on generator: " + Number(wg.gallons).toFixed(1) + " gal \u00b7 $" + Math.round(wg.full_cost_usd);
}
}
const h = sub ? 62 : 46;
const y = top + 6;
let out = "<g class='storm-propane' data-needed='" + (sp.needed === true ? "1" : "0") + "'>";
out += "<rect x='2' y='" + y + "' width='386' height='" + (h - 8) + "' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>";
out += "<text x='12' y='" + (y + 16) + "' text-anchor='start' font-size='11.5' font-weight='700' fill='#e6edf3'>" + esc(title) + "</text>";
out += "<text class='storm-propane-main' x='378' y='" + (y + 16) + "' text-anchor='end' font-size='12' font-weight='800' fill='" + (sp.needed === true ? "#f2cc60" : "#3fb950") + "'>" + esc(main) + "</text>";
if (sub) out += "<text class='storm-propane-gaming' x='12' y='" + (y + 34) + "' text-anchor='start' font-size='11' font-weight='600' fill='#b1bac5'>" + esc(sub) + "</text>";
out += "</g>";
return { svg: out, height: h };
} catch (e) {
return { svg: "", height: 0 };
}
}
function shedCountdownPanel(data, top) {
if (oak346GenRunning(data)) return oak346RunPlanPanel(data, top);
var api = shedCountdownTick(null);
var yurtHeld = oak346YurtHeld(data);
var items = Array.isArray(data.shed_countdowns) ? data.shed_countdowns.filter(function(it) {
if (yurtHeld && oak346YurtStop(it)) return false;
return it && typeof it === "object";
}).slice() : [];
if (!items.length) return {svg:"", height:0};
var primaryIndex = -1;
for (var i = 0; i < items.length; i++) if (items[i].primary) { primaryIndex = i; break; }
if (primaryIndex < 0) for (var j = 0; j < items.length; j++) if (items[j].status === "countdown") { primaryIndex = j; break; }
if (primaryIndex < 0) for (var k = 0; k < items.length; k++) if (items[k].past_point) { primaryIndex = k; break; }
var primary = null;
if (primaryIndex >= 0) primary = items.splice(primaryIndex, 1)[0];
var icons = {
rig:"M3 4 H21 V15 H3 Z M6 7 H10 V12 H6 Z M14 7 H18 V12 H14 Z M8 15 V19 M16 15 V19 M5 19 H19",
charger:"M13 2 L5 13 H11 L10 22 L19 10 H13 Z",
heat:"M12 3 C13 8 19 10 19 16 C19 20 16 22 12 22 C8 22 5 20 5 16 C5 12 8 9 9 8 C9 11 11 12 11 12 C13 9 12 6 12 3 Z",
heater:"M12 2 C12 2 5 11 5 15 C5 19 8 22 12 22 C16 22 19 19 19 15 C19 11 12 2 12 2 Z",
printer:"M3 3 H21 V21 H3 Z M3 7 H21 M9 7 H15 V11 H9 Z M7 18 H17 M9 15 H15",
combo:"M12 2 L22 8 L12 14 L2 8 Z M2 13 L12 19 L22 13 M2 17 L12 23 L22 17"
};
var short = {
yurt_stop:"Yurt stop", shed_charger_off:"HW Shed charger", heat_pump_off:"heat pump",
h2o_off:"H2O", printers_if_printing:"printers"
};
var expanded = !!((primary && Object.prototype.hasOwnProperty.call(primary, "gaming_4pc_hours")) || items.some(function(it){return Object.prototype.hasOwnProperty.call(it, "gaming_4pc_hours");}));
var labelFor = function(it, big) {
var label = String(it.label || it.key || "");
if (it.key === "printers_if_printing") label = "Printers if printing";
if (!big && !expanded && it.key === "best_combo" && Array.isArray(it.actions)) {
if (it.actions.length > 2) label = "Combined " + it.actions.length + " loads";
else label = it.actions.map(function(a){return short[a] || a;}).join(" + ");
}
if (expanded && it.key === "best_combo" && Array.isArray(it.actions) && it.actions.length > 2) {
label = flowShedName(label, "HW Shed");
if (label.length > (big ? 43 : 65)) label = "Combined " + it.actions.length + " loads";
}
return flowShedName(label, "Hot Water Shed");
};
var height = 25 + (primary ? 57 : 0) + items.length * (expanded ? 40 : 21) + 5;
var out = "<g class='shed-panel'><rect class='shed-node' x='2' y='" + (top + 5) + "' width='386' height='" + height +
"' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>" +
"<text class='shed-title' x='12' y='" + (top + 23) + "' font-size='12' font-weight='700' fill='#e6edf3'>Keep off the generator</text>" +
"<text class='shed-title-note' x='378' y='" + (top + 23) + "' text-anchor='end' font-size='9' fill='#8b949e'>" + (expanded ? "Savings and extra time for 4 PCs" : "no gaming \u0026middot; Pacific time") + "</text>";
var draw = function(it, y, big) {
var v = api.describe(it);
var label = labelFor(it, big);
var compact = {key:it.key, status:it.status, deadline_iso:it.deadline_iso || null, past_point:!!it.past_point};
var ok = it.needs_ok && it.status !== "on_already_off" && it.status !== "not_needed";
var r = "<g class='shed-row' data-primary='" + (big ? "1" : "0") + "' data-shed='" + api.esc(JSON.stringify(compact)) + "'>";
r += "<title>" + api.esc(flowShedName((it.text || label) + (it.savings ? " " + it.savings.text + "; " + (it.savings.gaming_text || "") + ". " + (it.savings.basis || "") : ""), "Hot Water Shed")) + "</title>";
var ly = big ? y + 19 : y;
var iconSize = big ? 17 : 12;
var ls = big ? 15 : 10.5;
var vs = big ? 16 : 10.5;
if (big) {
r += "<rect x='8' y='" + y + "' width='374' height='51' rx='7' fill='#171d27'/>";
}
r += "<path class='shed-icon' d='" + (icons[it.icon] || icons.charger) + "' transform='translate(12 " +
(ly - iconSize + 2) + ") scale(" + (iconSize / 24) + ")' fill='none' stroke='" + v.color +
"' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/>";
r += "<text class='shed-label' data-size='" + ls + "' x='" + (big ? 35 : 30) + "' y='" + ly +
"' font-size='" + ls + "' font-weight='" + (big ? 700 : 500) + "' fill='#e6edf3'>" + "<tspan class='shed-name' data-full='" + api.esc(label) + "'>" + api.esc(label) + "</tspan>";
if (ok) r += "<tspan class='shed-ok' fill='#f2cc60' font-size='" + (big ? 11 : 9) + "'> \u00b7 needs OK</tspan>";
r += "</text>";
if (expanded) {
var detailY = big ? y + 42 : y + 15;
r += "<text class='shed-value' data-size='" + vs + "' x='" + (big ? 35 : 30) + "' y='" + detailY +
"' text-anchor='start' font-size='" + vs + "' font-weight='700' fill='" + v.color + "'>" +
api.esc(v.text) + "</text>";
var gh = typeof data.gaming_hours_tonight === "number" ? data.gaming_hours_tonight : null;
var known = gh !== null && isFinite(gh);
var gameCap = typeof data.gaming_max_hours === "number" ? data.gaming_max_hours : 48;
var gameText = known ? "4 PCs " + String(Math.round(gh * 10) / 10) + "h" + (gh >= gameCap ? "+" : "") : "4 PCs n/a";
var gameColor = known && Math.round(gh * 10) / 10 <= 0 ? "#ff6b6b" : (known ? "#8fd19e" : "#8b949e");
var keepSavings = data.keep_off_savings && data.keep_off_savings[it.key];
it = Object.assign({}, it);
it.savings = null;
if (keepSavings && typeof keepSavings === "object") {
var ksNum = function(v) { return v !== null && v !== undefined && v !== "" && isFinite(Number(v)) ? Number(v) : null; };
var ksPct = ksNum(keepSavings.pct_per_day), ksKwh = ksNum(keepSavings.kwh_per_day), ksExtra = ksNum(keepSavings.extra_4pc_hours);
var ksBanks = {power_station:"Power Station", printroom:"Power Station", wildcat:"Wildcat", hot_water_shed:"Hot Water Shed", whs:"Hot Water Shed"};
var ksBank = ksBanks[keepSavings.bank] || String(keepSavings.bank || "");
if (ksPct !== null && ksKwh !== null) {
var ksText = (keepSavings.hypothetical ? "If running: " : "") + "saves ~" + ksPct.toFixed(1) + "% of " + ksBank + " per day (~" + ksKwh.toFixed(1) + " kWh)";
var ksLines = [(keepSavings.hypothetical ? "If running: " : "") + "saves ~" + ksPct.toFixed(1) + "% of " + ksBank, keepSavings.hypothetical ? "would save ~" + ksKwh.toFixed(1) + " kWh/day" : "~" + ksKwh.toFixed(1) + " kWh per day"];
if (keepSavings.banks && typeof keepSavings.banks === "object") {
 var ksEntries = Object.keys(keepSavings.banks).map(function(k){return keepSavings.banks[k];}).filter(function(e){return e && ksNum(e.kw) !== null && Number(e.kw)>0;});
 if (ksEntries.length > 1) {
  ksLines = ksEntries.map(function(e,i){
   var ep=ksNum(e.pct_per_day), ek=ksNum(e.kwh_per_day), eb=ksBanks[e.bank] || String(e.bank || "");
   var prefix=i===0 && keepSavings.hypothetical ? "If running: " : "";
   if(ep!==null && ep>100)return prefix+eb+": ~"+(ek===null?"?":ek.toFixed(1))+" kWh (24 h equivalent)";
   return prefix+eb+": ~"+(ep===null?"?":ep.toFixed(1))+"%/day (~"+(ek===null?"?":ek.toFixed(1))+" kWh)";
  });
  ksText=ksLines.join("; ");
 }
}
var ksHideGame = keepSavings.show_gaming_hours === false || it.key === "heat_pump_off";
var ksExtraText = ksExtra === null ? "" : (keepSavings.capped ? "≥ +" : "+") + (Math.round(ksExtra * 10) / 10) + "h";
var ksGame = ksHideGame ? "" : keepSavings.hypothetical ? "current saving 0" + (ksExtra ? "; " + ksExtraText + " if running" : "") : ksExtra === null ? "" : ksExtraText + " for 4 PCs";
var ksBasis = keepSavings.basis || "";
if (ksHideGame) {
 var ksCut = ksBasis.indexOf("Extra four-PC gaming hours:");
 if (ksCut < 0) ksCut = ksBasis.indexOf("Fallback estimate:");
 if (ksCut >= 0) ksBasis = ksBasis.slice(0, ksCut);
}
it.savings = {lines:ksLines, text:ksText, gaming_text:ksGame, basis:ksBasis + (keepSavings.text ? " " + keepSavings.text : "")};
var ksTitle = r.indexOf("<title>"), ksTitleEnd = r.indexOf("</title>");
if (ksTitle >= 0 && ksTitleEnd > ksTitle) {
 r = r.slice(0, ksTitle) + "<title>" + api.esc(flowShedName((it.text || label) + " " + it.savings.text + "; " + it.savings.gaming_text + ". " + it.savings.basis, "Hot Water Shed")) + "</title>" + r.slice(ksTitleEnd + 8);
}
}
}
if (it.savings && typeof it.savings.text === "string") {
r += "<text class='shed-game' data-size='" + (big ? 13 : 8.5) + "' x='" + (big ? 373 : 378) + "' y='" + detailY +
 "' text-anchor='end' font-size='" + (big ? 13 : 8.5) + "' font-weight='700' fill='#8fd19e'>" +
 api.esc(it.savings.gaming_text || "") + "</text>";
r += "<text class='shed-saving' x='" + (big ? 35 : 30) + "' y='" + (detailY + 11) +
 "' text-anchor='start' font-size='8.5' font-weight='500' fill='#c9d1d9'>" + api.esc(it.savings.text) + "</text></g>";
} else {
if (it.key === "heat_pump_off") {
r += "</g>";
} else {
r += "<text class='shed-game' data-size='" + (big ? 13 : 10.5) + "' x='" + (big ? 373 : 378) + "' y='" + detailY +
"' text-anchor='end' font-size='" + (big ? 13 : 10.5) + "' font-weight='700' fill='" + gameColor + "'>" +
api.esc(gameText) + "</text></g>";
}

}
} else {
r += "<text class='shed-value' data-size='" + vs + "' x='" + (big ? 35 : 378) + "' y='" + (big ? y + 42 : y) +
"' text-anchor='" + (big ? "start" : "end") + "' font-size='" + vs + "' font-weight='700' fill='" + v.color + "'>" +
api.esc(v.text) + "</text></g>";
}
return r;
};
var y = top + 31;
if (primary) {
out += draw(primary, y, true);
y += 57;
}
items.forEach(function(it, index) {
out += draw(it, y + (expanded ? 11 + index * 40 : 13 + index * 21), false);
});
out += "</g>";
return {svg:out, height:height + 10};
}
function gamingTargetPanel(data, top, wide) {
var d = data.gaming_battery_targets;
if (!d || typeof d !== "object" || !d.by_pcs || !d.forecast) return {svg:"", height:0};
var f = d.forecast;
if (!f.power_station || !f.wildcat || !f.water_heater_shed) return {svg:"", height:0};
var W = wide ? 780 : 390;
var RED = "#ff6b6b", GREEN = "#8fd19e", WHITE = "#e6edf3", GRAY = "#9ca7b3";
var out = "";
function T(x,y,t,c,size,weight,anchor) {
out += "<text x='" + x + "' y='" + y + "' text-anchor='" + (anchor || "start") + "' font-size='" + (size || 10.5) +
"' font-weight='" + (weight || 500) + "' fill='" + (c || WHITE) + "'>" + fvEsc(t) + "</text>";
}
function day(iso) {
var p = String(iso || "").slice(0,10).split("-").map(Number);
return ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay()] || "";
}
function clock(iso) {
var p = String(iso || "").slice(11,16).split(":").map(Number);
return (p[0]%12 || 12) + ":" + String(p[1]).padStart(2,"0") + (p[0]>=12 ? " PM" : " AM");
}
function color(r) { return r && r.possible && r.forecast_ok ? GREEN : RED; }
function row(n,group) { return group && group.by_pcs && group.by_pcs[String(n)]; }
function groupRow(n,r) {
out += "<g class='gaming-target-row' data-pc='" + n + "'>";
}
var D = day(d.sunset_iso);
var title = "Next gaming: " + D + " " + clock(d.gaming_start_iso) + " (" + (num(d.session_hours)||2) + " h)";
var plan = "forecast and required charge, not current battery levels";
var alt = pfYurt(data) && d.if_yurt_stopped && d.if_yurt_stopped.by_pcs ? d.if_yurt_stopped : null;
function forecast(left,width,y,vertical) {
T(left,y,"Forecast at " + D + " sunset (not now)","#c9d1d9",10.5,700);
var banks = [["Power Station",f.power_station],["Wildcat",f.wildcat],["Hot Water Shed",f.water_heater_shed]];
banks.forEach(function(b,i) {
var pct = num(b[1].pct), kwh = num(b[1].kwh);
if (vertical) {
var yy = y + 23 + i*43;
out += "<rect x='" + left + "' y='" + (yy-14) + "' width='" + width + "' height='36' rx='6' fill='#161d27'/>";
T(left+9,yy, b[0], "#c9d1d9",11,600);
T(left+width-9,yy+6,(pct == null ? "n/a" : pct.toFixed(1)+"%"),WHITE,16,700,"end");
T(left+9,yy+14,(kwh == null ? "n/a" : kwh.toFixed(1))+" / "+b[1].capacity_kwh+" kWh · now "+pfNow(data,["printroom","wildcat","yurt"][i]),GRAY,9.5,500);
} else {
var gap=6, bw=(width-2*gap)/3, xx=left+i*(bw+gap);
out += "<rect x='" + xx + "' y='" + (y+7) + "' width='" + bw + "' height='49' rx='6' fill='#161d27'/>";
T(xx+bw/2,y+20,b[0],"#c9d1d9",10,600,"middle");
T(xx+bw/2,y+35,(pct == null ? "n/a" : pct.toFixed(1)+"%"),WHITE,14,700,"middle");
T(xx+bw/2,y+49,(kwh == null ? "n/a" : kwh.toFixed(1))+" / "+b[1].capacity_kwh+" kWh · now "+pfNow(data,["printroom","wildcat","yurt"][i]),GRAY,8.5,500,"middle");
}
});
return vertical ? y+143 : y+56;
}
function table(left,width,y) {
var c1=left+width*.38, c2=left+width*.62, c3=left+width;
T(left,y,"Needed for "+(num(d.session_hours)||2)+" h",WHITE,10.5,700);
T(c1,y,"Power Station","#c9d1d9",10,600,"middle");
T(c2,y,"Wildcat","#c9d1d9",10,600,"middle");
T(c3,y,"Forecast gap","#c9d1d9",10,600,"end");
var all=false;
for(var n=1;n<=4;n++){
var r=d.by_pcs[String(n)] || {};
y += wide ? 22 : 20;
var c=color(r);
groupRow(n,r);
T(left,y,n+(n===1?" PC":" PCs"),c,11,700);
if(!r.possible){
T(left+width*.18,y,r.status==="impossible" ? "Not possible even at 100%" : "Unavailable",RED,11,700);
}else{
var t=r.target || {};
T(c1,y,t.power_station_pct+"%",c,12,700,"middle");
T(c2,y,(t.mode==="both" || t.mode==="all" ? t.power_station_pct : t.wildcat_pct)+"%",c,12,700,"middle");
var gap=num(r.shortfall_kwh);
T(c3,y,r.forecast_ok ? "Enough" : (gap != null && gap>0 ? gap.toFixed(1)+" kWh short" : "Too low"),c,10.5,650,"end");
if(t.mode==="all") all=true;
}
out += "</g>";
}
if(all){
y+=18;
var req=[];
for(var j=1;j<=4;j++){
var rr=d.by_pcs[String(j)];
if(rr && rr.target && rr.target.mode==="all")
req.push(j+(j===1?" PC ":" PCs ")+rr.target.power_station_pct+"%");
}
T(left,y,"Hot Water Shed also needed: "+req.join(", "),"#c9d1d9",9.5,500);
}
if(alt){
y+=10;
out += "<path d='M"+left+","+y+" H"+(left+width)+"' stroke='#30394b' stroke-width='1'/>";
y+=18;
T(left,y,"if Yurt stopped (needs OK)","#f2cc60",10.5,700);
T(left+width,y,"stop now; both banks","#c9d1d9",9.5,500,"end");
var impossible=false;
for(var k=1;k<=4;k++){var ar=alt.by_pcs[String(k)];if(!ar || !ar.possible)impossible=true;}
if(!impossible){
y+=21;
for(var m=1;m<=4;m++){
var a=alt.by_pcs[String(m)], ac=color(a);
var xx=left+(m-1)*width/4;
out += "<g class='gaming-target-alt' data-pc='"+m+"'>";
T(xx,y,m+(m===1?" PC: ":" PCs: ")+(a.target.mode==="all"?"all ":"")+a.target.power_station_pct+"%",ac,11,700);
out += "</g>";
}
}else{
for(var q=1;q<=4;q++){
var aa=alt.by_pcs[String(q)] || {};
y+=18;
out += "<g class='gaming-target-alt' data-pc='"+q+"'>";
T(left,y,q+(q===1?" PC":" PCs"),color(aa),10.5,650);
T(left+55,y,aa.possible ? aa.target.power_station_pct+"% "+(aa.target.mode==="all"?"all 3 banks":"both banks") :
(aa.status==="impossible"?"Not possible even at 100%":"Unavailable"),color(aa),10.5,650);
out += "</g>";
}
}
}
return y;
}
T(12,20,title,WHITE,11.5,700);
T(12,36,(num(d.session_hours)||2)+" h gaming, "+clock(d.gaming_start_iso)+"–"+clock(d.gaming_end_iso)+" PT  ·  "+plan,"#c9d1d9",10,500);
var endY;
if(wide){
forecast(12,244,58,true);
out += "<path d='M272,48 V"+(58+143-7)+"' stroke='#30394b' stroke-width='1'/>";
endY=Math.max(201,table(290,W-302,58));
}else{
var fy=forecast(12,W-24,55,false);
endY=table(12,W-24,fy+20);
}
endY+=20;
var reserve=num(d.reserve_pct);
T(12,endY,"Keeps "+(reserve==null?20:reserve)+"% reserve through "+day(d.horizon_end_iso)+" "+clock(d.horizon_end_iso)+" PT. Gap = both banks combined.",GRAY,9.5,500);
if(d.failure_before_sunset){
endY+=16;
T(12,endY,"Forecast already falls below reserve before sunset: "+day(d.failure_before_sunset.time)+" "+clock(d.failure_before_sunset.time)+" PT.",RED,9.5,600);
}
var h=endY+11;
var cls=wide?"gaming-target-wide":"gaming-target-narrow";
var svg="<g class='gaming-target "+cls+"' transform='translate(0,"+(top+5)+")'"+(wide?" display='none'":"")+
"><rect class='gaming-target-node' x='2' y='0' width='"+(W-4)+"' height='"+h+
"' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>"+out+"</g>";
return {svg:svg,height:h+8};
}
function batteryBalancePanel(data) {
const b = data && data.battery_balance;
if (!b || typeof b !== "object") return "";
const items = [
["cloudy", "", "", ""],
["gaming_4pc", "4 PCs·2h", "4 PCs · 2 h", "Tonight's 2-hour session on all 4 PCs, plus getting through the cloudy forecast."]
];
let out = "<g class='battery-balance'>";
items.forEach((item, i) => {
const v = b[item[0]] && typeof b[item[0]] === "object" ? b[item[0]] : {};
const k = typeof v.kwh === "number" && isFinite(v.kwh) ? v.kwh : null;
const state = k == null ? "unavailable" : (k < 0 || v.status === "deficit" ? "deficit" : "surplus");
const col = state === "deficit" ? "#ff7b72" : state === "surplus" ? "#56e08a" : "#c9d1d9";
const bg = state === "deficit" ? "#2b171a" : state === "surplus" ? "#10291c" : "#161b22";
const x = i === 0 ? 12 : 203, y = 321, w = 175, h = 25;
const value = k == null ? "n/a" : (state === "deficit" ? "−" : "+") + Math.abs(k).toFixed(1) + " kWh";
let pillState = state, pillCol = col, pillBg = bg, pillValue = value;
let pillLabel = item[1], pillFull = item[2];
let pillTitle = item[3] + " " + (k == null ? "Unavailable." : value + " versus reserve.");
if (i === 0) {
  const known = v.kind === "critical_margin" && k != null;
  pillState = !known ? "unavailable" : k < 0 || v.status === "deficit" ? "deficit" : "surplus";
  pillCol = pillState === "deficit" ? "#ff7b72" : pillState === "surplus" ? "#56e08a" : "#c9d1d9";
  pillBg = pillState === "deficit" ? "#2b171a" : pillState === "surplus" ? "#10291c" : "#161b22";
  pillValue = (known ? (k < 0 ? "−" : "+") + Math.abs(k).toFixed(1) + " kWh" : "n/a") + " before critical";
  pillTitle = v.basis || "";
}
if (i === 1) {
  const gh = num(data.gaming_hours_tonight), cap = num(data.gaming_max_hours);
  pillState = gh == null ? "unavailable" : (Math.round(gh * 10) / 10 <= 0 ? "deficit" : "surplus");
  pillCol = pillState === "deficit" ? "#ff7b72" : pillState === "surplus" ? "#56e08a" : "#c9d1d9";
  pillBg = pillState === "deficit" ? "#2b171a" : pillState === "surplus" ? "#10291c" : "#161b22";
  pillLabel = "4 PCs ·";
  pillFull = pillLabel;
  pillValue = gh == null ? "n/a" : (cap != null && gh >= cap ? String(gh) + "h+" : (Math.round(gh * 10) / 10) + " h") + " available";
  pillTitle = "Gaming time available for all 4 PCs: " + pillValue + ".";
}
out += "<g class='battery-balance-badge' data-balance='" + item[0] + "' data-state='" + pillState + "'>";
out += "<title>" + fvEsc(pillTitle) + "</title>";
out += "<rect class='battery-balance-box' x='" + x + "' y='" + y + "' width='" + w + "' height='" + h + "' rx='12.5' fill='" + pillBg + "' stroke='" + pillCol + "' stroke-width='1'/>";
out += "<g class='battery-balance-icon' transform='translate(" + (x + 6) + "," + (y + 3) + ") scale(.62)' fill='none' stroke='" + pillCol + "' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'>";
if (i === 0) {
out += "<path d='M6,19 H21 C25,19 26,15 24,12 C23,10 21,10 20,10 C19,4 10,3 8,10 C2,10 1,19 6,19 Z'/>";
} else {
out += "<path d='M7,7 H20 C23,7 25,10 26,16 C27,22 23,23 20,19 L18,17 H9 L7,19 C4,23 0,22 1,16 C2,10 4,7 7,7 Z M7,10 V15 M4.5,12.5 H9.5 M18,11 H18.1 M22,14 H22.1'/>";
}
out += "</g>";
out += "<text class='battery-balance-label' data-full='" + fvEsc(pillFull) + "' x='" + (x + 27) + "' y='" + (y + 16) + "' font-size='10.5' font-weight='600' fill='#ffffff'>" + fvEsc(pillLabel) + "</text>";
out += "<text class='battery-balance-value' x='" + (i ? x + w - 8 : x + 24 + (w - 28) / 2) + "' y='" + (y + 17) + "' text-anchor='" + (i ? "end" : "middle") + "' font-size='" + (i ? 14 : 11) + "' font-weight='800'" + (i ? "" : " textLength='" + (w - 31) + "' lengthAdjust='spacingAndGlyphs'") + " fill='" + pillCol + "'>" + pillValue + "</text>";
out += "</g>";
});
return out + "</g>";
}
function rabbitHeaterIndicator(data, y) {
if (!data || data.rabbit_heater_on !== true) return "";
return "<g class='rabbit-heater-indicator' role='img' aria-label='Rabbit heater ON' transform='translate(211 " + y + ")'>" +
"<rect width='154' height='26' rx='6' fill='#ffb020' stroke='#ffcf66' stroke-width='1'/>" +
"<path d='M14 3 C14 3 7 12 7 16 A7 7 0 0 0 21 16 C21 12 14 3 14 3 Z' fill='none' stroke='#211500' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'/>" +
"<text x='28' y='17.5' font-size='12' font-weight='800' fill='#211500'>Rabbit heater ON</text></g>";
}
function renderRV(x, y, on, scale) {
var px = (typeof x === "number" && isFinite(x)) ? x : (parseFloat(x) || 0);
var py = (typeof y === "number" && isFinite(y)) ? y : (parseFloat(y) || 0);
var s = (scale === undefined || scale === null) ? 1 : Number(scale);
if (!isFinite(s) || s <= 0) { s = 1; }
var active = !!on;
var label = active ? "RV fridge on" : "RV fridge off";
var out = [];
function add(v) { out.push(v); }
add('<g class="rvi-root ' + (active ? 'rvi-on' : 'rvi-off') + '" transform="translate(' + px + ' ' + py + ') scale(' + s + ')" role="img" aria-label="' + label + '">');
add('<title>' + label + '</title>');
if (active) {
add('<style type="text/css">' +
'@-webkit-keyframes rvi-pulse{0%,100%{opacity:1}50%{opacity:.68}}' +
'@keyframes rvi-pulse{0%,100%{opacity:1}50%{opacity:.68}}' +
'.rvi-on .rvi-fridge{-webkit-animation:rvi-pulse 2s ease-in-out infinite;animation:rvi-pulse 2s ease-in-out infinite}' +
'.rvi-off .rvi-fridge{-webkit-animation:none;animation:none}' +
'@media (prefers-reduced-motion:reduce){.rvi-on .rvi-fridge{-webkit-animation:none;animation:none}}' +
'</style>');
}
add('<ellipse cx="55" cy="47.8" rx="51" ry="1.4" fill="#010409" opacity=".65"/>');
add('<path d="M32 5.5 L34 2.2 Q34.5 1.5 36 1.5 H46 Q48 1.5 49 2.5 L51 5.5 Z" fill="#c9c5b8" stroke="#8c887c" stroke-width=".6"/>');
add('<path d="M37 3.5 H47" stroke="#77756c" stroke-width=".7"/>');
add('<path d="M75 5.5 V3.5 H81 V5.5 Z" fill="#b8b4a7"/>');
add('<rect x="6" y="38" width="97" height="3.5" fill="#3b352e"/>');
add('<path d="M6 5 H87 L109.2 37 L109.2 40.3 H5 Q2.5 40.3 2.5 37.8 V8.5 Q2.5 5 6 5 Z" fill="#f3ebd8" stroke="#cfc4ab" stroke-width=".8" stroke-linejoin="miter"/>');
add('<path d="M2.9 34.3 H106.88 L108.8 37.1 V39.9 H5 Q2.9 39.9 2.9 37.8 Z" fill="#793f36"/>');
add('<path d="M2.9 24.5 H57 L60.5 23.3 H99.25 L100.91 25.7 H61 L57.5 26.8 H2.9 Z" fill="#c8a06c"/>');
add('<path d="M2.9 27.4 H102.09 L104.31 30.6 H2.9 Z" fill="#8b4438"/>');
add('<path d="M2.9 31.4 H104.87 L105.77 32.7 H2.9 Z" fill="#df8b45"/>');
add('<path d="M4.5 6.5 H86.5" stroke="#fff9e9" stroke-width="1.2" stroke-linecap="round"/>');
add('<rect x="4.5" y="7.7" width="69" height="2" rx="1" fill="#a69c87" stroke="#62594c" stroke-width=".5"/>');
add('<path d="M5.5 8.7 V23.5" stroke="#9e927b" stroke-width=".85"/>');
add('<rect x="8" y="12" width="15" height="10" rx="1.4" fill="#233747" stroke="#4e463d" stroke-width="1"/>');
add('<path d="M9 13 H11.8 L11 21 H9 Z M22 13 H19.2 L20 21 H22 Z" fill="#c0a277"/>');
add('<path d="M13.1 20.5 L17.3 13.7" stroke="#5b788c" stroke-width="1.1"/>');
add('<rect x="2.6" y="29" width="1.8" height="5.5" rx=".4" fill="#df5344"/>');
add('<rect x="28.5" y="10.7" width="27.5" height="28.6" rx="2.3" fill="#0d1117" stroke="#8a6847" stroke-width="1.2"/>');
add('<path d="M30 37.7 H54.5 V38.6 H30 Z" fill="#5b4431"/>');
if (active) {
add('<g class="rvi-fridge">');
add('<rect x="33.5" y="12.5" width="17.5" height="25" rx="1.8" fill="none" stroke="#58a6ff" stroke-width="5" opacity=".13"/>');
add('<rect x="33.5" y="12.5" width="17.5" height="25" rx="1.8" fill="none" stroke="#58a6ff" stroke-width="2.6" opacity=".28"/>');
} else {
add('<g class="rvi-fridge">');
}
add('<path d="M35.2 36.5 V38.3 H49.3 V36.5" fill="none" stroke="' + (active ? '#58a6ff' : '#8b949e') + '" stroke-width="1.2"/>');
add('<rect class="rvi-fridge-body" x="33.5" y="12.5" width="17.5" height="25" rx="1.8" fill="' + (active ? '#58a6ff' : '#000000') + '" stroke="' + (active ? '#a5d0ff' : '#9aa3ad') + '" stroke-width=".95"/>');
var detail = active ? '#0d3158' : '#9aa3ad';
add('<path d="M33.8 21.5 H50.7" fill="none" stroke="' + (active ? '#0b2948' : '#9aa3ad') + '" stroke-width="1.5"/>');
add('<path d="M36.6 15.6 V19 M36.6 24 V29.8" fill="none" stroke="' + detail + '" stroke-width="1.9" stroke-linecap="round"/>');
add('<path d="M43.7 15.1 H48.2" stroke="' + detail + '" stroke-width="1.2" stroke-linecap="round"/>');
add('<path d="M36 34.5 H48.5 M36 35.9 H48.5" stroke="' + (active ? '#25649f' : '#6e7681') + '" stroke-width=".65"/>');
add('</g>');
add('<rect x="59.5" y="11" width="12" height="29.5" rx="1.2" fill="#f3ebd8" stroke="#594c3e" stroke-width=".9"/>');
add('<rect x="61.3" y="12.8" width="8.4" height="9.7" rx=".8" fill="#233747" stroke="#514b43" stroke-width=".6"/>');
add('<path d="M62.3 21.2 L66.7 13.9" stroke="#5b788c" stroke-width="1.2"/>');
add('<path d="M60 24.2 H71 V26 H60 Z" fill="#c8a06c"/>');
add('<path d="M60 27.4 H71 V30.6 H60 Z M60 34.3 H71 V40 H60 Z" fill="#8b4438"/>');
add('<path d="M60 31.4 H71 V32.7 H60 Z" fill="#df8b45"/>');
add('<rect x="60.7" y="26.1" width="2.8" height="1.2" rx=".4" fill="#211d19"/>');
add('<path d="M59 40.5 H72 V42.5 H59 Z" fill="#aaa395"/>');
add('<path d="M74.5 12 H82.6 L90.2 23 H74.5 Z" fill="#233747" stroke="#453e35" stroke-width=".9" stroke-linejoin="miter"/>');
add('<path d="M76.8 21.8 L80.5 13.3 H82.5 L79 21.8 Z" fill="#55748a"/>');
add('<path d="M82.4 7.5 H88 L99.7 23 H93.1 Z" fill="#31536c" stroke="#302e2a" stroke-width=".9" stroke-linejoin="miter"/>');
add('<path d="M85 9 H87.2 L97 22 H94.4 Z" fill="#769bb2"/>');
add('<path d="M93.7 22 L95.5 20" stroke="#1b2229" stroke-width=".8" stroke-linecap="round"/>');
add('<path d="M97.5 20.5 L101.5 20.5 L101.5 17" fill="none" stroke="#b9b3a5" stroke-width="1" stroke-linejoin="miter"/>');
add('<path d="M100.3 13.5 H102.6 L103.2 19.5 H100.9 Z" fill="#d8d0bd" stroke="#514b43" stroke-width=".6" stroke-linejoin="miter"/>');
add('<path d="M102.5 34.1 H106.8 L108.3 36.5 H101.5 Z" fill="#342f2b"/>');
add('<path d="M104.3 34.3 H106.7 L107.9 36.2 H104 Z" fill="#fff1bd"/>');
add('<path d="M98.8 34.6 H101.2 L100.9 36 H98.5 Z" fill="#f0a14b"/>');
add('<path d="M101 37 H109.2 V40.8 H100 Z" fill="#c1c0b6" stroke="#77766e" stroke-width=".5" stroke-linejoin="miter"/>');
add('<rect x="1" y="38.8" width="5" height="2.6" rx=".7" fill="#c1c0b6" stroke="#77766e" stroke-width=".5"/>');
add('<path d="M8.5 40.5 A8.5 8.5 0 0 1 25.5 40.5 Z" fill="#0d1117" stroke="#e2d8c1" stroke-width=".65"/>');
add('<path d="M75 40.5 A8.5 8.5 0 0 1 92 40.5 Z" fill="#0d1117" stroke="#e2d8c1" stroke-width=".65"/>');
add('<circle cx="17" cy="41.1" r="6.4" fill="#15191e" stroke="#6e7681" stroke-width=".9"/>');
add('<circle cx="83.5" cy="41.1" r="6.4" fill="#15191e" stroke="#6e7681" stroke-width=".9"/>');
add('<circle cx="17" cy="41.1" r="3.8" fill="#c0c4c8" stroke="#777d83" stroke-width=".5"/><circle cx="17" cy="41.1" r="1.3" fill="#5e656d"/>');
add('<circle cx="83.5" cy="41.1" r="3.8" fill="#c0c4c8" stroke="#777d83" stroke-width=".5"/><circle cx="83.5" cy="41.1" r="1.3" fill="#5e656d"/>');
add('</g>');
return out.join('');
}

function rvFridgeIndicator(data, y) {
if (!data || typeof data.rv_fridge_on !== "boolean") return "";
var on = data.rv_fridge_on;
var label = on ? "RV fridge on" : "RV fridge off";
var x = data.rabbit_heater_on === true ? 196 : 92;
if (typeof renderRV !== "function") return "";
return "<g class='rv-fridge-indicator' role='img' aria-label='" + label + "' transform='translate(" +
(data.rabbit_heater_on === true ? 196 : 120) + " " + y + ") scale(.52)'>" +
renderRV(0, 0, on, 1) +
"<text x='117' y='32' font-size='19' font-weight='600' fill='" + (on ? "#a5d0ff" : "#b1bac5") + "'>" +
label + "</text></g>";
}
function buildFlowHtml(data, now) {
pfNormalize(data);
const m = flowModel(data);
const s = m.solar || {};
const night = s.night === true || ((num(s.total_kw) ?? 0) <= 0.05 && data.weather_is_day === false);
let sunriseTxt = "";
if (night) {
try { const sr = nextSunriseInfo(now || new Date()); if (sr && sr.text) sunriseTxt = String(sr.text).replace(/^\u2600\s*/, "sunrise "); } catch (e) {}
}
const GOLD = "#f2cc60", CYAN = "#39d0d8", HEAT = "#ff9f43", MINE = "#a78bfa", HOUSE = "#58a6ff", DIM = "#3a414b", CHG = "#f472b6";
const nodes = {
sun:  { x: 125, y: 6,   w: 140, h: 58 },
wc:   { x: 6,   y: 150, w: 118, h: 94 },
ps:   { x: 136, y: 150, w: 118, h: 94 },
ys:   { x: 266, y: 150, w: 118, h: 94 },
w1:   { x: 6,   y: 372, w: 57,  h: 62 },
w2:   { x: 67,  y: 372, w: 57,  h: 62 },
pr:   { x: 136, y: 372, w: 57,  h: 62 },
ho:   { x: 197, y: 372, w: 57,  h: 62 },
yr:   { x: 266, y: 372, w: 57,  h: 62 },
hw:   { x: 327, y: 372, w: 57,  h: 62 }
};
const cx = (n) => n.x + n.w / 2;
const links = [];
const addLink = (o) => links.push(o);
const LOWER_SHIFT = 68;
const balanceSvg = batteryBalancePanel(data);
const PILL_SPACE = balanceSvg ? 36 : 0;
addLink({ id: "s-wc", d: "M65," + (164 + OAK350_H) + " L65," + (208 + OAK350_H) + "", kw: num(s.wildcat_kw), approx: s.wildcat_approx === true, color: GOLD, lx: 65, ly: 166 });
addLink({ id: "s-ps", d: "M195," + (164 + OAK350_H) + " L195," + (208 + OAK350_H) + "", kw: num(s.printroom_kw), approx: s.printroom_approx !== false, color: GOLD, lx: 195, ly: 166 });
addLink({ id: "s-ys", d: "M325," + (164 + OAK350_H) + " L325," + (208 + OAK350_H) + "", kw: num(s.yurt_kw), approx: s.yurt_approx !== false, color: GOLD, lx: 325, ly: 166 });
const tOn = m.transfer.on === true;
addLink({ id: "xfer", d: "M112,244 C96,312 164,312 148,244", kw: tOn ? num(m.transfer.sent_kw) : 0, approx: true, color: CYAN,
lx: PILL_SPACE ? 100 : 78, ly: PILL_SPACE ? 274 : 326, label: tOn ? null : "off", name: "\u26a1 transfer", recv: tOn ? num(m.transfer.received_kw) : null });
const chgAc = num(m.charger.ac_kw);
addLink({ id: "chg", d: "M242,244 C226,312 294,312 278,244", kw: chgAc, approx: true, color: CHG,
lx: 312, ly: PILL_SPACE ? 272 : 326, label: (chgAc != null && chgAc > 0.02) ? null : "off", name: "charger" });
const rigLink = (id, from, to, rig, color, name) => {
const r = rig || {};
const kw = num(r.kw);
const inactive = r.state === "hold" || r.state === "off" || (kw != null && kw <= 0.02);
const a = nodes[from], b = nodes[to];
addLink({ id: id, d: "M" + cx(a) + ",244 C" + cx(a) + ",320 " + cx(b) + ",300 " + cx(b) + ",372", kw: inactive ? 0 : kw,
approx: r.approx === true, color: color, lx: cx(b), ly: 0, below: true,
label: inactive ? (r.state === "hold" ? "hold" : (r.state === "off" ? "off" : "stopped")) : (r.state === "stopped" ? "stopped" : null),
name: name, forceActive: !inactive && kw != null && kw > 0.02 });
};
rigLink("wc-w1", "wc", "w1", m.rigs.wildcat1, MINE, "W1");
rigLink("wc-w2", "wc", "w2", m.rigs.wildcat2, MINE, "W2");
rigLink("ps-pr", "ps", "pr", m.rigs.printroom, MINE, "Print");
const house = num(m.ps.house_kw);
addLink({ id: "ps-ho", d: "M" + cx(nodes.ps) + ",244 C" + cx(nodes.ps) + ",320 " + cx(nodes.ho) + ",300 " + cx(nodes.ho) + ",372", kw: house, approx: true, color: HOUSE, below: true, name: "loads" });
rigLink("ys-yr", "ys", "yr", m.rigs.yurt, MINE, "Yurt");
const hOn = m.heater.on === true;
addLink({ id: "ys-hw", d: "M" + cx(nodes.ys) + ",244 C" + cx(nodes.ys) + ",320 " + cx(nodes.hw) + ",300 " + cx(nodes.hw) + ",372", kw: hOn ? num(m.heater.kw) ?? num(m.heater.rated_kw) : 0, approx: true, color: HEAT, below: true, label: hOn ? null : "off", name: "H2O" });
if (PILL_SPACE) {
links.forEach(L => {
const top = 194 - (LOWER_SHIFT + PILL_SPACE);
const bottom = 312 - (LOWER_SHIFT + PILL_SPACE);
if (L.id === "xfer" || L.id === "chg") {
const a = L.id === "xfer" ? 112 : 242, b = a + 36;
L.d = "M" + a + "," + top + " C" + a + "," + (152 - LOWER_SHIFT - PILL_SPACE) +
" " + b + "," + (152 - LOWER_SHIFT - PILL_SPACE) + " " + b + "," + top;
return;
}
if (L.id.indexOf("s-") === 0) return;
const match = /^M([\d.]+),244 C[\d.,]+ [\d.,]+ ([\d.]+),372$/.exec(L.d);
if (!match) return;
const from = Number(match[1]), to = match[2];
if (from === 195) {
L.d = "M195," + bottom + " L195,300 C195,340 " + to + ",337 " + to + ",372";
} else {
const side = from === 65 ? 9 : 381;
const edge = from === 65 ? 4 : 386;
L.d = "M" + side + "," + (bottom - 14) + " C" + edge + "," + (bottom - 14) +
" " + edge + "," + (bottom - 10) + " " + edge + "," + (bottom - 6) +
" L" + edge + ",300 C" + edge + ",342 " + to + ",337 " + to + ",372";
}
});
}
let paths = "", labels = "", lowerPaths = "";
const isSolar = L => L.id === "s-wc" || L.id === "s-ps" || L.id === "s-ys";
for (const L of links) {
let linkPath = "";
const kw = num(L.kw);
const active = !(night && isSolar(L)) && (L.forceActive === true || (L.forceActive !== false && kw != null && kw > 0.02 && L.label !== "off" && L.label !== "hold"));
const w = active ? Math.min(7, 1.6 + kw * 0.75) : 1.4;
const col = active ? L.color : DIM;
linkPath += "<path id='p-" + L.id + "' d='" + L.d + "' fill='none' stroke='" + col + "' stroke-opacity='" + (active ? "0.55" : "0.9") + "' stroke-width='" + w.toFixed(1) + "' stroke-linecap='round'" + (active ? " marker-end='url(#ah-" + L.color.slice(1) + ")'" : "") + "/>";
if (active) {
const dur = Math.max(0.7, Math.min(3.2, 2.6 / Math.sqrt(Math.max(kw, 0.05))));
const dots = kw >= 3 ? 3 : (kw >= 0.8 ? 2 : 1);
for (let i = 0; i < dots; i++) {
const r = Math.min(4.2, 2.2 + w * 0.28);
linkPath += "<circle r='" + r.toFixed(1) + "' fill='" + L.color + "'><animateMotion dur='" + dur.toFixed(2) + "s' begin='-" + (dur * i / dots).toFixed(2) + "s' repeatCount='indefinite'><mpath href='#p-" + L.id + "'/></animateMotion></circle>";
}
}
if (isSolar(L)) paths += linkPath; else lowerPaths += linkPath;
}
const lab = (x, y, text, col, size, weight) => "<text x='" + x + "' y='" + y + "' text-anchor='middle' font-size='" + (size || 11) + "' font-weight='" + (weight || 600) + "' fill='" + col + "' stroke='#0d1117' stroke-width='3' paint-order='stroke'>" + fvEsc(text) + "</text>";
for (const L of links) {
const kw = num(L.kw);
const active = L.forceActive === true || (L.forceActive !== false && kw != null && kw > 0.02 && L.label !== "off" && L.label !== "hold");
const col = active ? L.color : "#6e7681";
if (isSolar(L)) {
if (!night && num(L.kw) == null) labels += lab(L.lx + 28, L.ly - LOWER_SHIFT - PILL_SPACE, "n/a", "#8b949e", 10.5);
} else if (L.id === "xfer" || L.id === "chg") {
let txt = L.name + " ";
if (!active) txt += L.label || "off";
else if (L.id === "xfer") txt += flowKw(kw, true) + (L.recv != null ? " \u2192 " + flowKw(L.recv, true) : "");
else txt += flowKw(kw, true) + (num(m.charger.dc_kw) != null ? " → " + flowKw(num(m.charger.dc_kw), true) : " in");
if (L.id === "chg") {
var chargerValues = txt.slice(L.name.length + 1);
if (!active) {
labels += lab(PILL_SPACE ? 290 : 300, L.ly, "Hot Water Shed charger off", col, 10.5).replace("<text ", "<text class='charger-wire-label' ");
} else {
labels += lab(PILL_SPACE ? 290 : 300, L.ly - 10, "Hot Water Shed charger", col, 10.5).replace("<text ", "<text class='charger-wire-label' ");
labels += lab(PILL_SPACE ? 290 : 300, L.ly + 7, chargerValues, col, 10.5).replace("<text ", "<text class='charger-wire-label' ");
}
} else labels += lab(L.lx, L.ly, txt, col, 10.5);
}
}
const rect = (n, stroke, fill, dash) => "<rect x='" + n.x + "' y='" + n.y + "' width='" + n.w + "' height='" + n.h + "' rx='12' fill='" + (fill || "#161b22") + "' stroke='" + stroke + "' stroke-width='1.6'" + (dash ? " stroke-dasharray='4 3'" : "") + "/>";
const txt = (x, y, t, col, size, weight, anchor) => "<text x='" + x + "' y='" + y + "' text-anchor='" + (anchor || "middle") + "' font-size='" + size + "' font-weight='" + (weight || 500) + "' fill='" + col + "'>" + fvEsc(t) + "</text>";
let g = "";
const sunKw = num(s.total_kw);
g += "<rect x='2' y='1' width='386' height='" + (173 + OAK350_H) + "' rx='12' fill='" + (night ? "#101722" : "#171b1b") + "' stroke='" + (night ? "#30394b" : "#5b4b22") + "' stroke-width='1.2'/>";
if (night) {
g += "<path d='M24,5 A9,9 0 1 0 31,20 A8,8 0 0 1 24,5 Z' fill='#c9d5ef'/><circle cx='39' cy='9' r='1' fill='#c9d5ef'/><circle cx='44' cy='18' r='.8' fill='#c9d5ef'/>";
} else {
g += "<circle cx='22' cy='14' r='6' fill='" + GOLD + "'/><path d='M22,3 V5 M22,23 V25 M11,14 H13 M31,14 H33 M14,6 L15.5,7.5 M28.5,20.5 L30,22 M14,22 L15.5,20.5 M28.5,7.5 L30,6' stroke='" + GOLD + "' stroke-width='1.4'/>";
}
g += txt(52, 19, "Solar farm", "#e6edf3", 13, 700, "start");
g += txt(136, 19, night ? (sunriseTxt || "night") : "3 arrays", "#a0aab6", 10.5, 500, "start");
{
const ratio = num(data.solar_ratio);
if (ratio != null) {
const pct = Math.round(ratio * 100);
const col = pct >= 100 ? "#3fb950" : (pct >= 70 ? "#d29922" : "#f85149");
g += "<g id='fcstPct'>" + txt(184, 19, pct + "% of forecast", col, 10, 700, "start").replace("<text ", "<text textLength='82' lengthAdjust='spacingAndGlyphs' ") + "</g>";
}
}
g += txt(379, 20, "Total " + (sunKw == null ? "n/a" : sunKw.toFixed(1) + " kW"), night ? "#ffffff" : GOLD, 17, 800, "end");
let harvestStale = false;
try {
const feedMs = Date.parse(String(data.updated_iso || ""));
if (isFinite(feedMs)) {
const harvestFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const harvestDay = ms => {
const parts = harvestFmt.formatToParts(new Date(ms));
const part = t => (parts.find(p => p.type === t) || {}).value;
return part("year") + "-" + part("month") + "-" + part("day");
};
harvestStale = harvestDay(feedMs) < harvestDay(Date.now());
}
} catch (e) {}
let harvestTenths = 0, harvestKnown = 0, harvestApprox = false;
for (const harvestKey of ["wildcat", "printroom", "yurt"]) {
const value = harvestStale ? null : num(data[harvestKey + "_pv_today_kwh"]);
if (value != null && value >= 0) {
harvestTenths += Math.round(Number(value.toFixed(1)) * 10);
harvestKnown++;
const basis = String(data[harvestKey + "_pv_today_basis"] || "");
const estimated = harvestKey === "wildcat" ? s.wildcat_approx === true : s[harvestKey + "_approx"] !== false;
if (estimated || basis.indexOf("approx") === 0) harvestApprox = true;
}
}
const harvestValue = harvestKnown ? (harvestApprox ? "\u2248" : "") + (harvestTenths / 10).toFixed(1) + " kWh" : "n/a";
const harvestDetail = harvestStale ? "Waiting for today's data" :
(harvestKnown > 0 && harvestKnown < 3 ? harvestValue + " (" + harvestKnown + " of 3 arrays)" : harvestValue);
const solarArray = (key, n, name) => {
const kw = num(s[key + "_kw"]);
const c = cx(n);
const producing = !night && kw != null && kw > 0.02;
let out = "<g class='solar-array' data-bank='" + key + "'>";
const solarCapacities = { wildcat: 17.2, printroom: 16.3, yurt: 6.8 };
const solarCapacity = solarCapacities[key] || 0;
const panelCount = Math.max(0, Math.round(solarCapacity)); // One drawn panel per kW.
const panel = (x, y, w, h, skew) => {
const fill = night ? "#17263b" : (producing ? "#174f91" : "#29415c");
let z = "<polygon class='solar-module' points='" + (x + skew) + "," + y + " " + (x + w) + "," + y + " " + (x + w - skew) + "," + (y + h) + " " + x + "," + (y + h) +
"' fill='" + fill + "' stroke='" + (night ? "#536174" : "#b6c5d4") + "' stroke-width='.8' stroke-linejoin='round'/>";
let grid = "";
for (let i = 1; i < 3; i++) {
const top = x + skew + (w - skew) * i / 3;
const bottom = x + (w - skew) * i / 3;
grid += "M" + top.toFixed(1) + "," + y + " L" + bottom.toFixed(1) + "," + (y + h) + " ";
}
const yy = y + h / 2;
grid += "M" + (x + skew / 2).toFixed(1) + "," + yy.toFixed(1) + " H" + (x + w - skew / 2).toFixed(1) + " ";
z += "<path d='" + grid + "' fill='none' stroke='" + (night ? "#30435c" : "#79acd8") + "' stroke-width='.45'/>";
if (producing) z += "<polygon points='" + (x + skew + w * .10) + "," + (y + 1) + " " + (x + skew + w * .30) + "," + (y + 1) + " " + (x + w * .20) + "," + (y + h - 1) + " " + (x + w * .08) + "," + (y + h - 1) + "' fill='#ffffff' opacity='.13'/>";
return z;
};
out += "<g class='solar-panels' data-capacity-kw='" + solarCapacity + "' data-panel-count='" + panelCount + "' transform='translate(0 6.6) scale(1 0.77)'>";
const panelCols = 6, panelMaxRows = Math.ceil(Math.max(...Object.values(solarCapacities).map(Math.round)) / panelCols);
const panelGapX = 3, panelGapY = 3;
const panelW = (116 - (panelCols - 1) * panelGapX) / panelCols;
const panelH = (46 - (panelMaxRows - 1) * panelGapY) / panelMaxRows;
const panelRows = Math.max(1, Math.ceil(panelCount / panelCols));
const panelBottom = 78;
const panelTop = panelBottom - panelRows * panelH - (panelRows - 1) * panelGapY;
const bottomCount = Math.floor(panelCount / panelRows) + (panelRows - 1 < panelCount % panelRows ? 1 : 0);
const bottomWidth = bottomCount * panelW + Math.max(0, bottomCount - 1) * panelGapX;
out += "<path d='M" + (c - bottomWidth * .28) + "," + (panelBottom - 2) + " V82 M" + (c + bottomWidth * .28) + "," + (panelBottom - 2) + " V82' stroke='" + (night ? "#46505e" : "#8b949e") + "' stroke-width='2'/>";
let panelsDrawn = 0;
for (let row = 0; row < panelRows; row++) {
const inRow = Math.floor(panelCount / panelRows) + (row < panelCount % panelRows ? 1 : 0);
const rowWidth = inRow * panelW + Math.max(0, inRow - 1) * panelGapX;
for (let col = 0; col < inRow; col++) {
out += panel(Number((c - rowWidth / 2 + col * (panelW + panelGapX)).toFixed(2)), Number((panelTop + row * (panelH + panelGapY)).toFixed(2)), Number(panelW.toFixed(2)), Number(panelH.toFixed(2)), 2.4);
panelsDrawn++;
}
}
out += "<path d='M" + (c - bottomWidth / 2) + ",82 H" + (c + bottomWidth / 2) + "' stroke='" + (night ? "#35422f" : "#5d7041") + "' stroke-width='2' stroke-linecap='round'/>";
out += "</g>";
out += txt(c, 84, name, "#d0d7de", 11, 700);
const approx = key === "wildcat" ? s.wildcat_approx === true : s[key + "_approx"] !== false;
const live = kw == null ? "n/a" : (approx ? "\u2248" : "") + kw.toFixed(2) + " kW";
const dailyRaw = harvestStale ? null : num(data[key + "_pv_today_kwh"]);
const daily = dailyRaw != null && dailyRaw >= 0 ? dailyRaw : null;
const today = daily == null ? "n/a" : (approx ? "\u2248" : "") + daily.toFixed(1) + " kWh";
out += txt(c, 100, live, producing ? GOLD : "#b1bac5", 13, 700);
out += txt(c, 114, "today " + today, "#b1bac5", 10.5, 500);
const records = data.solar_peak_records && typeof data.solar_peak_records === "object" ? data.solar_peak_records : {};
const record = records[key] || {};
const peak = num(record.kw);
let peakDate = "";
const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(record.date || ""));
if (dateParts) {
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const month = months[Number(dateParts[2]) - 1];
if (month) peakDate = month + " " + Number(dateParts[3]);
}
const todayPeaks = data.solar_peaks_today && typeof data.solar_peaks_today === "object" ? data.solar_peaks_today : null;
let todayPeak = null;
if (todayPeaks && todayPeaks.arrays && todayPeaks.arrays[key]) {
todayPeak = num(todayPeaks.arrays[key].kw);
try {
const nowMs = Date.now();
const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const parts = fmt.formatToParts(new Date(nowMs));
const part = t => (parts.find(p => p.type === t) || {}).value;
const currentDay = part("year") + "-" + part("month") + "-" + part("day");
if (part("year") && todayPeaks.date !== currentDay && todayPeaks.date < currentDay) todayPeak = 0;
} catch (e) {}
}
const todayPeakText = "Today peak " + (todayPeak == null ? "n/a" : todayPeak.toFixed(1) + " kW");
const peakText = peak == null ? "Record n/a" : "Record " + peak.toFixed(1) + " kW";
const peakFull = peakText + (peak != null && peakDate ? " (" + peakDate + ")" : "");
out += "<g class='solar-today-peak'>" + txt(c, 128, todayPeakText, "#8fd8ff", 9.5, 700) + "</g>";
out += "<g class='solar-peak'>" + txt(c, 142, peakFull, "#f2cc60", 9.5, 700) + "</g>";
return out + "</g>";
};
g += solarArray("wildcat", nodes.wc, "WILDCAT ARRAYS");
g += solarArray("printroom", nodes.ps, "POWER STATION");
g += solarArray("yurt", nodes.ys, "HOT WATER SHED");
g += "<g class='solar-harvest' data-known='"+harvestKnown+"'><path class='solar-harvest-line' d='M12," + (148 + OAK350_H) + " H378' stroke='#30363d' stroke-width='1'/>" +
txt(12, 164 + OAK350_H, "Farm-wide solar harvested today", "#e6edf3", 11.5, 700, "start").replace("<text ", "<text class='solar-harvest-label' ") +
txt(378, 164 + OAK350_H, harvestDetail, night ? "#ffffff" : GOLD, 13, 800, "end").replace("<text ", "<text class='solar-harvest-value' ") + "</g>";
g += "<path d='M130,31 V143 M260,31 V143' stroke='#30363d' stroke-width='1'/>";
const bankNode = (key, n, title, sub) => {
const b = m.banks[key] || {};
const soc = num(b.soc_pct);
const col = flowSocColor(soc);
const c = cx(n);
const x = n.x + 3, y = 194, w = n.w - 6, h = 118;
const innerX = x + 5, innerY = y + 5, innerW = w - 10, innerH = h - 10;
const level = soc == null ? 0 : Math.max(0, Math.min(100, soc));
const fillH = innerH * level / 100;
const low = soc != null && soc < 15;
const clip = "flow-batt-" + key;
let out = "<g class='battery-bank' data-bank='" + key + "' data-soc='" + (soc == null ? "n/a" : soc) + "'>";
out += "<defs><clipPath id='" + clip + "'><rect x='" + innerX + "' y='" + innerY + "' width='" + innerW + "' height='" + innerH + "' rx='4'/></clipPath></defs>";
out += "<g class='battery-casing'" + (low ? " data-low='true'" : "") + ">";
if (low) out += "<animate attributeName='opacity' values='1;.28;1' dur='1s' repeatCount='indefinite'/>";
out += "<rect x='" + (c - 16) + "' y='184' width='32' height='12' rx='3' fill='#8b949e' stroke='#c9d1d9' stroke-width='1.2'/>";
out += "<rect x='" + x + "' y='" + y + "' width='" + w + "' height='" + h + "' rx='9' fill='#161b22' stroke='" + (low ? col : "#a0aab4") + "' stroke-width='3'/>";
out += "<g clip-path='url(#" + clip + ")'>";
out += "<rect class='battery-fill' x='" + innerX + "' y='" + (innerY + innerH - fillH).toFixed(2) + "' width='" + innerW + "' height='" + fillH.toFixed(2) + "' fill='" + col + "' fill-opacity='.72'/>";
out += "<rect x='" + innerX + "' y='" + innerY + "' width='12' height='" + innerH + "' fill='#ffffff' opacity='.07'/>";
const rate = num(b.rate_kw), dir = String(b.direction || "");
let rt = "rate n/a", rc = "#6e7681";
if (rate != null && dir) {
if (dir === "charging") {
const h = num(b.hours_to_full), t = String(b.time_text || "");
rt = "\u2191" + flowKw(rate) + " " + ((t === "Full" || (h != null && h <= 0)) ? "Full" : (/not full/i.test(t) ? "n/full" : (h != null ? flowHours(h) : "\u2014")));
rc = "#52d681";
} else if (dir === "discharging") {
const h = num(b.hours_to_empty);
rt = "\u2193" + flowKw(rate) + (h != null ? " " + flowHours(h) : "");
rc = h != null && h <= 1.5 ? "#ff6b6b" : (h != null && h <= 3 ? "#ffb020" : "#58a6ff");
} else { rt = "steady"; rc = "#8b949e"; }
}
if ((dir === "charging" || dir === "discharging") && rate != null && Math.abs(rate) > 0) {
const charging = dir === "charging";
out += "<g class='battery-motion' data-direction='" + dir + "'>";
out += "<animateTransform attributeName='transform' type='translate' from='0 " + (charging ? "27" : "-27") + "' to='0 0' dur='" +
(Math.abs(rate) >= 2 ? "1.1" : "1.8") + "s' repeatCount='indefinite'/>";
for (let j = -1; j <= 4; j++) {
const cy = innerY + j * 27;
for (const side of [-1, 1]) {
const xx = c + side * 37;
const d = charging ? "M" + (xx - 6) + "," + (cy + 4) + " L" + xx + "," + (cy - 3) + " L" + (xx + 6) + "," + (cy + 4)
: "M" + (xx - 6) + "," + (cy - 3) + " L" + xx + "," + (cy + 4) + " L" + (xx + 6) + "," + (cy - 3);
out += "<path d='" + d + "' fill='none' stroke='#e6edf3' stroke-opacity='.55' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/>";
}
}
out += "</g>";
}
for (let j = 1; j < 4; j++) {
const yy = innerY + innerH * j / 4;
out += "<path d='M" + innerX + "," + yy.toFixed(2) + " H" + (innerX + innerW) + "' stroke='#0d1117' stroke-opacity='.48' stroke-width='1.5'/>";
}
out += "</g></g>";
out += "<text x='" + c + "' y='" + (y + 19) + "' text-anchor='middle' font-size='" + (key === "wildcat" ? 12 : 11) + "' font-weight='700' fill='#ffffff' stroke='#0d1117' stroke-width='3' paint-order='stroke'>" + fvEsc(title) + "</text>";
out += "<text x='" + c + "' y='" + (y + 52) + "' text-anchor='middle' font-size='29' font-weight='800' fill='#ffffff' stroke='#0d1117' stroke-width='4' paint-order='stroke'>" + fvEsc(soc == null ? "n/a" : Math.round(soc) + "%") + "</text>";
const capacity = pfCap(b,key);
const energyText = (soc == null ? "n/a" : (capacity * level / 100).toFixed(1)) + " / " + capacity + " kWh";
out += "<text class='battery-energy' x='" + c + "' y='" + (y + 75) + "' text-anchor='middle' font-size='12.5' font-weight='800' fill='#ffffff' stroke='#0d1117' stroke-width='3' paint-order='stroke'>" + fvEsc(energyText) + "</text>";
const timeSuffix = dir === "charging" ? "charging" : (dir === "discharging" && num(b.hours_to_empty) != null ? "to empty" : "");
const measuredV = pfVolt(b,key);
const measuredMs = Date.parse(String(b.voltage_iso || ""));
let suffix = measuredV != null && measuredV > 0 ? measuredV.toFixed(1) + " V" : timeSuffix;
let voltageSize = 10;
if (measuredV != null && measuredV > 0) {
if (!isFinite(measuredMs)) {
suffix += " · time n/a";
} else if (Date.now() - measuredMs > 30 * 60 * 1000) {
let stamp = String(b.voltage_time_pt || "");
try {
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", hour12: true });
stamp = timeFmt.format(new Date(measuredMs));
if (dayFmt.format(new Date(measuredMs)) !== dayFmt.format(new Date())) {
const md = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" });
stamp = md.format(new Date(measuredMs)) + " " + stamp;
}
} catch (e) {}
suffix += " · " + (stamp || "time n/a");
}
if (timeSuffix && isFinite(measuredMs) && Date.now() - measuredMs <= 30 * 60 * 1000) {
suffix += " · " + timeSuffix;
}
voltageSize = Math.min(10.5, (w - 16) / (suffix.length * 0.54));
}
out += "<rect x='" + (x + 6) + "' y='" + (y + 85) + "' width='" + (w - 12) + "' height='26' rx='4' fill='#0d1117' fill-opacity='.76'/>";
out += txt(c, y + 96, rt, rc === "#6e7681" ? "#b1bac5" : rc, 11.5, 700);
out += "<text class='battery-voltage' x='" + c + "' y='" + (y + 107) + "' text-anchor='middle' font-size='" + voltageSize.toFixed(2) + "' font-weight='700' fill='#ffffff'>" + fvEsc(suffix) + "</text>";
return out + "</g>";
};
let lower = "";
g += bankNode("wildcat", nodes.wc, "WILDCAT", "60 kWh \u00b7 48V");
g += bankNode("printroom", nodes.ps, "POWER STATION", "90 kWh \u00b7 48V");
g += bankNode("yurt", nodes.ys, "HOT WATER SHED", "27.3 kWh \u00b7 36V");
const loadNode = (n, title, value, col, sub) => {
let out = rect(n, col);
if (title === "YURT LOADS" || title === "H2O HEATER") {
const parts = title.split(" ");
out += txt(cx(n), n.y + 12, parts[0], "#c9d1d9", 9.5, 700);
out += txt(cx(n), n.y + 22, parts[1], "#c9d1d9", 9.5, 700);
} else {
out += txt(cx(n), n.y + 16, title, "#c9d1d9", 10.5, 700);
}
out += txt(cx(n), n.y + 36, value, col, 12.5, 700);
if (title === "YURT LOADS" && sub) {
out += "<text x='" + cx(n) + "' y='" + (n.y + 51) + "' text-anchor='middle' font-size='8' font-weight='500' fill='#8b949e' textLength='" + (n.w - 10) + "' lengthAdjust='spacingAndGlyphs'>" + fvEsc(sub) + "</text>";
} else out += txt(cx(n), n.y + 52, sub || "", "#8b949e", 9.5);
return out;
};
const rigNode = (n, title, rig, name) => {
const r = rig || {};
const kw = num(r.kw);
const inactive = r.state === "hold" || r.state === "off" || (kw != null && kw <= 0.02);
const col = inactive ? "#6e7681" : MINE;
const val = inactive ? (r.state === "hold" ? "hold" : (r.state === "off" ? "off" : "stopped")) : (kw == null ? "n/a" : flowKw(kw, r.approx === true));
const sub = (!inactive && r.state === "stopped") ? "stopped" : (r.approx === true && !inactive ? "standby est." : "");
return loadNode(n, title, val, col, sub);
};
lower += rigNode(nodes.w1, "W1", m.rigs.wildcat1);
lower += rigNode(nodes.w2, "W2", m.rigs.wildcat2);
lower += rigNode(nodes.pr, "PRINT", m.rigs.printroom);
lower += loadNode(nodes.ho, "YURT LOADS", house == null ? "n/a" : flowKw(house, true), house != null && house > 0.02 ? HOUSE : "#6e7681", "heat\u00b7PC\u00b7well");
lower += rigNode(nodes.yr, "YURT RIG", m.rigs.yurt);
lower += loadNode(nodes.hw, "H2O HEATER", hOn ? flowKw(num(m.heater.kw) ?? 2.25, true) : "off", hOn ? HEAT : "#6e7681", hOn ? "on" : "switch off");
let budget = "";
{
const ROW = 446 + LOWER_SHIFT + 6 + PILL_SPACE;
const gHours = num(data.gaming_hours_tonight);
const byTime = data.gaming_hours_by_pcs || {};
const timeCap = num(data.gaming_max_hours) || 48;
budget += "<rect class='budget-node' x='2' y='" + ROW + "' width='190' height='124' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>";
budget += "<rect class='budget-node' x='198' y='" + ROW + "' width='190' height='124' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>";
const feedCol = "#3fb950";
budget += "<path d='M195," + (244 + LOWER_SHIFT) + "' fill='none'/>";
budget += "<path d='M150," + (ROW - 2) + " V" + (ROW) + " M240," + (ROW - 2) + " V" + (ROW) + "' stroke='" + feedCol + "' stroke-opacity='0.6' stroke-width='2'/>";
budget += "<path d='M150," + (ROW - 2) + " H240' stroke='" + feedCol + "' stroke-opacity='0.6' stroke-width='2'/>";
budget += "<path d='M195," + (ROW - 14) + " V" + (ROW - 2) + "' stroke='" + feedCol + "' stroke-opacity='0.6' stroke-width='2'/>";
budget += txt(12, ROW + 16, "Gaming PCs", "#ffffff", 11.5, 700, "start");
const gpCompact = "";
if (gpCompact) budget += txt(182, ROW + 16, gpCompact, "#b1bac5", 8.5, 500, "end");
[1, 2, 3, 4].forEach(function(n, i) {
const h = n === 4 ? gHours : num(byTime[String(n)]);
const y = ROW + 38 + i * 24;
const color = h == null ? "#b1bac5" : h <= 0 ? "#ff6b6b" : "#8fd19e";
budget += txt(12, y, n + (n === 1 ? " PC" : " PCs"), "#e6edf3", 13, 600, "start");
budget += txt(182, y, h == null ? "n/a" : (Math.round(h * 10) / 10) + "h" + (h >= timeCap ? "+" : ""), color, 14, 800, "end");
});
const heat = data.heat_pump_forecast || {};
const heatH = num(heat.hours);
const heatOn = data.powerflow_heat_pump && data.powerflow_heat_pump.on;
budget += txt(208, ROW + 16, "Heat pump", "#ffe0b8", 11.5, 700, "start");
if (heatOn === true || heatOn === false) budget += txt(378, ROW + 16, heatOn ? "ON" : "OFF", heatOn ? "#ffb86b" : "#b1bac5", 10, 700, "end");
const heatText = heatH == null ? "n/a" : heat.reaches_floor === false && heatH >= 48 ? Math.floor(heatH / 24) + " days+" : (Math.round(heatH * 10) / 10) + "h" + (heat.reaches_floor === false ? "+" : "");
budget += txt(293, ROW + 56, heatText, heatH === 0 ? "#ff6b6b" : "#ffe0b8", 30, 800);
budget += txt(293, ROW + 77, heatH == null ? "Forecast unavailable" : heat.reaches_floor === false ? "No auto-stop in forecast" : "until auto-stop at 25%", "#e6edf3", 10.5, 600);
budget += txt(293, ROW + 93, heatOn === false ? "Cloudy forecast, current loads" : "Cloudy forecast, no extra gaming", "#b1bac5", 9, 500);
const hpKw = num(data.heat_pump_kw_est);
const hpCop = num(data.heat_pump_cop_est), hpF = num(data.heat_pump_outdoor_f);
budget += txt(293, ROW + 112, "COP " + (hpCop == null ? "n/a" : hpCop.toFixed(1)) + (hpF == null ? "" : " @ " + Math.round(hpF) + "°F") + " · " + (hpKw == null ? "n/a" : hpKw.toFixed(2) + " kW"), "#ffd8a8", 9, 500);
}

let unlock = "";
let UNLOCK_H = 0;
{
const TOP = 446 + LOWER_SHIFT + 134 + PILL_SPACE;
const sf = data.gaming_shortfall_kwh && typeof data.gaming_shortfall_kwh === "object" ? data.gaming_shortfall_kwh : null;
const plan = data.gaming_unlock_plan && typeof data.gaming_unlock_plan === "object" ? data.gaming_unlock_plan : null;
const yurtHeldU = oak346YurtHeld(data);
const genRunU = oak346GenRunning(data);
const opts = (Array.isArray(data.gaming_unlock_options) ? data.gaming_unlock_options : []).filter((o) => !(yurtHeldU && oak346YurtStop(o)));
const byPcs = data.gaming_hours_by_pcs && typeof data.gaming_hours_by_pcs === "object" ? data.gaming_hours_by_pcs : null;
if (sf || plan || byPcs || genRunU) {
const kwh = (v) => (num(v) == null ? "n/a" : (Math.round(num(v) * 10) / 10).toFixed(1));
const hrs = (v) => (num(v) == null ? "n/a" : String(Math.round(num(v) * 10) / 10));
const pcHrs = (v) => {
const h = num(v), cap = num(data.gaming_max_hours);
if (h == null) return "n/a";
return hrs(h) + "h" + (cap != null && h >= cap ? "+" : "");
};
const lines = [];
const NO_GAME_RED = "#ff6b6b";
if (genRunU) {
const gU = data.generator || {};
lines.push({ t: "Gaming tonight is covered by the generator" + (gU.stop_at_pt ? " until " + String(gU.stop_at_pt) : " while it runs"), c: "#8fd19e", s: 11, w: 700 });
if (gU.yurt_plan) oak346Wrap(String(gU.yurt_plan), 58).forEach((t) => lines.push({ t: t, c: "#ffd8a8", s: 10.5, w: 600 }));
} else {
if (sf) lines.push({ t: "2 h session needs " + kwh(sf["2h"]) + " kWh more  \u00b7  1 h needs " + kwh(sf["1h"]) + " kWh", c: "#e6edf3", s: 11, w: 700 });
if (byPcs) lines.push({ t: [1, 2, 3, 4].map((n) => n + (n === 1 ? " PC " : " PCs ") + pcHrs(byPcs[String(n)])).join("  \u00b7  "), c: "#8fd19e", s: 10.5, w: 600, parts: [1, 2, 3, 4].flatMap((n) => {
const v = byPcs[String(n)], h = num(v);
const item = { t: n + (n === 1 ? " PC " : " PCs ") + pcHrs(v), c: h != null && Math.round(h * 10) / 10 <= 0 ? NO_GAME_RED : "#8fd19e" };
return n === 1 ? [item] : [{ t: "  \u00b7  ", c: "#8b949e" }, item];
}) });
const wrap = (text, max) => {
const words = String(text).split(/\s+/);
const out = [];
let cur = "";
for (const word of words) {
const next = cur ? cur + " " + word : word;
if (next.length > max && cur) { out.push(cur); cur = word; } else cur = next;
}
if (cur) out.push(cur);
return out;
};
const planDisplay = flowShedName(plan && plan.text, "Hot Water Shed");
const planLines = !plan || !planDisplay ? [] : planDisplay.split(" → ").flatMap((part, i, arr) => wrap(part + (i < arr.length - 1 ? " →" : ""), 58));
if (plan && planDisplay) {
let baseline = false;
(planLines.length <= 3 ? planLines : wrap(planDisplay, 58)).slice(0, 3).forEach((t, i) => {
const ln = { t: t, c: "#ffd8a8", s: 10.5, w: 600 };
if (i === 0) baseline = t.startsWith("No change");
if (planDisplay.startsWith("No change") && baseline) {
const semi = t.indexOf(";");
const current = semi >= 0 ? t.slice(0, semi) : t;
const rest = semi >= 0 ? t.slice(semi) : "";
const re = /(?:[1-4] PCs? )?0(?:\.0+)?\s*h(?![\w.+])/g;
const parts = [];
let last = 0, m;
while ((m = re.exec(current)) !== null) {
if (m.index > 0 && /[\d.]/.test(current.charAt(m.index - 1))) continue;
if (m.index > last) parts.push({ t: current.slice(last, m.index), c: ln.c });
parts.push({ t: m[0], c: NO_GAME_RED });
last = m.index + m[0].length;
}
if (parts.length) {
const tail = current.slice(last) + rest;
if (tail) parts.push({ t: tail, c: ln.c });
ln.parts = parts;
}
if (semi >= 0) baseline = false;
}
lines.push(ln);
});
}
const top = opts.slice(0, 3);
top.forEach((o) => {
const saved = o.conditional ? "if printing" : (num(o.kwh_saved_horizon) == null ? "n/a" : kwh(o.kwh_saved_horizon) + " kWh");
const ok = o.needs_ok ? "  \u00b7 needs OK" : "";
lines.push({ t: "\u2022 " + flowShedName(o.label || o.key, "Hot Water Shed") + ": " + saved + ok, c: o.needs_ok ? "#f2cc60" : "#c9d1d9", s: 10.5, w: 500, opt: true });
});
}
pfAddCost(lines,data,genRunU);
const headH = 22;
const lineH = 16;
UNLOCK_H = headH + lines.length * lineH + 10;
unlock += "<g class='unlock'>";
unlock += "<rect class='unlock-node' x='2' y='" + (TOP + 4) + "' width='386' height='" + (UNLOCK_H - 6) + "' rx='10' fill='#10151d' stroke='#30394b' stroke-width='1.2'/>";
unlock += txt(12, TOP + 20, ((data.powerflow_gaming && data.powerflow_gaming.ended) ? "Gaming ended · next session" : "To game tonight"), "#e6edf3", 11.5, 700, "start");
unlock += txt(378, TOP + 20, "kWh saved over cloudy stretch", "#8b949e", 9, 500, "end");
lines.forEach((ln, i) => {
const y = TOP + headH + 12 + i * lineH;
if (ln.parts) {
unlock += "<text x='12' y='" + y + "' text-anchor='start' font-size='" + ln.s + "' font-weight='" + ln.w + "' fill='" + ln.c + "'>" +
ln.parts.map((part) => "<tspan fill='" + part.c + "'>" + fvEsc(part.t) + "</tspan>").join("") + "</text>";
} else unlock += txt(ln.opt ? 16 : 12, y, ln.t, ln.c, ln.s, ln.w, "start");
});
unlock += "</g>";
}
}
let targetPanel = { svg: "", height: 0 };
try { targetPanel = gamingTargetPanel(data, 446 + PILL_SPACE + LOWER_SHIFT + 134 + UNLOCK_H, false); } catch (e) {}
let shedPanel = { svg: "", height: 0 };
try { shedPanel = shedCountdownPanel(data, 446 + PILL_SPACE + LOWER_SHIFT + 134 + UNLOCK_H + targetPanel.height); } catch (e) {}
let stormPanel = { svg: "", height: 0 };
try { stormPanel = stormPropanePanel(data, 446 + PILL_SPACE + LOWER_SHIFT + 134 + UNLOCK_H + targetPanel.height + shedPanel.height); } catch (e) {}
const harvestSplit = g.indexOf("<path d='M130,31 V143 M260,31 V143' stroke='#30363d' stroke-width='1'/>") + "<path d='M130,31 V143 M260,31 V143' stroke='#30363d' stroke-width='1'/>".length;
const gasPlant = oak350Gas(data, harvestDetail); const harvestSolar = g.slice(0, harvestSplit) + gasPlant.art, harvestRest = g.slice(harvestSplit);
const svg = "<svg viewBox='0 0 390 " + (446 + 24 + OAK350_H + PILL_SPACE + LOWER_SHIFT + 134 + UNLOCK_H + targetPanel.height + shedPanel.height + stormPanel.height) + "' width='100%' preserveAspectRatio='xMidYMid meet' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' font-family='-apple-system,system-ui,sans-serif'>" + flowArrowDefs() +
paths + "<g class='harvest-shifted' transform='translate(0 " + (24 + OAK350_H) + ")'>" + "<g transform='translate(0 " + (LOWER_SHIFT + PILL_SPACE) + ")'>" + lowerPaths + lower + labels + "</g>" + "</g>" +
harvestSolar + gasPlant.line + "<g class='harvest-shifted' transform='translate(0 " + (24 + OAK350_H) + ")'>" + harvestRest + "</g>" +
"<g class='harvest-shifted' transform='translate(0 " + (24 + OAK350_H) + ")'>" + balanceSvg + rvFridgeIndicator(data, LOWER_SHIFT + PILL_SPACE + 287) + rabbitHeaterIndicator(data, LOWER_SHIFT + PILL_SPACE + 287) + budget + unlock + targetPanel.svg + shedPanel.svg + stormPanel.svg + "</g></svg>";
const css = OAK346_GPW_CSS + "body{margin:0;background:#0d1117;color:#e6edf3;font-family:-apple-system,system-ui,sans-serif;-webkit-text-size-adjust:100%}" +
".hd{display:flex;align-items:center;justify-content:space-between;padding:calc(10px + env(safe-area-inset-top)) 14px 6px}" +
".hd h1{font-size:19px;margin:0}.hd .t{color:#8b949e;font-size:12px;margin-top:1px}" +
".x{display:inline-block;min-width:34px;height:34px;line-height:34px;text-align:center;border-radius:17px;background:#21262d;color:#c9d1d9;text-decoration:none;font-size:18px;border:1px solid #30363d}" +
".dg{padding:0 4px}.ft{color:#8b949e;font-size:11.5px;line-height:1.4;padding:6px 16px calc(14px + env(safe-area-inset-bottom))}" +
".lg{display:flex;flex-wrap:wrap;gap:6px 12px;padding:4px 16px 0;font-size:11.5px;color:#c9d1d9}.lg i{display:inline-block;width:10px;height:10px;border-radius:5px;margin-right:5px;vertical-align:-1px}" +
"@media(max-width:350px){.ft{padding-left:10px;padding-right:10px}}" +
"@media (prefers-reduced-motion:reduce){animateMotion{display:none}.gas-dot,.gas-puffs,.propane-flow{display:none}}";
const legend = "<div class='lg'>" +
"<span><i style='background:" + GOLD + "'></i>solar</span>" +
"<span><i style='background:#3fb950'></i>battery SOC</span>" +
"<span><i style='background:" + CYAN + "'></i>Power Transfer</span>" +
"<span><i style='background:" + CHG + "'></i>Hot Water Shed charger</span>" +
"<span><i style='background:" + MINE + "'></i>mining rigs</span>" +
"<span><i style='background:" + HOUSE + "'></i>yurt loads</span>" +
"<span><i style='background:" + HEAT + "'></i>H2O heater</span>" +
"<span><i style='background:" + DIM + "'></i>off / hold</span></div>";
const foot = "<div class='ft'>\u2248 marks estimates: Wildcat 1 standby draw, Print Room and Yurt solar, Power Transfer, Hot Water Shed charger, yurt loads and heater. " +
"Yurt loads = Power Station load (from its battery rate, solar and transfer) minus the Print Room rig and Hot Water Shed charger. " +
"Dots move faster and lines get thicker as more kW flows. Snapshot from the feed; tap \u21bb on the widget, then the Solar tile, to refresh.</div>";
return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>" +
"<title>Power flow</title><style>" + css + "</style></head><body>" +
"<div class='hd'><div><h1>Power flow</h1><div class='t'>Feed " + fvEsc(data.updated_pt || "?") + " PT</div></div><a class='x' href='farmview://close' aria-label='Close'>\u2715</a></div>" +
oak346GenPanel(data) +
"<div class='dg'>" + svg + "</div>" + legend + foot + (shedPanel.height ? "<script>(function(){var tick=" + shedCountdownTick.toString() + ";function run(){tick(document);}run();setInterval(run,1000);document.addEventListener('visibilitychange',run);})();</scr" + "ipt>" : "") + "</body></html>";
}
const FARM_VIEW_MINE = "mine";
const MINE_RIGS = [
{ key: "yurt", name: "170HX YURT", short: "Yurt", body: "#f0883e", body2: "#bd5f1d" },
{ key: "printroom", name: "170-HX PRINT ROOM", short: "Print", body: "#58a6ff", body2: "#2f6fbf" },
{ key: "wildcat1", name: "170HX-01 WILDCAT", short: "W1", body: "#f2cc60", body2: "#b8912a" },
{ key: "wildcat2", name: "170HX-02 WILDCAT", short: "W2", body: "#a78bfa", body2: "#6d4fd1" }
];
function mineRigState(key, d, data) {
d = d || {};
const intentional = Array.isArray(data && data.intentional_stopped_rigs) ? data.intentional_stopped_rigs : [];
const unexpected = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : [];
const hr = num(d.hashrate_ph);
if (d.power_off === true) return d.stop_reason === "manual_hold" ? "hold" : "off";
if (d.miner_stopped === true) return "stopped";
if (d.online === false) {
if (unexpected.indexOf(key) >= 0 || d.stop_kind === "unexpected") return "offline";
if (d.stop_reason === "manual_hold") return "hold";
if (d.stop_kind === "intentional" || intentional.indexOf(key) >= 0) return "stopped";
return "offline";
}
if (hr != null && hr <= 0.01) return "idle";
if (hr == null && d.online !== true) return "n/a";
return "mining";
}
function mineRigPower(key, d, state) {
d = d || {};
if (key === "wildcat1" && d.power_approx === true && num(d.power_standby_est_w) != null && state !== "mining") {
return { w: num(d.power_standby_est_w), approx: true };
}
const w = num(d.power_w) ?? (num(d.power_kw) != null ? num(d.power_kw) * 1000 : null);
if (state === "off" || state === "hold") return { w: w != null && w > 0 ? w : 0, approx: false };
if ((state === "stopped" || state === "offline" || state === "idle") && w != null && w <= 20 && key === "wildcat1") return { w: null, approx: false };
return { w: w, approx: false };
}
function mineModel(data) {
data = data || {};
const rigs = data.rigs || {};
const out = [];
for (const spec of MINE_RIGS) {
const d = rigs[spec.key] || {};
const state = mineRigState(spec.key, d, data);
const mining = state === "mining";
const hr = mining ? num(d.hashrate_ph) : (num(d.hashrate_ph) != null ? 0 : null);
const pw = mineRigPower(spec.key, d, state);
out.push({
key: spec.key, name: spec.name, short: spec.short, body: spec.body, body2: spec.body2,
state: state, mining: mining, hr: hr,
w: pw.w, approx: pw.approx,
pl: d.pl_text ? String(d.pl_text) : null,
prl24: num(d.prl_24h), usd24: num(d.daily_usd),
heat: spec.key === "yurt" && data.yurt_heat_mode === true && mining
});
}
const st = (data.safetrade && typeof data.safetrade === "object") ? data.safetrade : {};
let totalW = 0, anyApprox = false, missingW = false;
for (const r of out) {
if (r.w == null) missingW = true; else totalW += r.w;
if (r.approx) anyApprox = true;
}
return {
rigs: out,
farmPh: num(data.farm_ph),
totalW: missingW && totalW === 0 ? null : totalW, totalApprox: anyApprox, totalPartial: missingW,
pearl: num(st.pearl), pearlUsd: num(st.pearl_usd_live) ?? num(st.pearl_usd),
qtc: num(st.qtc), qtcUsd: num(st.qtc_usd_live) ?? num(st.qtc_usd),
stUpdated: st.updated_at || null,
prl24: num(data.prl_24h), usd24: num(data.daily_usd)
};
}
function mineHrText(ph) {
const n = num(ph);
if (n == null) return "n/a";
if (n > 0 && n < 0.1) return Math.round(n * 1000) + " TH/s";
return n.toFixed(2) + " PH/s";
}
function mineWText(w, approx) {
const n = num(w);
if (n == null) return "n/a";
return (approx ? "\u2248" : "") + Math.round(n).toLocaleString("en-US") + "W";
}
function prlGemCount(v){
if(v==null||v==="")return 0;
var n=Number(v);
return isFinite(n)&&n>0?Math.max(1,Math.round(n)):0;
}
var prlLayoutCache={},prlLayoutCacheN=0;
function prlPileLayout(n,cx,bottom,w,h,maxSize){
if(!(n>0))return {s:0,pts:[]};
var key=[n,cx,bottom,w,h,maxSize].join(':');
if(prlLayoutCache[key])return prlLayoutCache[key];
if(prlLayoutCacheN>180){prlLayoutCache={};prlLayoutCacheN=0;}
prlLayoutCacheN++;
return prlLayoutCache[key]=prlPileLayoutRaw(n,cx,bottom,w,h,maxSize);
}
function prlPileLayoutRaw(n,cx,bottom,w,h,maxSize){
/* OAK303_NATURAL_PILE: each gem is dropped at a seeded spot over the heap and rolls into a lower
neighbouring gap, so the mound is irregular and asymmetric. Gem i depends only on gems 0..i-1 and a
seed that ignores n, so adding or removing gems never moves the gems that stay. O(n) work. */
var salt=((Math.round(cx*7)*374761393)^(Math.round(w*13)*668265263)^(Math.round(h*3)*2246822519)^(Math.round(bottom)*3266489917))>>>0;
function rnd(i,k){
var seed=(Math.imul(i+1,2654435761)^Math.imul(k+1,1597334677)^salt)>>>0;
seed=(seed+0x6D2B79F5)>>>0;
var t=Math.imul(seed^(seed>>>15),1|seed);
t=(t+Math.imul(t^(t>>>7),61|t))^t;
return ((t^(t>>>14))>>>0)/4294967296;
}
var NC=41,MID=20,colH=[],colX=[];
for(var c=0;c<NC;c++){colH.push(0);colX.push((c-MID)*0.5);}
var peak=(rnd(0,11)-0.5)*1.1;            // off-centre crest -> asymmetric mound
var spreadL=2.2+rnd(0,12)*1.2, spreadR=2.2+rnd(0,13)*1.2;
var placed=[];
for(var i=0;i<n;i++){
var sc=0.76+rnd(i,3)*0.46;
var rot=(rnd(i,5)-0.5)*1.9;
var grow=Math.min(1,Math.sqrt((i+1)/14));
var d=(rnd(i,6)+rnd(i,7)-1);
var dx=peak+d*(d<0?spreadL:spreadR)*(0.45+0.55*grow)*1.6;
var ci=Math.round(dx/0.5)+MID;
ci=Math.max(2,Math.min(NC-3,ci));
for(var step=0;step<6;step++){
var hl=Math.max(colH[ci-1],colH[ci-2]-0.25), hr=Math.max(colH[ci+1],colH[ci+2]-0.25);
var here=colH[ci];
if(hl<here-0.42*sc && hl<=hr){ci--;continue;}
if(hr<here-0.42*sc){ci++;continue;}
break;
}
var base=Math.max(colH[ci],Math.max(colH[ci-1],colH[ci+1])-0.45*sc);
var y=base+0.46*sc;
var x=colX[ci]+(rnd(i,8)-0.5)*0.22;
var top=y+0.42*sc;
colH[ci]=Math.max(colH[ci],top);
colH[ci-1]=Math.max(colH[ci-1],top-0.55*sc);
colH[ci+1]=Math.max(colH[ci+1],top-0.55*sc);
placed.push([x,y,rot,sc]);
}
var minX=Infinity,maxX=-Infinity,maxY=0;
for(var a=0;a<n;a++){
var p=placed[a],r=p[3]*0.62;
if(p[0]-r<minX)minX=p[0]-r;
if(p[0]+r>maxX)maxX=p[0]+r;
if(p[1]+p[3]*0.6>maxY)maxY=p[1]+p[3]*0.6;
}
var s=Math.min(maxSize,w*0.96/Math.max(0.1,maxX-minX),h*0.96/Math.max(0.1,maxY));
var midX=(minX+maxX)/2;
var pts=[];
for(var b=0;b<n;b++){
var pb=placed[b];
pts.push([cx+(pb[0]-midX)*s,bottom-pb[1]*s,pb[2],pb[3]]);
}
return {s:s,pts:pts};
}
function prlPileGemSvg(pt,s){
var k=(pt[3]!=null&&isFinite(pt[3]))?pt[3]:1;
var rot=(pt[2]!=null&&isFinite(pt[2]))?pt[2]:0;
var g=minePearlShape(pt[0],pt[1],s*k,"");
if(Math.abs(rot)<0.01)return g;
return "<g transform='rotate("+(rot*57.2958).toFixed(1)+" "+Number(pt[0]).toFixed(1)+" "+Number(pt[1]).toFixed(1)+")'>"+g+"</g>";
}
function prlPileSvg(value,cx,bottom,w,h,maxSize){
var lay=prlPileLayout(prlGemCount(value),cx,bottom,w,h,maxSize);
return lay.pts.map(function(pt,i){return {pt:pt,i:i};}).sort(function(a,b){return (a.pt[1]-b.pt[1])||(a.i-b.i);}).map(function(o){return prlPileGemSvg(o.pt,lay.s);}).join("");
}
function minePearlShape(cx, cy, s, cls) {
const scale = (s / 10).toFixed(3);
let out = "<g" + (cls ? " class='" + cls + "'" : "") + "><g transform='translate(" + Number(cx).toFixed(1) + "," + Number(cy).toFixed(1) + ") scale(" + scale + ")'>" +
"<use href='#pearlGem' xlink:href='#pearlGem'/></g>";
if (cls && cls.indexOf("pg") >= 0) {
out += "<path class='glint' transform='translate(" + (Number(cx) - s * 0.38).toFixed(1) + "," + (Number(cy) - s * 0.65).toFixed(1) + ") scale(" + scale + ")' d='M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z' fill='#fff'/>";
}
return out + "</g>";
}
function mineDefs() {
return "<defs>" + "<linearGradient id='bankStone' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#d8c69e'/><stop offset='1' stop-color='#8e7955'/></linearGradient>" + "<linearGradient id='bankColumn' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#6e5e44'/><stop offset='.4' stop-color='#d4c29b'/><stop offset='1' stop-color='#796746'/></linearGradient>" + "<radialGradient id='btcCoin' cx='.35' cy='.3' r='.75'><stop offset='0' stop-color='#ffe08a'/><stop offset='.45' stop-color='#f7b733'/><stop offset='1' stop-color='#d77d0b'/></radialGradient>" + "<linearGradient id='pearlBody' x1='0' y1='0' x2='0.85' y2='1'><stop offset='0' stop-color='#fff7ff'/><stop offset='0.25' stop-color='#f4c9f4'/><stop offset='0.52' stop-color='#b9a4ff'/><stop offset='0.78' stop-color='#8065e8'/><stop offset='1' stop-color='#4b43b9'/></linearGradient>" + "<linearGradient id='pearlCrown' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#ffffff'/><stop offset='0.45' stop-color='#c9f7ff'/><stop offset='1' stop-color='#e7bdff'/></linearGradient>" + "<linearGradient id='vaultSteel' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#b8a47a'/><stop offset='0.25' stop-color='#6d6250'/><stop offset='0.5' stop-color='#d0bd91'/><stop offset='0.75' stop-color='#5a5143'/><stop offset='1' stop-color='#9c8965'/></linearGradient>" + "<linearGradient id='vaultInside' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#171820'/><stop offset='0.7' stop-color='#302a32'/><stop offset='1' stop-color='#514034'/></linearGradient>" + "<g id='pearlGem'><ellipse cx='1' cy='10.2' rx='9.2' ry='2.3' fill='#000' opacity='0.42'/><path d='M-10,-3 L-5.5,-9 L5.5,-9 L10,-3 L0,10 Z' fill='url(#pearlBody)' stroke='#f3eaff' stroke-width='0.8' stroke-linejoin='round'/><path d='M-10,-3 L-5.5,-9 L-3.8,-3 Z' fill='#8fd9ef'/><path d='M5.5,-9 L10,-3 L3.8,-3 Z' fill='#d99be8'/><path d='M-5.5,-9 L5.5,-9 L3.8,-3 L-3.8,-3 Z' fill='url(#pearlCrown)'/><path d='M-10,-3 L-3.8,-3 L0,10 Z' fill='#a6e4f5' opacity='0.83'/><path d='M-3.8,-3 L3.8,-3 L0,10 Z' fill='#c9b5ff'/><path d='M3.8,-3 L10,-3 L0,10 Z' fill='#7858d5'/><path d='M-10,-3 L10,-3 M-3.8,-3 L0,10 L3.8,-3' fill='none' stroke='#fff' stroke-opacity='0.65' stroke-width='0.55'/><path d='M-5,-7.8 L1.8,-7.8 L0.2,-5.5 L-4,-5.5 Z' fill='#fff'/><path d='M-7,-1.8 L-5.2,-1.8 L-1.5,5 Z' fill='#fff' opacity='0.7'/></g>" +
"<linearGradient id='pearlG' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#ffffff'/><stop offset='0.35' stop-color='#ffd6ec'/><stop offset='0.65' stop-color='#cfe3ff'/><stop offset='1' stop-color='#f3ecff'/></linearGradient>" +
"<linearGradient id='pearlBig' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#ffffff'/><stop offset='0.4' stop-color='#ffc9e6'/><stop offset='0.7' stop-color='#bcd8ff'/><stop offset='1' stop-color='#e8dcff'/></linearGradient>" +
"<linearGradient id='dirtG' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#3b2d22'/><stop offset='1' stop-color='#241a13'/></linearGradient>" +
"<linearGradient id='chestG' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#8a5a2b'/><stop offset='1' stop-color='#5a3717'/></linearGradient>" +
"<linearGradient id='beltG' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#21262d'/><stop offset='0.5' stop-color='#30363d'/><stop offset='1' stop-color='#21262d'/></linearGradient>" +
"</defs>";
}
function mineExcavator(r, idx) {
return "<svg class='ex" + (r.mining ? "" : " parked") + "' viewBox='0 0 176 150' preserveAspectRatio='none' aria-hidden='true'><g class='sceneFlip'><g class='quarryBack'></g><g class='concentrator'></g><g class='solarRays'></g><g class='batteryFeed'></g><g class='storedBattery'><g class='batteryGlow'></g></g><g class='solarBeams'><path class='solarGlow'/><path class='solarCore' stroke='" + (r.body || "#f2cc60") + "'/><g class='solarBlast'/></g><g class='digWork'><g class='rock'><g class='rockCrack'/><g class='rockGlow'/><g class='rockExposed'/></g><g class='blastFlash'/><g class='blastDebris'/><line class='boom1'/><line class='boom2'/><line class='stick1'/><line class='stick2'/><circle class='elbow'/><g class='bucket'><g class='scoop'/><g class='jaw'/></g></g></g></svg>";
}
const MINE_ARRAY_CAP_KW = { yurt: 6.8, printroom: 16.3, wildcat: 17.2 };
function mineRigPowerSource(bankKey, pvKw, rigW, night, prevMode) {
const capKw = MINE_ARRAY_CAP_KW[bankKey] || 10;
const capFrac = (pvKw != null && capKw > 0) ? pvKw / capKw : 0;
const rigKw = (rigW != null && rigW > 0) ? rigW / 1000 : 0;
const loadFrac = (pvKw != null && rigKw > 0.05) ? pvKw / rigKw : (pvKw != null && pvKw > 0.25 ? 1 : 0);
if (night || pvKw == null || pvKw <= 0.05) {
return { mode: "battery", capKw: capKw, capFrac: capFrac, rigKw: rigKw, loadFrac: loadFrac };
}
const batCap = prevMode === "battery" ? 0.24 : 0.22;
const batLoad = prevMode === "battery" ? 0.55 : 0.50;
if (capFrac < batCap || (rigKw > 0.05 && loadFrac < batLoad)) {
return { mode: "battery", capKw: capKw, capFrac: capFrac, rigKw: rigKw, loadFrac: loadFrac };
}
const solCap = prevMode === "solar" ? 0.30 : 0.32;
const solLoad = prevMode === "solar" ? 0.85 : 0.90;
if (capFrac >= solCap && (rigKw <= 0.05 || loadFrac >= solLoad)) {
return { mode: "solar", capKw: capKw, capFrac: capFrac, rigKw: rigKw, loadFrac: loadFrac };
}
return { mode: "hybrid", capKw: capKw, capFrac: capFrac, rigKw: rigKw, loadFrac: loadFrac };
}
function mineEnergyPanel(r, data, idx) {
const fm = flowModel(data || {});
const solar = fm.solar || {};
const key = r.key === "yurt" ? "yurt" : (r.key === "printroom" ? "printroom" : "wildcat");
const specs = {
yurt: {name:"Hot Water Shed", cap:27.3, volts:36},
printroom: {name:"Power Station", cap:90, volts:48},
wildcat: {name:"Wildcat shared", cap:60, volts:48}
};
const spec=Object.assign({},specs[key]), b=(fm.banks||{})[key]||{};
spec.cap=pfCap(b,key);
const night=solar.night===true || ((num(solar.total_kw)??0)<=0.05 && data.weather_is_day===false);
const kw=num(solar[key+"_kw"]), daily=num(data[key+"_pv_today_kwh"]);
const approx=key==="wildcat"?solar.wildcat_approx===true:solar[key+"_approx"]!==false;
const pre=approx?"\u2248":"";
const soc=num(b.soc_pct), rate=num(b.rate_kw), dir=String(b.direction||"");
const col=flowSocColor(soc);
const level=soc==null?0:Math.max(0,Math.min(100,soc));
const remain=soc==null?"n/a":(spec.cap*level/100).toFixed(level>0&&spec.cap*level/100<10?1:0);
let rateText="rate n/a";
if(rate!=null){
const rk=flowKw(rate).replace(/\s+kW$/,"kW").replace(/\s+W$/,"W");
if(dir==="charging"){
const h=num(b.hours_to_full);
rateText="\u2191"+rk+(String(b.time_text||"")==="Full"||(h!=null&&h<=0)?" full":(h!=null?" \u00b7 "+flowHours(h):""));
}else if(dir==="discharging"){
const h=num(b.hours_to_empty);
rateText="\u2193"+rk+(h!=null?" \u00b7 "+flowHours(h):"");
}else if(dir)rateText="steady";
else rateText=rk;
}
const solarOn=!night&&kw!=null&&kw>.02;
const beamOn=!!r.mining;
const beamW=beamOn?r.w:0;
const wire=(kind,on,power,color,path)=>{
const p=num(power)||0;
const dur=Math.max(.45,Math.min(2.8,1.8/Math.sqrt(Math.max(.15,Math.abs(power)||0))));
const width=on?Math.min(3.6,1.3+Math.sqrt(p)*.65):1.2;
return "<path d='"+path+"' fill='none' stroke='"+(on?color:"#46505c")+"' stroke-width='"+width.toFixed(1)+"'/>"+
(on?"<path class='energyFlow "+kind+"' d='"+path+"' fill='none' stroke='#fff6cf' stroke-width='1.2' stroke-dasharray='3 7' style='animation-duration:"+dur.toFixed(2)+"s'/>":"");
};
let wires="<svg class='energyWires' data-solar-on='"+(solarOn?"1":"0")+"' data-solar-kw='"+(kw||0)+"' viewBox='0 0 100 100' preserveAspectRatio='none' aria-hidden='true'>";
wires += wire("solarWire",solarOn,kw,"#f2cc60","M10,24 V69");
wires += "</svg>";
const panel="<svg viewBox='0 0 27 20' width='27' height='20'><path d='M4,2 H25 L22,15 H1 Z' fill='"+(night?"#223047":(solarOn?"#1d64ad":"#30465c"))+"' stroke='"+(night?"#68778a":"#b8d8f0")+"' stroke-width='1'/><path d='M10,2 L8,15 M18,2 L15,15 M2.5,8.5 H23.5 M12,15 V19 M7,19 H18' fill='none' stroke='"+(night?"#526174":"#b8d8f0")+"' stroke-width='.8'/></svg>";
const battery="<svg viewBox='0 0 15 27' width='15' height='27'><rect x='5' y='0' width='5' height='3' rx='1' fill='#b1bac5'/><rect x='1.5' y='2.5' width='12' height='23' rx='2' fill='#111820' stroke='"+col+"' stroke-width='1.5'/><rect class='energyBattFill' x='3.3' y='"+(23.7-19.4*level/100).toFixed(2)+"' width='8.4' height='"+(19.4*level/100).toFixed(2)+"' fill='"+col+"'/></svg>";
const ps=mineRigPowerSource(key, kw, r.w, night);
const srcLbl=!beamOn?"src":(ps.mode==="solar"?"solar":(ps.mode==="hybrid"?"sol+bat":"batt"));
const srcCol=!beamOn?"#8b949e":(ps.mode==="solar"?"#f2cc60":(ps.mode==="hybrid"?"#56d4c8":col));
const beamText=beamOn?(r.w==null?"n/a":mineWText(beamW,r.approx)):"off";
return "<div class='energy' data-energy='"+key+"' data-source='"+ps.mode+"' title='"+fvEsc(spec.name+" "+spec.cap+" kWh · "+spec.volts+"V")+"'>"+wires+
"<div class='enRow enSolar'><span class='enIcon'>"+panel+"</span><b class='enSolarKw'>"+fvEsc(kw==null?"n/a":pre+kw.toFixed(2)+" kW")+"</b>"+
"<span class='enToday'>today "+fvEsc(daily==null?"n/a":pre+daily.toFixed(1)+" kWh")+"</span></div>"+
"<div class='enBatt'><span class='enIcon'>"+battery+"</span><div class='enValues'>"+
"<div class='enLine'><b style='color:"+col+"'>"+fvEsc(soc==null?"n/a":Math.round(soc)+"%")+"</b> "+fvEsc((soc==null?"":"\u2248")+remain+"/"+spec.cap+" kWh")+"</div>"+
"<div class='enLine enRate'>"+fvEsc(rateText)+"</div></div>"+
"<div class='enBeam'><span>"+srcLbl+"</span><b style='color:"+srcCol+"'>"+fvEsc(beamText)+"</b></div></div>"+
"<svg class='energyOut' viewBox='0 0 176 12' preserveAspectRatio='none' aria-hidden='true' data-on='"+(beamOn&&num(r.w)!=null&&r.w>0?"1":"0")+"' data-power='"+(num(r.w)||0)+"' data-color='"+r.body+"'></svg>"+
"</div>";
}
function minePileSvg(r, maxPrl) {
const prl = r.prl24;
let s = "<svg viewBox='0 0 84 70' width='84' height='70' xmlns='http://www.w3.org/2000/svg'>";
s += "<ellipse cx='42' cy='62' rx='37' ry='6' fill='#080a0d'/>";
if (prl == null) {
s += "<text x='42' y='44' text-anchor='middle' font-size='12' fill='#8b949e' font-family='-apple-system,sans-serif'>n/a</text>";
} else if (prl <= 0) {
s += "<ellipse cx='42' cy='60' rx='22' ry='4' fill='none' stroke='#3a414b' stroke-dasharray='3 3'/>";
} else {
s += prlPileSvg(prl,42,61,78,56,8);
}
return s + "</svg>";
}
function minePoolAmount(v) {
const n = num(v);
if (n == null) return "n/a";
if (n === 0) return "0";
if (Math.abs(n) < 0.001) return n.toFixed(6);
if (Math.abs(n) < 0.1) return n.toFixed(4);
return n.toFixed(3);
}
function minePoolTime(iso, ref, withDay) {
if (!iso) return "n/a";
const d = new Date(iso);
if (!isFinite(d.getTime())) return "n/a";
try {
const opts = { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" };
const time = new Intl.DateTimeFormat("en-US", opts).format(d);
const dayOpts = { timeZone: "America/Los_Angeles", month: "short", day: "numeric" };
const day = new Intl.DateTimeFormat("en-US", dayOpts).format(d);
const refDay = new Intl.DateTimeFormat("en-US", dayOpts).format(ref || new Date());
return day === refDay && !withDay ? time : day + " " + time;
} catch (e) {
return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
}
function mineStationPile(value, scale, kind) {
const v = num(value);
let s = "<svg class='stationpile' viewBox='0 0 76 52' width='76' height='52' xmlns='http://www.w3.org/2000/svg'>";
s += "<path d='M2,43 L74,43 L70,50 L6,50 Z' fill='#65503c' stroke='#9a7c59' stroke-width='1'/><path d='M3,43 L73,43' stroke='#c0a17a' stroke-width='2'/>";
if (v == null) {
s += "<text x='38' y='30' text-anchor='middle' font-size='10' fill='#8b949e'>n/a</text>";
} else if (v > 0) {
const rel = scale > 0 ? Math.max(0, Math.min(1, v / scale)) : 0;
if (rel < 0.08) {
s += minePearlShape(38, 37, 4.5, "pg p0");
} else {
s += prlPileSvg(v,38,43,70,39,6);
}
}
return s + "</svg>";
}
function parseMinePoolLive(payload, pool, previous, data, now) {
if (!payload || !payload.stats || typeof payload.stats !== "object") return null;
const st = payload.stats;
const conf = (pool && pool.config) || {};
const prev = previous || {};
const units = num(conf.coinUnits) || 100000000;
const coin = v => num(v) == null ? null : num(v) / units;
const iso = ts => {
const n = num(ts);
if (n == null || n <= 0) return null;
return new Date(n > 1e12 ? n : n * 1000).toISOString();
};
const nowMs = (now || new Date()).getTime();
const depth = num(conf.depth) ?? num(prev.maturity_depth);
const blockSec = (pool && pool.network && num(pool.network.difficultyTarget)) || num(prev.block_seconds);
const height = num(st.networkHeight);
const blocks = Array.isArray(payload.unconfirmed) ? payload.unconfirmed.slice().sort((a, b) => Number(a.height) - Number(b.height)) : [];
let nextBlock = null;
if (blocks.length && num(blocks[0].height) != null) {
const h = num(blocks[0].height);
const c = height == null ? null : Math.max(0, height - h);
const rem = c != null && depth != null ? Math.max(0, depth - c) : null;
nextBlock = { height: h, confirmations: c, remaining_blocks: rem,
estimated_mature_iso: rem != null && blockSec ? iso((nowMs / 1000) + rem * blockSec) : null };
}
const payments = [];
if (Array.isArray(payload.payments)) {
for (let i = 0; i + 1 < payload.payments.length; i += 2) {
const parts = String(payload.payments[i]).split(":");
const amount = coin(parts[1]), ts = num(payload.payments[i + 1]);
if (amount != null && ts != null && ts > 0) payments.push({ ts: ts > 1e12 ? ts / 1000 : ts, prl: amount, fee_prl: coin(parts[2]) });
}
}
payments.sort((a, b) => b.ts - a.ts);
const last = payments.length ? payments[0] : null;
let paid24 = coin(st.payments_24h);
let count24 = null;
if (Array.isArray(payload.payments) && (!payments.length || payments[payments.length - 1].ts <= nowMs / 1000 - 86400)) {
const recent = payments.filter(p => p.ts >= nowMs / 1000 - 86400 && p.ts <= nowMs / 1000 + 300);
count24 = recent.length;
if (paid24 == null) paid24 = recent.reduce((a, p) => a + p.prl, 0);
}
let threshold = coin(st.minPayoutEffective);
if (threshold == null || threshold <= 0) threshold = coin(conf.minPaymentThreshold) ?? num(prev.min_payout_prl);
const sched = pool && pool.payments && typeof pool.payments === "object" ? pool.payments : null;
const interval = num(conf.paymentsInterval) ?? num(prev.payments_interval_s);
const nextRun = sched ? iso(sched.nextPaymentAt) : (prev.next_payment_run_iso || null);
const halted = sched ? sched.halted === true : prev.payments_halted === true;
const p = {
fetched_iso: iso(payload.createdAt) || new Date(nowMs).toISOString(),
live: true, stale: false,
reward_scheme: conf.rewardScheme || prev.reward_scheme || null,
confirmed_prl: coin(st.balance),
unconfirmed_prl: coin(st.unconfirmedBalance),
pending_blocks: num(st.pendingBlocksCount) ?? (Array.isArray(payload.unconfirmed) ? blocks.length : null),
maturity_depth: depth, block_seconds: blockSec, next_maturing_block: nextBlock,
min_payout_prl: threshold,
last_payment: last ? { time_iso: iso(last.ts), prl: last.prl, fee_prl: last.fee_prl } : null,
paid_24h_prl: paid24, paid_24h_count: count24,
paid_today_utc_prl: coin(st.paid_today),
next_payment_run_iso: nextRun, payments_interval_s: interval,
payments_halted: halted,
payments_delayed: sched ? sched.delayed === true : prev.payments_delayed === true,
next_payout_estimate_iso: null, next_payout_estimate_prl: null
};
const live = num(data.farm_ph), perPh = num(data.proj_24h_prl_per_ph);
let rate = null;
if (live != null && perPh != null && live >= 0 && perPh >= 0) rate = live * perPh / 24;
else if (paid24 != null && live != null && live > 0) rate = paid24 / 24;
const bal = p.confirmed_prl;
if (!halted && bal != null && threshold != null) {
let wait = null;
if (bal >= threshold) wait = 0;
else if (rate != null && rate > 0) wait = (threshold - bal) / rate * 3600;
if (wait != null) {
let target = nowMs / 1000 + wait;
let run = nextRun ? Date.parse(nextRun) / 1000 : null;
if (run != null && isFinite(run) && interval > 0) {
if (run < target) run += Math.ceil((target - run) / interval) * interval;
target = run;
}
p.next_payout_estimate_iso = iso(target);
p.next_payout_estimate_prl = bal + (rate || 0) * (target - nowMs / 1000) / 3600;
}
}
p.estimated_rate_prl_h = rate;
return p;
}
async function loadMinePoolLive(data) {
const previous = data && data.herominers_pipeline && typeof data.herominers_pipeline === "object" ? data.herominers_pipeline : null;
async function get(url) {
try {
const req = new Request(url);
req.timeoutInterval = 4;
const result = await req.loadJSON();
return result;
} catch (e) { return null; }
}
try {
const results = await Promise.all([
get("https://pearl.herominers.com/api/stats_address?address=__FARM_P_POOL_ADDR__"),
get("https://pearl.herominers.com/api/stats")
]);
return parseMinePoolLive(results[0], results[1], previous, data, new Date());
} catch (e) { return null; }
}
function buildMineHtml(data, acceptedPct, now) {
const m = mineModel(data);
const maxPrl = Math.max(0, ...m.rigs.map(r => r.prl24 || 0));
const acc = num(acceptedPct);
const accTxt = acc == null ? "n/a" : (Math.floor(acc * 100 + 1e-8) / 100).toFixed(2) + "%";
const accCol = acc == null ? "#8b949e" : (acc >= 99 ? "#52d681" : (acc >= 95 ? "#ffb020" : "#ff6b6b"));
const handshake = "<svg class='hs' viewBox='0 0 40 26' width='28' height='18' aria-hidden='true'>" +
"<path d='M2,6 L9,3 L15,6 L20,10 L25,6 L31,3 L38,6 L38,12 L33,15 L28,19 L24,16 L20,20 L16,17 L12,20 L7,15 L2,12 Z' fill='" + accCol + "' fill-opacity='0.22' stroke='" + accCol + "' stroke-width='1.8' stroke-linejoin='round'/>" +
"<path d='M15,6 L20,10 L25,6 M12,20 L17,14 M28,19 L22,13 M16,17 L20,12.5' fill='none' stroke='" + accCol + "' stroke-width='1.6' stroke-linecap='round'/></svg>";
const totalWTxt = m.totalW == null ? "n/a" : mineWText(m.totalW, m.totalApprox) + (m.totalPartial ? "+" : "");
const digFlowSolar = flowModel(data).solar || {};
const digFarmPv = num(digFlowSolar.total_kw) != null ? num(digFlowSolar.total_kw) : (num(data.farm_pv_kw) != null ? num(data.farm_pv_kw) : num(data.total_pv_kw));
const digSolar = digFarmPv != null ? digFarmPv : num(data.wildcat_pv_kw);
const digNight = digFlowSolar.night === true || (digSolar != null && digSolar <= 0);
const digIcon = digNight
? "<svg viewBox='0 0 16 16'><path d='M11 1.5A6.5 6.5 0 1 0 14.5 11A5.3 5.3 0 0 1 11 1.5Z' fill='#c9d5ef'/></svg>"
: "<svg viewBox='0 0 16 16'><circle cx='8' cy='8' r='"+(digSolar>0?(2.8+2.2*Math.min(1,digSolar/20)):3)+"' fill='"+(digSolar>0?"#ffd54a":"#68717c")+"'/><path d='M8 0V2M8 14V16M0 8H2M14 8H16M2.3 2.3L3.7 3.7M12.3 12.3L13.7 13.7M2.3 13.7L3.7 12.3M12.3 3.7L13.7 2.3' stroke='"+(digSolar>0?"#ffd54a":"#68717c")+"' opacity='"+(digSolar>0?(.35+.65*Math.min(1,digSolar/20)):.25)+"'/></svg>";
const digSource = digSolar == null ? "solar n/a" : digSolar.toFixed(1)+" kW";
let sites = "<div class='digtitle' id='digSolar'><span>1 · Solar dig sites</span><span class='digsolar'>"+digIcon+fvEsc(digSource)+"</span></div>";
m.rigs.forEach((r, i) => {
const stateLbl = r.mining ? (r.heat ? "" : "mining") : r.state;
const hrTxt = r.mining ? mineHrText(r.hr) : (r.hr == null && r.state === "n/a" ? "n/a" : "0 PH/s");
sites += "<div class='site" + (r.mining ? "" : " parked") + "' style='--rig:"+r.body+"' data-rig='" + r.key + "'>" +
"<div class='leftcol'><div class='info'>" +
"<div class='nm' style='color:" + r.body + "'>" + fvEsc(r.name) + (stateLbl ? " <span class='badge b-" + fvEsc(stateLbl) + "'>" + fvEsc(stateLbl) + "</span>" : "") + (r.heat ? " <span class='badge b-heat'>\u2668 heat</span>" : "") + "</div>" +
"<div class='readings'><span class='hr" + (r.mining ? "" : " dim") + "'>" + fvEsc(hrTxt) + "</span>" +
"<span class='pw'><span class='w'>" + fvEsc(mineWText(r.w, r.approx)) + "</span> <span class='pl'>PL " + fvEsc(r.pl || "n/a") + "</span></span></div>" +
"</div>" +
"<div class='pile" + (r.prl24 != null && r.prl24 <= 0 ? " empty" : "") + "'>" + minePileSvg(r, maxPrl) +
"<div class='pl24'>" + fvEsc(r.prl24 == null ? "n/a" : r.prl24.toFixed(1) + " PRL") + "<span class='plsep'> · </span>" + fvEsc((r.usd24 == null ? "n/a" : "$" + r.usd24.toFixed(2)) + " /24h") + "</div></div></div>" +
mineEnergyPanel(r, data, i) + "<div class='mach'>" + mineExcavator(r, i) + "</div>" +
"</div>";
});
const pool = (data.herominers_pipeline && typeof data.herominers_pipeline === "object") ? data.herominers_pipeline : {};
const refNow = now || new Date();
const unconf = num(pool.unconfirmed_prl), confirmed = num(pool.confirmed_prl), threshold = num(pool.min_payout_prl);
const lastPay = pool.last_payment && typeof pool.last_payment === "object" ? pool.last_payment : {};
const lastAmt = num(lastPay.prl);
const stationScale = Math.max(0, unconf || 0, confirmed || 0, threshold || 0, lastAmt || 0);
const amt = v => num(v) == null ? "n/a" : minePoolAmount(v) + " PRL";
const nb = pool.next_maturing_block || {};
const depth = num(pool.maturity_depth), confs = num(nb.confirmations);
const maturePct = depth != null && depth > 0 && confs != null ? Math.max(0, Math.min(100, confs / depth * 100)) : null;
const pendingN = num(pool.pending_blocks);
let matureText = pendingN == null ? "n/a blocks" : pendingN + (pendingN === 1 ? " block" : " blocks");
if (maturePct != null) matureText += " \u00b7 " + confs + "/" + depth + " conf.";
const matureEta = nb.estimated_mature_iso ? "next block \u2248 " + minePoolTime(nb.estimated_mature_iso, refNow) : (pendingN === 0 ? "no blocks waiting" : "next block n/a");
const payPct = confirmed != null && threshold != null && threshold > 0 ? Math.max(0, confirmed / threshold * 100) : null;
const balanceReady = confirmed != null && threshold != null && confirmed >= threshold;
let nextPay = "n/a";
if (pool.payments_halted === true) nextPay = "pool payments halted";
else if (pool.next_payout_estimate_iso) nextPay = "\u2248 " + minePoolTime(pool.next_payout_estimate_iso, refNow) +
(num(pool.next_payout_estimate_prl) != null ? " \u00b7 \u2248" + minePoolAmount(pool.next_payout_estimate_prl) + " PRL" : "");
else if (confirmed != null && threshold != null && confirmed < threshold && num(data.farm_ph) === 0) nextPay = "waiting for mining";
const paidText = num(pool.paid_24h_prl) != null
? "24h paid " + minePoolAmount(pool.paid_24h_prl) + " PRL"
: (num(pool.paid_today_utc_prl) != null ? "today (UTC) " + minePoolAmount(pool.paid_today_utc_prl) + " PRL" : "24h paid n/a");
const poolStamp = pool.fetched_iso ? (pool.stale ? "stale " : (pool.live ? "live " : "")) + minePoolTime(pool.fetched_iso, refNow) : "n/a";
const clockAngle = maturePct == null ? 0 : maturePct * 3.6;
const clock = "<svg class='clock' viewBox='0 0 24 24' width='18' height='18'><circle cx='12' cy='12' r='10' fill='#161b22' stroke='#ffb020' stroke-width='1.6'/>" +
"<circle cx='12' cy='12' r='7.5' fill='none' stroke='#ffb020' stroke-width='2.5' stroke-dasharray='" + ((maturePct || 0) * 0.4712).toFixed(2) + " 47.12' transform='rotate(-90 12 12)'/>" +
"<path d='M12,12 L12,6' stroke='#e6edf3' stroke-width='1.5' stroke-linecap='round' transform='rotate(" + clockAngle.toFixed(1) + " 12 12)'/></svg>";
function mineBin(id, value, confirmedBin) {
const v = num(value);
const count = prlGemCount(v);
let b = "<div class='bin"+(confirmedBin?" confirmedChest":"")+"' id='" + id + "' data-gems='"+count+"' data-prl='"+(v==null?"":v)+"'><div class='binwall'></div>";
const lay=prlPileLayout(count,50,94,92,82,confirmedBin?13:14);
for(let i=0;i<count;i++){
const pt=lay.pts[i];
}
b += "<svg class='exactBinSvg' data-count='"+count+"' viewBox='0 0 100 32' preserveAspectRatio='xMidYMid meet' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'>";
const exact=prlPileLayout(count,50,30,94,28,5.5);
for(let i=0;i<count;i++){
const pt=exact.pts[i];
b += "<g class='bingem exactGem' data-gem='"+i+"'>"+prlPileGemSvg(pt,exact.s)+"</g>";
}
b += "</svg>";
if (v == null) b += "<span class='binna'>n/a</span>";
if (v === 0) b += "<span class='binna'>empty</span>";
b += "<div class='binfront'></div></div>";
return b;
}
const mineArtDefsSvg = "<svg width='0' height='0' style='position:absolute;pointer-events:none' aria-hidden='true'>" + "<defs><linearGradient id='maPearlBody' x1='0' y1='0' x2='0.85' y2='1'><stop offset='0' stop-color='#fff9ff'/><stop offset='0.24' stop-color='#f6c8f5'/><stop offset='0.52' stop-color='#b5a2ff'/><stop offset='0.78' stop-color='#7a5ee6'/><stop offset='1' stop-color='#453ab0'/></linearGradient><linearGradient id='maPearlCrown' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#ffffff'/><stop offset='0.45' stop-color='#c7f6ff'/><stop offset='1' stop-color='#e6bcff'/></linearGradient><radialGradient id='maBtcGold' cx='0.34' cy='0.28' r='0.74'><stop offset='0' stop-color='#fff0b3'/><stop offset='0.42' stop-color='#f7b733'/><stop offset='0.82' stop-color='#d68110'/><stop offset='1' stop-color='#9b5306'/></radialGradient><linearGradient id='maSteelV' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#d7e0e8'/><stop offset='0.45' stop-color='#8f9aa6'/><stop offset='1' stop-color='#48515c'/></linearGradient><linearGradient id='maSteelH' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#5b6570'/><stop offset='0.35' stop-color='#cfd8e0'/><stop offset='0.7' stop-color='#828d99'/><stop offset='1' stop-color='#47505a'/></linearGradient><linearGradient id='maDarkIron' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#3d454f'/><stop offset='0.5' stop-color='#252b33'/><stop offset='1' stop-color='#14181e'/></linearGradient><linearGradient id='maRailSteel' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#eef3f8'/><stop offset='0.5' stop-color='#9ca6b2'/><stop offset='1' stop-color='#4c5560'/></linearGradient><linearGradient id='maTimber' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#7a5738'/><stop offset='0.55' stop-color='#593d25'/><stop offset='1' stop-color='#382515'/></linearGradient><linearGradient id='maMirrorActive' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#e4f7ff'/><stop offset='0.35' stop-color='#8ed2f7'/><stop offset='0.75' stop-color='#4a8ec2'/><stop offset='1' stop-color='#c2ebff'/></linearGradient><linearGradient id='maMirrorDim' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#637587'/><stop offset='0.5' stop-color='#3d4b59'/><stop offset='1' stop-color='#29333d'/></linearGradient><linearGradient id='maSkyDay' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#1b456d'/><stop offset='0.48' stop-color='#467ca8'/><stop offset='0.82' stop-color='#b58f74'/><stop offset='1' stop-color='#d9a87c'/></linearGradient><linearGradient id='maSkyDusk' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#17243d'/><stop offset='0.45' stop-color='#4c3a5e'/><stop offset='0.8' stop-color='#a65d4f'/><stop offset='1' stop-color='#d98a5b'/></linearGradient><linearGradient id='maSkyNight' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#0b101c'/><stop offset='0.6' stop-color='#172236'/><stop offset='1' stop-color='#283246'/></linearGradient><linearGradient id='maDesertGround' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#b87849'/><stop offset='0.35' stop-color='#965b33'/><stop offset='0.78' stop-color='#6b3e22'/><stop offset='1' stop-color='#422514'/></linearGradient><linearGradient id='maRockFace' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#73647a'/><stop offset='0.42' stop-color='#4e4359'/><stop offset='0.8' stop-color='#352c3f'/><stop offset='1' stop-color='#211a29'/></linearGradient><linearGradient id='maVaultStone' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#e3d1a9'/><stop offset='0.5' stop-color='#b8a074'/><stop offset='1' stop-color='#7d6844'/></linearGradient><linearGradient id='maVaultColumn' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#6b593c'/><stop offset='0.35' stop-color='#e2d0a8'/><stop offset='0.75' stop-color='#9f885f'/><stop offset='1' stop-color='#5e4d33'/></linearGradient><linearGradient id='maVaultSteel' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#cbb78c'/><stop offset='0.3' stop-color='#6e624d'/><stop offset='0.55' stop-color='#ded0ab'/><stop offset='0.85' stop-color='#524839'/><stop offset='1' stop-color='#9d8a64'/></linearGradient><linearGradient id='maVaultInterior' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#11131a'/><stop offset='0.65' stop-color='#24222b'/><stop offset='1' stop-color='#473a2f'/></linearGradient><radialGradient id='maFurnaceGlow' cx='0.5' cy='0.6' r='0.55'><stop offset='0' stop-color='#fff1a8'/><stop offset='0.45' stop-color='#ff9524'/><stop offset='0.85' stop-color='#b8320e'/><stop offset='1' stop-color='#3d1108'/></radialGradient><linearGradient id='maStationBg' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#161c24'/><stop offset='0.7' stop-color='#10151c'/><stop offset='1' stop-color='#0b0e14'/></linearGradient><g id='maPearlGem'><ellipse cx='0.8' cy='10.2' rx='8.6' ry='2.2' fill='#000' opacity='0.42'/><path d='M-10,-2.8 L-5.6,-9.2 L5.6,-9.2 L10,-2.8 L0,10 Z' fill='url(#maPearlBody)' stroke='#1f1838' stroke-width='1.15' stroke-linejoin='round'/><path d='M-10,-2.8 L-5.6,-9.2 L-3.8,-2.8 Z' fill='#8ce0f5'/><path d='M5.6,-9.2 L10,-2.8 L3.8,-2.8 Z' fill='#df9eeb'/><path d='M-5.6,-9.2 L5.6,-9.2 L3.8,-2.8 L-3.8,-2.8 Z' fill='url(#maPearlCrown)'/><path d='M-10,-2.8 L-3.8,-2.8 L0,10 Z' fill='#9fe2f7' opacity='0.85'/><path d='M-3.8,-2.8 L3.8,-2.8 L0,10 Z' fill='#c6b2ff'/><path d='M3.8,-2.8 L10,-2.8 L0,10 Z' fill='#7050cf'/><path d='M-9.4,-2.8 L9.4,-2.8 M-3.8,-2.8 L0,9.4 L3.8,-2.8 M-5.4,-8.9 L-3.8,-2.8 M5.4,-8.9 L3.8,-2.8' fill='none' stroke='#ffffff' stroke-opacity='0.65' stroke-width='0.6'/><path d='M-4.8,-7.8 L2.1,-7.8 L0.4,-5.4 L-3.8,-5.4 Z' fill='#ffffff' opacity='0.92'/><path d='M-6.8,-1.6 L-5.0,-1.6 L-1.4,5.2 Z' fill='#ffffff' opacity='0.65'/></g><g id='maBtcCoin'><ellipse cx='0' cy='10.2' rx='8.5' ry='2.2' fill='#000' opacity='0.38'/><ellipse cx='0' cy='2.2' rx='9.8' ry='9.2' fill='#8c4c08'/><circle cx='0' cy='0' r='9.8' fill='url(#maBtcGold)' stroke='#fff0b8' stroke-width='0.9'/><circle cx='0' cy='0' r='7.4' fill='none' stroke='#a85f06' stroke-width='0.9' stroke-dasharray='2 1.2'/></g></defs>" + "</svg>";
const artOpen="<svg class='stationArt' viewBox='0 0 100 60' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' aria-hidden='true'>";
const nearPay=payPct!=null&&payPct>=80;
const unArt = "<svg class='stationArt' viewBox='0 0 116 62' aria-hidden='true'>" + "<g><path d='M8,54 H48 M14,54 L19,43 M42,54 L37,43' stroke='#9b8054' stroke-width='3.5' stroke-linecap='round'/><circle cx='28' cy='26' r='20' fill='#1a2028' stroke='#c99b43' stroke-width='3.8'/><circle cx='28' cy='26' r='16' fill='#f4ecd6' stroke='#8a682c' stroke-width='1'/><circle cx='28' cy='26' r='13.5' fill='none' stroke='#ffb020' stroke-width='2.6' stroke-dasharray='67.8 85' transform='rotate(-90 28 26)'/><line x1='28' y1='26' x2='28' y2='14' stroke='#26221c' stroke-width='2.4' stroke-linecap='round' transform='rotate(288.0 28 26)'/><circle cx='28' cy='26' r='2.2' fill='#c93b2b'/><g transform='translate(52.0,20.0)'><ellipse cx='23.0' cy='35.0' rx='22.1' ry='2.4' fill='#000' opacity='0.4'/><path d='M4,4 H42.0 L38.0,34.0 H8 Z' fill='#382b1d' stroke='#14181e' stroke-width='1.3'/><g class='maPearlPile' data-count='1'><g class='maPileGem' data-gem='0'><g transform='translate(23.0,26.3) scale(0.520)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g><path transform='translate(21.1,23.1) scale(0.520)' d='M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z' fill='#ffffff'/></g></g><path d='M4,12 H42.0 L38.0,34.0 H8 Z' fill='#d6b678' fill-opacity='0.18' stroke='#d6b678' stroke-width='1.4'/><rect x='2' y='2.5' width='42.0' height='3.5' rx='1.2' fill='#d6b678' stroke='#14181e' stroke-width='0.9'/></g></g>" + "</svg>";
const confArt = "<svg class='stationArt' viewBox='0 0 116 62' aria-hidden='true'>" + "<g><g transform='translate(6.0,18.0)'><ellipse cx='33.0' cy='37.0' rx='31.7' ry='2.4' fill='#000' opacity='0.4'/><path d='M4,4 H62.0 L58.0,36.0 H8 Z' fill='#1b3650' stroke='#14181e' stroke-width='1.3'/><g class='maPearlPile' data-count='1'><g class='maPileGem' data-gem='0'><g transform='translate(33.0,28.3) scale(0.520)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g><path transform='translate(31.1,25.1) scale(0.520)' d='M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z' fill='#ffffff'/></g></g><path d='M4,12 H62.0 L58.0,36.0 H8 Z' fill='#7dbcf2' fill-opacity='0.18' stroke='#7dbcf2' stroke-width='1.4'/><rect x='2' y='2.5' width='62.0' height='3.5' rx='1.2' fill='#7dbcf2' stroke='#14181e' stroke-width='0.9'/></g><rect x='30' y='32' width='18' height='14' rx='2.5' fill='url(#maSteelV)' stroke='#14181e' stroke-width='1.1'/><circle cx='39' cy='38' r='2.1' fill='#14181e'/><rect x='38' y='39' width='2' height='4' fill='#14181e'/><rect x='78' y='16' width='12' height='38' rx='3' fill='#161c24' stroke='#7dbcf2' stroke-width='1.2'/><rect x='80.5' y='30.2' width='7' height='20.8' rx='1.5' fill='#3fb950'/></g>" + "</svg>";
const payArt = "<svg class='stationArt' viewBox='0 0 116 62' aria-hidden='true'>" + (balanceReady ? "<g><path d='M8,54 V12 H64 V54' fill='none' stroke='#7c8794' stroke-width='3' stroke-linejoin='round'/><path d='M16,12 H34 L30,28 H20 Z M38,12 H56 L52,28 H42 Z' fill='url(#maSteelV)' stroke='#14181e' stroke-width='1.2'/><g transform='translate(14.0,30.0)'><ellipse cx='22.0' cy='25.0' rx='21.1' ry='2.4' fill='#000' opacity='0.4'/><path d='M4,4 H40.0 L36.0,24.0 H8 Z' fill='#182d22' stroke='#14181e' stroke-width='1.3'/><g class='maPearlPile' data-count='4'><g class='maPileGem' data-gem='0'><g transform='translate(17.9,17.3) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='1'><g transform='translate(26.1,17.3) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='2'><g transform='translate(17.9,9.9) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='3'><g transform='translate(26.1,9.9) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g><path transform='translate(24.6,7.3) scale(0.419)' d='M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z' fill='#ffffff'/></g></g><path d='M4,12 H40.0 L36.0,24.0 H8 Z' fill='#3fb950' fill-opacity='0.18' stroke='#3fb950' stroke-width='1.4'/><rect x='2' y='2.5' width='40.0' height='3.5' rx='1.2' fill='#3fb950' stroke='#14181e' stroke-width='0.9'/></g><rect x='76' y='28' width='3.5' height='26' fill='#7c8794'/><rect x='70' y='10' width='15.5' height='26' rx='4' fill='#14181e' stroke='#aeb8c4' stroke-width='1.2'/><circle cx='77.8' cy='18' r='4' fill='#472222'/><circle cx='77.8' cy='28.5' r='4' fill='#42d97c'/></g>" : "<g><path d='M8,54 V12 H64 V54' fill='none' stroke='#7c8794' stroke-width='3' stroke-linejoin='round'/><path d='M16,12 H34 L30,28 H20 Z M38,12 H56 L52,28 H42 Z' fill='url(#maSteelV)' stroke='#14181e' stroke-width='1.2'/><g transform='translate(14.0,30.0)'><ellipse cx='22.0' cy='25.0' rx='21.1' ry='2.4' fill='#000' opacity='0.4'/><path d='M4,4 H40.0 L36.0,24.0 H8 Z' fill='#182d22' stroke='#14181e' stroke-width='1.3'/><g class='maPearlPile' data-count='4'><g class='maPileGem' data-gem='0'><g transform='translate(17.9,17.3) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='1'><g transform='translate(26.1,17.3) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='2'><g transform='translate(17.9,9.9) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g></g><g class='maPileGem' data-gem='3'><g transform='translate(26.1,9.9) scale(0.419)'><use href='#maPearlGem' xlink:href='#maPearlGem'/></g><path transform='translate(24.6,7.3) scale(0.419)' d='M0,-5 L1.3,-1.3 L5,0 L1.3,1.3 L0,5 L-1.3,1.3 L-5,0 L-1.3,-1.3 Z' fill='#ffffff'/></g></g><path d='M4,12 H40.0 L36.0,24.0 H8 Z' fill='#3fb950' fill-opacity='0.18' stroke='#3fb950' stroke-width='1.4'/><rect x='2' y='2.5' width='40.0' height='3.5' rx='1.2' fill='#3fb950' stroke='#14181e' stroke-width='0.9'/></g><rect x='76' y='28' width='3.5' height='26' fill='#7c8794'/><rect x='70' y='10' width='15.5' height='26' rx='4' fill='#14181e' stroke='#aeb8c4' stroke-width='1.2'/><circle cx='77.8' cy='18' r='4' fill='#ff5252'/><circle cx='77.8' cy='28.5' r='4' fill='#1d3d2c'/></g>") + "</svg>";
const payoutPile="<div class='payoutPile' id='payoutPile' data-gems='"+prlGemCount(lastAmt)+"' title='Last payout'>"+
"<div class='binwall'></div><svg class='exactBinSvg' viewBox='0 0 100 32' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'>"+
(function(){const lay=prlPileLayout(prlGemCount(lastAmt),50,30,94,28,5.8);return lay.pts.map(pt=>"<g class='bingem exactGem'>"+prlPileGemSvg(pt,lay.s)+"</g>").join("");})()+
"</svg><div class='binfront'></div></div>";
const stations =
"<div class='pipeline' id='minePipeline'>" +
"<div class='station st-un' id='stUnconfirmed'>" +
"<div class='shead'><div class='stitle'>2 \u00b7 Unconfirmed<span class='rightmeta'>" + fvEsc(pool.stale ? "stale "+poolStamp.replace(/^stale /,"") : poolStamp) + "</span></div>" +
"<div class='stline'><b>" + fvEsc(amt(unconf)) + "</b><span class='rightmeta'>" + fvEsc(pendingN==null?"n/a blocks":pendingN+(pendingN===1?" block":" blocks")) + (confs!=null&&depth!=null?" \u00b7 "+confs+"/"+depth:"") + "</span></div></div>" +
"<div class='railslot' id='railUn'></div>" + mineBin("binUn", unconf, false) + "<div class='artbox'>"+unArt+"</div>" +
"</div>" +
"<div class='station st-conf' id='stConfirmed'>" +
"<div class='shead'><div class='stitle'>3 \u00b7 Confirmed balance</div>" +
"<div class='stline'><b>" + fvEsc(amt(confirmed)) + "</b><span> / " + fvEsc(amt(threshold)) + "</span>" +
"<span class='pct'>" + (payPct == null ? "n/a" : Math.floor(payPct) + "%") + "</span></div>" +
"<div class='confmeta'><div class='progress'><i style='width:" + (payPct == null ? 0 : Math.min(100, payPct)).toFixed(1) + "%'></i></div>" +
(pool.reward_scheme === "pps+" ? "<span class='sttiny'>PPS+: most rewards go directly here</span>" : "") + "</div></div>" +
"<div class='railslot' id='railConf'></div>" + mineBin("binConf", confirmed, true) + "<div class='artbox "+(nearPay?"nearPay":"")+"'>"+confArt+"</div>" +
"</div>" +
"<div class='station st-pay' id='stPayout'>" +
payoutPile + "<div class='railslot payrail' id='railPay'></div>" + "<div class='artbox'>"+payArt+"</div>" +
"<div class='shead'><div class='stitle'>4 \u00b7 Payout <span class='paybadge'>" + (balanceReady ? "threshold reached" : (confirmed != null && threshold != null ? "waiting for threshold" : "n/a")) + "</span>" +
"<span class='rightmeta'>" + fvEsc(paidText) + "</span></div>" +
"<div class='stline'>Last <b>" + fvEsc(amt(lastAmt)) + "</b> \u00b7 " + fvEsc(minePoolTime(lastPay.time_iso, refNow)) +
"<span class='rightmeta'>Next " + fvEsc(pool.payments_halted!==true && pool.next_payout_estimate_iso ? "≈ "+minePoolTime(pool.next_payout_estimate_iso,refNow) : nextPay) + "</span></div></div>" +
"</div>" +
"</div>";
const vx = (data.vault_exchange && typeof data.vault_exchange === "object") ? data.vault_exchange : {};
const cap = num(vx.cap_prl);
const fill = m.pearl != null && cap != null && cap > 0 ? Math.max(0, m.pearl / cap * 100) : null;
const fillCol = fill == null ? "#8b949e" : (fill > 100 ? "#ff5f56" : (fill >= 80 ? "#ffb020" : "#52d681"));
const pearlTxt = m.pearl == null ? "n/a" : m.pearl.toFixed(2) + " PRL";
const pearlUsdTxt = m.pearlUsd == null ? "n/a" : "$" + m.pearlUsd.toFixed(2);
const qtcTxt = m.qtc == null ? "" : "QTC " + m.qtc.toFixed(2) + (m.qtcUsd != null ? " \u00b7 $" + m.qtcUsd.toFixed(2) : "");
const farm24 = (m.prl24 == null ? "n/a" : m.prl24.toFixed(1) + " PRL") + " \u00b7 " + (m.usd24 == null ? "n/a" : "$" + m.usd24.toFixed(2));
const vaultBase = prlGemCount(m.pearl);
const vaultCols = [-15, -5, 5, 15];
let bank = "<svg id='vaultSvg' class='bank' viewBox='104 40 166 118' preserveAspectRatio='xMidYMid meet' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'>";
bank += "<path d='M4,24 L187,1 L370,24 Z' fill='url(#bankStone)' stroke='#e1d2ae' stroke-width='1.2'/>" +
"" +
"<rect x='4' y='23' width='366' height='5' fill='#d1bd94'/>" +
"<rect x='8' y='27' width='358' height='126' fill='url(#vaultInside)' stroke='#a89570' stroke-width='1.5'/>" +
"<rect x='3' y='152' width='368' height='5' fill='#c4b08a'/>";
bank += "<g id='vaultDoor'>" +
"<circle cx='187' cy='116' r='35' fill='#0b0c10' stroke='#bda77c' stroke-width='4'/>" +
"<circle cx='187' cy='116' r='29' fill='url(#vaultSteel)' stroke='#e0cda4' stroke-width='1.2'/>" +
"<circle cx='187' cy='116' r='21' fill='#353037' stroke='#a99a7b' stroke-width='1'/>" +
"<path d='M187,97 V135 M168,116 H206 M174,103 L200,129 M174,129 L200,103' stroke='#d6c49d' stroke-width='2'/>" +
"<circle cx='187' cy='116' r='6' fill='#e0cda4' stroke='#4a4033'/>";
bank += "<circle class='vaultIdle' cx='187' cy='100' r='2.5' fill='#fff4c2'/>";
for(let bi=0;bi<12;bi++){
const an=bi*Math.PI/6;
bank += "<circle cx='"+(187+Math.cos(an)*25).toFixed(1)+"' cy='"+(116+Math.sin(an)*25).toFixed(1)+"' r='1.5' fill='#f0dfb9'/>";
}
bank += "</g>";
bank += "<path d='M29,104 V71 Q29,67 36,67 H40 V104 Z' fill='#090b0e' stroke='#d1bd94' stroke-width='2'/>" +
"<path d='M40,67 L46,70 V106 L40,104 Z' fill='url(#vaultSteel)' stroke='#e0cda4'/>" +
"<path d='M345,104 V71 Q345,67 338,67 H334 V104 Z' fill='#090b0e' stroke='#d1bd94' stroke-width='2'/>" +
"<path d='M334,67 L326,70 V106 L334,104 Z' fill='url(#vaultSteel)' stroke='#e0cda4'/>";
const vaultLayout=prlPileLayout(vaultBase,187,146,114,52,6.5);
const vaultSpots=vaultLayout.pts.map(pt=>[Number(pt[0].toFixed(2)),Number(pt[1].toFixed(2))]);
const selectedBase=vaultSpots.slice();
let vaultBaseSvg="<g id='vaultBasePile' data-gems='"+vaultBase+"'>";
selectedBase.forEach((sp,i)=>{
vaultBaseSvg += "<g class='vaultbase' data-gem='"+i+"' data-x='"+sp[0]+"' data-y='"+sp[1]+"'>" +
prlPileGemSvg(vaultLayout.pts[i],vaultLayout.s)+"</g>";
});
vaultBaseSvg += "</g>";
const extraBase="";
bank += "<path d='M108,75 L187,42 L266,75 Z' fill='url(#bankStone)' stroke='#e1d2ae' stroke-width='2'/>" +
"<path d='M108,77 H266' stroke='#e1d2ae' stroke-width='5'/>" +
"<rect x='110' y='80' width='12' height='72' fill='url(#bankColumn)'/><rect x='252' y='80' width='12' height='72' fill='url(#bankColumn)'/>" +
"<circle class='idleLamp' cx='187' cy='63' r='5' fill='#ffe08a'/>";
bank += "<rect x='124' y='86' width='126' height='66' rx='5' fill='#0c0d13' stroke='#e6d3a6' stroke-width='2'/>" +
"<rect x='127' y='89' width='120' height='60' rx='4' fill='url(#vaultInside)'/>" +
"<path d='M128,146 H246' stroke='#6b5a3e' stroke-width='2'/>";
bank += vaultBaseSvg;
bank += extraBase;
if(m.pearl==null) bank += "<text x='187' y='137' text-anchor='middle' fill='#c9d1d9' font-size='12'>n/a</text>";
bank += "</svg>";
const locked = num(vx.locked_prl), openOrders = num(vx.open_orders);
const sellTxt = num(vx.open_sell_prl) != null
? "Open sells: " + num(vx.open_sell_prl).toFixed(1) + " PRL"
: (openOrders != null && locked != null
? openOrders.toFixed(0) + " open orders \u00b7 " + locked.toFixed(1) + " PRL locked"
: "Open sells: n/a");
const vault = "<div class='vault' id='stVault'>" +
"<div class='chest' id='mineChest'>" + bank + "</div>" +
"<div class='vinfo'><div class='vtop'><span class='vt'>5 \u00b7 SafeTrade vault</span><b class='vbal'>" + fvEsc(pearlTxt) + "</b></div>" +
"<div class='vmeta'><span>Cap " + (cap == null ? "n/a" : cap.toFixed(0) + " PRL") + " \u00b7 ~1 week" + (fill != null && fill > 100 ? " \u00b7 OVER CAP" : "") + "</span>" +
"<span class='vfill' style='color:" + fillCol + "'>" + (fill == null ? "n/a" : Math.round(fill) + "%") + "</span></div>" +
"<div class='vgauge'><i style='width:" + (fill == null ? 0 : Math.min(100, fill)).toFixed(1) + "%;background:" + fillCol + "'></i></div>" +
"</div>" +
"<div class='vleft'>" + fvEsc(sellTxt).replace(" \u00b7 ", "<br>") + "</div>" +
"<div class='vright'>Farm 24h: " + fvEsc(m.prl24 == null ? "n/a" : m.prl24.toFixed(1) + " PRL") + "<br>" + fvEsc(m.usd24 == null ? "n/a" : "$" + m.usd24.toFixed(2)) + "</div>" +
"<div id='vaultRail' class='vaultRail'></div></div>";
function mineDay(date) {
if (!date) return "n/a";
const parts = String(date).slice(0, 10).split("-").map(Number);
if (parts.length !== 3 || !parts[0]) return "n/a";
return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][parts[1] - 1] + " " + parts[2];
}
const tangem = data.tangem && typeof data.tangem === "object" ? data.tangem : {};
const conversionClock = Date.now();
function recentBtcEvent(e) {
if (!e || typeof e !== "object" || !(num(e.btc) > 0) || !e.id || !e.time || !e.expires_at) return false;
const eventTime = Date.parse(e.time), expiry = Date.parse(e.expires_at);
const baseline = Date.parse(e.baseline_at || vx.btc_conversion_baseline_at || tangem.baseline_at || "");
return isFinite(eventTime) && isFinite(expiry) && conversionClock < expiry &&
isFinite(baseline) && eventTime > baseline;
}
const newConversion = recentBtcEvent(data.btc_conversion) ? data.btc_conversion : null;
const hasConversion = !!newConversion;
const coldThreshold = num(tangem.threshold_btc);
const coldFee = num(tangem.fee_btc);
const coldTransferEvent = recentBtcEvent(tangem.transfer) && coldThreshold != null &&
num(tangem.transfer.safetrade_btc_before) >= coldThreshold ? tangem.transfer : null;
const hasColdTransfer = !!coldTransferEvent;
const btcFmt = v => num(v) == null ? "n/a" : Number(v).toFixed(8).replace(/0+$/, "").replace(/\.$/, "") + " BTC";
const btcNum = v => num(v) == null ? "n/a" : Number(v).toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
const chartRows = hasConversion && Array.isArray(newConversion.recent) ? newConversion.recent :
(hasConversion ? [newConversion] : []);
const btcValues = chartRows.map(t => num(t.btc));
const chartMax = Math.max(0, ...btcValues.map(v => v || 0));
let chart = "<svg class='btcchart' viewBox='0 0 100 48' xmlns='http://www.w3.org/2000/svg'>";
chart += "<path d='M2,42 H98' stroke='#6e6250' stroke-width='1'/>";
if (chartRows.length && chartMax > 0) {
const bw = Math.min(18, 82 / chartRows.length - 5);
chartRows.forEach((t, i) => {
const v = btcValues[i] || 0;
const h = Math.max(2, v / chartMax * 35);
const x = 9 + i * (82 / chartRows.length);
chart += "<rect x='" + x.toFixed(1) + "' y='" + (42-h).toFixed(1) + "' width='" + bw.toFixed(1) + "' height='" + h.toFixed(1) + "' rx='2' fill='#f5a623'/>";
});
}
chart += "</svg>";
function mineBtcCoin(cx, cy, r) {
return "<g><ellipse cx='" + cx + "' cy='" + (cy + 3) + "' rx='" + r + "' ry='" + (r * .48) + "' fill='#8c4e0c'/>" +
"<circle cx='" + cx + "' cy='" + cy + "' r='" + r + "' fill='url(#btcCoin)' stroke='#ffe0a0' stroke-width='.8'/>" +
"<circle cx='" + cx + "' cy='" + cy + "' r='" + (r-2.5) + "' fill='none' stroke='#b96d08' stroke-width='.8'/>" +
"<path d='M"+(cx-r*.28).toFixed(1)+","+(cy-r*.42).toFixed(1)+" V"+(cy+r*.42).toFixed(1)+" M"+(cx-r*.28).toFixed(1)+","+(cy-r*.42).toFixed(1)+" H"+(cx+r*.12).toFixed(1)+" Q"+(cx+r*.36).toFixed(1)+","+(cy-r*.42).toFixed(1)+" "+(cx+r*.36).toFixed(1)+","+(cy-r*.20).toFixed(1)+" Q"+(cx+r*.36).toFixed(1)+","+cy.toFixed(1)+" "+(cx+r*.12).toFixed(1)+","+cy.toFixed(1)+" H"+(cx-r*.28).toFixed(1)+" M"+(cx+r*.12).toFixed(1)+","+cy.toFixed(1)+" Q"+(cx+r*.40).toFixed(1)+","+cy.toFixed(1)+" "+(cx+r*.40).toFixed(1)+","+(cy+r*.21).toFixed(1)+" Q"+(cx+r*.40).toFixed(1)+","+(cy+r*.42).toFixed(1)+" "+(cx+r*.12).toFixed(1)+","+(cy+r*.42).toFixed(1)+" H"+(cx-r*.28).toFixed(1)+"' fill='none' stroke='#fff4d6' stroke-width='"+Math.max(0.7,r*.18).toFixed(2)+"' stroke-linecap='round'/></g>";
}
let counter = "<svg class='counter' viewBox='0 0 96 70' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'>";
counter += "<rect x='5' y='59' width='65' height='8' rx='2' fill='#59636e' stroke='#aab3bd'/>" +
"<path d='M10,59 V9 H65 V59 H56 V18 H20 V59 Z' fill='"+(hasConversion||hasColdTransfer?"#b77d2c":"#687585")+"' stroke='#c0c8d1' stroke-width='1.4'/>" +
"<rect x='7' y='4' width='61' height='10' rx='3' fill='"+(hasConversion||hasColdTransfer?"#e0a33c":"#8591a0")+"' stroke='#d0d7de'/>" +
"<g class='"+(hasConversion||hasColdTransfer?"pressActive":"pressIdle")+"'><rect x='33' y='14' width='10' height='23' fill='#d0d7de'/><rect x='25' y='34' width='26' height='10' rx='2' fill='#3f4b59' stroke='#c9d1d9' stroke-width='1.3'/></g>" +
"<path d='M22,55 H54 V59 H22 Z' fill='#303943' stroke='#aab3bd'/>" +
"<g class='pressGear'><circle cx='64' cy='25' r='8' fill='#303943' stroke='#d0d7de' stroke-width='3' stroke-dasharray='3 2'/><circle cx='64' cy='25' r='2.5' fill='#d0d7de'/></g>";
if(hasConversion||hasColdTransfer)counter += "<g id='counterGem'>"+minePearlShape(38,49,6)+"</g>";
else counter += "<text x='38' y='29' text-anchor='middle' font-size='0'> </text>";
counter += "<rect x='83' y='35' width='4' height='31' fill='#8b949e'/>" +
"<rect x='76' y='13' width='18' height='34' rx='5' fill='#0b0e12' stroke='#aab3bd' stroke-width='1.3'/>" +
"<circle class='"+(hasConversion?"":"idleLamp")+"' cx='85' cy='23' r='5' fill='"+(hasConversion?"#492522":"#ff4d4d")+"'/>" +
"<circle cx='85' cy='37' r='5' fill='"+(hasConversion?"#52d681":"#234333")+"'/>" +
"<g id='counterCoins' style='display:none'>"+mineBtcCoin(38,49,8)+"</g></svg>";
const exchangeBtc = num(tangem.safetrade_btc) != null ? Math.max(0, num(tangem.safetrade_btc)) :
(num(vx.btc_balance) != null ? Math.max(0, num(vx.btc_balance)) : null);
const coldFill = exchangeBtc != null && coldThreshold > 0 ? Math.max(0, Math.min(100, exchangeBtc / coldThreshold * 100)) : 0;
const thresholdText = coldThreshold != null && coldFee != null
? "transfers at \u2265" + btcFmt(coldThreshold) + " (fee \u2248" + btcNum(coldFee) + (tangem.fee_estimated !== false ? " est." : "") + ")"
: "transfers at \u2265 n/a (fee n/a)";
let btcText;
if (hasConversion) {
let detail;
if (newConversion.kind === "prl_to_btc" && num(newConversion.prl) != null)
detail = num(newConversion.prl).toFixed(2) + " PRL \u2192 " + btcFmt(newConversion.btc);
else if (newConversion.kind === "btc_purchase")
detail = "BTC purchased: " + btcFmt(newConversion.btc);
else
detail = "BTC received: " + btcFmt(newConversion.btc);
btcText = "<div class='btcline btc-split'><b>" + fvEsc("6 \u00b7 " + detail) + "</b><span>" + fvEsc(mineDay(newConversion.time)) + "</span></div>";
} else if (hasColdTransfer) {
btcText = "<div class='btcline'>6 \u00b7 BTC conversion: " + fvEsc(btcFmt(coldTransferEvent.btc)) + " \u2192 Tangem</div>";
} else {
btcText = "<div class='btcline btc-title-vacant'><b>6 \u00b7 BTC conversion</b> <span class='vacantTag'>vacant</span></div>";
}
const btcTitle = "";
btcText += "<div class='btcsub btc-split'><span>SafeTrade: " + fvEsc(btcFmt(exchangeBtc)) + "</span><span>" +
(exchangeBtc == null || !coldThreshold ? "n/a" : (coldFill > 0 && coldFill < 1 ? "<1" : Math.round(coldFill))) + "% to Tangem transfer</span></div>" +
"<div class='btcsub'>" + fvEsc(thresholdText) + "</div>";
const btcStation = "<div class='station st-btc" + (hasConversion ? "" : " vacant") + "' id='stBtc'>" +
"<div class='btcRail' id='btcRail'></div>" +
"<div id='btcTrough' class='btcTrough'><i style='width:" + coldFill.toFixed(2) + "%'></i></div>" +
"<div class='btc-main'><div class='counterbox' id='btcCounter'>" + counter + "</div>" +
"<div class='btc-info'>" + btcTitle + btcText + "</div>" +
(hasConversion ? "<div class='chartbox'>" + chart + "<div>BTC acquired</div></div>" : "") +
"</div></div>";
const tangemBtc = num(tangem.btc) != null && num(tangem.btc) >= 0 ? num(tangem.btc) : null;
const liveBtcPrice = num(data.btc_price_usd);
let tangemUsd = "USD n/a";
if (tangemBtc != null && liveBtcPrice != null && liveBtcPrice > 0) {
tangemUsd = "$" + (tangemBtc * liveBtcPrice).toLocaleString("en-US", {minimumFractionDigits:2,maximumFractionDigits:2});
} else if (tangemBtc != null && num(tangem.screenshot_usd) != null) {
tangemUsd = "$" + num(tangem.screenshot_usd).toLocaleString("en-US", {minimumFractionDigits:2,maximumFractionDigits:2}) + " at screenshot";
}
let tangemAsOf = "n/a";
if (tangem.as_of && isFinite(Date.parse(tangem.as_of))) {
const ad = new Date(new Date(tangem.as_of).getTime());
try {
tangemAsOf = ad.toLocaleString("en-US", {timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) + " PT";
} catch (e) {
tangemAsOf = mineDay(tangem.as_of);
}
}
const tangemSpots = [];
[7,6,5,4,3,2,1].forEach((n, row) => {
for (let i=0;i<n;i++) tangemSpots.push([47+(i-(n-1)/2)*10, 55-row*6]);
});
const tangemCount = tangemBtc == null || tangemBtc <= 0 ? 0 :
Math.max(1, Math.min(tangemSpots.length, Math.round(tangemBtc / .15 * tangemSpots.length)));
let safe = "<svg id='tangemSafe' viewBox='0 0 108 68' xmlns='http://www.w3.org/2000/svg'>" +
"<rect x='9' y='62' width='12' height='5' rx='1' fill='#56616e'/><rect x='80' y='62' width='12' height='5' rx='1' fill='#56616e'/>" +
"<rect x='3' y='2' width='94' height='62' rx='6' fill='#596675' stroke='#b3bec9' stroke-width='1.5'/>" +
"<rect x='8' y='7' width='84' height='52' rx='3' fill='#0e1620' stroke='#263442' stroke-width='2'/>" +
"<path d='M9,30 H91' stroke='#263442' stroke-width='1'/>";
tangemSpots.slice(0,tangemCount).forEach(p => { safe += mineBtcCoin(p[0],p[1],4.8); });
safe += "<g id='tangemArrived' style='display:none'>" + mineBtcCoin(47,19,5) + "</g>" +
"<path d='M96,5 L106,11 V58 L96,63 Z' fill='#8795a4' stroke='#c4ced8'/>" +
"<circle cx='100.5' cy='34' r='3.2' fill='#283442' stroke='#e0e6ec'/>";
[[7,6],[92,6],[7,60],[92,60]].forEach(p=>{
safe += "<circle cx='"+p[0]+"' cy='"+p[1]+"' r='1.3' fill='#d1d9e0'/>";
});
safe += "<circle class='idleLamp' cx='86' cy='12' r='2.8' fill='"+(hasColdTransfer?"#52d681":"#79b8ff")+"'/>";
safe += "<g class='safeDial'><circle cx='20' cy='17' r='7' fill='#596675' stroke='#d0d7de' stroke-width='1.2'/><path d='M20,12 V17 L24,19' fill='none' stroke='#fff' stroke-width='1.4'/></g>";
safe += "</svg>";
const tangemStation = "<div class='station st-tangem' id='stTangem'>" +
"<div class='tangemRail' id='tangemRail'></div>" +
"<div class='tangemRoad' id='tangemRoad'></div>" +
"<div class='tangem-main'><div class='tangem-safe'>" + safe + "</div><div class='tangem-info'>" +
"<div class='stitle tangem-title'>7 \u00b7 Tangem cold wallet<b class='tangem-demo'>DEMO</b><span>" +
(hasColdTransfer ? "BTC transfer" : "vacant \u00b7 no transfer") + "</span></div>" +
(tangemBtc == null
? "<div class='btcline'>n/a, awaiting screenshot</div>"
: "<div class='tangem-balance'><b>" + fvEsc(tangemBtc.toFixed(8)) + " BTC</b><span>" + fvEsc(tangemUsd) + "</span></div>") +
"<div class='btcsub'>" + (tangemBtc == null ? "Waiting for a Tangem screenshot" : "Screenshot: " + fvEsc(tangemAsOf)) + "</div>" +
"<div class='btcsub'>" + fvEsc(hasColdTransfer ? "Received " + btcFmt(coldTransferEvent.btc) + " \u00b7 " + mineDay(coldTransferEvent.time) : thresholdText) + "</div>" +
"</div></div></div>";
function mineCoinTemplate() { return "<g id='coinTemplate' style='display:none'>" + mineBtcCoin(0,0,7) + "</g>"; }
const sumHr = m.rigs.reduce((a, r) => a + (r.mining && r.hr > 0 ? r.hr : 0), 0);
const liveTotal = sumHr <= 0 ? 0 : (m.farmPh != null && m.farmPh > 0 ? m.farmPh : sumHr);
const cycleSec = liveTotal > 0 ? Math.max(18, Math.min(40, 30 / Math.sqrt(liveTotal))) : 0;
let cars = "";
m.rigs.forEach((r, i) => {
const active = r.mining && r.hr > 0;
const col = active ? r.body : "#4b535d";
let load = "";
const spots = [[-10, -8], [0, -9], [10, -8], [-5, -17], [6, -17]];
[4,3,2,1,0].forEach(function (k) {
load += "<g class='loadgem' data-load='" + k + "' style='display:none'>" + minePearlShape(spots[k][0], spots[k][1], 5.6) + "</g>";
});
cars += "<g class='tcar' data-car='" + i + "'>" +
"<g class='body'><g class='tip'>" +
"<path d='M-18,-7 L18,-7 L16,-3 L-16,-3 Z' fill='#302820'/>" +
"<g class='load'>" + load + "</g>" +
"<g class='carcoins' style='display:none'>" + mineBtcCoin(-7,-11,5)+mineBtcCoin(3,-11,5)+mineBtcCoin(-2,-18,5) + "</g>" +
"<path d='M-18,-6 L18,-6 L13,9 L-13,9 Z' fill='" + col + "' stroke='#0d1117' stroke-width='1.3'/>" +
"<path d='M-16,-4 L16,-4 L15,0 L-15,0 Z' fill='#fff' opacity='.22'/>" +
"<rect x='-20' y='-8' width='40' height='3.5' rx='1.5' fill='#c9d1d9' stroke='#6e7681' stroke-width='.5'/>" +
"<g class='carlabel'></g>" +
"<g class='gateL'><path d='M-14,9 H0' stroke='#d0d7de' stroke-width='2.5' stroke-linecap='round'/></g>" +
"<g class='gateR'><path d='M14,9 H0' stroke='#d0d7de' stroke-width='2.5' stroke-linecap='round'/></g>" +
"</g></g><circle cx='-11' cy='12' r='3.5' fill='#161b22' stroke='#c9d1d9' stroke-width='1.2'/>" +
"<circle cx='11' cy='12' r='3.5' fill='#161b22' stroke='#c9d1d9' stroke-width='1.2'/></g>";
});
const loco = "<g id='tloco'><g class='smoke'>" +
"<circle class='sm sm0' cx='9' cy='-19' r='3.2' fill='#8b949e'/>" +
"<circle class='sm sm1' cx='9' cy='-19' r='3.2' fill='#8b949e'/></g>" +
"<rect x='-18' y='-15' width='15' height='23' rx='2' fill='#d9534f'/>" +
"<rect x='-20' y='-17' width='19' height='3.5' rx='1' fill='#8e2f2f'/>" +
"<rect x='-15' y='-12' width='9' height='8' rx='1' fill='#bfe0ff'/>" +
"<rect x='7' y='-16' width='6' height='12' fill='#30363d'/>" +
"<rect x='5' y='-17' width='10' height='3' rx='1' fill='#6e7681'/>" +
"<rect x='-5' y='-7' width='23' height='15' rx='4' fill='#2f9e6e' stroke='#0d1117' stroke-width='1'/>" +
"<path d='M2,-6 L2,7 M10,-6 L10,7' stroke='#d4a73a' stroke-width='1.5'/>" +
"<rect x='17' y='-4' width='4' height='5' rx='1' fill='#ffe58a'/>" +
"<path d='M17,4 L23,10 L17,10 Z' fill='#8b949e'/>" +
"<rect x='-19' y='6' width='39' height='3' fill='#21262d'/>" +
"<circle cx='-11' cy='10' r='4.5' fill='#161b22' stroke='#c9d1d9' stroke-width='1.3'/>" +
"<circle cx='0' cy='11' r='3.8' fill='#161b22' stroke='#c9d1d9' stroke-width='1.3'/>" +
"<circle cx='11' cy='11' r='3.8' fill='#161b22' stroke='#c9d1d9' stroke-width='1.3'/></g>";
const overlay = "<svg id='trainLayer' xmlns='http://www.w3.org/2000/svg' aria-hidden='true'>" +
"<g id='trackGroup'></g><g id='couplingGroup'></g>" + cars + loco +
"<g id='fallingGems'></g>" + mineCoinTemplate() + "<g></g><g id='gemTemplate' style='display:none'>" + minePearlShape(0, 0, 6.2) + "</g></svg>";
const mineFarmPv = num(digFlowSolar.total_kw) != null ? num(digFlowSolar.total_kw) : (num(data.farm_pv_kw) != null ? num(data.farm_pv_kw) : num(data.total_pv_kw));
const mineSolarKw = mineFarmPv != null ? mineFarmPv : num(data.wildcat_pv_kw);
const digFm = flowModel(data || {});
const digBanks = digFm.banks || {};
const digNightFlag = digFlowSolar.night === true || ((num(digFlowSolar.total_kw) ?? 0) <= 0.05 && data.weather_is_day === false);
const cfg = {
total: liveTotal,
cycle: cycleSec,
solar: { kw: mineSolarKw, night: digNightFlag },
rigs: m.rigs.map(r => {
const bKey = r.key === "yurt" ? "yurt" : (r.key === "printroom" ? "printroom" : "wildcat");
const pvKw = num(digFlowSolar[bKey + "_kw"]);
const b = digBanks[bKey] || {};
const soc = num(b.soc_pct);
const ps = mineRigPowerSource(bKey, pvKw, num(r.w), digNightFlag);
return {
key: r.key,
active: !!(r.mining && r.hr > 0),
hr: r.mining && r.hr > 0 ? r.hr : 0,
w: num(r.w),
color: r.body,
energy: {
bank: bKey,
pvKw: pvKw,
capKw: ps.capKw,
capFrac: ps.capFrac,
loadFrac: ps.loadFrac,
soc: soc,
socColor: flowSocColor(soc),
rateKw: num(b.rate_kw),
dir: String(b.direction || ""),
night: digNightFlag,
mode: ps.mode
}
};
})
};
cfg.fx = {
diff: num(data.prl_net_difficulty),
diffText: data.prl_net_difficulty_text || null,
baseline: num(data.prl_diff_baseline),
change24: num(data.prl_diff_change_24h_pct),
hashEh: num(data.prl_net_hashrate_eh),
roundEffort: num(data.prl_round_effort_pct),
last10: num(data.prl_luck_last10_pct),
luck24: num(data.prl_luck_24h_pct),
latestBlock: data.prl_latest_block || null,
cards: data.mine_gpu_cards || {},
rigs: m.rigs.map(r => ({ key: r.key, gpus: num((data.rigs && data.rigs[r.key] && data.rigs[r.key].gpus)), color: r.body }))
};
cfg.payout = !!(lastAmt != null && lastAmt > 0) || balanceReady;
cfg.transfer = unconf != null && unconf > 0 && confirmed != null;
cfg.vaultKnown = m.pearl != null;
cfg.pps = pool.reward_scheme === "pps+";
cfg.hasConfirmed = confirmed != null && confirmed > 0;
cfg.hasUnconfirmed = unconf != null && unconf > 0;
cfg.ready = balanceReady;
cfg.convert = hasConversion;
cfg.coldTransfer = hasColdTransfer;
cfg.poolKnown = unconf != null || confirmed != null;
cfg.events = (function () {
const list = [];
const matured = pool.last_matured_block || {};
if (matured.time_iso) list.push({ kind: "maturity", time: matured.time_iso, height: matured.height == null ? null : matured.height, prl: num(matured.reward_prl) });
if (lastPay.time_iso && lastAmt != null && lastAmt > 0) list.push({ kind: "payout", time: lastPay.time_iso, prl: lastAmt });
const conv = data.btc_conversion_last || data.btc_conversion;
if (conv && conv.time && num(conv.btc) > 0) list.push({ kind: "conversion", time: conv.time, btc: num(conv.btc), prl: num(conv.prl), id: conv.id || null });
const tr = tangem.last_transfer || tangem.transfer;
if (tr && tr.time && num(tr.btc) >= 0.005) list.push({ kind: "tangem", time: tr.time, btc: num(tr.btc), id: tr.id || null });
list.forEach(e => { e.labelTime = minePoolTime(e.time, refNow); e.ms = Date.parse(e.time); });
return list.filter(e => isFinite(e.ms));
})();
cfg.confirmed = confirmed;
cfg.unconfirmed = unconf;
cfg.paidToday = num(pool.paid_today_utc_prl);
cfg.vaultPrl = m.pearl;
cfg.rigs.forEach((r,i)=>{r.prl24=num(m.rigs[i].prl24);});
cfg.threshold = threshold;
cfg.lastPayout = lastAmt;
cfg.address = null;
let css = "html,body{height:100%}body{margin:0;background:#0d1117;color:#e6edf3;font-family:-apple-system,system-ui,sans-serif;-webkit-text-size-adjust:100%;display:flex;flex-direction:column;overflow:hidden}" +
"*{box-sizing:border-box}" +
".hd{display:flex;align-items:flex-start;justify-content:space-between;padding:calc(8px + env(safe-area-inset-top)) 14px 4px;flex:none}" +
".hd h1{font-size:20px;margin:0;display:flex;align-items:center;gap:6px}.hd .t{color:#8b949e;font-size:12px;margin-top:1px}" +
".kp{display:flex;gap:6px;margin-top:5px;flex-wrap:wrap}.kp span{background:#161b22;border:1px solid #30363d;border-radius:9px;padding:2px 7px;font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:4px}" +
".x{box-sizing:content-box;display:inline-block;min-width:34px;height:34px;line-height:34px;text-align:center;border-radius:17px;background:#21262d;color:#c9d1d9;text-decoration:none;font-size:18px;border:1px solid #30363d;flex:none}" +
".mine{flex:1;display:flex;flex-direction:column;min-height:0;padding:0 44px 0 8px}" +
".site{flex:1;display:flex;align-items:center;min-height:0;border-bottom:1px dashed #21262d;position:relative}" +
".site.parked{opacity:0.62}" +
".leftcol{width:196px;flex:none;min-width:0;display:flex;flex-direction:column;justify-content:center}" +
".mach{flex:1;min-width:0;height:100%;max-height:128px;position:relative;z-index:3}.mach svg{display:block;overflow:visible}" +
".nm{font-size:11.5px;font-weight:700;color:#c9d1d9;letter-spacing:.1px;white-space:nowrap}" +
".readings{display:flex;align-items:baseline;gap:8px;white-space:nowrap}" +
".hr{font-size:18px;font-weight:800;color:#a78bfa;line-height:1.15}.hr.dim{color:#6e7681}" +
".pw{font-size:11.5px;color:#58a6ff;font-weight:600;white-space:nowrap}.pw .pl{color:#8b949e;font-weight:500}" +
".badge{display:inline-block;font-size:9.5px;font-weight:700;border-radius:6px;padding:0 4px;vertical-align:1px;background:#30363d;color:#c9d1d9}" +
".b-hold{background:#3b2f12;color:#ffb020}.b-offline{background:#3d1418;color:#ff6b6b}.b-heat{background:#3a2410;color:#ff9f43}" +
".pile{display:flex;align-items:center;gap:6px;height:62px;margin-top:2px}.pile svg{display:block;width:76px;height:62px;flex:none}" +
".pl24{font-size:11px;color:#c9d1d9;white-space:nowrap;line-height:1.25}.pile.empty .pl24{color:#6e7681}" +
".depot{height:43px;flex:none;display:flex;align-items:center;justify-content:flex-end;padding-right:2px;color:#8b949e;font-size:10px}" +
"#trainLayer{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2;overflow:hidden}" +
".vault{flex:none;display:flex;align-items:center;gap:10px;margin:0 10px 2px;padding:6px 12px 6px 6px;border-radius:14px;background:linear-gradient(135deg,#1b1712,#161b22);border:1px solid #6b4e10;position:relative}" +
".chest{flex:none}.vinfo{flex:1;min-width:0}" +
".vt{font-size:12px;color:#f2cc60;font-weight:700}.vbal{font-size:24px;font-weight:800;color:#f6f0ff;line-height:1.15;text-shadow:0 0 10px rgba(255,200,235,.35)}" +
".vusd{font-size:14px;font-weight:600;color:#cfe3ff}.vq{font-size:11px;color:#8b949e;margin-top:1px}.v24{font-size:12px;color:#c9d1d9;margin-top:3px}" +
".ft{flex:none;color:#8b949e;font-size:10.5px;line-height:1.35;padding:3px 14px calc(6px + env(safe-area-inset-bottom))}" +
".hw{animation:heatw 1.8s ease-in-out infinite}.hw.h1{animation-delay:-.6s}.hw.h2{animation-delay:-1.2s}@keyframes heatw{0%,100%{opacity:.25;transform:translateY(2px)}50%{opacity:1;transform:translateY(-2px)}}" +
".pg{animation:shimmer 2.6s ease-in-out infinite}.pg.p1{animation-delay:-.9s}.pg.p2{animation-delay:-1.7s}@keyframes shimmer{0%,100%{opacity:.82}50%{opacity:1;filter:brightness(1.25)}}" +
".spark{animation:spark 1.6s ease-in-out infinite;transform-box:fill-box;transform-origin:center}.spark.s1{animation-delay:-.8s}@keyframes spark{0%,100%{opacity:0;transform:scale(.4)}50%{opacity:1;transform:scale(1)}}" +
".vaultgems{animation:bob 3s ease-in-out infinite}@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.5px)}}" +
"#tloco .sm{opacity:0}.running #tloco .sm{animation:smoke 1.1s ease-out infinite}.running #tloco .sm1{animation-delay:-.55s}" +
"@keyframes smoke{0%{opacity:.75;transform:translate(0,0) scale(.6)}100%{opacity:0;transform:translate(-9px,-10px) scale(1.6)}}" +
"@media (prefers-reduced-motion:reduce){.hw,.pg,.spark,.vaultgems{animation:none!important}}" +
"@media (max-height:740px){.vbal{font-size:21px}.chest svg{width:96px;height:78px}}";
css += "" +
"body{position:relative;min-height:100%;height:100%;overflow-x:hidden;overflow-y:auto}" +
".leftcol{width:196px}.site{min-height:76px}" +
".nm{font-size:11px}.hr{font-size:16px}.pile{height:46px;margin-top:0}.pile svg{width:60px;height:46px}.pl24{font-size:10.5px}" +
".mach{max-height:112px;z-index:3}" +
".pipeline{flex:none;padding:0 8px;display:flex;flex-direction:column;gap:4px;margin-top:3px}" +
".station{background:#131922;border:1px solid #29313c;border-radius:10px;position:relative}" +
".st-row{display:flex;align-items:center;gap:7px;padding:3px 38px 3px 5px}" +
".stationpile{display:block}.st-info{flex:1;min-width:0}" +
".stitle{font-size:11px;font-weight:700;color:#e6edf3;white-space:nowrap;line-height:1.2}" +
".stline{font-size:11px;color:#c9d1d9;line-height:1.3;white-space:nowrap}.stline b{color:#f6f0ff;font-size:12px}" +
".stsub{display:flex;align-items:center;gap:4px;font-size:10px;color:#aab3bd;line-height:1.2;white-space:nowrap}" +
".sttiny{font-size:9px;color:#8b949e;line-height:1.2;white-space:nowrap}" +
".clock{width:13px;height:13px;flex:none}.poolstamp{float:right;font-size:9px;font-weight:500;color:#8b949e}" +
".untrack{height:31px}.pct{float:right;color:#52d681;font-weight:700}" +
".progress{height:5px;background:#30363d;border-radius:3px;overflow:hidden;margin:1px 0 2px}.progress i{display:block;height:100%;background:linear-gradient(90deg,#58a6ff,#d8c7ff)}" +
".paybadge{font-size:9px;font-weight:600;color:#ffb020;margin-left:5px}" +
".payoutpark{width:64px;height:46px;flex:none}" +
".st-un{border-color:#665126}.st-conf{border-color:#294d70}.st-pay{border-color:#2d6044}" +
".vault{flex-direction:row-reverse;margin-top:4px;padding:3px 5px 3px 12px}" +
".chest svg{display:block;width:88px;height:71px}" +
".vault .vt{font-size:11px}.vault .vbal{font-size:20px}.vault .vusd{font-size:12px;display:inline-block;margin-right:8px}.vault .vq{display:inline-block}" +
".vault .v24{margin-top:1px}.vq{margin-top:0}" +
".ft{font-size:9.5px;line-height:1.25;padding-top:2px}" +
"#trainLayer{position:absolute;z-index:2}" +
".pipeline .st-un .st-row{padding-right:5px}" +
".stPayout .st-row{padding-left:10px}" +
".payoutpark{position:absolute;right:0;top:0;bottom:0;width:28px;height:auto}" +
".hd{padding-top:calc(6px + env(safe-area-inset-top));padding-bottom:2px}" +
".kp{margin-top:3px}" +
".untrack{height:29px}" +
".st-un .stationpile,.st-conf .stationpile{width:56px;height:42px}" +
".chest svg{width:80px;height:65px}" +
".st-conf .stationpile{height:40px}" +
".pipeline .st-un .st-row{padding-right:42px}" +
".poolstamp{font-size:9px;float:none;margin-left:auto}" +
".untrack{height:38px}" +
".st-pay .st-row{padding-left:10px;padding-right:44px}" +
".vault .chest{margin-right:39px}" +
".vault{gap:4px}" +
".vt{font-size:11px}" +
".ft{padding-bottom:calc(5px + env(safe-area-inset-bottom))}" +
".kp{flex-wrap:wrap;gap:5px}.kp span{font-size:11.5px;padding:2px 6px;gap:4px;white-space:nowrap}" +
".kp .hs{width:23px;height:16px}" +
".hd h1{gap:6px}.hd h1 .t{font-size:11px;font-weight:400;margin:0 0 0 5px}" +
".hd{padding-bottom:1px}.site{min-height:72px}.leftcol{width:190px}.mine{padding-right:51px}" +
".pile{height:43px}.pile svg{width:62px;height:43px}" +
".st-row{padding-right:47px}.pipeline .st-un .st-row{padding-right:45px;padding-left:10px}" +
".st-un .stationpile{width:62px;height:43px}.st-un{min-height:52px}" +
".conf-top{padding:4px 48px 0 10px}" +
".poolbottom{height:45px;position:relative}" +
".poolbottom .untrack{position:absolute;left:0;right:0;top:0;bottom:0;height:45px}" +
"#confirmedPlatform{position:absolute;left:5px;top:0;width:72px;height:45px;z-index:3}" +
".st-conf .stationpile{width:72px;height:45px}" +
".st-pay .st-row{padding-right:48px;min-height:49px}" +
".todaypaid{float:right;color:#8b949e;font-size:9.5px;line-height:1.6}" +
"#trainLayer{z-index:4}" +
".vault{padding:4px 4px 4px 12px;align-items:center;justify-content:space-between}" +
".vault .chest{margin-right:0}.vault .chest svg{width:216px;height:147px}" +
".vault .vbal{font-size:22px;margin:3px 0}.vault .vusd,.vault .vq{display:block;margin:2px 0 0;font-size:11px}" +
".vault .v24{font-size:11px;margin-top:4px;line-height:1.3}" +
".pg{animation:none!important;filter:none!important}.glint{animation:glint 3.2s ease-in-out infinite;opacity:.25}" +
".p1 .glint{animation-delay:-1s}.p2 .glint{animation-delay:-2s}" +
"@keyframes glint{0%,65%,100%{opacity:.15}80%{opacity:1}}" +
"@media(prefers-reduced-motion:reduce){.glint{animation:none!important}}" +
".digtitle{font-size:10.5px;font-weight:700;color:#e6edf3;line-height:14px;flex:none}" +
".site{min-height:66px}.leftcol{width:184px}.mine{padding-right:49px}" +
".pile{height:37px}.pile svg{width:58px;height:37px}.pl24{line-height:1.1;font-size:10px}" +
".hr{font-size:15px}.mach{max-height:100px}" +
".pipeline{gap:3px;margin-top:3px}.subname{font-size:9.5px;font-weight:500;color:#9da7b3;margin-left:4px}" +
".station{transition:border-color .2s,box-shadow .2s}.station.activeStation{border-color:#c6b5ff;box-shadow:inset 0 0 0 1px #c6b5ff55}" +
".st-row,.pipeline .st-un .st-row{padding:3px 43px 3px 9px;gap:5px;min-height:46px}" +
".st-un .stationpile,.st-conf .stationpile{width:62px;height:42px;display:block}" +
".st-un{min-height:0}.st-pay .st-row{min-height:44px}" +
".stitle{font-size:11px}.stline{line-height:1.2}.stsub{line-height:1.15}" +
".vault{display:block;position:relative;height:163px;margin:3px 8px 0;padding:0;border:0;background:none;flex:none}" +
".vault .chest{margin:0;position:absolute;inset:0}.vault .chest svg{width:100%;height:100%;display:block}" +
".vault .vinfo{position:absolute;left:36px;right:32px;top:33px;width:auto}" +
".vtop{display:flex;align-items:baseline;gap:8px;white-space:nowrap}.vault .vt{font-size:11px;flex:1}" +
".vault .vbal{font-size:16px;line-height:1}.vfill{font-size:11px;font-weight:800}" +
".vgauge{height:4px;background:#080a0d;border-radius:3px;overflow:hidden;margin:2px 0;border:1px solid #ffffff18}" +
".vgauge i{display:block;height:100%}.vmeta{display:flex;justify-content:space-between;gap:5px;font-size:9px;line-height:11px;color:#c9d1d9;white-space:nowrap}" +
".vsell{position:absolute;right:18px;top:114px;display:none}" +
".vaultRail{position:absolute;left:0;right:0;top:91px;height:1px}" +
".st-btc{margin:3px 8px 0;flex:none;border-color:#805d24;background:#171510}" +
".btc-main{display:flex;align-items:center;padding:3px 6px 0 33px;gap:5px}" +
".counterbox{flex:none;width:66px}.counter{width:66px;height:49px;display:block}" +
".btc-info{flex:1;min-width:0}.btitle{color:#f5bd54}.btcline{font-size:11px;line-height:1.3;white-space:nowrap}" +
".btcsub{font-size:9px;line-height:1.2;color:#b6b0a6;white-space:nowrap}" +
".chartbox{width:57px;flex:none;text-align:center;font-size:8px;color:#b6b0a6;line-height:1}" +
".btcchart{width:57px;height:34px;display:block}.btcRail{height:36px}" +
".ft{font-size:8.5px;line-height:1.15;padding:2px 10px calc(3px + env(safe-area-inset-bottom))}" +
"";
css += "" +
"body{overflow:hidden;width:100%}.hd{padding-left:10px;padding-right:10px}.hd h1{font-size:18px}.kp{flex-wrap:nowrap;gap:4px}.kp span{font-size:11px;padding:2px 5px}" +
".digtitle{line-height:12px;padding-left:2px}.mine{padding:0 51px 0 8px}.site{min-height:0;flex:1 1 0}" +
".pipeline{padding:0 8px;gap:3px;margin-top:2px}" +
".shead{padding:2px 36px 0 36px}.stitle,.stline{display:flex;align-items:center;gap:4px}.stitle{gap:3px}" +
".rightmeta{margin-left:auto;display:inline-flex;align-items:center;gap:2px;font-size:9.5px;font-weight:500;color:#aab3bd}" +
".pct{margin-left:auto;float:none}.poolstamp{margin-left:auto}" +
".confmeta{display:flex;align-items:center;gap:6px}.confmeta .progress{flex:1;margin:2px 0}" +
".railslot{height:35px;position:relative}.payrail{height:34px}" +
".bin{position:relative;height:21px;margin:0 35px 2px 35px}.bin svg{position:absolute;inset:0;width:100%;height:100%;display:block}" +
".st-pay .shead{padding-bottom:2px}.st-pay{padding:0}" +
".vault{height:150px;margin:2px 8px 0;position:relative;overflow:hidden}" +
".vault .vinfo{left:42px;right:40px;top:29px;width:auto}.vtop{line-height:15px}.vault .vbal{font-size:14px;margin:0}.vgauge{height:4px;margin:1px 0}" +
".vleft,.vright{position:absolute;bottom:8px;font-size:9px;line-height:1.2;color:#d8cbae;text-align:center;width:64px}" +
".vleft{left:45px}.vright{right:45px}" +
".st-btc{margin:2px 8px 0}.btcRail{height:34px}.btc-main{padding:0 33px 1px 33px;gap:5px}" +
".counterbox{width:65px}.counter{width:65px;height:50px}.btcsub{font-size:8.7px;line-height:1.12}.btcline{font-size:10.5px;line-height:1.15}" +
".ft{flex:none}";
css += "" +
"html,body{width:100%;height:100%;overflow:hidden}.hd{padding-top:calc(4px + env(safe-area-inset-top));padding-bottom:1px}.hd h1{line-height:1.1}" +
".mine{padding-right:39px}.leftcol{display:grid;grid-template-columns:43px minmax(0,1fr);grid-template-rows:auto auto auto;width:187px;column-gap:3px;align-items:center}" +
".info,.pile{display:contents}.nm{grid-column:1/-1;grid-row:1;line-height:14px;font-size:10.5px;overflow:hidden;text-overflow:ellipsis}" +
".pile svg{grid-column:1;grid-row:2/4;width:43px;height:47px}.pile{height:auto}" +
".readings{grid-column:2;grid-row:2;gap:4px}.hr{font-size:14px;line-height:17px}.pw{font-size:10.5px}" +
".leftcol .pl24{grid-column:2;grid-row:3;font-size:10.5px;line-height:15px}" +
".mach{max-height:none}.digtitle{line-height:12px}" +
".shead{padding:2px 33px 0 33px}.stitle{flex-wrap:nowrap;line-height:14px;min-height:14px}.poolstamp{float:none;margin:0 0 0 auto}" +
".stline{line-height:15px;min-height:15px;gap:3px}.stline>*{flex:none}" +
".railslot{height:33px}.payrail{height:33px}.bin{height:19px;margin:0 34px 2px 34px}" +
".binwall{position:absolute;inset:0;background:#202832;border:1px solid #82909e;border-radius:2px 2px 6px 6px}" +
".bingem{position:absolute!important;top:-2px!important;bottom:auto!important;right:auto!important;width:11px!important;height:17px!important;margin-left:-5.5px;z-index:1;overflow:visible}" +
".binfront{position:absolute;left:0;right:0;bottom:0;height:7px;background:linear-gradient(#657383,#3d4855);border:1px solid #82909e;border-radius:1px 1px 5px 5px;z-index:2}" +
".binna{position:absolute;inset:0;text-align:center;font-size:9px;line-height:17px;color:#aab3bd;z-index:3}" +
".binoutlets{position:absolute;left:10%;right:10%;bottom:-2px;display:flex;justify-content:space-around;z-index:3}.binoutlets i{width:15px;height:3px;background:#c9d1d9;border-radius:1px}" +
".vault{height:151px;overflow:visible}.vault .vinfo{top:27px;left:42px;right:42px}" +
".st-btc{margin-top:2px}.btcRail{height:33px}" +
".btc-main{display:block;position:relative;height:53px;padding:0}" +
".counterbox{position:absolute;top:0;width:65px;left:var(--counterx,40px);z-index:1}.counter{width:65px;height:52px}" +
".btc-info{position:absolute;top:1px;bottom:0;left:32px;right:32px}" +
".st-btc.counter-right .btc-info{right:155px}.st-btc.counter-left .btc-info{left:100px;right:90px}" +
".st-btc.counter-right .chartbox{right:100px}" +
".chartbox{position:absolute;right:32px;top:5px;width:53px}.btcchart{width:53px;height:34px}" +
".btcsub{font-size:8.6px;line-height:1.08;white-space:nowrap}.btcline{font-size:10px;line-height:1.15}.btitle{font-size:10.5px;line-height:12px}" +
".ft{padding-top:1px;white-space:nowrap;font-size:8.5px;line-height:11px}";
css += "" +
".btcTrough{height:8px;margin:0 34px;background:linear-gradient(#e0a33c,#9b641b);border:1px solid #f5b451;border-radius:2px 2px 5px 5px}" +
".btc-main{height:47px}.counterbox{left:34px;top:0;width:60px}.counter{width:60px;height:46px}" +
".st-btc .btc-main .btc-info{left:100px;right:89px;top:0;padding-right:0}" +
".st-btc .btc-main .chartbox{right:33px;top:2px}" +
".btc-pair{display:flex;justify-content:space-between;gap:3px}";
css += "" +
".leftcol{width:198px;grid-template-columns:39px minmax(0,1fr)}.pile svg{width:39px}" +
".readings{gap:4px}.readings .hr{font-size:13.5px}.readings .pw{font-size:10.5px}" +
".pipeline{gap:4px}.ft{margin-top:2px;padding-bottom:calc(2px + env(safe-area-inset-bottom))}" +
".btcsub{font-size:9px;line-height:1.15}";
css += "" +
".btcTrough{height:5px;margin:0 34px;background:linear-gradient(#f0b85a,#a36b20);border:0;border-radius:3px 3px 0 0}" +
".btc-main{display:grid;grid-template-columns:52px minmax(0,1fr) 49px;grid-template-rows:1fr;align-items:start;height:96px;margin:0 34px 2px;padding:1px 3px;gap:4px;" +
"background:linear-gradient(#49351e,#302316);border-left:1px solid #8a6330;border-right:1px solid #8a6330;border-bottom:3px solid #9c7035;border-radius:0 0 5px 5px}" +
".st-btc .btc-main .counterbox{position:static;width:52px}" +
".st-btc .btc-main .counter{width:52px;height:43px}" +
".st-btc .btc-main .btc-info{position:static;left:auto;right:auto;top:auto;bottom:auto;padding:0;min-width:0}" +
".st-btc .btc-main .chartbox{position:static;width:49px}" +
".btcchart{width:49px;height:34px}.btcline,.btcsub{color:#e0d5c2}" +
".st-btc .btcsub{font-size:9px;line-height:10px}.st-btc .btcline{font-size:10px;line-height:11px}" +
".st-btc .btitle{line-height:11px;min-height:11px}" +
".vleft{left:39px;width:72px}.vright{right:39px;width:65px}";
css += ".vault .vinfo{left:40px;right:40px}.vault .vmeta{line-height:10px}";
css += "" +
".st-pay{padding-top:19px;margin-top:-2px}" +
".hd{position:relative}.hd{padding-right:10px}" +
".mine-head-actions{display:flex;align-items:flex-start;gap:7px;flex:none}" +
".sound-toggle{box-sizing:border-box;width:36px;height:36px;border-radius:18px;border:1px solid #30363d;background:#21262d;color:#e6edf3;font-size:17px;line-height:1;padding:0;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}" +
".sound-toggle[aria-pressed='true']{border-color:#8c79d8;background:#30294b}";
css += "" +
".vault .vleft{left:auto;right:35px;bottom:31px;width:88px;font-size:8.5px;line-height:10px;text-align:center}" +
".vault .vright{right:35px;bottom:6px;width:88px;font-size:8.5px;line-height:11px;text-align:center}";
css += "" +
".vault .vleft{right:34px;bottom:30px;width:91px;font-size:8px;line-height:9px;white-space:nowrap}" +
".vault .vright{right:34px;bottom:5px;width:91px;font-size:8.5px;line-height:10px;white-space:nowrap}";
css += "\nhtml,body{overflow:hidden}\n.hd{padding-top:calc(2px + env(safe-area-inset-top));padding-bottom:0}.hd h1{font-size:16px}.kp{margin-top:2px}.kp span{padding:1px 5px;font-size:10.5px}\n.sound-toggle{width:32px;height:32px}.x{height:30px;line-height:30px;min-width:30px}\n.pipeline{gap:2px;margin-top:1px}.railslot{height:29px}.payrail{height:29px}.bin{height:17px;margin-bottom:1px}\n.st-pay{padding-top:14px;margin-top:-1px}.shead{padding-top:1px}\n.pile svg{height:40px}.nm{line-height:13px}.hr{line-height:15px}.leftcol .pl24{line-height:13px}\n.vault{height:137px;margin-top:2px}.vault .vinfo{top:25px}\n.st-btc{margin-top:2px}.btcRail{height:27px}\n.btcTrough{height:4px;background:#303640;border:0;border-radius:0;overflow:hidden}.btcTrough i{display:block;height:100%;background:linear-gradient(90deg,#e69b20,#ffd166)}\n.btc-main{height:46px;grid-template-columns:47px minmax(0,1fr);margin:0 32px 1px;padding:1px 4px;gap:6px}\n.st-btc:not(.vacant) .btc-main{grid-template-columns:47px minmax(0,1fr) 43px;height:51px}\n.st-btc .btc-main .counterbox{width:47px}.st-btc .btc-main .counter{width:47px;height:42px}\n.st-btc.vacant{border-color:#39414c;background:#12161d}\n.st-btc.vacant .btc-main{background:linear-gradient(#20262e,#171c23);border-color:#3b444f}\n.btc-split{display:flex;justify-content:space-between;gap:5px}\n.st-btc .btcline{line-height:13px}.st-btc .btcsub{line-height:12px;font-size:9px}\n.st-btc:not(.vacant) .btcline{line-height:12px}.st-btc:not(.vacant) .btcsub{line-height:11px}\n.btcchart{width:43px;height:30px}\n.st-tangem{margin:2px 8px 0;flex:none;border-color:#40576b;background:#111923}\n.tangemRail{height:27px}\n.tangem-main{display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;gap:7px;margin:0 32px 3px;height:53px}\n.tangem-safe svg{display:block;width:76px;height:52px}\n.tangem-info{min-width:0}.tangem-title{color:#a9d4ff;line-height:12px;min-height:12px}\n.tangem-title span{margin-left:auto;color:#aab3bd;font-size:8.5px;font-weight:500}\n.tangem-balance{display:flex;align-items:baseline;justify-content:space-between;gap:5px;white-space:nowrap;line-height:14px}\n.tangem-balance b{font-size:12px;color:#ffda8a}.tangem-balance span{font-size:10px;color:#e6edf3}\n.st-tangem .btcsub{font-size:9px;line-height:11px;color:#c2cbd4}\n.ft{margin-top:1px;padding-top:1px}\n";
css += ".st-btc:not(.vacant) .btc-main{height:46px}";
css += "\n.vault{height:137px}\n.tangem-main{position:relative;height:53px;border:3px solid #617080;border-radius:6px;background:linear-gradient(180deg,#101923,#1b2836);box-shadow:inset 0 0 0 1px #a6b2be55;padding:0 5px 0 0;gap:6px;grid-template-columns:70px minmax(0,1fr)}\n.tangem-safe svg{width:70px;height:46px}\n.st-btc:not(.vacant) .btc-main{grid-template-columns:47px minmax(0,1fr) 49px}\n.st-btc .btc-main .chartbox{width:49px;white-space:nowrap}\n";
css += ".mine-hint{display:none}.ft{white-space:normal}";
css += ".bin{z-index:5}.bingem{z-index:6}";
css += ".shead{position:relative;z-index:5}";
css += "" +
".station,.vault,.mine,.pipeline,#binUn,#binConf,.bin,#confirmedPlatform{z-index:0!important}" +
"#railLayer{position:absolute;left:0;top:0;pointer-events:none;z-index:10!important;overflow:hidden}" +
".bin{z-index:11!important}" +
".mach{z-index:12!important}" +
"#trainLayer{z-index:20!important;pointer-events:none;isolation:isolate}" +
".hd{position:relative;z-index:30}" +
".shead{position:relative;z-index:auto!important}" +
".stitle,.stline,.stsub,.sttiny,.tangem-balance,.btcline,.btcsub,.vtop,.vmeta,.vleft,.vright,.leftcol .nm,.leftcol .readings,.leftcol .pl24{text-shadow:0 1px 2px #080b10,0 0 3px #080b10}" +
".stitle,.stline,.tangem-title,.tangem-balance,.btcline,.btcsub,.vtop,.vmeta,.vleft,.vright{background:rgba(13,17,23,.78);border-radius:3px}" +
".st-pay{padding-top:20px}" +
".st-btc .btc-main,.tangem-main{margin-top:3px}" +
".leftcol{width:124px;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto;column-gap:0;align-content:center}" +
".nm,.leftcol .readings,.leftcol .pl24{grid-column:1!important;max-width:124px}" +
".nm{grid-row:1;font-size:10px;line-height:12px}.leftcol .readings{grid-row:2}.leftcol .pl24{grid-row:3;font-size:10px;line-height:12px}" +
".site{min-height:0;overflow:visible}.mach{align-self:stretch;height:auto}" +
".mach svg.ex{position:absolute;left:0;top:0;width:100%;height:100%}" +
".ft{flex:none;height:calc(24px + env(safe-area-inset-bottom));box-sizing:border-box;white-space:normal;overflow:hidden;line-height:11px;padding:2px 8px calc(0px + env(safe-area-inset-bottom));display:block}" +
".ft .capline,.ft .hintline{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:11px;line-height:11px}" +
".ft .capline{color:#c9d1d9;font-size:9.5px;font-weight:600}.ft .hintline{color:#8b949e;font-size:8.5px}" +
"#demoBadge{position:fixed;z-index:100;top:calc(4px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:none;pointer-events:none;background:#ffb020;color:#15100a;border:2px solid #fff1c2;border-radius:8px;padding:2px 10px;font-size:13px;line-height:16px;font-weight:900;letter-spacing:.8px;box-shadow:0 2px 10px #000c;white-space:nowrap}" +
"#demoBadge small{font-size:10px;letter-spacing:0;font-weight:800;margin-left:5px}" +
"body.demoRunning #demoBadge{display:block}" +
"@media(max-height:760px){.hd h1{font-size:15px}.kp span{font-size:10px}.railslot,.payrail{height:26px}.bin{height:14px}.vault{height:112px}.btcRail,.tangemRail{height:24px}.tangem-main{height:45px}.btc-main,.st-btc .btc-main{height:40px}.st-pay{padding-top:17px}.pipeline{gap:2px}}";
css += ".digtitle{display:flex;align-items:center;justify-content:space-between;gap:4px;height:14px;line-height:14px;white-space:nowrap}.digsolar{display:flex;align-items:center;gap:3px;font-size:9px;font-weight:500;color:#b9c4d1}.digsolar svg{width:12px;height:12px;flex:none}.mach svg.ex .stockpile{overflow:visible}";
css += "\nhtml,body{overflow:hidden!important}\nbody{height:100%;}\n.hd{flex:none;align-items:center;padding:calc(2px + env(safe-area-inset-top)) 8px 2px;gap:4px}\n.hd>div:first-child{flex:1;min-width:0}\n.hd h1{font-size:15px;line-height:17px;gap:4px}\n.hd h1 svg{width:15px;height:15px}\n.hd h1 .t{font-size:10px}\n.kp{margin-top:1px;gap:4px;flex-wrap:nowrap}\n.kp span{font-size:10px;line-height:14px;padding:0 5px}\n.kp .hs{width:19px;height:13px}\n.sound-toggle{width:28px;height:28px;font-size:14px}\n.x{height:26px;line-height:26px;min-width:26px}\n.mine-head-actions{align-items:center;gap:5px}\n\n.mine{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:14px minmax(0,1fr) minmax(0,1fr);column-gap:28px;row-gap:4px;padding:0 3px;flex:0 0 62vh;height:62vh;min-height:0}\n.digtitle{grid-column:1/-1;height:14px;line-height:14px;font-size:11px;padding:0 2px}\n.digsolar{font-size:9.5px}\n.site{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;min-height:0;position:relative;border:1px solid #39424e;border-top:2px solid var(--rig);border-radius:8px;background:linear-gradient(180deg,#172231,#211d1b);overflow:hidden}\n.site.parked{opacity:.88}\n.leftcol{display:grid;width:100%;flex:none;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto;padding:2px 5px 1px;align-content:start;background:#131b25}\n.nm,.leftcol .readings,.leftcol .pl24{grid-column:1!important;max-width:100%;width:100%;white-space:nowrap;overflow:hidden}\n.nm{grid-row:1;font-size:10.5px;line-height:13px}\n.leftcol .readings{grid-row:2;display:flex;align-items:baseline;justify-content:space-between;gap:3px}\n.readings .hr{font-size:13px;line-height:15px}\n.readings .pw{font-size:10px}\n.pw .pl{color:#b4bec9}\n.leftcol .pl24{grid-row:3;font-size:10px;line-height:12px;color:#d0d7de}\n.pile.empty .pl24,.leftcol .pl24{color:#c3ccd5}\n.badge{font-size:9px;padding:0 3px;line-height:12px;vertical-align:0}\n.b-mining{background:#173d2b;color:#72df9a}\n\n.energy{position:relative;flex:none;height:39px;padding:1px 4px 0;background:#101722;border-top:1px solid #2b333e;border-bottom:1px solid #39424e;z-index:2}\n.energyWires{position:absolute;left:0;top:0;width:100%;height:39px;pointer-events:none;z-index:0}\n.enRow{position:relative;display:flex;align-items:center;gap:4px;height:13px;white-space:nowrap;font-size:9.5px;line-height:13px}\n.enSolar{justify-content:space-between;color:#c9d1d9}\n.enSolar b{color:#f2cc60;margin-right:auto}\n.enIcon{width:27px;flex:none;display:flex;align-items:center;justify-content:center;position:relative;z-index:1}\n.enSolar .enIcon svg{width:27px;height:13px}\n.enBatt{position:relative;display:flex;align-items:center;gap:4px;height:24px;z-index:1}\n.enBatt .enIcon svg{width:15px;height:25px}\n.enValues{flex:1;min-width:0}\n.enLine{font-size:9.5px;line-height:13px;white-space:nowrap;color:#e0e6ed}\n.enRate{color:#b8c8dc;font-size:9px;line-height:12px}\n.enBeam{flex:none;text-align:right;font-size:8.5px;line-height:11px;color:#b8c0ca;border-left:1px solid #3b4654;padding-left:4px}\n.enBeam span,.enBeam b{display:block;white-space:nowrap}\n.enBeam b{font-size:10px;color:var(--rig)}\n.energyOut{display:none}\n.energyBridge{position:absolute;pointer-events:none;z-index:1;overflow:visible}\n.energyFlow{animation:energyDash 1s linear infinite}\n@keyframes energyDash{to{stroke-dashoffset:-10}}\n\n.mach{flex:1;min-height:0;width:100%;height:auto;max-height:none;position:relative;align-self:stretch;z-index:1!important}\n.mach svg.ex{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}\n\n.pipeline{display:flex;flex-direction:column;gap:2px;padding:0 4px;margin-top:9px;flex:none}\n.station,.vault{margin-left:4px;margin-right:4px;border-radius:6px}\n.pipeline .station{height:5.57vh;flex:none;padding:0;margin:0;overflow:hidden}\n.shead,.pipeline .shead{position:absolute;left:86px;right:24px;top:19px;padding:0;margin:0;display:flex;flex-direction:column;justify-content:center}\n.stitle,.stline{display:flex;align-items:center;line-height:13px;min-height:13px;font-size:10.5px;white-space:nowrap;gap:4px;background:none;padding:0}\n.stitle{font-size:10.5px;font-weight:700}\n.stline b{font-size:11.5px}\n.stline>*{flex:none}\n.rightmeta{font-size:9px;margin-left:auto}\n.poolstamp{font-size:9px}\n.subname,.confmeta .sttiny{display:none}\n.shead .clock{display:none}\n.artbox{position:absolute;left:20px;top:1px;bottom:1px;width:63px;display:flex;align-items:center;justify-content:center;pointer-events:none}\n.stationArt{width:63px;height:100%;display:block;overflow:visible}\n.railslot,.payrail{position:absolute;left:0;right:0;top:0;height:18px;margin:0}\n\n.pipeline .st-un,.pipeline .st-conf{height:5.57vh}\n.pipeline .st-un .shead,.pipeline .st-conf .shead{right:116px}\n.bin{position:absolute;right:22px;bottom:4px;top:auto;width:90px;height:24px;margin:0;z-index:11!important}\n.binwall{background:linear-gradient(#303b48,#1c2430)}\n.bingem{width:10px!important;height:15px!important;top:1px!important}\n.binfront{height:12px}\n.binna{line-height:23px}\n#stConfirmed .confmeta{position:absolute;left:auto;right:0;top:0;width:0;height:0;overflow:hidden}\n#stConfirmed .progress{height:3px;margin:0}\n#stConfirmed .confmeta{display:none}\n.nearPay .confMeter{animation:meterGlow 1.2s ease-in-out infinite}\n\n.pipeline .st-pay{padding-top:0;margin-top:0}\n.paybadge{font-size:9px;margin-left:2px}\n\n.vault{display:block;position:relative;flex:none;height:7.7vh;margin:2px 4px 0;padding:0;border:1px solid #796333;border-radius:6px;background:linear-gradient(180deg,#211c15,#14171e);overflow:hidden}\n.vault .chest{position:absolute;left:50%;top:12px;bottom:0;width:132px;margin-left:-66px;height:auto}\n.vault .chest svg{width:132px;height:100%;display:block}\n.vault .vinfo{position:absolute;left:22px;right:auto;top:18px;width:100px;display:flex;flex-direction:column;justify-content:center;gap:1px}\n.vtop{display:flex;flex-direction:column;align-items:flex-start;gap:0;line-height:13px}\n.vault .vt{font-size:10px;line-height:13px}\n.vault .vbal{font-size:14px;line-height:16px}\n.vault .vfill{position:absolute;right:auto;left:0;top:30px;font-size:10px}\n.vault .vgauge{position:absolute;left:calc(50% + 72px);top:34px;width:91px;height:7px;margin:0}\n.vault .vinfo:after{content:none}\n.vault .vmeta{position:absolute;left:calc(100% + 144px);top:20px;width:91px;display:flex;flex-direction:column;gap:12px;font-size:9px;line-height:11px;white-space:normal}\n.vtop,.vmeta,.vleft,.vright{background:none}\n.vault .vleft,.vault .vright{display:none}\n\n.st-btc,.st-tangem{flex:none;margin:2px 4px 0;height:5.57vh;padding:0;overflow:hidden;position:relative}\n.btcRail,.tangemRail{position:absolute;top:0;left:0;right:0;height:18px}\n.btcTrough{position:absolute;left:86px;right:23px;top:16px;height:2px;margin:0;background:#303640}\n.btc-main,.st-btc .btc-main,.st-btc:not(.vacant) .btc-main,.st-btc .btc-main{position:absolute;inset:0;display:block;height:auto;margin:0;padding:0;background:none;border:0}\n.st-btc .btc-main .counterbox{position:absolute;left:24px;top:1px;width:60px}\n.st-btc .btc-main .counter{display:block;width:60px;height:calc(5.57vh - 3px)}\n.st-btc .btc-main .btc-info{position:absolute;left:88px;right:23px;top:18px;padding:0}\n.st-btc:not(.vacant) .btc-main .btc-info{right:75px}\n.st-btc .btc-main .chartbox{position:absolute;right:23px;top:17px;width:48px}\n.btcchart{width:48px;height:22px}\n.chartbox>div{display:none}\n.vacantTag{font-size:9px;color:#ff8a80;font-weight:500;margin-left:4px}\n.tangem-main{position:absolute;inset:0;display:block;height:auto;margin:0;padding:0;border:0;background:none;box-shadow:none}\n.tangem-safe{position:absolute;left:21px;top:1px;width:64px}\n.tangem-safe svg{width:64px;height:calc(5.57vh - 3px)}\n.tangem-info{position:absolute;left:90px;right:23px;top:18px}\n.tangem-title{line-height:13px}\n.tangem-title span{font-size:9px}\n.tangem-balance{line-height:13px}\n.tangem-balance b{font-size:11.5px}\n.tangem-balance span{font-size:10px}\n.btcline,.st-btc .btcline,.st-btc:not(.vacant) .btcline{font-size:10.5px;line-height:13px;background:none}\n.btcsub,.st-btc .btcsub,.st-btc:not(.vacant) .btcsub,.st-tangem .btcsub{font-size:9.5px;line-height:12px;background:none}\n.st-btc .btcsub:last-child,.st-tangem .btcsub{display:none}\n.tangem-balance,.btcline,.btcsub,.stitle,.stline{background:none}\n\n.clockMinute,.clockSecond,.pressGear,.safeDial{transform-box:view-box;transform-origin:32px 26px;animation:idleSpin 12s linear infinite}\n.clockSecond{animation:idleTick 12s steps(12,end) infinite}\n.clockMinute{animation-duration:60s}\n.pressGear{transform-origin:64px 25px;animation-duration:5s}\n.safeDial{transform-origin:20px 17px;animation:dialTurn 4s ease-in-out infinite}\n.idleGem{animation:idleBob 2.4s ease-in-out infinite}\n.idleLamp{animation:idleLamp 1.6s ease-in-out infinite}\n.beltRollers{animation:none}\n.beltRollers path{animation:beltMove 1s linear infinite}\n.pressIdle{animation:pressIdle 3s ease-in-out infinite}\n.pressActive{animation:pressActive 1s ease-in-out infinite}\n#vaultDoor{animation:none}\n.vaultIdle{animation:dialTurn 5s ease-in-out infinite;transform-origin:187px 116px}\n.vgauge i{background-image:linear-gradient(90deg,transparent,#ffffff88,transparent);background-size:40px 100%;background-repeat:no-repeat;animation:gaugeSweep 2.8s linear infinite}\n@keyframes idleSpin{to{transform:rotate(360deg)}}\n@keyframes idleTick{to{transform:rotate(360deg)}}\n@keyframes dialTurn{0%,100%{transform:rotate(-12deg)}50%{transform:rotate(15deg)}}\n@keyframes idleBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.5px)}}\n@keyframes idleLamp{0%,100%{opacity:1}50%{opacity:.4}}\n@keyframes beltMove{to{stroke-dashoffset:-8}}\n@keyframes pressIdle{0%,100%{transform:translateY(0)}50%{transform:translateY(3px)}}\n@keyframes pressActive{0%,100%{transform:translateY(0)}50%{transform:translateY(8px)}}\n@keyframes gaugeSweep{from{background-position:-40px 0}to{background-position:140px 0}}\n@keyframes meterGlow{0%,100%{filter:none}50%{filter:drop-shadow(0 0 4px #ffd166)}}\n@media(prefers-reduced-motion:reduce){.clockMinute,.clockSecond,.pressGear,.safeDial,.idleGem,.idleLamp,.beltRollers path,.pressIdle,.pressActive,.vaultIdle,.vgauge i,.nearPay .confMeter,.energyFlow{animation:none!important}}\n\n.ft{height:calc(13px + env(safe-area-inset-bottom));margin:1px 0 0;padding:1px 8px 0;line-height:11px;overflow:hidden}\n.ft .capline{font-size:9px}\n.ft .hintline{display:none}\n";
css += "\n.pipeline{margin-top:8px}\n.shead,.pipeline .shead,.pipeline .st-un .shead,.pipeline .st-conf .shead{left:89px;right:23px;top:18px}\n.pipeline .st-un .shead,.pipeline .st-conf .shead{right:105px}\n.bin{right:22px;width:79px;height:25px;bottom:3px}\n.stitle,.stline{line-height:13px}\n.pipeline .st-un .stline,.pipeline .st-conf .stline{gap:2px}\n.pipeline .st-un .stline,.pipeline .st-conf .stline{flex-wrap:wrap;align-content:flex-start;height:27px;line-height:13px}\n.pipeline .st-un .shead,.pipeline .st-conf .shead{top:6px;bottom:2px;justify-content:center}\n.pipeline .shead{top:17px}\n.pipeline .st-un .shead,.pipeline .st-conf .shead,.pipeline .st-pay .shead{top:17px}\n\n.vault .chest{left:21px;top:1px;bottom:1px;width:108px;margin-left:0}\n.vault .vinfo{left:137px;right:23px;top:15px;width:auto;gap:3px}\n.vtop{display:flex;flex-direction:row;align-items:baseline;justify-content:space-between;gap:5px}\n.vault .vt{font-size:11px;line-height:15px}\n.vault .vbal{font-size:15px;line-height:17px;flex:none}\n.vault .vgauge{position:static;width:100%;height:7px;margin:1px 0}\n.vault .vmeta{position:static;display:flex;flex-direction:row;justify-content:space-between;gap:3px;width:100%;font-size:10px;line-height:12px;white-space:nowrap}\n.vault .vfill{position:static;font-size:11px}\n\n.energyWires{left:0;top:0;width:100%;height:43px}\n";
css += "\n.pipeline .st-un .shead,.pipeline .st-conf .shead{right:119px}\n.bin{width:96px;right:21px}\n.pipeline .st-un .stline,.pipeline .st-conf .stline{flex-wrap:nowrap;height:auto}\n.rightmeta{font-size:9.5px}\n";
css += "\nhtml,body{height:100%;min-height:0!important}\nbody{padding-bottom:env(safe-area-inset-bottom)}\n.hd{padding-top:calc(2px + env(safe-area-inset-top));padding-bottom:1px}\n.mine{flex:0 0 58.5vh;height:58.5vh}\n.pipeline{margin-top:5px;gap:2px}\n.pipeline .station,.st-btc,.st-tangem{height:4.95vh}.st-btc,.st-btc.vacant{height:8.6vh}.st-btc .counterbox,.st-btc .chartbox{visibility:hidden}.mine{flex-basis:58.5vh;height:58.5vh}.vault{height:6.7vh}\n.energy{padding-left:7px;padding-bottom:1px;height:39px}\n.ft{height:13px;margin:0;padding:1px 8px 0;flex:none}\n.site,.station,.vault{touch-action:manipulation;-webkit-tap-highlight-color:rgba(242,204,96,0.22);position:relative;z-index:5}\nbody.refineryOpen .mine{flex-basis:28vh!important;height:28vh!important}\nbody.refineryOpen .pipeline .station,body.refineryOpen .st-tangem{height:4.0vh!important}\nbody.refineryOpen .vault{height:5.0vh!important}\nbody.refineryOpen .st-btc,body.refineryOpen .st-btc.vacant{height:36.5vh!important}\nbody.refineryOpen .btcRail{height:22px!important}\nbody.refineryOpen .st-btc .btc-main{visibility:hidden}\n.sound-badge{font-size:9px;font-weight:700;line-height:1;padding:2px 5px;border-radius:6px;background:#1d2633;color:#9aa6b2;border:1px solid #354150;white-space:nowrap;pointer-events:none}\n.sound-badge.on{background:#173d2b;color:#72df9a;border-color:#2ea043}\n.sound-badge.retry{background:#4a3410;color:#ffd166;border-color:#d29922}";
css += ".idleGem,.vaultgems,.spark,.glint,.pg,.hw,.safeDial,.vaultIdle,.pressIdle,.pressGear,.idleLamp,.vgauge i{animation:none!important}.idleGem{transform:none!important}.clockMinute,.clockSecond,.beltRollers path{animation:none!important}";
css += "\nhtml,body{height:100%;height:100dvh}body{box-sizing:border-box;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);display:flex;flex-direction:column} .hd{padding-top:2px;flex:none} .mine{flex:1 1 auto;height:auto!important;min-height:0} .pipeline,.vault,.st-btc,.st-tangem,.ft{flex:none}";
css += "\n.vault .vinfo{top:20px;gap:2px}\n.vault .vt{line-height:14px}\n.vault .vbal{line-height:15px}\n.vault .chest{top:2px}\n";
css += "\n\n#stVault .chest{left:21px;top:16px;bottom:2px;width:111px;overflow:hidden}\n#stVault .chest svg{width:100%;height:100%;overflow:hidden}\n#stVault .vinfo{left:140px;right:8px;top:18px;bottom:2px;display:flex;flex-direction:column;justify-content:center;gap:1px;overflow:hidden}\n#stVault .vt{line-height:13px;font-size:11px}\n#stVault .vbal{line-height:14px;font-size:14px}\n#stVault .vmeta{line-height:11px;font-size:10px}\n#stVault .vgauge{height:4px;flex:none;margin:1px 0}\n#stPayout .shead{right:35px}\n#stPayout .shead{top:16px}\n#stTangem .tangem-safe{left:22px;top:17px;width:54px;height:calc(100% - 18px);overflow:hidden}\n#stTangem .tangem-safe svg{display:block;width:100%;height:100%;overflow:hidden}\n#stTangem .tangem-info{left:82px;right:36px;top:16px;bottom:1px;display:flex;flex-direction:column;justify-content:center;overflow:hidden}\n#stTangem .tangem-title,#stTangem .tangem-balance{line-height:12px;white-space:nowrap}\n#tangemRoad{display:none;position:absolute;left:21px;right:20px;top:19px;bottom:30px;pointer-events:none;box-sizing:border-box;background:#282f37;border-top:1px solid #a0aab4;border-bottom:2px solid #a0aab4;border-radius:3px}\nbody.truckOpen .st-tangem,body.truckOpen #stTangem{height:11.6vh!important}\n@media(max-height:740px){body.truckOpen #stTangem{height:14.5vh!important}}\nbody.truckOpen #tangemRoad{display:block}\nbody.truckOpen #stTangem .tangem-safe{visibility:hidden}\nbody.truckOpen #stTangem .tangem-info{left:23px;right:36px;top:auto;bottom:2px;height:26px}\nbody.refineryOpen #stVault{height:5.6vh!important}\nbody.refineryOpen #stVault .chest{top:14px}\nbody.refineryOpen #stVault .vinfo{top:14px;gap:0}\nbody.refineryOpen #stVault .vt{line-height:11px}\nbody.refineryOpen #stVault .vbal{line-height:12px;font-size:12px}\nbody.refineryOpen #stVault .vmeta{line-height:10px}\nbody.refineryOpen #stVault .vgauge{display:none}\nbody.refineryOpen .pipeline .shead{top:14px;bottom:1px}\nbody.refineryOpen .pipeline .stitle,body.refineryOpen .pipeline .stline{font-size:10px;line-height:10px;min-height:0}\nbody.refineryOpen #stTangem .tangem-info{top:13px}\nbody.refineryOpen #stTangem .tangem-safe{top:13px;height:calc(100% - 14px)}\nbody.refineryOpen #stTangem .tangem-title,body.refineryOpen #stTangem .tangem-balance{line-height:10px}\n#stBtc .btc-main .btc-info{left:23px;right:23px;top:18px;bottom:auto;padding:0;display:grid;grid-template-columns:auto 1fr;align-items:center;column-gap:8px}\n#stBtc .btc-main .btc-info .btcline,#stBtc .btc-main .btc-info .btc-split{white-space:nowrap;margin:0;line-height:12px}\n#stBtc .btc-main .btc-info .btc-split{display:flex;justify-content:space-between;gap:6px}\n#stBtc .btc-main .btc-info>.btcsub:last-child{display:none!important}\n#stBtc .btc-main .btc-info>:first-child{grid-column:1;text-align:left}\n#stBtc .btc-main .btc-info>:nth-child(2){grid-column:2;justify-content:flex-end}\n@media(max-width:365px){\n #stBtc .btc-main .btc-info{display:block}\n #stBtc .btc-main .btc-info .btcline,#stBtc .btc-main .btc-info .btc-split{font-size:9px;line-height:11px}\n}\n" ;
css += "\n\nbody.refineryOpen .pipeline .station,body.refineryOpen #stTangem{height:4.55vh!important}\nbody.refineryOpen #stBtc{height:34.8vh!important}\nbody.refineryOpen .railslot,body.refineryOpen .payrail,body.refineryOpen .btcRail,body.refineryOpen .tangemRail{height:11px!important}\nbody.refineryOpen .pipeline .shead{top:12px!important;bottom:1px!important;justify-content:center!important}\nbody.refineryOpen .pipeline .stitle,body.refineryOpen .pipeline .stline{font-size:10px;line-height:12px;min-height:12px;max-height:12px}\nbody.refineryOpen .pipeline .stline b{font-size:10.5px;line-height:12px}\nbody.refineryOpen #stTangem .tangem-info{top:12px}\nbody.refineryOpen #stTangem .tangem-title,body.refineryOpen #stTangem .tangem-balance{line-height:12px}\nbody.refineryOpen .bin{bottom:1px;height:22px}\nbody.refineryOpen #stVault .chest{top:14px}\n\n#minePipeline .bin{right:41px;width:87px}\n#minePipeline .st-un .shead,#minePipeline .st-conf .shead{left:82px;right:131px}\n#minePipeline .artbox{left:18px;width:60px}\n\n#demoBadge{position:static;left:auto;top:auto;transform:none;flex:none;order:2;padding:0 5px;font-size:11px;line-height:15px;letter-spacing:.3px;border-width:1px;border-radius:5px}\n.hd .t,.hd h1{white-space:nowrap}\n\n#stTangem .tangem-demo{display:none;color:#16120a;background:#ffd166;border-radius:3px;padding:0 4px;font-size:9px;line-height:11px;font-weight:900}\nbody.truckOpen.truckDemo #stTangem .tangem-demo{display:inline-block}\n\nbody.truckOpen #stTangem{height:11.6vh!important}\n@media(max-height:740px){body.truckOpen #stTangem{height:14.5vh!important}\nbody.refineryOpen .pipeline .station,body.refineryOpen #stTangem{height:5.5vh!important}}\n";
css += "\n\n#minePipeline .bin{right:21px;width:96px}\n#minePipeline .st-un .shead,#minePipeline .st-conf .shead{left:89px;right:119px}\n#minePipeline .artbox{left:20px;width:63px}\n\n#minePipeline .railslot,#minePipeline .payrail,#stBtc .btcRail,#stTangem .tangemRail{height:12px!important}\n#minePipeline .shead{top:13px!important;bottom:5px!important;justify-content:center!important}\n#minePipeline .stitle,#minePipeline .stline{line-height:12px!important;min-height:12px!important;max-height:12px!important}\n#minePipeline .stline b{line-height:12px}\n#minePipeline .station{margin:0}\n#stVault{margin-top:4px!important}\n#stBtc,#stTangem{margin-top:4px!important}\n#minePipeline .st-pay + .station,#minePipeline .st-un,#minePipeline .st-conf,#minePipeline .st-pay{margin-bottom:1px}\n\n#stTangem .tangem-info{top:13px;bottom:4px}\n#stTangem .tangem-safe{top:13px;height:calc(100% - 14px)}\nbody.truckOpen #stTangem .tangem-info{top:auto;bottom:2px;height:26px}\n#stVault .vinfo{right:39px}\n\nbody.demoRunning .hd h1 .t{display:none}\n#demoBadge small{display:none}\n";
css += "\n\n#stBtc #btcTrough{left:22px;right:none;width:58px;top:15px;display:none!important}\n#minePipeline .st-un .shead,#minePipeline .st-conf .shead{right:123px}\n#minePipeline .bin{width:93px}\n#stVault .vinfo{right:42px}\n";
css += "\n\n@media(min-height:500px) and (max-height:800px){\n #minePipeline .station,#stTangem{height:6.1vh}\n #stVault{height:8.2vh}\n #stBtc{height:10.5vh}\n body.refineryOpen #minePipeline .station,body.refineryOpen #stTangem{height:5.7vh!important}\n body.refineryOpen #stVault{height:7vh!important}\n body.refineryOpen #stBtc{height:32vh!important}\n body.truckOpen #stTangem{height:14.5vh!important}\n}\n@media(max-width:380px){\n .energy{padding-left:4px;padding-right:3px}\n .energy .enBatt{gap:2px}\n .energy .enBatt .enIcon{width:19px}\n .energy .enLine{font-size:8.8px;letter-spacing:-.1px}\n .energy .enRate{font-size:8.4px;letter-spacing:-.15px}\n .energy .enBeam{padding-left:3px}\n .energy .enBeam b{font-size:9px}\n .energy .enValues{overflow:hidden}\n}\n";
css += "\n\n@media(max-width:380px){\n #stVault .vtop{gap:6px}\n #stVault .vt{font-size:10px}\n #stVault .vbal{font-size:12.5px;margin-right:18px}\n #minePipeline .st-un .shead,#minePipeline .st-conf .shead{right:121px}\n #minePipeline .bin{width:90px;right:22px}\n}\n";
css += "\n\nbody.truckOpen:not(.truckRoadReady) #tangemRoad{display:none!important}\nbody.truckOpen:not(.truckRoadReady) #stTangem .tangem-safe{visibility:visible}\nbody.truckOpen:not(.truckRoadReady) #stTangem .tangem-info{left:82px;right:36px;top:13px;bottom:auto;height:26px}\n";
css += "\n\n#stVault{margin-top:7px!important}\n#minePipeline{gap:4px!important}\n#stBtc,#stTangem{margin-top:5px!important}\n";
css += "\n\n#minePipeline .station{height:5.3vh!important}\n#stVault{height:14.5vh!important}\n#stBtc,#stBtc.vacant{height:10.6vh!important}\n#stTangem{height:6.2vh!important}\n#stVault .chest{left:20px;top:17px;bottom:3px;width:40%!important;overflow:hidden}\n#stVault .chest svg{width:100%;height:100%}\n#stVault .vinfo{left:46%!important;right:10px;top:20px;bottom:4px}\n#stVault .vbal{font-size:12.5px;margin-right:18px}\nbody.refineryOpen #minePipeline .station,body.refineryOpen #stTangem{height:4.9vh!important}\nbody.refineryOpen #stVault{height:8.6vh!important}\nbody.refineryOpen #stBtc,body.refineryOpen #stBtc.vacant{height:33vh!important}\nbody.truckOpen #stTangem{height:13vh!important}\n.tapPress{filter:brightness(1.3);transform:scale(0.975);transition:filter .12s ease-out,transform .12s ease-out}.site,.station,.vault{transition:filter .18s ease-out,transform .18s ease-out}\n@media(max-height:740px){\n #minePipeline .station{height:5.6vh!important}\n #stVault{height:15vh!important}\n #stBtc,#stBtc.vacant{height:11vh!important}\n #stTangem{height:6.6vh!important}\n}\n";
css += "\nbody:not(.refineryOpen):not(.truckOpen) #mineArea.mine{min-height:56vh!important}\n#mineArea .site{display:flex!important;flex-direction:column!important;overflow:hidden!important;isolation:isolate}\n#mineArea .site>.leftcol{position:relative!important;flex:0 0 auto!important;width:100%!important;min-height:0;background:#17202d;z-index:14;overflow:hidden}\n#mineArea .site>.energy{position:relative!important;flex:0 0 auto!important;z-index:14}\n#mineArea .site>.mach{position:relative!important;flex:1 1 0!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:hidden!important;align-self:stretch!important;z-index:3}\n\n.bin>.exactBinSvg,.payoutPile>.exactBinSvg{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;margin:0!important;z-index:3!important;overflow:visible;pointer-events:none}\n#stationAccumulated{display:none!important}\n\n#binConf.confirmedChest .binwall{inset:1px 0 0 0;background:linear-gradient(180deg,#21180c,#4b3214);border:1.5px solid #f2cc60;border-radius:7px 7px 3px 3px}\n#binConf.confirmedChest .binfront{height:4px;background:linear-gradient(180deg,#e8bb48,#8d5d18);border:1px solid #f6d77e;z-index:5}\n#binConf.confirmedChest:before{content:'';position:absolute;left:3px;right:3px;top:-3px;height:4px;border:1.5px solid #f2cc60;border-bottom:0;border-radius:6px 6px 0 0;background:#8d6222}\n\n#stPayout .payoutPile{position:absolute;right:21px;bottom:3px;width:45px;height:28px;z-index:11}\n#stPayout .payoutPile .binwall{background:#30271a;border-color:#c9a34e}\n\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .station{height:4.35vh!important;margin-bottom:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault{height:9.6vh!important;margin-top:5px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc{height:6.3vh!important;margin-top:4px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem{height:4.6vh!important;margin-top:4px!important}\n#minePipeline{margin-top:4px!important;gap:2px!important}\n#minePipeline .railslot{height:10px!important}\n#minePipeline .shead{top:10px!important;bottom:1px!important}\n#minePipeline .artbox{top:1px!important;bottom:1px!important}\n#minePipeline .bin{height:26px;bottom:2px}\n#stVault .vinfo{top:17px;bottom:2px;gap:1px}\n#stVault .chest{top:15px}\n#stTangem .tangem-info{top:11px;bottom:1px}\n#stTangem .tangem-safe{top:10px;height:calc(100% - 11px)}\n.hd .kp{margin-top:0}\n.hd h1{line-height:16px!important}\n";
css += "\nbody{--unused:0}\nbody:not(.refineryOpen):not(.truckOpen) #mineArea.mine{flex:0 0 55.5vh!important;height:55.5vh!important;min-height:55.5vh!important;max-height:55.5vh!important;box-sizing:border-box;padding:0 2px 12px!important;grid-template-rows:13px minmax(0,1fr) minmax(0,1fr)!important;column-gap:26px!important;row-gap:3px!important}\n.hd{height:31px!important;box-sizing:border-box;padding-top:0!important;padding-bottom:0!important}\n.hd h1{font-size:14px!important;line-height:14px!important}\n.kp{height:14px!important;margin:0!important}\n.kp span{line-height:13px!important;font-size:9.5px!important;padding:0 3px!important}\n#mineArea .site.parked{opacity:1!important}\n#mineArea .site>.leftcol{display:grid!important;height:36px!important;padding:1px 4px!important;box-sizing:border-box;grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important;grid-template-rows:12px 11px 11px!important;column-gap:3px!important;row-gap:0!important}\n#mineArea .leftcol .readings{display:contents!important}\n#mineArea .leftcol .nm{grid-column:1/-1!important;grid-row:1!important;display:flex!important;align-items:center!important;justify-content:space-between!important;gap:2px;font-size:10.5px!important;line-height:12px!important;font-weight:800;max-width:100%!important}\n#mineArea .leftcol .hr{grid-column:1!important;grid-row:2!important;font-size:11px!important;line-height:11px!important;text-align:left;white-space:nowrap}\n#mineArea .leftcol .pw{grid-column:2!important;grid-row:2!important;font-size:9px!important;line-height:11px!important;text-align:right;white-space:nowrap;overflow:hidden}\n#mineArea .leftcol .pl24{grid-column:1/-1!important;grid-row:3!important;font-size:9.5px!important;line-height:11px!important;color:#e6edf3!important;font-weight:600}\n#mineArea .leftcol .badge{flex:none;margin-left:auto;font-size:8.5px!important;line-height:11px!important;padding:0 2px!important;white-space:nowrap}\n#mineArea .site>.energy{height:23px!important;padding:0 4px!important;box-sizing:border-box}\n#mineArea .energy .enRow{height:11px!important;font-size:8.8px!important;line-height:11px!important;gap:2px}\n#mineArea .energy .enIcon{width:12px!important;height:10px!important}\n#mineArea .energy .enSolar .enIcon svg{width:12px!important;height:9px!important}\n#mineArea .energy .enBatt{height:11px!important;gap:2px!important}\n#mineArea .energy .enBatt .enIcon svg{width:12px!important;height:10px!important}\n#mineArea .energy .enValues{display:flex!important;justify-content:space-between!important;align-items:center!important;gap:2px}\n#mineArea .energy .enLine{height:11px!important;line-height:11px!important;font-size:8.5px!important}\n#mineArea .energy .enBeam,#mineArea .energy .energyWires{display:none!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline{margin-top:2px!important;gap:1px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .station{height:34px!important;margin:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault{height:64px!important;margin-top:3px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc{height:39px!important;margin-top:2px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem{height:32px!important;margin-top:2px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .railslot,body:not(.refineryOpen):not(.truckOpen) #minePipeline .payrail,body:not(.refineryOpen):not(.truckOpen) #stBtc .btcRail,body:not(.refineryOpen):not(.truckOpen) #stTangem .tangemRail{top:0!important;height:9px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-un .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-conf .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-pay .shead{top:9px!important;bottom:1px!important;display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;align-content:center!important;align-items:center!important;justify-content:flex-start!important;gap:0 4px!important;overflow:hidden!important;padding:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .stitle,body:not(.refineryOpen):not(.truckOpen) #minePipeline .stline{display:flex!important;align-items:center!important;width:100%!important;min-width:0!important;height:12px!important;min-height:0!important;max-height:12px!important;font-size:10px!important;line-height:12px!important;white-space:nowrap!important;gap:3px!important;margin:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .stline b{font-size:11px!important;line-height:12px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .rightmeta{font-size:8.5px!important;line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline #stUnconfirmed .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline #stConfirmed .shead{left:84px!important;right:119px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .bin{top:10px!important;bottom:2px!important;height:auto!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .artbox{top:8px!important;bottom:1px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline #stPayout .shead{left:84px!important;right:70px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stPayout .payoutPile{top:10px;bottom:2px;right:21px;width:45px;height:auto}\nbody:not(.refineryOpen):not(.truckOpen) #stPayout .paybadge{display:none!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault .chest{top:11px!important;bottom:2px!important;left:22px!important;width:125px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault .vinfo{left:153px!important;right:24px!important;top:12px!important;bottom:3px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc .btc-main .btc-info{top:11px!important;bottom:auto!important;left:23px!important;right:23px!important;height:13px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc .btc-main .btc-info .btcline{font-size:10px!important;line-height:12px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc .btc-main .btc-info .btc-split{font-size:8.5px!important;line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-info{top:10px!important;bottom:1px!important;left:82px!important;right:24px!important;display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:space-between!important;gap:4px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-safe{top:10px!important;height:calc(100% - 11px)!important;width:54px!important}\n.ft{height:12px!important;line-height:11px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis;margin:1px 0 0!important;padding:0 8px!important}\n\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-info{display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;grid-template-rows:11px 11px!important;align-content:center!important;column-gap:5px!important;row-gap:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-title{display:flex!important;font-size:10px!important;line-height:11px!important;white-space:nowrap!important;grid-column:1!important;grid-row:1!important;margin:0!important;min-width:0}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-title>span{display:none!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance{display:contents!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance b{grid-column:1!important;grid-row:2!important;font-size:10.5px!important;line-height:11px!important;white-space:nowrap}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance span{grid-column:2!important;grid-row:2!important;font-size:9.5px!important;line-height:11px!important;text-align:right;white-space:nowrap}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc .btc-main .btc-info{top:10px!important;height:12px!important;align-items:center!important}\n#mineArea{padding-bottom:13px!important}\n.site .pile>svg{display:none}\n\n";
css += "\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-info{right:50px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault .vinfo{right:46px!important}\n";
css += "\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-un .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-conf .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-pay .shead{top:10px!important;bottom:0!important;display:block!important;overflow:visible!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .stitle,body:not(.refineryOpen):not(.truckOpen) #minePipeline .stline{display:flex!important;width:100%!important;height:11px!important;max-height:11px!important;line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-info{right:36px!important}\n";
css += "\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-un .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-conf .shead,body:not(.refineryOpen):not(.truckOpen) #minePipeline .st-pay .shead{top:10px!important;bottom:0!important;align-content:center!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .stitle,body:not(.refineryOpen):not(.truckOpen) #minePipeline .stline{flex:0 0 11px!important;height:11px!important;max-height:11px!important;line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .stline b{line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #minePipeline .rightmeta{margin-left:auto!important;flex:none!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault .vinfo{right:34px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-info{top:10px!important;bottom:1px!important;display:flex!important;flex-direction:column!important;justify-content:center!important;align-items:stretch!important;gap:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-title{display:block!important;height:11px!important;line-height:11px!important;font-size:10px!important;flex:none!important;margin:0!important;padding:0!important;position:static!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance{display:flex!important;justify-content:space-between!important;align-items:center!important;height:11px!important;line-height:11px!important;flex:none!important;margin:0!important;padding:0!important}\nbody:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance b,body:not(.refineryOpen):not(.truckOpen) #stTangem .tangem-balance span{height:11px!important;line-height:11px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stBtc .btc-main .btc-info{top:10px!important}\nbody:not(.refineryOpen):not(.truckOpen) #stVault .vinfo{top:12px!important}\n";
css += "" +
"html,body{overflow:hidden!important;box-sizing:border-box!important}" +
"#trainLayer{display:none!important}" +
".hd{padding:2px 8px 2px!important}" +
".enRow.enBatt{font-size:8.3px!important;font-variant-numeric:tabular-nums;gap:3px!important}" +
".enRow.enBatt .enRate{font-size:8.1px!important;white-space:nowrap!important}" +
"@media(max-width:398px){.enRow.enBatt{font-size:7.8px!important}.enRow.enBatt .enRate{font-size:7.7px!important}}" +
".pipeline{gap:3px!important;margin-top:2px!important}" +
".station,.vault{position:relative!important;box-sizing:border-box!important;overflow:hidden!important;padding-top:13px!important;padding-bottom:2px!important;padding-left:9px!important;padding-right:9px!important;margin-left:16px!important;margin-right:16px!important;margin-top:0!important;margin-bottom:0!important;min-height:0!important}" +
".vault{margin-top:7px!important;padding-top:15px!important}" +
".st-btc,.st-tangem{margin-top:4px!important;padding-top:14px!important;padding-bottom:3px!important}" +
".railslot,.payrail,.btcRail,.tangemRail{position:absolute!important;top:1px!important;left:0!important;right:0!important;height:11px!important;margin:0!important;padding:0!important;pointer-events:none!important;z-index:2!important}" +
".vaultRail{position:absolute!important;top:3px!important;left:0!important;right:0!important;height:11px!important;margin:0!important;padding:0!important;pointer-events:none!important;z-index:2!important}" +
".st-un,.st-conf,.st-pay{display:flex!important;flex-direction:row!important;align-items:center!important;gap:5px!important}" +
".st-un .artbox,.st-conf .artbox,.st-pay .artbox{order:1;flex:none!important;width:36px!important;height:21px!important;display:flex;align-items:center;justify-content:center;position:static!important;margin:0!important}" +
".st-un .shead,.st-conf .shead,.st-pay .shead{order:2;flex:1 1 0!important;min-width:0!important;height:auto!important;overflow:visible!important;position:static!important;margin:0!important;padding:0!important;display:flex!important;flex-direction:column!important;justify-content:center!important;gap:1px!important}" +
".st-un .bin,.st-conf .bin,.st-pay .payoutPile{order:3;flex:none!important;width:72px!important;height:20px!important;position:relative!important;top:auto!important;right:auto!important;bottom:auto!important;left:auto!important;margin:0!important}" +
".st-un .stationArt,.st-conf .stationArt,.st-pay .stationArt{width:36px!important;height:21px!important;display:block}" +
".stitle,.stline{line-height:1.12!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;background:none!important;display:flex!important;align-items:baseline!important;justify-content:space-between!important;gap:4px!important}" +
".stitle{font-size:9.8px!important}.stline{font-size:9.2px!important}" +
".st-conf .confmeta{display:none!important}" +
".st-pay .paybadge{display:none!important}" +
".vault{display:flex!important;flex-direction:row!important;align-items:center!important;gap:8px!important;height:auto!important}" +
".vault .chest{flex:none!important;width:84px!important;height:100%!important;max-height:100%!important;overflow:hidden!important;display:flex!important;align-items:center!important;justify-content:center!important;position:static!important;top:0!important;left:0!important;transform:none!important;margin:0!important;padding:0!important}" +
".vault .chest svg.bank{width:84px!important;height:100%!important;max-height:100%!important;display:block}" +
".vault .vinfo{flex:1 1 0!important;min-width:0!important;height:auto!important;overflow:visible!important;display:flex!important;flex-direction:column!important;justify-content:center!important;gap:1px!important;position:static!important;padding:0!important;margin:0!important}" +
".vault .vtop,.vault .vmeta,.vault .vleft,.vault .vright{background:none!important;line-height:1.08!important;overflow:visible!important}" +
".vault .vtop{font-size:9.6px!important;display:flex!important;align-items:baseline!important;justify-content:space-between!important;gap:4px!important;white-space:nowrap!important}.vault .vbal{font-size:10.2px!important}.vault .vmeta{font-size:8.6px!important;display:flex!important;align-items:baseline!important;justify-content:space-between!important}.vault .vleft{display:none!important}" +
".vault .vgauge{height:4px!important;margin:1px 0!important}" +
".st-btc{display:flex!important;flex-direction:column!important;justify-content:center!important}" +
".st-btc .btcTrough{display:none!important}" +
".st-btc .btc-main{margin-top:0!important;height:auto!important;flex:1 1 0!important;min-height:0!important;display:flex!important;align-items:center!important;gap:6px!important;padding:0!important}" +
".st-btc .counterbox{display:none!important}" +
".st-btc:not(.vacant) .counterbox{display:block!important;width:38px!important;flex:none!important}" +
".st-btc .btc-info{flex:1 1 0!important;min-width:0!important;display:flex!important;flex-direction:column!important;justify-content:center!important;gap:1px!important}" +
".st-btc .btcline,.st-btc .btcsub{background:none!important;line-height:1.12!important;font-size:9.2px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}" +
".st-btc.vacant .btc-info{flex-direction:row!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}" +
".st-btc.vacant .btcsub{font-size:8.4px!important;color:#9aa6b2!important}" +
".st-tangem{display:flex!important;flex-direction:column!important;justify-content:center!important}" +
".st-tangem .tangemRoad{display:none!important}" +
"body.truckOpen .st-tangem .tangemRoad{display:block!important}" +
".st-tangem{padding-top:12px!important}.st-tangem .tangem-main{margin-top:0!important;height:auto!important;flex:1 1 0!important;min-height:0!important;border:1px solid #485666!important;border-radius:6px!important;padding:0 6px!important;display:flex!important;align-items:center!important;gap:6px!important;background:linear-gradient(180deg,#101923,#182432)!important}" +
".st-tangem .tangem-safe{flex:none!important;width:34px!important;height:20px!important;display:flex;align-items:center;justify-content:center}" +
".st-tangem .tangem-safe svg{width:34px!important;height:20px!important;display:block}" +
".st-tangem .tangem-info{flex:1 1 0!important;min-width:0!important;display:flex!important;flex-direction:column!important;justify-content:center!important;gap:1px!important}" +
".st-tangem .tangem-info{height:auto!important;overflow:visible!important}.st-tangem .tangem-title,.st-tangem .tangem-balance{background:none!important;line-height:1.05!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}" +
".st-tangem .tangem-title{font-size:9.2px!important}.st-tangem .tangem-balance{font-size:9.2px!important}" +
".st-tangem .btcsub{display:none!important}" +
".ft{height:calc(18px + env(safe-area-inset-bottom))!important;padding:2px 8px calc(0px + env(safe-area-inset-bottom))!important}" +
".ft .hintline{display:none!important}" +
".ft .capline{font-size:9px!important;height:14px!important;line-height:14px!important}" +"/* OAK295_NO_SQUISH_REFINERY */html.refineryOpen,body.refineryOpen{overflow-y:auto!important;overflow-x:hidden!important;height:auto!important;min-height:100%!important}body.refineryOpen #mineArea.mine{flex:0 0 52.0vh!important;height:52.0vh!important;min-height:52.0vh!important;max-height:52.0vh!important}" +"body.refineryOpen #minePipeline .station{flex:0 0 4.6vh!important;height:4.6vh!important}" +"body.refineryOpen #stVault{flex:0 0 8.2vh!important;height:8.2vh!important}" +"body.refineryOpen #stBtc,body.refineryOpen #stBtc.vacant{flex:0 0 34vh!important;height:34vh!important;min-height:185px!important}" +"body.refineryOpen #stTangem{flex:0 0 5.0vh!important;height:5.0vh!important}" +"body.truckOpen #mineArea.mine{flex:0 0 42vh!important;height:42vh!important;min-height:42vh!important;max-height:42vh!important}" +"body.truckOpen #minePipeline .station{flex:0 0 4.8vh!important;height:4.8vh!important}" +"body.truckOpen #stVault{flex:0 0 8.4vh!important;height:8.4vh!important}" +"body.truckOpen #stBtc,body.truckOpen #stBtc.vacant{flex:0 0 5.2vh!important;height:5.2vh!important}" +"body.truckOpen #stTangem{flex:0 0 15.5vh!important;height:15.5vh!important;min-height:110px!important}" +"body.truckOpen.truckRoadReady #tangemRoad{display:block!important;position:absolute!important;left:10px!important;right:10px!important;top:14px!important;bottom:28px!important;height:auto!important;z-index:4!important}" +"body.truckOpen.truckRoadReady #stTangem .tangem-safe{visibility:hidden!important}" +"body.truckOpen.truckRoadReady #stTangem .tangem-info{position:absolute!important;left:10px!important;right:24px!important;top:auto!important;bottom:2px!important;height:24px!important}" +
"@media(max-height:730px){" +
".stitle{font-size:8.9px!important}.stline{font-size:8.5px!important}" +
".st-un .artbox,.st-conf .artbox,.st-pay .artbox{width:32px!important;height:18px!important}" +
".st-un .stationArt,.st-conf .stationArt,.st-pay .stationArt{width:32px!important;height:18px!important}" +
".st-un .bin,.st-conf .bin,.st-pay .payoutPile{width:64px!important;height:18px!important}" +
".vault .chest{width:76px!important}.vault .chest svg.bank{width:76px!important;max-height:38px!important}" +
".vault .vtop{font-size:9.0px!important}.vault .vbal{font-size:9.4px!important}.vault .vmeta{font-size:8.0px!important}" +
".st-btc .btcline,.st-btc .btcsub{font-size:8.4px!important}" +
".st-tangem .tangem-title,.st-tangem .tangem-balance{font-size:8.5px!important}" +
".st-tangem .tangem-safe,.st-tangem .tangem-safe svg{width:28px!important;height:17px!important}" +
".depot{height:22px!important;margin:6px 8px 1px!important}" +
".depot-title{font-size:8.5px!important}.depot-count{font-size:7.5px!important}" +
"}" +
"body:not(.refineryOpen):not(.truckOpen) #mineArea.mine{flex:0 0 52.0vh!important;height:52.0vh!important;min-height:52.0vh!important;max-height:52.0vh!important}" +
".depot{flex:none;height:25px;margin:7px 8px 1px;border-radius:7px;background:linear-gradient(180deg,#121a24,#0d131b);border:1px solid #2e3a48;display:flex;align-items:center;padding:0 6px;gap:6px;position:relative;z-index:4}" +
".depot-head{width:64px;flex:none;display:flex;flex-direction:column;justify-content:center;line-height:1.05;pointer-events:none}" +
".depot-title{font-size:9px;font-weight:800;color:#c9d1d9;letter-spacing:.15px;white-space:nowrap}" +
".depot-count{font-size:7.8px;font-weight:600;color:#8b949e;white-space:nowrap}" +
".depot-yard{flex:1;height:100%;position:relative;min-width:0}" +
"body.truckOpen .depot{display:none!important}";
const gemIcon = "<svg viewBox='0 0 20 20' width='18' height='18'>" + minePearlShape(10, 10, 8) + "</svg>";
const head = "<div class='hd'><div><h1>" + gemIcon + "Pearl mine<span class='t'>Feed " + fvEsc(data.updated_pt || "?") + " PT</span></h1>" +
"<div class='kp'><span style='color:#a78bfa'>\u26cf " + fvEsc(m.farmPh == null ? "n/a" : m.farmPh.toFixed(2) + " PH/s") + "</span>" +
"<span style='color:" + accCol + "'>" + handshake + "accepted " + fvEsc(accTxt) + "</span>" +
"<span style='color:#58a6ff'>\u26a1 " + fvEsc(totalWTxt) + "</span></div></div>" +
"<a class='x' href='farmview://close' aria-label='Close'>\u2715</a></div>";
const foot = "<div class='ft'>Illustrative animation · displayed amounts are actual data or marked estimates</div>";
const script = "<script>(" + mineTrainClient.toString() + ")(" + JSON.stringify(cfg) + ");<\/script>";
return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>" +
"<title>Pearl mine</title><style>" + css + "</style></head><body>" + mineArtDefsSvg +
"<svg width='0' height='0' style='position:absolute'>" + mineDefs() + "</svg>" +
head + "<div class='mine' id='mineArea'>" + sites + "</div>" +
"<div class='depot' id='trainDepot' title='Parked trains for offline rigs'><div class='depot-head'><span class='depot-title'>Train depot</span><span class='depot-count' id='depotCount'>" +
m.rigs.filter(r => !(r.mining && r.hr > 0)).length + " parked</span></div><div class='depot-yard' id='depotYard'></div></div>" +
stations + vault + btcStation + tangemStation + foot + overlay + script + "</body></html>";
}
function mineTrainClient(cfg) {
function prlGemCount(v){
if(v==null||v==="")return 0;
var n=Number(v);
return isFinite(n)&&n>0?Math.max(1,Math.round(n)):0;
}
var prlLayoutCache={},prlLayoutCacheN=0;
function prlPileLayout(n,cx,bottom,w,h,maxSize){
if(!(n>0))return {s:0,pts:[]};
var key=[n,cx,bottom,w,h,maxSize].join(':');
if(prlLayoutCache[key])return prlLayoutCache[key];
if(prlLayoutCacheN>180){prlLayoutCache={};prlLayoutCacheN=0;}
prlLayoutCacheN++;
return prlLayoutCache[key]=prlPileLayoutRaw(n,cx,bottom,w,h,maxSize);
}
function prlPileLayoutRaw(n,cx,bottom,w,h,maxSize){
/* OAK303_NATURAL_PILE: each gem is dropped at a seeded spot over the heap and rolls into a lower
neighbouring gap, so the mound is irregular and asymmetric. Gem i depends only on gems 0..i-1 and a
seed that ignores n, so adding or removing gems never moves the gems that stay. O(n) work. */
var salt=((Math.round(cx*7)*374761393)^(Math.round(w*13)*668265263)^(Math.round(h*3)*2246822519)^(Math.round(bottom)*3266489917))>>>0;
function rnd(i,k){
var seed=(Math.imul(i+1,2654435761)^Math.imul(k+1,1597334677)^salt)>>>0;
seed=(seed+0x6D2B79F5)>>>0;
var t=Math.imul(seed^(seed>>>15),1|seed);
t=(t+Math.imul(t^(t>>>7),61|t))^t;
return ((t^(t>>>14))>>>0)/4294967296;
}
var NC=41,MID=20,colH=[],colX=[];
for(var c=0;c<NC;c++){colH.push(0);colX.push((c-MID)*0.5);}
var peak=(rnd(0,11)-0.5)*1.1;            // off-centre crest -> asymmetric mound
var spreadL=2.2+rnd(0,12)*1.2, spreadR=2.2+rnd(0,13)*1.2;
var placed=[];
for(var i=0;i<n;i++){
var sc=0.76+rnd(i,3)*0.46;
var rot=(rnd(i,5)-0.5)*1.9;
var grow=Math.min(1,Math.sqrt((i+1)/14));
var d=(rnd(i,6)+rnd(i,7)-1);
var dx=peak+d*(d<0?spreadL:spreadR)*(0.45+0.55*grow)*1.6;
var ci=Math.round(dx/0.5)+MID;
ci=Math.max(2,Math.min(NC-3,ci));
for(var step=0;step<6;step++){
var hl=Math.max(colH[ci-1],colH[ci-2]-0.25), hr=Math.max(colH[ci+1],colH[ci+2]-0.25);
var here=colH[ci];
if(hl<here-0.42*sc && hl<=hr){ci--;continue;}
if(hr<here-0.42*sc){ci++;continue;}
break;
}
var base=Math.max(colH[ci],Math.max(colH[ci-1],colH[ci+1])-0.45*sc);
var y=base+0.46*sc;
var x=colX[ci]+(rnd(i,8)-0.5)*0.22;
var top=y+0.42*sc;
colH[ci]=Math.max(colH[ci],top);
colH[ci-1]=Math.max(colH[ci-1],top-0.55*sc);
colH[ci+1]=Math.max(colH[ci+1],top-0.55*sc);
placed.push([x,y,rot,sc]);
}
var minX=Infinity,maxX=-Infinity,maxY=0;
for(var a=0;a<n;a++){
var p=placed[a],r=p[3]*0.62;
if(p[0]-r<minX)minX=p[0]-r;
if(p[0]+r>maxX)maxX=p[0]+r;
if(p[1]+p[3]*0.6>maxY)maxY=p[1]+p[3]*0.6;
}
var s=Math.min(maxSize,w*0.96/Math.max(0.1,maxX-minX),h*0.96/Math.max(0.1,maxY));
var midX=(minX+maxX)/2;
var pts=[];
for(var b=0;b<n;b++){
var pb=placed[b];
pts.push([cx+(pb[0]-midX)*s,bottom-pb[1]*s,pb[2],pb[3]]);
}
return {s:s,pts:pts};
}
function showMineError(err,line,col){
try{
var el=document.getElementById("mineErr");
if(!el){
el=document.createElement("div");
el.id="mineErr";
el.setAttribute("role","status");
el.style.cssText="position:fixed;left:4px;right:4px;bottom:0;z-index:300;color:#ffb4b4;background:rgba(40,8,8,0.82);font:8px/10px -apple-system,sans-serif;padding:1px 4px;pointer-events:none;white-space:normal;overflow-wrap:anywhere;";
document.body.appendChild(el);
}
var msg=err&&err.message?err.message:String(err||"unknown error");
var ln=line!=null?line:(err&&err.lineNumber);
var cn=col!=null?col:(err&&err.columnNumber);
if(!ln&&err&&err.stack){
var st=String(err.stack).match(/(?::|\/)(\d+):(\d+)\)??(?:\n|$)/m);
if(!st)st=String(err.stack).match(/:(\d+):(\d+)/);
if(st){ln=st[1];cn=st[2];}
}
var where=(ln!=null&&ln!==0)?(" @"+ln+(cn!=null?":"+cn:"")):"";
var name=err&&err.name?err.name+": ":"";
el.textContent="Mine error: "+name+msg+where;
}catch(e){}
}
window.addEventListener("error",function(ev){showMineError((ev&&ev.error)||(ev&&ev.message)||"script error",ev&&ev.lineno,ev&&ev.colno);});
window.addEventListener("unhandledrejection",function(ev){showMineError(ev&&ev.reason);});
var NS = "http://www.w3.org/2000/svg";
var layer = document.getElementById("trainLayer");
var track = document.getElementById("trackGroup");
var railLayer=document.createElementNS(NS,"svg");
railLayer.setAttribute("id","railLayer");
railLayer.setAttribute("aria-hidden","true");
layer.parentNode.insertBefore(railLayer,layer);
railLayer.appendChild(track);
var couplings = document.getElementById("couplingGroup");
var falling = document.getElementById("fallingGems");
var loco = document.getElementById("tloco");
var cars = Array.prototype.slice.call(document.querySelectorAll(".tcar"));
var active = cfg.total > 0 && cfg.cycle > 0;
var MAX_PARTICLES = 24;
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function ease(t){t=clamp(t,0,1);return t*t*(3-2*t);}
function trapProfile(u){
u=clamp(u,0,1);
var a=0.22, vc=1/(1-a);
if(u<a) return 0.5*vc*u*u/a;
if(u>1-a){var v=1-u; return 1-0.5*vc*v*v/a;}
return vc*(u-a/2);
}
function lerp(a,b,t){return a+(b-a)*t;}
function rect(id){
var el=typeof id==="string"?document.getElementById(id):id;
var r=el.getBoundingClientRect(), b=document.body.getBoundingClientRect();
return {x:r.left-b.left,y:r.top-b.top,w:r.width,h:r.height,r:r.right-b.left,b:r.bottom-b.top,
cx:(r.left+r.right)/2-b.left,cy:(r.top+r.bottom)/2-b.top};
}
function setLine(el,x1,y1,x2,y2){
el.setAttribute("x1",x1.toFixed(2));el.setAttribute("y1",y1.toFixed(2));
el.setAttribute("x2",x2.toFixed(2));el.setAttribute("y2",y2.toFixed(2));
}
function show(el,on){var v=on?"":"none";if(el.style.display!==v)el.style.display=v;}
function svgPoint(svg,x,y){
var m=svg.getScreenCTM(),b=document.body.getBoundingClientRect();
return [m.a*x+m.c*y+m.e-b.left,m.b*x+m.d*y+m.f-b.top];
}
function pathOf(points){
var lengths=[0];
for(var i=1;i<points.length;i++)lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
return {pts:points,len:lengths[lengths.length-1],at:function(s){
if(s<=0)return {x:points[0][0],y:points[0][1]+s,fx:0,fy:1};
for(var i=1;i<points.length;i++){
if(s<=lengths[i]||i===points.length-1){
var d=lengths[i]-lengths[i-1]||1,t=(s-lengths[i-1])/d;
return {x:lerp(points[i-1][0],points[i][0],t),y:lerp(points[i-1][1],points[i][1],t),
fx:(points[i][0]-points[i-1][0])/d,fy:(points[i][1]-points[i-1][1])/d};
}
}
}};
}
function railSvg(points, offset) {
var d = points.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ");
var path = pathOf(points);
var ties = "";
for (var s = 4; s < path.len; s += 12) {
var p = path.at(s);
var nx = -p.fy, ny = p.fx;
ties += "<line x1='" + (p.x - nx * 3.8).toFixed(1) + "' y1='" + (p.y - ny * 3.8).toFixed(1) +
"' x2='" + (p.x + nx * 3.8).toFixed(1) + "' y2='" + (p.y + ny * 3.8).toFixed(1) + "' stroke='#6b513c' stroke-width='2'/>";
}
function shifted(o) {
return points.map(function (p, i) {
var a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
return (i ? "L" : "M") + (p[0] - dy / l * o).toFixed(1) + "," + (p[1] + dx / l * o).toFixed(1);
}).join(" ");
}
return "<path d='" + d + "' fill='none' stroke='#1b2028' stroke-width='8' stroke-linejoin='round'/>" + ties +
"<path d='" + shifted(-2.5) + "' fill='none' stroke='#8b949e' stroke-width='1.6' stroke-linejoin='round'/>" +
"<path d='" + shifted(2.5) + "' fill='none' stroke='#8b949e' stroke-width='1.6' stroke-linejoin='round'/>";
}
var C=cfg.cycle||1;
var T={
load:0, toUn:.24, un:.28, toConf:.360, conf:.395,
toPay:.450, pay:.495, toVault:.570, vault:.610,
toBtc:.775, btc:.810, back:.855, end:1
};
var visitBtc=false;
T={load:0,toUn:.24,un:.28,toConf:.360,conf:.395,toPay:.450,pay:.495,
toVault:.570,vault:.610,toBtc:.735,btc:.770,toTangem:.830,
tangem:.870,back:.915,end:1};
var loadDur=C*T.toUn;
var activeCars=[];
cfg.rigs.forEach(function(r,i){if(r.active)activeCars.push(i);});
activeCars.sort(function(a,b){return b-a;}); // nearest locomotive first
var spacing=22;
var offsets=cars.map(function(c,i){return (4-i)*spacing;});
var TRAIN_SCALE=.62;
var ex=Array.prototype.slice.call(document.querySelectorAll(".ex")).map(function(svg){
return {svg:svg,boom:[svg.querySelector(".boom1"),svg.querySelector(".boom2")],
stick:[svg.querySelector(".stick1"),svg.querySelector(".stick2")],
elbow:svg.querySelector(".elbow"),bucket:svg.querySelector(".bucket"),
scoop:svg.querySelector(".scoop"),jaw:svg.querySelector(".jaw")};
});
ex.forEach(function(e,i){
var site=e.svg.closest(".site");
var old=site&&site.querySelector(".pile svg");
var pile=old||document.createElementNS(NS,"svg");
pile.setAttribute("class","stockpile");
pile.setAttribute("x","104");pile.setAttribute("y","27");
pile.setAttribute("width","57");pile.setAttribute("height","69");
pile.setAttribute("preserveAspectRatio","xMidYMax meet");
pile.setAttribute("overflow","visible");
var ground=document.createElementNS(NS,"ellipse");
ground.setAttribute("cx","132");ground.setAttribute("cy","94");
ground.setAttribute("rx","29");ground.setAttribute("ry","3.5");
ground.setAttribute("fill","#55412e");
e.scene=e.svg.querySelector(".digWork");
e.excBody=document.createElementNS(NS,"g");
e.excBody.setAttribute("class","excBody");
var rock=e.scene.querySelector(".rock");
var node=rock.nextSibling;
while(node){
var next=node.nextSibling;
e.excBody.appendChild(node);
node=next;
}
e.scene.appendChild(e.excBody);
e.scene.insertBefore(ground,e.excBody);
e.scene.insertBefore(pile,e.excBody);
var added=document.createElementNS(NS,"g");
added.setAttribute("class","stockAdded");
e.scene.insertBefore(added,e.excBody);
e.pile=pile;e.added=added;
e.drop=[96,57];
var device=document.createElementNS(NS,"g");
device.setAttribute("class","concDevice");
var conc=e.svg.querySelector(".concentrator");
Array.prototype.slice.call(conc.children).forEach(function(ch){
if(!ch.classList.contains("concFrame"))device.appendChild(ch);
});
conc.appendChild(device);e.concDevice=device;
});
var gemTemplate=document.getElementById("gemTemplate").innerHTML;
var coinTemplate=document.getElementById("coinTemplate").innerHTML;
var pool=[];
for(var pi=0;pi<MAX_PARTICLES;pi++){
var pg=document.createElementNS(NS,"g");
pg.innerHTML="<g class='particleGem'>"+gemTemplate+"</g><g class='particleCoin' style='display:none'>"+coinTemplate+"</g>";
pg.style.display="none";falling.appendChild(pg);
pool.push({el:pg,gem:pg.firstChild,coin:pg.lastChild});
}
var used=0,peak=0;
function particle(x,y,rot,coin,scale){
if(used>=MAX_PARTICLES)return;
var p=pool[used++];
show(p.el,true);show(p.gem,!coin);show(p.coin,!!coin);
p.el.setAttribute("transform","translate("+x.toFixed(2)+","+y.toFixed(2)+") rotate("+(rot||0).toFixed(1)+") scale("+(scale||1).toFixed(3)+")");
peak=Math.max(peak,used);
}
function dropPoint(x,y0,y1,u,seed,bounceHeight){
u=clamp(u,0,1);
var bh=bounceHeight==null?4:bounceHeight;
if(u<.68){
var f=u/.68;
return [x,y0+(y1-y0)*f*f,(seed%2?1:-1)*150*f];
}
var g=(u-.68)/.32;
var h=g<.62?Math.sin(Math.PI*g/.62)*bh:Math.sin(Math.PI*(g-.62)/.38)*bh*.28;
return [x,y1-h,(seed%2?1:-1)*150*(1-ease(g))];
}
function drop(x,y0,y1,u,seed,coin,scale,soundId,soundKind){
if(u<0||u>=1)return;
if(soundId)soundFrame[soundId]={u:u,kind:soundKind||"gem"};
}
var G=null;
var vaultSvg=document.getElementById("vaultSvg");
var extras=Array.prototype.slice.call(document.querySelectorAll(".vaultextra")).sort(function(a,b){
return Number(a.getAttribute("data-extra"))-Number(b.getAttribute("data-extra"));
});
function measure(){
ex.forEach(function(e,i){
var box=e.svg.parentNode.getBoundingClientRect();
if(box.width>0&&box.height>0){
var bw=box.width,bh=box.height;
e.svg.setAttribute("viewBox","0 0 "+bw.toFixed(2)+" "+bh.toFixed(2));
var night=!!(cfg.solar&&cfg.solar.night);
var sc=Math.min(bw/211,(bh-39)/96);
sc=Math.max(.5,sc);
var sy=bh-94*sc-3;
e.sc=sc;
e.scene.setAttribute("transform","translate(1 "+sy.toFixed(2)+") scale("+sc.toFixed(4)+")");
var flip=e.svg.querySelector(".sceneFlip");
e.mirror=i%2===1;
flip.setAttribute("transform",e.mirror?"translate("+bw.toFixed(2)+" 0) scale(-1 1)":"");
var c=Math.min(.78,(bh*.43)/70);
var tx=bw-2-18*c;
var ct="translate("+tx.toFixed(2)+" 1) scale("+(-c).toFixed(4)+" "+c.toFixed(4)+")";
e.concDevice.setAttribute("transform",ct);
e.svg.querySelector(".solarRays").setAttribute("transform",ct);
e.svg.querySelector(".batteryFeed").setAttribute("transform",ct);
e.concOffset=0;
e.source=[tx-87*c,1+35*c];
var back=e.svg.querySelector(".quarryBack");
var groundY=bh-3;
back.innerHTML="<rect x='0' y='0' width='"+bw+"' height='"+bh+"' fill='"+(night?"#142033":"#29445b")+"'/>"+
(night?"<circle cx='"+(bw*.16)+"' cy='"+(bh*.13)+"' r='7' fill='#d6def0'/><circle cx='"+(bw*.16+3)+"' cy='"+(bh*.13-2)+"' r='7' fill='#142033'/>"+
"<path d='M"+(bw*.34)+",9 h1 M"+(bw*.45)+",20 h1 M"+(bw*.28)+",27 h1 M9,"+(bh*.28)+" h1' stroke='#c9d5ef' stroke-width='1.5'/>":
"<circle cx='"+(bw*.17)+"' cy='"+(bh*.15)+"' r='11' fill='#ffda70' opacity='.9'/><path d='M"+(bw*.30)+",18 q8,-8 16,0 q10,-3 13,4 h-31 Z' fill='#d7e7ef' opacity='.65'/>")+
"<path d='M0,"+(bh*.43)+" L"+(bw*.15)+","+(bh*.30)+" L"+(bw*.30)+","+(bh*.39)+" L"+(bw*.48)+","+(bh*.25)+" L"+(bw*.65)+","+(bh*.40)+" L"+(bw*.82)+","+(bh*.29)+" L"+bw+","+(bh*.38)+" V"+bh+" H0 Z' fill='"+(night?"#202b3c":"#536575")+"'/>"+
"<path d='M0,"+(bh*.59)+" Q"+(bw*.25)+","+(bh*.45)+" "+(bw*.5)+","+(bh*.56)+" T"+bw+","+(bh*.51)+" V"+bh+" H0 Z' fill='"+(night?"#2b2c32":"#6d6252")+"'/>"+
"<path d='M0,"+(bh*.72)+" L"+(bw*.28)+","+(bh*.66)+" L"+(bw*.55)+","+(bh*.73)+" L"+bw+","+(bh*.64)+" M0,"+(bh*.84)+" L"+(bw*.4)+","+(bh*.78)+" L"+bw+","+(bh*.82)+"' fill='none' stroke='"+(night?"#39363a":"#847462")+"' stroke-width='3'/>"+
"<path d='M0,"+groundY+" H"+bw+" V"+bh+" H0 Z' fill='#70543a'/>"+
"<path d='M0,"+groundY+" H"+bw+"' stroke='#a48561' stroke-width='1.5'/>"+
"<path d='M"+(bw*.08)+","+(groundY+1)+" h8 M"+(bw*.4)+","+(groundY+2)+" h12 M"+(bw*.75)+","+(groundY+1)+" h9' stroke='#3e3025' stroke-width='1.5'/>";
var site=e.svg.closest(".site"),energy=site.querySelector(".energyOut");
var wireOn=energy&&energy.getAttribute("data-on")==="1";
var power=energy?Number(energy.getAttribute("data-power"))/1000:0;
var wc=e.svg.querySelector(".solarCore").getAttribute("stroke")||"#f2cc60";
var energyPanel=site.querySelector(".energy");
var ew=energyPanel.querySelector(".energyWires");
var ep=energyPanel.getBoundingClientRect();
function erel(sel){
var q=energyPanel.querySelector(sel).getBoundingClientRect();
return {x:q.left-ep.left,y:q.top-ep.top,r:q.right-ep.left,b:q.bottom-ep.top,cx:(q.left+q.right)/2-ep.left,cy:(q.top+q.bottom)/2-ep.top};
}
var solarIcon=erel(".enSolar svg"),battIcon=erel(".enBatt svg"),beamInfo=erel(".enBeam");
var solarAttrs=ew.getAttribute("data-solar-on"),solarPower=Number(ew.getAttribute("data-solar-kw")||0);
var sp=solarAttrs==="1";
var sd=Math.max(.45,Math.min(2.8,1.8/Math.sqrt(Math.max(.15,solarPower))));
var bd=Math.max(.45,Math.min(2.8,1.8/Math.sqrt(Math.max(.15,power))));
var solarPath="M"+solarIcon.x.toFixed(1)+","+solarIcon.cy.toFixed(1)+" H2 V"+battIcon.cy.toFixed(1)+" H"+battIcon.x.toFixed(1);
var outPath="M"+battIcon.cx.toFixed(1)+","+battIcon.b.toFixed(1)+" V"+ep.height.toFixed(1);
var beamPath="M"+battIcon.cx.toFixed(1)+","+(ep.height-1).toFixed(1)+" H"+beamInfo.cx.toFixed(1)+" V"+beamInfo.b.toFixed(1);
ew.setAttribute("viewBox","0 0 "+ep.width.toFixed(1)+" "+ep.height.toFixed(1));
ew.innerHTML=
"<path d='"+solarPath+"' fill='none' stroke='"+(sp?"#f2cc60":"#59636e")+"' stroke-width='"+(sp?(1.4+Math.min(1.5,solarPower*.4)).toFixed(1):1.2)+"'/>"+
(sp?"<path class='energyFlow solarWire' d='"+solarPath+"' fill='none' stroke='#fff6cf' stroke-width='1.2' stroke-dasharray='3 7' style='animation-duration:"+sd.toFixed(2)+"s'/>":"")+
"<path d='"+outPath+"' fill='none' stroke='"+(wireOn?wc:"#59636e")+"' stroke-width='"+(wireOn?"2":"1.2")+"'/>"+
'';
var oldWire=flip.querySelector(".batterySceneWire");
if(oldWire)oldWire.remove();
var wireX=e.mirror?17:20;
var startX=e.mirror?bw-17:17;
var endX=tx-49*c,endY=1+68*c;
var d="M"+startX+",0 V5 H"+(bw-5)+" V"+(endY+5).toFixed(1)+" H"+endX.toFixed(1)+" V"+endY.toFixed(1);
if(e.mirror){
d="M"+startX+",0 V4 H"+(bw-4)+" V"+(endY+5).toFixed(1)+" H"+endX.toFixed(1)+" V"+endY.toFixed(1);
}
var wg=document.createElementNS(NS,"g");
wg.setAttribute("class","batterySceneWire");
var dur=Math.max(.45,Math.min(2.8,1.8/Math.sqrt(Math.max(.15,power))));
wg.innerHTML="<path d='"+d+"' fill='none' stroke='"+(wireOn?wc:"#59636e")+"' stroke-width='"+(wireOn?(1.5+Math.min(1.8,power*.8)).toFixed(1):1.2)+"'/>"+
(wireOn?"<path class='energyFlow batteryWire' d='"+d+"' fill='none' stroke='#fff4c2' stroke-width='1.3' stroke-dasharray='3 7' style='animation-duration:"+dur.toFixed(2)+"s'/>":"");
flip.insertBefore(wg,back.nextSibling);
void wireX;
}
});
var W=(document.documentElement&&document.documentElement.clientWidth)||document.body.clientWidth,H=Math.max((document.documentElement&&document.documentElement.clientHeight)||window.innerHeight,document.body.scrollHeight);
layer.setAttribute("width",W);layer.setAttribute("height",H);
layer.style.width=W+"px";layer.style.height=H+"px";
railLayer.setAttribute("width",W);railLayer.setAttribute("height",H);
railLayer.style.width=W+"px";railLayer.style.height=H+"px";
var sites=Array.prototype.slice.call(document.querySelectorAll(".site")).map(rect);
var R=W-8,L=8,rad=6;
var un=rect("railUn"),conf=rect("railConf"),pay=rect("railPay"),btc=rect("btcRail"),tangemRail=rect("tangemRail");
var vr=rect("vaultRail");
var bank=rect(vaultSvg),center=svgPoint(vaultSvg,187,90);
var vy=(vr&&vr.h>2)?vr.cy:(rect("stVault").y+8.5);
(function(){
var cache={};
var ids=["mineArea","minePipeline","stUnconfirmed","stConfirmed","stPayout","stVault","stBtc","stTangem",
"railUn","railConf","railPay","vaultRail","btcRail","tangemRail",
"binUn","binConf","payoutPile","mineChest","vaultSvg","btcCounter","btcTrough","tangemSafe","tangemRoad"];
var bodyR=document.body.getBoundingClientRect();
for(var ci=0;ci<ids.length;ci++){
var cel=document.getElementById(ids[ci]);
if(!cel)continue;
var cb=cel.getBoundingClientRect();
cache[ids[ci]]={x:cb.left-bodyR.left,y:cb.top-bodyR.top,w:cb.width,h:cb.height};
}
window.__mineBoxCache=cache;
window.__mineTrainDirty=true;
})();
var top=sites[0].y+5;
var middle=(sites[0].r+sites[1].x)/2;
var pts=[[middle,top]],marks={};
function downTo(y){pts.push([pts[pts.length-1][0],y-rad]);}
function curve(cx,cy,x,y){
var a=pts[pts.length-1];
for(var i=1;i<=8;i++){var t=i/8,u=1-t;
pts.push([u*u*a[0]+2*u*t*cx+t*t*x,u*u*a[1]+2*u*t*cy+t*t*y]);}
}
function turnIn(y,dir){
downTo(y);
var x=pts[pts.length-1][0];
curve(x,y,x+dir*rad,y);
}
function endTurn(y,nextY,dir){
var x=dir<0?L:R;
pts.push([x-dir*rad,y]);
curve(x,y,x,y+rad);
}
var exitY=sites[3].b+4;
pts.push([middle,exitY-4]);
curve(middle,exitY,middle+4,exitY);
pts.push([R-4,exitY]);
curve(R,exitY,R,exitY+4);
turnIn(un.cy,-1);
marks.un=pathOf(pts).len;marks.unStartX=R-rad;
endTurn(un.cy,conf.cy,-1);
turnIn(conf.cy,1);
marks.conf=pathOf(pts).len;marks.confStartX=L+rad;
endTurn(conf.cy,pay.cy,1);
turnIn(pay.cy,-1);
marks.pay=pathOf(pts).len;marks.payStartX=R-rad;
endTurn(pay.cy,vy,-1);
turnIn(vy,1);
marks.vault=pathOf(pts).len;marks.vaultStartX=L+rad;
endTurn(vy,btc.cy,1);
turnIn(btc.cy,-1);
marks.btc=pathOf(pts).len;marks.btcStartX=R-rad;
endTurn(btc.cy,tangemRail.cy,-1);
turnIn(tangemRail.cy,1);
marks.tangem=pathOf(pts).len;marks.tangemStartX=L+rad;
pts.push([R-8,tangemRail.cy]);
var path=pathOf(pts);
function atStation(name,x){
var rightward=name==="conf"||name==="vault"||name==="tangem";
return marks[name]+(rightward?x-marks[name+"StartX"]:marks[name+"StartX"]-x);
}
function stopAt(name,centerX){return atStation(name,centerX)+spacing;}
var locoHome=sites[3].b-top-3;
var home=sites.map(function(site,i){ return locoHome-offsets[i]; });
var unBin=rect("binUn"),confBin=rect("binConf"),counter=rect("btcCounter");
var counterSvg=document.querySelector("#btcCounter svg");
var btcTrough=document.getElementById("btcTrough");
var intake=svgPoint(counterSvg,48,8);
var trough=btcTrough?rect(btcTrough):counter;
var stops={
un:stopAt("un",unBin.cx),
conf:stopAt("conf",confBin.cx),
pay:stopAt("pay",W/2),
vault:stopAt("vault",center[0]),
btc:stopAt("btc",W/2),
tangem:stopAt("tangem",W/2)
};
var vaultCarStops=cars.map(function(c,i){return atStation("vault",center[0])+spacing;});
function railSignal(x,y,open,id){
var color=open?"#52d681":"#ff4d4d";
return "<g id='"+id+"'><circle cx='"+x+"' cy='"+y+"' r='3.5' fill='"+color+"' stroke='#0b0e12' stroke-width='1.5'/></g>";
}
track.innerHTML=railSvg(pts)+
railSignal(R-20,btc.cy,visitBtc,"btcSignal")+
railSignal(L+20,tangemRail.cy,!!cfg.coldTransfer,"tangemSignal")+
"<path d='M"+(R-7)+","+(tangemRail.cy-6)+" V"+(tangemRail.cy+6)+"' stroke='#c9d1d9' stroke-width='3'/>";
var prevG=G;
G={path:path,home:home,locoHome:locoHome,stops:stops,vaultCarStops:vaultCarStops,
un:un,conf:conf,pay:pay,unBin:unBin,confBin:confBin,center:center,vy:vy,
intake:intake,trough:trough,counter:counter,bank:bank,atStation:atStation,tangemSafe:rect(document.querySelector(".tangem-main"))};
if(prevG&&prevG.path&&prevG.stops&&typeof remapAllPoses==="function"){
remapAllPoses(prevG,G);
}
extras.forEach(function(el){
var x=Number(el.getAttribute("data-x")),y=Number(el.getAttribute("data-y"));
el._screen=svgPoint(vaultSvg,x,y);el._x=x;
});
ex.forEach(function(e,i){
var hp=path.at(home[i]);
e.drop=[96,57];
e.homeScreen=[hp.x,hp.y];
});
}
function vaultBaseHeight(x){
var ys=145, best=null;
Array.prototype.forEach.call(document.querySelectorAll(".vaultbase"),function(el){
var bx=Number(el.getAttribute("data-x")),by=Number(el.getAttribute("data-y"));
if(Math.abs(bx-x)<10 && (best===null||by<best))best=by;
});
return best===null?ys:best;
}
function excavatorPose(e,p){
var start=[86,62],above=[88,65],dig=[86,82],drag=[92,83],curl=[91,77],lift=[100,46];
var drop=e.drop||[158,40],q,gem=false,tilt=0,jaw=35;
function mix(a,b,t){t=ease(t);return [lerp(a[0],b[0],t),lerp(a[1],b[1],t)];}
if(p<.12){q=mix(start,above,p/.12);tilt=lerp(0,-20,ease(p/.12));}
else if(p<.23){var a=(p-.12)/.11;q=mix(above,dig,a);tilt=lerp(-20,-48,ease(a));}
else if(p<.34){var b=(p-.23)/.11;q=mix(dig,drag,b);tilt=lerp(-48,-15,ease(b));gem=p>.29;}
else if(p<.42){var c=(p-.34)/.08;q=mix(drag,curl,c);tilt=lerp(-15, -8,ease(c));jaw=lerp(35,-70,ease(c));gem=true;}
else if(p<.53){q=mix(curl,lift,(p-.42)/.11);tilt=lerp(-8,0,ease((p-.42)/.11));jaw=-70;gem=true;}
else if(p<.66){q=mix(lift,drop,(p-.53)/.13);tilt=0;jaw=-70;gem=true;}
else if(p<.80){
var d=(p-.66)/.14;
q=[drop[0]+Math.sin(Math.PI*d)*0,drop[1]];
jaw=lerp(-70,35,ease(d/.35));
tilt=lerp(0,78,ease((d-.08)/.65));
gem=p<.735;
}
else if(p<1){var z=(p-.80)/.20;q=mix(drop,start,z);tilt=lerp(78,0,ease(z));jaw=35;}
var turn=-1;
if(p>=.36&&p<.54)turn=-Math.cos(Math.PI*ease((p-.36)/.18));
else if(p>=.54&&p<.82)turn=1;
else if(p>=.82)turn=Math.cos(Math.PI*ease((p-.82)/.18));
return {x:q[0],y:q[1],gem:gem,tilt:tilt,jaw:jaw,turn:turn};
}
function drawEx(e,pose){ if(window.__mineFx)return;
var turn=pose.turn==null?-1:pose.turn;
if(Math.abs(turn)<.06)turn=turn<0?-.06:.06;
if(e.excBody)e.excBody.setAttribute("transform","translate(70 0) scale("+turn.toFixed(3)+" 1) translate(-34 0)");
var bx=58,by=60,dx=pose.x-bx,dy=pose.y-by,d=Math.max(1,Math.hypot(dx,dy));
var drop=e.drop||[158,40];
var liftReach=Math.hypot(100-bx,46-by)+2;
var reach=Math.max(liftReach,Math.hypot(drop[0]-bx,drop[1]-by)+4);
var l1=reach*.53,l2=reach*.49,dd=Math.min(d,l1+l2-.1);
var a=Math.atan2(dy,dx),c=clamp((l1*l1+dd*dd-l2*l2)/(2*l1*dd),-1,1);
var ang=a-Math.acos(c),kx=bx+Math.cos(ang)*l1,ky=by+Math.sin(ang)*l1;
var wx=bx+Math.cos(a)*dd,wy=by+Math.sin(a)*dd;
e.boom.forEach(function(l){setLine(l,bx,by,kx,ky);});
e.stick.forEach(function(l){setLine(l,kx,ky,wx,wy-3);});
e.elbow.setAttribute("cx",kx.toFixed(2));e.elbow.setAttribute("cy",ky.toFixed(2));
e.bucket.setAttribute("transform","translate("+wx.toFixed(2)+","+(wy-3).toFixed(2)+") rotate("+pose.tilt.toFixed(1)+")");
e.jaw.setAttribute("transform","rotate("+(pose.jaw||0).toFixed(1)+" 10 -2)");
var pistons=[
["pA",40,65,lerp(bx,kx,.48),lerp(by,ky,.48)],
["pB",lerp(bx,kx,.55),lerp(by,ky,.55)+4,lerp(kx,wx,.22),lerp(ky,wy,.22)],
["pC",lerp(kx,wx,.35)+3,lerp(ky,wy,.35),wx-2,wy-6]
];
pistons.forEach(function(q){
var rod=e.svg.querySelector("."+q[0]+"Rod"),cyl=e.svg.querySelector("."+q[0]+"Cyl");
if(rod&&cyl){
setLine(rod,q[1],q[2],q[3],q[4]);
setLine(cyl,q[1],q[2],lerp(q[1],q[3],.58),lerp(q[2],q[4],.58));
}
});
[["boom",bx,by,kx,ky],["stick",kx,ky,wx,wy-3]].forEach(function(q){
var hi=e.svg.querySelector("."+q[0]+"Hi");
if(hi)setLine(hi,q[1],q[2],q[3],q[4]);
});
show(e.scoop,pose.gem);
e.scoop.setAttribute("transform","scale(.62)");
}
var stationEls={un:document.getElementById("stUnconfirmed"),conf:document.getElementById("stConfirmed"),
pay:document.getElementById("stPayout"),vault:document.getElementById("stVault"),btc:document.getElementById("stBtc"),tangem:document.getElementById("stTangem")};
var lastStation=null;
var state={};
function phaseAt(f){
var keys=Object.keys(T);
for(var i=0;i<keys.length-1;i++)if(f<T[keys[i+1]])return {name:keys[i],u:(f-T[keys[i]])/(T[keys[i+1]]-T[keys[i]])};
return {name:"back",u:1};
}
var deliveries=[];
activeCars.forEach(function(i){
var n=activeCars.length===1?3:(activeCars.length===2?2:1);
if(activeCars.length===3)n=2;
for(var k=0;k<n;k++)deliveries.push({car:i,k:k});
});
var stationAccum=[];
var accumulatedLayer=document.createElementNS(NS,"g");
accumulatedLayer.setAttribute("id","stationAccumulated");
layer.insertBefore(accumulatedLayer,layer.querySelector(".tcar"));
cars.forEach(function(car,i){
["un","conf"].forEach(function(st){
if(st==="un"&&cfg.pps&&i!==activeCars[0])return;
if(!cfg.rigs[i].active)return;
var el=document.createElementNS(NS,"g");
el.innerHTML=gemTemplate;el.style.display="none";
accumulatedLayer.appendChild(el);
stationAccum.push({el:el,car:i,station:st,offset:0});
});
});
var loaderBack=document.createElementNS(NS,"g"),loaderFront=document.createElementNS(NS,"g");
loaderBack.setAttribute("id","loaderBack");loaderFront.setAttribute("id","loaderFront");
layer.insertBefore(loaderBack,couplings);
layer.insertBefore(loaderFront,falling);
function makeSvg(parent,tag,attrs,html){
var el=document.createElementNS(NS,tag);
if(attrs)Object.keys(attrs).forEach(function(k){el.setAttribute(k,attrs[k]);});
if(html)el.innerHTML=html;
parent.appendChild(el);return el;
}
var reloadUn=!!(cfg.hasUnconfirmed&&cfg.hasConfirmed&&cfg.poolKnown!==false);
var unReloadCount=reloadUn?(cfg.pps?1:2):0;
var convCar=activeCars.length?activeCars[activeCars.length-1]:-1;
var vaultReload=false;
var vaultSplit=1;
var unDumpEnd=reloadUn?.42:1;
function makeLoader(id,color,dark){
var root=makeSvg(loaderFront,"g",{id:id});
var body=makeSvg(root,"g",{class:"loaderBody"},
"<ellipse cx='-5' cy='13' rx='27' ry='3' fill='#000' opacity='.35'/>"+
"<path d='M-29,-3 L-28,-13 L-13,-15 L-10,-31 L5,-31 L10,-13 L15,-11 L15,7 L-29,7 Z' fill='"+dark+"' stroke='#0d1117' stroke-width='1.4'/>"+
"<path d='M-27,-12 L-12,-15 L15,-11 L15,5 L-27,5 Z' fill='"+color+"'/>"+
"<path d='M-9,-28 L3,-28 L6,-14 L-10,-14 Z' fill='#a9d9ef' stroke='#26313b' stroke-width='1'/>"+
"<path d='M-12,-32 H6' stroke='"+color+"' stroke-width='4' stroke-linecap='round'/>"+
"<path d='M-25,-20 V-12' stroke='#aeb7c2' stroke-width='3'/>"+
"<path d='M-25,-7 H-15 M-25,-3 H-15' stroke='"+dark+"' stroke-width='1.5'/>"+
"<circle cx='-18' cy='6' r='8' fill='#161b22' stroke='#68727d' stroke-width='1.5'/>"+
"<circle cx='-18' cy='6' r='3.5' fill='"+color+"'/>"+
"<circle cx='7' cy='6' r='8' fill='#161b22' stroke='#68727d' stroke-width='1.5'/>"+
"<circle cx='7' cy='6' r='3.5' fill='"+color+"'/>");
var armDark=makeSvg(root,"line",{stroke:"#14191f","stroke-width":6.5,"stroke-linecap":"round"});
var arm=makeSvg(root,"line",{stroke:color,"stroke-width":4,"stroke-linecap":"round"});
var piston=makeSvg(root,"line",{stroke:"#c9d1d9","stroke-width":1.8,"stroke-linecap":"round"});
var bucket=makeSvg(root,"g",{class:"loaderBucket"});
var held=makeSvg(bucket,"g",{class:"loaderHeld"},"<g transform='translate(0,-4) scale(.78)'>"+gemTemplate+"</g>");
makeSvg(bucket,"path",{d:"M-10,-7 L-9,5 L9,6 L12,-4 L8,-5 L6,1 L-5,1 L-6,-7 Z",fill:"#788491",stroke:"#e1e7ed","stroke-width":1.1,"stroke-linejoin":"round"});
return {root:root,body:body,armDark:armDark,arm:arm,piston:piston,bucket:bucket,held:held,id:id};
}
var unLoader=makeLoader("unconfirmedLoader","#f2b632","#9b6c12");
var vaultLoader=makeLoader("vaultLoader","#e88b3c","#96501e");
/* OAK301_STATION_LOADERS_VISIBLE: #trainLayer is display:none, which hid the yellow
Unconfirmed loader and the orange vault loader. Move just those two machines to a
visible overlay with the same pixel coordinate system (legacy trains stay hidden). */
(function oak301MountStationLoaders(){
function mount(){
try{
var L=document.getElementById("trainLayer");
if(!L||!document.body||document.getElementById("oak301StationLoaders"))return;
var svg=document.createElementNS(NS,"svg");
svg.setAttribute("id","oak301StationLoaders");
svg.setAttribute("aria-hidden","true");
svg.style.cssText="position:absolute;left:0;top:0;pointer-events:none;z-index:22;overflow:visible";
document.body.appendChild(svg);
["unconfirmedLoader","vaultLoader"].forEach(function(id){
var e=document.getElementById(id);
if(e)svg.appendChild(e);
});
var sync=function(){
var w=L.getAttribute("width")||L.style.width, h=L.getAttribute("height")||L.style.height;
if(w){svg.setAttribute("width",parseFloat(w));svg.style.width=parseFloat(w)+"px";}
if(h){svg.setAttribute("height",parseFloat(h));svg.style.height=parseFloat(h)+"px";}
};
sync();
setInterval(sync,500);
}catch(e){}
}
if(document.body)setTimeout(mount,0);else document.addEventListener("DOMContentLoaded",mount);
})();
var chutes=cars.map(function(car,i){
var root=makeSvg(loaderFront,"g",{class:"payoutChute",id:"payoutChute"+i});
makeSvg(root,"path",{d:"M-18,-5 V27 M18,-5 V27",fill:"none",stroke:"#596574","stroke-width":2.5,opacity:".75"});
makeSvg(root,"path",{d:"M-19,-7 H19 L16,7 L9,14 H-9 L-16,7 Z",fill:"#364554",stroke:"#c0cbd5","stroke-width":1.2});
makeSvg(root,"path",{d:"M-19,-7 H19",stroke:"#f2cc60","stroke-width":3,"stroke-linecap":"round"});
var held=makeSvg(root,"g",{},"<g transform='translate(0,1) scale(.72)'>"+gemTemplate+"</g>");
var gl=makeSvg(root,"path",{d:"M-10,15 H0",stroke:"#f2cc60","stroke-width":3,"stroke-linecap":"round"});
var gr=makeSvg(root,"path",{d:"M10,15 H0",stroke:"#f2cc60","stroke-width":3,"stroke-linecap":"round"});
return {root:root,held:held,gl:gl,gr:gr};
});
function stationCar(st,i){return G.path.at(G.stops[st]-offsets[i]);}
function loaderSide(x){
return x>=195?1:-1;
}
function loaderPose(car,binY,v,side,repeatIndex){
side=side||loaderSide(car.x);
var bodyX=car.x+side*43;
var floor=binY+13;
var parkX=clamp(car.x+side*68,60,330);
var x=bodyX,by=binY+4,bx=car.x+side*20,tilt=0,held=false;
var pickup=1;
if(v<0){
return {x:parkX,floor:floor,bx:parkX-side*32,by:floor-12,side:side,tilt:0,held:false};
}
if(v<.18){
var a=ease(v/.18);
x=lerp(parkX,bodyX,a);
bx=lerp(parkX-side*32,car.x+side*20,a);
by=lerp(floor-12,binY+4,a);
tilt=lerp(0,-12,a);
}else if(v<.30){
bx=car.x+side*20;
by=binY+4-3*ease((v-.18)/.12);
tilt=lerp(-12,-24,ease((v-.18)/.12));
held=v>=.22;
}else if(v<.55){
var b=ease((v-.30)/.25);
bx=lerp(car.x+side*20,car.x,b);
by=lerp(binY+1,car.y-29,b);
tilt=lerp(-24,-8,b);
held=true;
}else if(v<.86){
var c=(v-.55)/.31;
bx=car.x;by=car.y-29;
tilt=lerp(-8,-105,ease(c/.40));
held=c<.30;
}else{
var d=ease((v-.86)/.14);
x=lerp(bodyX,parkX,d);
bx=lerp(car.x,parkX-side*32,d);
by=lerp(car.y-29,floor-12,d);
tilt=lerp(-105,0,d);
}
void pickup;
return {x:x,floor:floor,bx:bx,by:by,side:side,tilt:tilt,held:held};
}
function oak301bUnconfParkPose(fallbackY){
try{
var stU=document.getElementById("stUnconfirmed");
if(stU){
var bodyR=document.body.getBoundingClientRect();
var scB=bodyR.width>0?bodyR.width/Math.max(1,document.body.offsetWidth):1;
var ur=stU.getBoundingClientRect();
var ux=(ur.left-bodyR.left)/scB, uw=ur.width/scB, ub=(ur.bottom-bodyR.top)/scB;
var splitX=ux+uw*0.48;
var leftMax=ux+44, rightMin=ux+uw-80;
var tw=(window.__mineTW||(window.__mineTW=function(root){try{if(typeof document.createTreeWalker==="function"&&typeof NodeFilter!=="undefined")return document.createTreeWalker(root,NodeFilter.SHOW_TEXT);}catch(e){}var L=[];(function w(n){if(!n)return;if(n.nodeType===3)L.push(n);var c=n.childNodes||[];for(var i=0;i<c.length;i++)w(c[i]);})(root);var k=0;return {nextNode:function(){return k<L.length?L[k++]:null;}};}))(stU);
var tn;
while((tn=tw.nextNode())){
if(!tn.textContent||!tn.textContent.trim())continue;
var rng=(window.__mineRG||(window.__mineRG=function(tn){try{if(typeof document.createRange==="function"){var r=document.createRange();r.selectNodeContents(tn);return r;}}catch(e){}return tn.parentNode||tn;}))(tn);
var tr=rng.getBoundingClientRect();
if(tr.width<=0||tr.height<=0)continue;
var tx=(tr.left-bodyR.left)/scB, trR=(tr.right-bodyR.left)/scB;
if((tx+trR)*0.5<splitX){if(trR>leftMax)leftMax=trR;}
else {if(tx<rightMin)rightMin=tx;}
}
var gap=rightMin-leftMax;
if(gap>=36){
var narrow=gap<90;
var px=narrow?(leftMax+gap*0.58):(leftMax+Math.min(gap*0.45,160));
var fl=ub-2;
var lsU=narrow?0.34:0.46;
var arm=narrow?14:22;
return {x:px,floor:fl,bx:px-arm,by:fl-9,side:1,tilt:0,held:false,ls:lsU};
}
}
}catch(e){}
return {x:185,floor:(fallbackY||200)+12,bx:170,by:(fallbackY||200)+2,side:1,tilt:0,held:false,ls:0.36};
}
function oak301bVaultParkPose(vaultGround){
try{
var stV=document.getElementById("stVault");
var vsvg=document.getElementById("vaultSvg");
if(stV&&vsvg){
var bodyR=document.body.getBoundingClientRect();
var scB=bodyR.width>0?bodyR.width/Math.max(1,document.body.offsetWidth):1;
var vr=stV.getBoundingClientRect();
var vx=(vr.left-bodyR.left)/scB, vw=vr.width/scB, vb=(vr.bottom-bodyR.top)/scB;
var doorR=svgPoint(vsvg,270,158)[0];
var vinfo=stV.querySelector(".vinfo");
var vinfoL=vinfo?(vinfo.getBoundingClientRect().left-bodyR.left)/scB:(doorR+30);
var vgEl=stV.querySelector(".vgauge");
var vgTop=vgEl?(vgEl.getBoundingClientRect().top-bodyR.top)/scB:(vb-8);
var midX=vx+vw*0.5;
var leftMax=vinfoL, rightMin=vx+vw-12;
var tw=(window.__mineTW||(window.__mineTW=function(root){try{if(typeof document.createTreeWalker==="function"&&typeof NodeFilter!=="undefined")return document.createTreeWalker(root,NodeFilter.SHOW_TEXT);}catch(e){}var L=[];(function w(n){if(!n)return;if(n.nodeType===3)L.push(n);var c=n.childNodes||[];for(var i=0;i<c.length;i++)w(c[i]);})(root);var k=0;return {nextNode:function(){return k<L.length?L[k++]:null;}};}))(stV);
var tn;
while((tn=tw.nextNode())){
if(!tn.textContent||!tn.textContent.trim())continue;
var rng=(window.__mineRG||(window.__mineRG=function(tn){try{if(typeof document.createRange==="function"){var r=document.createRange();r.selectNodeContents(tn);return r;}}catch(e){}return tn.parentNode||tn;}))(tn);
var tr=rng.getBoundingClientRect();
if(tr.width<=0||tr.height<=0)continue;
var tx=(tr.left-bodyR.left)/scB, trR=(tr.right-bodyR.left)/scB;
if(trR<midX+40&&tx<vinfoL+140){if(trR>leftMax)leftMax=trR;}
else if(tx>midX-40){if(tx<rightMin)rightMin=tx;}
}
var textGap=rightMin-leftMax;
if(textGap>=110){
var px=leftMax+52;
var fl=Math.min(vb-5,vgTop-2);
return {x:px,floor:fl,bx:px-20,by:fl-10,side:1,tilt:0,held:false,ls:0.44};
}
var bayW=vinfoL-doorR;
if(bayW>=26){
var px2=doorR+bayW*0.56;
var fl2=vb-3;
return {x:px2,floor:fl2,bx:px2-10,by:fl2-8,side:1,tilt:0,held:false,ls:0.32};
}
}
}catch(e){}
var flF=vaultGround+8;
return {x:142,floor:flF,bx:131,by:flF-9,side:1,tilt:0,held:false,ls:0.34};
}
function drawLoader(l,p,enabled){
show(l.root,true);
var dir=-p.side;
var ls=(p&&p.ls)?p.ls:(l.id==="unconfirmedLoader"?.48:.50);
l.body.setAttribute("transform","translate("+p.x.toFixed(2)+","+(p.floor-14*ls).toFixed(2)+") scale("+(dir*ls)+","+ls+")");
var ax=p.x+dir*8,ay=p.floor-26;
setLine(l.armDark,ax,ay,p.bx,p.by);
setLine(l.arm,ax,ay,p.bx,p.by);
setLine(l.piston,ax,ay+6,(ax+p.bx)/2,(ay+p.by)/2+3);
l.bucket.setAttribute("transform","translate("+p.bx.toFixed(2)+","+p.by.toFixed(2)+") rotate("+(-dir*0+(p.side>0?-p.tilt:p.tilt)).toFixed(1)+")");
show(l.held,!!(enabled&&p.held));
}
function unLoaderTime(f){
if(!reloadUn||f<T.un||f>=T.toConf)return -1;
var u=(f-T.un)/(T.toConf-T.un);
if(u<unDumpEnd)return -1;
return (u-unDumpEnd)/(1-unDumpEnd);
}
var baseBinUn=Array.prototype.slice.call(document.querySelectorAll("#binUn .bingem"));
var baseBinConf=Array.prototype.slice.call(document.querySelectorAll("#binConf .bingem"));
var baseVaultGems=Array.prototype.slice.call(document.querySelectorAll(".vaultbase"));
function confAccumTotal(){
return stationAccum.filter(function(item){return item.station==="conf";}).length;
}
function payoutCount(i){
return cfg.rigs[i].active&&cfg.payout?deliveries.filter(function(d){return d.car===i;}).length:0;
}
function payoutStart(p,n){
var span=.96/Math.max(1,n);
return .02+p*span;
}
function payoutSpan(n){return .96/Math.max(1,n);}
var director={forceF:null,visitBtc:false,cold:false,convert:false};
function render(time){
if(!G)measure();
used=0;soundFrame={};
time=Math.max(0,time||0);
var cycle=Math.floor(time/C),t=time-cycle*C,f=t/C;
if(director.forceF!=null){f=director.forceF;t=f*C;cycle=0;}
visitBtc=!!director.visitBtc;
var coldOn=!!director.cold;
vaultReload=!!(director.visitBtc&&director.convert&&cfg.payout&&cfg.vaultKnown&&convCar>=0);
vaultSplit=vaultReload?.78:1;
var ph=active?phaseAt(f):{name:"parked",u:0};
var name=ph.name,u=ph.u;
var S=G.stops;
var head=G.locoHome,positions=[],vehicleS=[];
function carDuring(headValue){
return cars.map(function(c,i){return headValue-offsets[i];});
}
if(name==="load"){
head=G.locoHome;
}else if(name==="toUn"){
head=lerp(G.locoHome,S.un,trapProfile(u));
}else if(name==="un")head=S.un;
else if(name==="toConf")head=lerp(S.un,S.conf,trapProfile(u));
else if(name==="conf")head=S.conf;
else if(name==="toPay")head=lerp(S.conf,S.pay,trapProfile(u));
else if(name==="pay")head=S.pay;
else if(name==="toVault"){
var first=activeCars.length?G.vaultCarStops[activeCars[0]]:S.vault;
head=lerp(S.pay,cfg.payout?first:S.vault,trapProfile(u));
}else if(name==="vault"){
var uv=clamp(u/vaultSplit,0,1);
var nv=Math.max(1,activeCars.length),idx=Math.min(nv-1,Math.floor(uv*nv)),local=(uv*nv)-idx;
if(activeCars.length){
var cur=G.vaultCarStops[activeCars[idx]];
var next=idx+1<nv?G.vaultCarStops[activeCars[idx+1]]:cur;
head=local<.82?cur:lerp(cur,next,ease((local-.82)/.18));
}else head=S.vault;
if(!cfg.payout)head=S.vault;
}else if(name==="toBtc"){
var endV=activeCars.length&&cfg.payout?G.vaultCarStops[activeCars[activeCars.length-1]]:S.vault;
head=visitBtc&&cfg.payout?lerp(endV,S.btc,trapProfile(u)):endV;
}else if(name==="btc"){
head=visitBtc&&cfg.payout?S.btc:(activeCars.length&&cfg.payout?G.vaultCarStops[activeCars[activeCars.length-1]]:S.vault);
}else if(name==="toTangem"){
head=cfg.payout?lerp(S.btc,S.tangem,trapProfile(u)):S.vault;
}else if(name==="tangem"){
head=cfg.payout?S.tangem:S.vault;
}else if(name==="back"){
var endS=coldOn&&cfg.payout?S.tangem:(visitBtc&&cfg.payout?S.btc:(activeCars.length&&cfg.payout?G.vaultCarStops[activeCars[activeCars.length-1]]:S.vault));
head=lerp(endS,G.locoHome,trapProfile(u));
}else if(name==="parked"){
head=G.locoHome;
}
if(active&&!cfg.payout&&f>=T.toVault){
var backU=clamp((f-T.toVault)/(1-T.toVault),0,1);
head=lerp(S.pay,G.locoHome,trapProfile(backU));
}
vehicleS=carDuring(head);
function orient(el,p){
var right=p.fx>.35;
el.setAttribute("transform","translate("+p.x.toFixed(2)+","+p.y.toFixed(2)+") scale("+(right?TRAIN_SCALE:-TRAIN_SCALE)+","+TRAIN_SCALE+")");
return right?1:-1;
}
var locoPos=G.path.at(head);
orient(loco,locoPos);
var deliveredNow=0;
var vaultFlash=0;
var counts=[];
cars.forEach(function(car,i){
var r=cfg.rigs[i],e=ex[i],cp=G.path.at(vehicleS[i]);
positions.push(cp);
var dir=orient(car,cp);
car.querySelector(".carlabel").setAttribute("transform",dir<0?"scale(-1,1)":"");
var slots=[false,false,false,false,false];
var gate=0,tip=0;
var sink=0;
if(r.active&&active){
var period=clamp(2.15/Math.sqrt(Math.max(.1,r.hr)),1.2,3.6);
if(period>loadDur*.98)period=loadDur*.98;
var landed=0;
var rest={x:105,y:62,gem:false,tilt:0,jaw:35};
var phasesDrop=[.69,.735];
for(var n=0;n*period<loadDur;n++){
for(var k=0;k<2;k++){
var release=(n+phasesDrop[k])*period;
var fall=Math.min(.62,period*.30);
var land=release+fall;
if(land>loadDur)continue;
if(t>=land)landed++;
}
}
var visible=Math.min(5,landed);
for(var j=0;j<visible;j++)slots[j]=true;
var pose=rest;
if(name==="load")pose=excavatorPose(e,(t%period)/period);
else if(name==="toUn"){
var before=excavatorPose(e,(loadDur%period)/period),z=ease(u*2.5);
pose={x:lerp(before.x,rest.x,z),y:lerp(before.y,rest.y,z),tilt:lerp(before.tilt,0,z),jaw:lerp(before.jaw,35,z),gem:false};
}
drawEx(e,pose);
var lead=activeCars[0]===i;
var fee=cfg.hasUnconfirmed&&lead;
if(f>=T.un){
var unU=name==="un"?u:(f>T.un?1:0);
if(name==="un"){
if(cfg.pps||!cfg.hasUnconfirmed){
if(fee){
var feeU=unU/unDumpEnd;
gate=opening(feeU,.08,.95);
var fu=(feeU-.22)/.68;
if(fu>=0){slots[0]=false;slots=compact(slots);}
drop(cp.x,cp.y+8,G.unBin.y+G.unBin.h*.55,fu,0,false,.72,'fee-'+i,'gem');
}
}else{
gate=opening(unU,.08,.88);
}
}
}
var depositPhase=(cfg.pps||(!cfg.hasUnconfirmed&&cfg.hasConfirmed))?"conf":"un";
if(!cfg.pps&&cfg.hasUnconfirmed&&lead){
}
var depStart=T[depositPhase];
var depEnd=depositPhase==="conf"?T.toPay:T.toConf;
if(f>=depStart&&f<T.pay){
var du=clamp((f-depStart)/(depEnd-depStart),0,1);
if(depositPhase==="un")du=clamp(du/unDumpEnd,0,1);
var count=Math.min(5,landed);
var carry=count;
if(cfg.pps&&fee)carry=Math.max(0,count-1);
if(cfg.pps&&reloadUn&&lead)carry=Math.min(5,carry+unReloadCount);
var bin=depositPhase==="conf"?G.confBin:G.unBin;
gate=opening(du,.05,.92);
slots=[false,false,false,false,false];
var remaining=0;
for(var q=0;q<carry;q++){
var st=.12+q*.10;
var fu2=(du-st)/.38;
if(fu2<0)remaining++;
else if(fu2<1){
var ox=[-10,10,0,-5,5][q];
if(cfg.poolKnown!==false)drop(cp.x+ox,cp.y+7,bin.y+bin.h*.55,fu2,q+i,false,.9,'dep-'+i+'-'+q,'gem');
}
}
for(var zq=0;zq<remaining;zq++)slots[zq]=true;
}else if(f>=T.un&&f<depStart){
var carried=Math.min(5,landed)-(cfg.pps&&fee?1:0);
slots=[false,false,false,false,false];
for(var c0=0;c0<carried;c0++)slots[c0]=true;
}
if(reloadUn&&lead&&f>=T.un&&f<T.pay){
var lu=f>=T.toConf?1:Math.max(0,unLoaderTime(f));
for(var rk=0;rk<unReloadCount;rk++){
var rv=clamp(lu*unReloadCount-rk,0,1);
var releaseU=.55+.31*.30;
var rf=(rv-releaseU)/(.88-releaseU);
if(lu>0&&rf>=0){
if(rf<1){
drop(cp.x,cp.y-29,cp.y-11,rf,rk,false,.85,'unload-'+i+'-'+rk,'gem');
}else{
var free=slots.indexOf(false);
if(free>=0)slots[free]=true;
}
}
}
if(depositPhase==="un"&&f>=T.conf){
var cu=clamp((f-T.conf)/(T.toPay-T.conf),0,1);
gate=opening(cu,.05,.92);
slots=[false,false,false,false,false];
for(var ck=0;ck<unReloadCount;ck++){
var cf=(cu-(.12+ck*.18))/.43;
if(cf<0)slots[ck]=true;
else if(cf<1)drop(cp.x+(ck?10:-10),cp.y+7,G.confBin.y+G.confBin.h*.55,cf,ck,false,.9,'nonpps-'+i+'-'+ck,'gem');
}
}
}
if(f>=T.pay){
slots=[false,false,false,false,false];
if(cfg.payout){
var mine=deliveries.filter(function(d){return d.car===i;});
var conv=vaultReload&&i===convCar;
var totalPay=mine.length;
for(var p=0;p<totalPay;p++){
var pu=clamp((f-T.pay)/(T.toVault-T.pay),0,1);
var pv=(pu-payoutStart(p,totalPay))/payoutSpan(totalPay);
var px=cp.x+[-6,6,0,-6,6][p];
var chuteBottom=G.pay.cy-25;
if(pv>=0&&pv<.30){
drop(px,G.confBin.y+G.confBin.h*.65,chuteBottom-12,pv/.30,p+i,false,.75,'hopper-'+i+'-'+p,'none');
}else if(pv>=.43&&pv<.91){
drop(px,chuteBottom+1,cp.y-11,(pv-.43)/.48,p+i,false,.95,'pay-'+i+'-'+p,'gem');
}else if(pv>=.91)slots[p]=true;
}
if(f>=T.vault){
var order=activeCars.indexOf(i),nv2=activeCars.length;
var vu=clamp((f-T.vault)/(T.toBtc-T.vault),0,1);
var localV=clamp(clamp(vu/vaultSplit,0,1)*nv2-order,0,1);
if(f>=T.toBtc)localV=1;
gate=localV>0&&localV<1?opening(localV,.04,.82):0;
tip=0; // Bottom-dump gates release the gems straight down.
for(var m=0;m<mine.length;m++){
var ms=.14+m*.17;
var mf=(localV-ms)/.43;
if(mf>=0)slots[m]=false;
var deliveryIndex=deliveries.indexOf(mine[m]);
var extraIndex=(cycle*deliveries.length+deliveryIndex)-(vaultReload?cycle:0);
var stored=extraIndex<extras.length?extras[extraIndex]:null;
var target=stored?stored._screen:surfacePoint(deliveryIndex);
var releaseX=cp.x+[-8,8,0,-4,4][m%5];
if(mf>=0&&mf<1)drop(releaseX,cp.y+7,Math.max(cp.y+7,target[1]),mf,m+i,false,1,'vault-'+i+'-'+m,'vault');
if(mf>=1)deliveredNow++;
}
if(conv){
var ci=mine.length;
var overallVault=clamp((f-T.vault)/(T.toBtc-T.vault),0,1);
var vv=f>=T.toBtc?1:clamp((overallVault-vaultSplit)/(1-vaultSplit),0,1);
var vRelease=.55+.31*.30;
var vFall=(vv-vRelease)/(.88-vRelease);
if(vFall>=0&&vFall<1)drop(cp.x,cp.y-29,cp.y-11,vFall,2,false,.85,'vaultload-'+i,'gem');
if(vFall>=1)slots[ci]=true;
if(f>=T.btc){
var bu=clamp((f-T.btc)/(T.back-T.btc),0,1);
gate=opening(bu,.04,.65);
if(bu>=.15)slots[ci]=false;
drop(cp.x,cp.y+7,G.trough.cy,(bu-.15)/.36,1,false,.95,'btc-'+i,'coin');
}
}
}
}
}
}else{
drawEx(e,{x:116,y:84,gem:false,tilt:-30,jaw:35});
}
var carCoins=car.querySelector(".carcoins");
var carryingCoins=false;
if(coldOn&&cfg.payout&&active&&convCar>=0&&i===convCar){
if(f>=T.btc&&f<T.toTangem){
var coldLoad=clamp((f-T.btc)/(T.toTangem-T.btc),0,1);
var loadStart=director.convert?.70:.15;
var coldU=(coldLoad-loadStart)/(.96-loadStart);
carryingCoins=coldU>=1;
}else if(f>=T.toTangem&&f<T.tangem){
carryingCoins=true;
}else if(f>=T.tangem&&f<T.back){
var coldDump=clamp((f-T.tangem)/(T.back-T.tangem),0,1);
carryingCoins=coldDump<.15;
gate=opening(coldDump,.04,.80);
for(var cc=0;cc<3;cc++){
var cu=(coldDump-.15-cc*.12)/.40;
drop(cp.x+(cc-1)*9,cp.y+7,G.tangemSafe.y+9,cu,cc,true,.9,'tangem-'+i+'-'+cc,'coin');
}
}
}
if(carCoins)show(carCoins,carryingCoins);
var loadCount=slots.filter(Boolean).length;
sink=loadCount/5*3.2;
car.querySelector(".body").setAttribute("transform","translate(0,"+sink.toFixed(2)+")");
car.querySelector(".tip").setAttribute("transform","rotate("+tip.toFixed(2)+" 0 9)");
car.querySelector(".gateL").setAttribute("transform","rotate("+(-68*gate).toFixed(1)+" -14 9)");
car.querySelector(".gateR").setAttribute("transform","rotate("+(68*gate).toFixed(1)+" 14 9)");
Array.prototype.forEach.call(car.querySelectorAll(".loadgem"),function(g){
show(g,slots[Number(g.getAttribute("data-load"))]);
});
counts.push(loadCount);
});
var unTime=active?unLoaderTime(f):-1;
var unPicked=0,payPicked=0;
if(active&&reloadUn&&f>=T.un){
var fullU=f>=T.toConf?1:Math.max(0,unTime);
for(var uk=0;uk<unReloadCount;uk++){
var uvv=clamp(fullU*unReloadCount-uk,0,1);
if(uvv>=.22)unPicked++;
}
}
if(active&&cfg.payout&&f>=T.pay){
var payU=clamp((f-T.pay)/(T.toVault-T.pay),0,1);
cars.forEach(function(car,i){
var n=payoutCount(i);
for(var k=0;k<n;k++)if(payU>=payoutStart(k,n)+payoutSpan(n)*.02)payPicked++;
});
}
var unAccumCount=0,confAccumCount=0;
stationAccum.forEach(function(item){
var visible=false;
if(active){
var st=item.station;
if(st==="un"&&cfg.hasUnconfirmed&&cfg.pps){
visible=f>=T.un+(T.toConf-T.un)*unDumpEnd*.9;
}else{
var dep=(cfg.pps||(!cfg.hasUnconfirmed&&cfg.hasConfirmed))?"conf":"un";
if(st===dep&&cfg.poolKnown!==false&&cfg.rigs[item.car].active){
var end=dep==="conf"?T.toPay:T.toConf;
var endPart=dep==="un"?unDumpEnd:1;
visible=f>=T[dep]+(end-T[dep])*.8*endPart;
}
}
if(visible&&item.station==="un"){
if(unAccumCount<unPicked)visible=false;
unAccumCount++;
}else if(visible&&item.station==="conf"){
if(payPicked>0&&confAccumCount<Math.ceil(payPicked*confAccumTotal()/Math.max(1,deliveries.length)))visible=false;
confAccumCount++;
}
if(f>=T.toVault&&item.station==="conf"&&cfg.payout)visible=false;
}
show(item.el,visible);
if(visible){
var stop=item.station;
var pos=stationCar(stop,item.car);
var bin=stop==="un"?G.unBin:G.confBin;
item.el.setAttribute("transform","translate("+(pos.x+item.offset).toFixed(2)+","+(bin.y+bin.h*.5).toFixed(2)+") scale(.8)");
}
});
var resetBins=!active||f>=.985;
var unBaseRemove=resetBins?0:Math.max(0,unPicked-unAccumCount);
var confBaseRemove=resetBins?0:payPicked;
baseBinUn.forEach(function(g,i){show(g,i<baseBinUn.length-unBaseRemove);});
baseBinConf.forEach(function(g,i){show(g,true);});
chutes.forEach(function(ch,i){
var enabled=!!cfg.rigs[i].active && active && name==="pay";
show(ch.root,enabled);
if(!enabled)return;
var pos=stationCar("pay",i);
var top=pos.y-7;
ch.root.setAttribute("transform","translate("+pos.x.toFixed(2)+","+top.toFixed(2)+") scale(.48,.48)");
var held=false,opened=0;
if(active&&cfg.payout&&f>=T.pay&&f<T.toVault){
var n=payoutCount(i),pu=(f-T.pay)/(T.toVault-T.pay);
for(var k=0;k<n;k++){
var v=(pu-payoutStart(k,n))/payoutSpan(n);
if(v>=.30&&v<.43)held=true;
if(v>=.32&&v<.94)opened=Math.max(opened,opening(v,.32,.94));
}
}
show(ch.held,held);
ch.gl.setAttribute("transform","rotate("+(-65*opened).toFixed(1)+" -10 15)");
ch.gr.setAttribute("transform","rotate("+(65*opened).toFixed(1)+" 10 15)");
});
if(activeCars.length){
var unCar=stationCar("un",activeCars[0]);
var unV=-1;
if(unTime>=0){
var unit=Math.min(unReloadCount-1,Math.floor(unTime*unReloadCount));
unV=clamp(unTime*unReloadCount-unit,0,1);
}
var up=(active&&unTime>=0&&unV>=0)?loaderPose(unCar,G.unBin.cy,unV,loaderSide(unCar.x)):oak301bUnconfParkPose(G.unBin.cy);
if(active&&unTime>=0&&unV>=0)up.floor=G.unBin.b-1;
drawLoader(unLoader,up,active&&unTime>=0);
var vaultCar=convCar>=0?G.path.at(G.vaultCarStops[convCar]-offsets[convCar]):G.path.at(S.vault);
var vaultV=-1;
if(active&&vaultReload&&f>=T.vault&&f<T.toBtc){
var vaultU=(f-T.vault)/(T.toBtc-T.vault);
if(vaultU>=vaultSplit)vaultV=clamp((vaultU-vaultSplit)/(1-vaultSplit),0,1);
}
var vaultGround=svgPoint(vaultSvg,187,143)[1];
var vp=(active&&vaultReload&&vaultV>=0)?loaderPose(vaultCar,vaultGround-2,vaultV,-1):oak301bVaultParkPose(vaultGround);
if(active&&vaultReload&&vaultV>=0)vp.floor=vaultGround+8;
drawLoader(vaultLoader,vp,active&&vaultReload);
}else{
var parkedUn=stationCar("un",0),parkedVault=G.path.at(S.vault);
drawLoader(unLoader,oak301bUnconfParkPose(G.unBin.cy),false);
var idleVault=oak301bVaultParkPose(svgPoint(vaultSvg,187,143)[1]);
drawLoader(vaultLoader,idleVault,vaultReload);
}
var totalDelivered=active?cycle*deliveries.length+deliveredNow:0;
var vaultPicked=false;
if(active&&vaultReload&&f>=T.vault){
var vaultFraction=(f-T.vault)/(T.toBtc-T.vault);
vaultPicked=vaultFraction>=vaultSplit+(1-vaultSplit)*.22;
}
var removedVault=active&&vaultReload?cycle+(vaultPicked?1:0):0;
var visibleVault=Math.min(Math.max(0,totalDelivered-removedVault),extras.length);
var removeVaultExtra=false;
extras.forEach(function(el,i){show(el,i<visibleVault);});
var links="";
var chain=[head].concat(vehicleS.slice().reverse());
for(var v=0;v<chain.length-1;v++){
var front=chain[v],back=chain[v+1],dpath="";
var steps=Math.max(1,Math.ceil(Math.abs(front-back)/16));
for(var k2=0;k2<=steps;k2++){
var p2=G.path.at(lerp(back+16,front-17,k2/steps));
dpath+=(k2?"L":"M")+p2.x.toFixed(1)+","+p2.y.toFixed(1);
}
links+="<path d='"+dpath+"' fill='none' stroke='#9aa4ae' stroke-width='1.8'/>";
}
couplings.innerHTML=links;
var moving=/^to|back/.test(name);
loco.classList.toggle("moving",moving);
layer.classList.toggle("running",moving);
var current=stationEls[name]?name:null;
if(current!==lastStation){
if(lastStation)stationEls[lastStation].classList.remove("activeStation");
if(current)stationEls[current].classList.add("activeStation");
lastStation=current;
}
for(var h=used;h<pool.length;h++)show(pool[h].el,false);
var convertedCoins=document.getElementById("counterCoins");
if(convertedCoins){
var coinShown=!!(director.convert&&active&&cfg.payout&&
(f>=T.btc+(T.toTangem!=null&&coldOn?T.toTangem-T.btc:T.back-T.btc)*.55||
(cycle>0&&director.convert)));
if(coldOn&&f>=T.toTangem)coinShown=false;
if(coldOn&&!director.convert&&f<T.toTangem)coinShown=true;
show(convertedCoins,coinShown);
}
var arrived=document.getElementById("tangemArrived");
if(arrived)show(arrived,!!(coldOn&&active&&cfg.payout&&f>=T.tangem+(T.back-T.tangem)*.55));
currentPose={head:head,cars:vehicleS.slice()};
state={time:time,cycle:C,phase:name,counts:counts,loco:[locoPos.x,locoPos.y],
cars:positions.map(function(p){return [p.x,p.y];}),
vaultBase:document.querySelectorAll(".vaultbase").length,
vaultAdded:visibleVault,particles:used,peakParticles:peak};
updateSound(time);
return state;
}
function compact(slots){
var n=0;for(var i=1;i<slots.length;i++)if(slots[i])n++;
var out=[false,false,false,false,false];
for(var j=0;j<n;j++)out[j]=true;
return out;
}
function opening(u,a,b){
if(u<a||u>b)return 0;
var edge=Math.min(.12,(b-a)/3);
if(u<a+edge)return ease((u-a)/edge);
if(u>b-edge)return ease((b-u)/edge);
return 1;
}
function surfacePoint(i){
if(extras.length){
var el=extras[extras.length-1-(i%3)];
if(el&&el._screen)return el._screen;
}
return [G.center[0],G.vy+45];
}
var started=null,manual=false;
var soundEnabled=false,audioClosed=false,actx=null,master=null,engineGain=null,engineOsc=null,engineOsc2=null;
var noiseBuffer=null,voices=[],soundCounts={},maxVoices=10,peakVoices=0;
var soundKey="farmMineSoundEnabled",storageWorks=false;
var soundFrame={},previousDrops={},previousSound=null;
var chugTimer=0,railDistance=0;
try{
soundEnabled=window.localStorage.getItem(soundKey)==="1";
storageWorks=true;
}catch(e){storageWorks=false;}
var soundButton=document.createElement("button");
soundButton.type="button";soundButton.id="mineSound";soundButton.className="sound-toggle";
var soundBadge=document.createElement("span");
soundBadge.id="mineSoundBadge";
soundBadge.className="sound-badge";
var closeLink=document.querySelector(".hd .x");
if(closeLink){
var actions=document.createElement("div");actions.className="mine-head-actions";
closeLink.parentNode.insertBefore(actions,closeLink);
actions.appendChild(soundBadge);actions.appendChild(soundButton);actions.appendChild(closeLink);
}else{document.body.appendChild(soundBadge);document.body.appendChild(soundButton);}
var silentAudioEl=null;
function makeSilentWavUri(){
var n=8000,hdr=[82,73,70,70,(36+n)&255,((36+n)>>8)&255,0,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,64,31,0,0,64,31,0,0,1,0,8,0,100,97,116,97,n&255,(n>>8)&255,0,0];
var s="";
for(var i=0;i<hdr.length;i++)s+=String.fromCharCode(hdr[i]);
for(var j=0;j<n;j++)s+=String.fromCharCode(128);
return "data:audio/wav;base64,"+btoa(s);
}
var SILENT_WAV=makeSilentWavUri();
function ensureSilentAudio(){
try{
if(!silentAudioEl){
silentAudioEl=document.createElement("audio");
silentAudioEl.src=SILENT_WAV;
silentAudioEl.loop=true;
silentAudioEl.preload="auto";
silentAudioEl.setAttribute("playsinline","");
silentAudioEl.setAttribute("webkit-playsinline","");
silentAudioEl.muted=false;
silentAudioEl.volume=0.01;
}
var p=silentAudioEl.play();
if(p&&p.catch)p.catch(function(){});
}catch(e){}
}
function pauseSilentAudio(){
try{if(silentAudioEl)silentAudioEl.pause();}catch(e){}
}
function updateSoundButton(){
var running=!!(soundEnabled&&actx&&actx.state==="running");
var waiting=!!(soundEnabled&&!running);
soundButton.textContent=soundEnabled?"\uD83D\uDD0A":"\uD83D\uDD07";
soundButton.setAttribute("aria-pressed",soundEnabled?"true":"false");
soundButton.setAttribute("aria-label",soundEnabled?(waiting?"Tap again to start sound":"Mute sound effects"):"Turn sound effects on");
soundButton.title=soundButton.getAttribute("aria-label");
if(running){
soundBadge.textContent="\uD83D\uDD0A on";
soundBadge.className="sound-badge on";
}else if(waiting){
soundBadge.textContent="tap again";
soundBadge.className="sound-badge retry";
}else{
soundBadge.textContent="off";
soundBadge.className="sound-badge";
}
}
function saveSound(){
try{
window.localStorage.setItem(soundKey,soundEnabled?"1":"0");
storageWorks=window.localStorage.getItem(soundKey)===(soundEnabled?"1":"0");
}catch(e){storageWorks=false;}
}
function canSound(){
return soundEnabled&&!audioClosed&&!document.hidden&&actx&&actx.state==="running";
}
function createAudio(){
if(actx)return true;
var AC=window.AudioContext||window.webkitAudioContext;
if(!AC)return false;
try{
actx=new AC();
var compressor=actx.createDynamicsCompressor();
compressor.threshold.value=-18;compressor.knee.value=12;compressor.ratio.value=6;
compressor.attack.value=.003;compressor.release.value=.18;
master=actx.createGain();master.gain.value=.65;
master.connect(compressor);compressor.connect(actx.destination);
noiseBuffer=actx.createBuffer(1,Math.floor(actx.sampleRate*.8),actx.sampleRate);
var data=noiseBuffer.getChannelData(0);
for(var i=0;i<data.length;i++)data[i]=Math.random()*2-1;
engineGain=actx.createGain();engineGain.gain.value=0;
var filter=actx.createBiquadFilter();filter.type="lowpass";filter.frequency.value=240;
engineOsc=actx.createOscillator();engineOsc.type="sawtooth";engineOsc.frequency.value=48;
engineOsc2=actx.createOscillator();engineOsc2.type="triangle";engineOsc2.frequency.value=73;
engineOsc.connect(filter);engineOsc2.connect(filter);filter.connect(engineGain);engineGain.connect(master);
engineOsc.start();engineOsc2.start();
try{
actx.onstatechange=function(){
if(soundEnabled&&!audioClosed&&!document.hidden&&(actx.state==="interrupted"||actx.state==="suspended")){
try{var pr=actx.resume();if(pr&&pr.then)pr.then(updateSoundButton,updateSoundButton);}catch(e){}
}
updateSoundButton();
};
}catch(e){}
return true;
}catch(e){
try{if(actx)actx.close();}catch(_e){}
actx=null;return false;
}
}
function unlockAudio(){
if(!soundEnabled||audioClosed||document.hidden)return;
ensureSilentAudio();
if(!createAudio())return;
try{
if(actx.state==="suspended"||actx.state==="interrupted"){
var promise=actx.resume();
if(promise&&promise.then)promise.then(updateSoundButton,updateSoundButton);
}
}catch(e){}
try{
var silent=actx.createBuffer(1,1,22050);
var src=actx.createBufferSource();
src.buffer=silent;
src.connect(actx.destination);
src.start(0);
}catch(e){}
updateSoundButton();
}
function finishVoice(v){
var i=voices.indexOf(v);
if(i>=0)voices.splice(i,1);
try{v.gain.disconnect();}catch(e){}
}
function voice(duration,volume,priority){
if(!canSound())return null;
if(voices.length+(typeof solarHums!=="undefined"?Object.keys(solarHums).length:0)>=maxVoices){
if(!priority)return null;
var old=voices.find(function(v){return v.background;})||voices.find(function(v){return !v.priority;});
if(!old)return null;
try{old.sources.forEach(function(src){src.stop();});}catch(e){}
finishVoice(old);
}
var now=actx.currentTime;
var g=actx.createGain();
g.gain.setValueAtTime(.0001,now);
g.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),now+.008);
g.gain.exponentialRampToValueAtTime(.0001,now+duration);
g.connect(master);
var v={gain:g,sources:[],priority:!!priority,remaining:0};
voices.push(v);peakVoices=Math.max(peakVoices,voices.length+(typeof solarHums!=="undefined"?Object.keys(solarHums).length:0));
return v;
}
function startSource(v,src,duration){
v.sources.push(src);v.remaining++;
src.onended=function(){
try{src.disconnect();}catch(e){}
v.remaining--;
if(v.remaining<=0)finishVoice(v);
};
src.start(actx.currentTime);
src.stop(actx.currentTime+duration+.02);
}
function tone(freq,duration,volume,type,endFreq,delay,priority){
if(!canSound())return;
var v=voice(duration+(delay||0),volume,priority);
if(!v)return;
var now=actx.currentTime,d=delay||0;
if(d){
v.gain.gain.cancelScheduledValues(now);
v.gain.gain.setValueAtTime(.0001,now);
v.gain.gain.setValueAtTime(.0001,now+d);
v.gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),now+d+.008);
v.gain.gain.exponentialRampToValueAtTime(.0001,now+d+duration);
}
var o=actx.createOscillator();o.type=type||"sine";
o.frequency.setValueAtTime(freq,now+d);
if(endFreq)o.frequency.exponentialRampToValueAtTime(endFreq,now+d+duration);
o.connect(v.gain);startSource(v,o,duration+d);
}
function noise(duration,volume,freq,type,delay,priority){
if(!canSound())return;
var d=delay||0,v=voice(duration+d,volume,priority);
if(!v)return;
if(d){
var now=actx.currentTime;
v.gain.gain.cancelScheduledValues(now);
v.gain.gain.setValueAtTime(.0001,now);
v.gain.gain.setValueAtTime(.0001,now+d);
v.gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),now+d+.008);
v.gain.gain.exponentialRampToValueAtTime(.0001,now+d+duration);
}
var src=actx.createBufferSource();src.buffer=noiseBuffer;
var f=actx.createBiquadFilter();f.type=type||"bandpass";f.frequency.value=freq;f.Q.value=.9;
src.connect(f);f.connect(v.gain);
src.addEventListener("ended",function(){try{f.disconnect();}catch(e){}});
startSource(v,src,duration+d);
}
var soundLastPick={};
function pickVariant(kind,n){
var idx=Math.floor(Math.random()*n);
if(n>1&&soundLastPick[kind]===idx)idx=(idx+1+Math.floor(Math.random()*(n-1)))%n;
soundLastPick[kind]=idx;
return idx;
}
function rnd(a,b){return a+Math.random()*(b-a);}
var ambientNode=null,ambientGain=null,ambientTimer=null;
function stopAmbient(){
if(ambientTimer){clearInterval(ambientTimer);ambientTimer=null;}
if(ambientNode){try{ambientNode.stop();ambientNode.disconnect();}catch(e){} ambientNode=null;}
if(ambientGain){try{ambientGain.disconnect();}catch(e){} ambientGain=null;}
}
function ensureAmbient(){
if(!canSound()||ambientGain)return;
try{
var isNight=!!(cfg.solar&&cfg.solar.night);
ambientGain=actx.createGain();
ambientGain.gain.setValueAtTime(0.0001,actx.currentTime);
ambientGain.gain.linearRampToValueAtTime(isNight?0.011:0.014,actx.currentTime+0.8);
ambientGain.connect(master);
if(!isNight){
var src=actx.createBufferSource();
src.buffer=noiseBuffer;src.loop=true;
var flt=actx.createBiquadFilter();
flt.type="bandpass";flt.frequency.value=340;flt.Q.value=0.7;
src.connect(flt);flt.connect(ambientGain);
src.start();
ambientNode=src;
ambientTimer=setInterval(function(){
if(!canSound()||!ambientGain)return;
try{
var now=actx.currentTime;
flt.frequency.setTargetAtTime(rnd(240,520),now,0.9);
ambientGain.gain.setTargetAtTime(rnd(0.008,0.018),now,0.9);
}catch(e){}
},1800);
}else{
ambientTimer=setInterval(function(){
if(!canSound()||!ambientGain)return;
if(Math.random()<0.42)return;
try{
var now=actx.currentTime;
var base=rnd(3850,4550);
var pulses=2+Math.floor(Math.random()*3);
for(var k=0;k<pulses;k++){
var st=now+k*rnd(0.055,0.072);
var o=actx.createOscillator();
var g=actx.createGain();
o.type="sine";o.frequency.setValueAtTime(base,st);
g.gain.setValueAtTime(0.0001,st);
g.gain.exponentialRampToValueAtTime(rnd(0.009,0.016),st+0.012);
g.gain.exponentialRampToValueAtTime(0.0001,st+0.042);
o.connect(g);g.connect(ambientGain);
o.start(st);o.stop(st+0.05);
}
}catch(e){}
},1350);
}
}catch(e){}
}
function playSound(kind){
if(!canSound())return;
ensureAmbient();
soundCounts[kind]=(soundCounts[kind]||0)+1;
if((kind==="chug"||kind==="rail"||kind==="trackClank")&&voices.length>=7)return;
var pitch=rnd(0.88,1.14);
var vol=rnd(0.85,1.15);
var jit=rnd(0,0.025);
var v=0;
if(kind==="beamZap"){
v=pickVariant(kind,3);
if(v===0){
tone(175*pitch,0.42,0.032*vol,"sine",540*pitch,jit);
tone(350*pitch,0.36,0.018*vol,"triangle",780*pitch,jit+0.04);
}else if(v===1){
noise(0.09,0.048*vol,2600*pitch,"bandpass",jit);
tone(880*pitch,0.16,0.026*vol,"sawtooth",240*pitch,jit+0.01);
tone(150*pitch,0.28,0.035*vol,"sine",320*pitch,jit+0.03);
}else{
tone(130*pitch,0.48,0.030*vol,"triangle",290*pitch,jit);
noise(0.22,0.024*vol,1450*pitch,"bandpass",jit+0.06);
}
}else if(kind==="rockCrack"){
v=pickVariant(kind,3);
if(v===0){
noise(0.07,0.095*vol,2900*pitch,"highpass",jit,true);
tone(120*pitch,0.32,0.095*vol,"sine",42*pitch,jit+0.01,true);
noise(0.16,0.045*vol,820*pitch,"bandpass",jit+0.08);
noise(0.14,0.030*vol,1280*pitch,"bandpass",jit+0.19);
}else if(v===1){
tone(96*pitch,0.38,0.105*vol,"triangle",34*pitch,jit,true);
noise(0.11,0.072*vol,580*pitch,"lowpass",jit+0.02);
noise(0.12,0.038*vol,1050*pitch,"bandpass",jit+0.14);
noise(0.10,0.026*vol,1500*pitch,"bandpass",jit+0.25);
}else{
noise(0.05,0.075*vol,3400*pitch,"highpass",jit);
noise(0.06,0.065*vol,2200*pitch,"bandpass",jit+0.055);
tone(145*pitch,0.26,0.075*vol,"sine",50*pitch,jit+0.03);
noise(0.20,0.034*vol,940*pitch,"bandpass",jit+0.12);
}
}else if(kind==="hydraulic"){
v=pickVariant(kind,3);
if(v===0){
tone(290*pitch,0.32,0.018*vol,"sine",470*pitch,jit);
tone(580*pitch,0.26,0.009*vol,"triangle",720*pitch,jit+0.03);
}else if(v===1){
tone(410*pitch,0.28,0.016*vol,"triangle",270*pitch,jit);
noise(0.18,0.012*vol,1900*pitch,"bandpass",jit+0.04);
}else{
tone(220*pitch,0.36,0.017*vol,"sine",355*pitch,jit);
noise(0.12,0.015*vol,2400*pitch,"highpass",jit+0.16);
}
}else if(kind==="engineRev"){
v=pickVariant(kind,3);
if(v===0){
tone(54*pitch,0.38,0.036*vol,"sawtooth",82*pitch,jit);
noise(0.28,0.024*vol,240*pitch,"lowpass",jit+0.02);
}else if(v===1){
tone(62*pitch,0.42,0.032*vol,"triangle",96*pitch,jit);
tone(93*pitch,0.34,0.018*vol,"sawtooth",128*pitch,jit+0.04);
}else{
tone(48*pitch,0.34,0.038*vol,"sawtooth",72*pitch,jit);
noise(0.22,0.028*vol,320*pitch,"lowpass",jit+0.03);
}
}else if(kind==="railClack"){
var p2=pitch*(0.94+Math.random()*0.12);
noise(0.022,0.042*vol,2100*p2,"bandpass",jit);
tone(320*p2,0.028,0.022*vol,"triangle",170*p2,jit);
noise(0.020,0.036*vol,1750*p2,"bandpass",jit+0.072);
tone(275*p2,0.026,0.018*vol,"triangle",150*p2,jit+0.072);
noise(0.020,0.032*vol,1950*p2,"bandpass",jit+0.195);
tone(300*p2,0.024,0.016*vol,"triangle",160*p2,jit+0.195);
noise(0.018,0.028*vol,1650*p2,"bandpass",jit+0.265);
tone(260*p2,0.022,0.014*vol,"triangle",145*p2,jit+0.265);
}else if(kind==="trackClank"){
v=pickVariant(kind,3);
if(v===0){
noise(0.055,0.038*vol,1400*pitch,"bandpass",jit);
tone(210*pitch,0.07,0.024*vol,"square",140*pitch,jit+0.01);
}else if(v===1){
noise(0.04,0.034*vol,1850*pitch,"bandpass",jit);
noise(0.04,0.028*vol,1200*pitch,"bandpass",jit+0.06);
}else{
tone(160*pitch,0.08,0.030*vol,"triangle",95*pitch,jit);
noise(0.05,0.025*vol,980*pitch,"bandpass",jit+0.02);
}
}else if(kind==="bucketScrape"||kind==="dig"){
v=pickVariant("bucketScrape",3);
if(v===0){
noise(0.32,0.052*vol,680*pitch,"bandpass",jit);
noise(0.20,0.030*vol,1550*pitch,"lowpass",jit+0.07);
}else if(v===1){
noise(0.26,0.048*vol,1120*pitch,"bandpass",jit);
tone(240*pitch,0.14,0.020*vol,"sawtooth",165*pitch,jit+0.04);
}else{
noise(0.18,0.042*vol,520*pitch,"lowpass",jit);
noise(0.22,0.038*vol,1720*pitch,"bandpass",jit+0.09);
}
}else if(kind==="rubblePour"){
v=pickVariant(kind,3);
if(v===0){
noise(0.22,0.048*vol,780*pitch,"bandpass",jit);
noise(0.18,0.036*vol,1280*pitch,"bandpass",jit+0.10);
noise(0.15,0.025*vol,540*pitch,"lowpass",jit+0.20);
}else if(v===1){
tone(110*pitch,0.14,0.038*vol,"triangle",58*pitch,jit);
noise(0.26,0.044*vol,920*pitch,"bandpass",jit+0.04);
noise(0.14,0.028*vol,1650*pitch,"bandpass",jit+0.16);
}else{
noise(0.14,0.040*vol,640*pitch,"lowpass",jit);
noise(0.16,0.042*vol,1180*pitch,"bandpass",jit+0.08);
noise(0.12,0.026*vol,1920*pitch,"bandpass",jit+0.18);
}
}else if(kind==="backupBeep"){
v=pickVariant(kind,3);
var bf=v===0?1120:(v===1?1260:990);
tone(bf*rnd(0.97,1.03),0.09,0.020*vol,"sine",0,jit);
tone(bf*rnd(0.97,1.03),0.09,0.018*vol,"sine",0,jit+0.19);
}else if(kind==="gem"||kind==="gemClink"){
v=pickVariant("gemClink",4);
if(v===0){
tone(1120*pitch,0.12,0.052*vol,"sine",840*pitch,jit);
tone(1760*pitch,0.09,0.024*vol,"triangle",0,jit+0.03);
}else if(v===1){
tone(1480*pitch,0.11,0.044*vol,"sine",0,jit);
tone(2090*pitch,0.14,0.032*vol,"sine",0,jit+0.055);
}else if(v===2){
tone(988*pitch,0.10,0.046*vol,"triangle",1318*pitch,jit);
tone(1976*pitch,0.12,0.026*vol,"sine",0,jit+0.045);
}else{
tone(1320*pitch,0.09,0.040*vol,"sine",0,jit);
tone(1660*pitch,0.09,0.032*vol,"sine",0,jit+0.04);
tone(2210*pitch,0.13,0.024*vol,"triangle",0,jit+0.085);
}
}else if(kind==="whistle"||kind==="trainHorn"){
v=pickVariant("trainHorn",3);
if(v===0){
tone(311*pitch,0.46,0.052*vol,"sawtooth",298*pitch,jit,true);
tone(392*pitch,0.46,0.038*vol,"triangle",378*pitch,jit,true);
}else if(v===1){
tone(247*pitch,0.52,0.048*vol,"sawtooth",236*pitch,jit,true);
tone(370*pitch,0.52,0.034*vol,"sine",356*pitch,jit+0.02,true);
}else{
tone(330*pitch,0.18,0.045*vol,"triangle",318*pitch,jit,true);
tone(415*pitch,0.18,0.030*vol,"sine",402*pitch,jit,true);
tone(330*pitch,0.28,0.046*vol,"triangle",312*pitch,jit+0.24,true);
tone(415*pitch,0.28,0.032*vol,"sine",398*pitch,jit+0.24,true);
}
}else if(kind==="brakeHiss"){
v=pickVariant(kind,3);
if(v===0){
noise(0.38,0.042*vol,3100*pitch,"highpass",jit);
tone(180*pitch,0.24,0.016*vol,"sine",95*pitch,jit+0.04);
}else if(v===1){
noise(0.28,0.048*vol,2400*pitch,"bandpass",jit);
noise(0.20,0.026*vol,4200*pitch,"highpass",jit+0.08);
}else{
noise(0.45,0.034*vol,1900*pitch,"bandpass",jit);
}
}else if(kind==="couplerClank"){
v=pickVariant(kind,3);
if(v===0){
tone(140*pitch,0.11,0.058*vol,"square",62*pitch,jit);
noise(0.08,0.052*vol,1650*pitch,"bandpass",jit+0.008);
}else if(v===1){
noise(0.05,0.048*vol,2100*pitch,"bandpass",jit);
tone(175*pitch,0.09,0.045*vol,"triangle",78*pitch,jit+0.05);
}else{
tone(118*pitch,0.13,0.052*vol,"triangle",52*pitch,jit);
noise(0.06,0.042*vol,1320*pitch,"bandpass",jit+0.04);
noise(0.05,0.032*vol,1780*pitch,"bandpass",jit+0.11);
}
}else if(kind==="chug"){
v=pickVariant(kind,3);
var cf=v===0?290:(v===1?350:240);
noise(0.15,0.054*vol,cf*pitch,"lowpass",jit);
tone((v===1?98:84)*pitch,0.11,0.030*vol,"triangle",50*pitch,jit);
}else if(kind==="rail"){
v=pickVariant(kind,3);
if(v===0){
noise(0.042,0.052*vol,1820*pitch,"bandpass",jit);
noise(0.042,0.040*vol,1460*pitch,"bandpass",jit+0.082);
tone(310*pitch,0.055,0.022*vol,"triangle",0,jit);
}else if(v===1){
noise(0.048,0.046*vol,1380*pitch,"bandpass",jit);
noise(0.048,0.038*vol,1120*pitch,"bandpass",jit+0.095);
tone(240*pitch,0.065,0.024*vol,"sine",0,jit+0.01);
}else{
noise(0.035,0.048*vol,2250*pitch,"bandpass",jit);
noise(0.035,0.034*vol,1750*pitch,"bandpass",jit+0.072);
}
}else if(kind==="door"){
v=pickVariant(kind,3);
if(v===0){
tone(122*pitch,0.32,0.115*vol,"sine",46*pitch,jit,true);
noise(0.13,0.072*vol,680*pitch,"lowpass",jit,true);
tone(265*pitch,0.11,0.034*vol,"triangle",178*pitch,jit+0.07,true);
}else if(v===1){
tone(160*pitch,0.18,0.065*vol,"triangle",90*pitch,jit,true);
tone(98*pitch,0.36,0.110*vol,"sine",38*pitch,jit+0.07,true);
noise(0.10,0.058*vol,920*pitch,"bandpass",jit+0.06,true);
}else{
noise(0.09,0.075*vol,520*pitch,"lowpass",jit,true);
tone(135*pitch,0.30,0.105*vol,"sine",44*pitch,jit+0.02,true);
tone(340*pitch,0.09,0.028*vol,"square",210*pitch,jit+0.10,true);
}
}else if(kind==="vault"){
v=pickVariant(kind,3);
if(v===0){
tone(880*pitch,0.28,0.052*vol,"sine",0,jit);
tone(1318.5*pitch,0.34,0.040*vol,"sine",0,jit+0.055);
tone(1760*pitch,0.40,0.028*vol,"sine",0,jit+0.11);
}else if(v===1){
tone(784*pitch,0.26,0.048*vol,"triangle",0,jit);
tone(1175*pitch,0.32,0.038*vol,"sine",0,jit+0.065);
tone(1568*pitch,0.38,0.028*vol,"sine",0,jit+0.13);
}else{
tone(1046.5*pitch,0.24,0.046*vol,"sine",0,jit);
tone(1568*pitch,0.34,0.036*vol,"triangle",0,jit+0.05);
}
}else if(kind==="conveyor"){
v=pickVariant(kind,3);
noise(0.28,0.030*vol,700*pitch,"bandpass",jit);
tone(90*pitch,0.26,0.028*vol,"sawtooth",110*pitch,jit);
if(v===1) tone(180*pitch,0.18,0.016*vol,"triangle",150*pitch,jit+0.05);
}else if(kind==="winch"){
v=pickVariant(kind,3);
tone(420*pitch,0.22,0.030*vol,"square",300*pitch,jit);
noise(0.16,0.022*vol,1800*pitch,"bandpass",jit+0.02);
if(v===2) tone(640*pitch,0.08,0.02*vol,"triangle",500*pitch,jit+0.1);
}else if(kind==="forklift"){
v=pickVariant(kind,3);
tone(980*pitch,0.09,0.040*vol,"square",980*pitch,jit);
tone(980*pitch,0.09,0.036*vol,"square",980*pitch,jit+0.16);
if(v===1) tone(1240*pitch,0.07,0.03*vol,"square",1240*pitch,jit+0.32);
}else if(kind==="crunch"){
v=pickVariant(kind,3);
noise(0.12,0.07*vol,1400*pitch,"bandpass",jit,true);
tone(140*pitch,0.16,0.05*vol,"sine",60*pitch,jit+0.01,true);
if(v!==0) noise(0.08,0.04*vol,2600*pitch,"highpass",jit+0.06,true);
}else if(kind==="furnace"){
noise(0.55,0.035*vol,420*pitch,"lowpass",jit);
tone(70*pitch,0.5,0.03*vol,"sawtooth",55*pitch,jit);
}else if(kind==="press"){
tone(180*pitch,0.12,0.07*vol,"square",70*pitch,jit,true);
noise(0.22,0.035*vol,3200*pitch,"highpass",jit+0.04);
tone(2200*pitch,0.18,0.02*vol,"sine",900*pitch,jit+0.05,true);
}else if(kind==="loaderDump"){
noise(0.18,0.030*vol,2100*pitch,"bandpass",jit);
noise(0.30,0.055*vol,900*pitch,"bandpass",jit+0.10);
for(var ld=0;ld<4;ld++) tone((700+ld*160)*pitch*rnd(0.94,1.06),0.06,0.030*vol,"triangle",0,jit+0.14+ld*rnd(0.04,0.08));
tone(150*pitch,0.20,0.040*vol,"sine",70*pitch,jit+0.12);
}else if(kind==="gateHydraulic"){
tone(260*pitch,0.45,0.022*vol,"sawtooth",330*pitch,jit);
noise(0.40,0.020*vol,1700*pitch,"bandpass",jit+0.03);
}else if(kind==="hopperPour"){
noise(0.55,0.050*vol,1100*pitch,"bandpass",jit);
for(var hp=0;hp<5;hp++) tone((1200+hp*210)*pitch*rnd(0.92,1.08),0.05,0.026*vol,"sine",0,jit+0.06+hp*rnd(0.06,0.11));
tone(190*pitch,0.30,0.030*vol,"triangle",120*pitch,jit+0.30);
}else if(kind==="hopperGate"){
tone(180*pitch,0.10,0.045*vol,"square",110*pitch,jit);
noise(0.08,0.040*vol,1500*pitch,"bandpass",jit+0.01);
}else if(kind==="jawGrind"){
noise(0.50,0.060*vol,520*pitch,"lowpass",jit,true);
tone(62*pitch,0.50,0.050*vol,"sawtooth",48*pitch,jit,true);
for(var jg=0;jg<3;jg++) noise(0.05,0.050*vol,2400*pitch,"highpass",jit+0.10+jg*rnd(0.09,0.15),true);
}else if(kind==="beltRumble"){
noise(0.70,0.030*vol,300*pitch,"lowpass",jit);
tone(84*pitch,0.65,0.020*vol,"triangle",90*pitch,jit);
noise(0.05,0.020*vol,1900*pitch,"bandpass",jit+0.30);
}else if(kind==="smelterRoar"){
noise(0.90,0.050*vol,380*pitch,"lowpass",jit);
tone(58*pitch,0.90,0.040*vol,"sawtooth",66*pitch,jit);
noise(0.60,0.020*vol,1200*pitch,"bandpass",jit+0.15);
}else if(kind==="pourSizzle"){
noise(0.70,0.040*vol,5200*pitch,"highpass",jit);
noise(0.50,0.025*vol,2800*pitch,"bandpass",jit+0.08);
tone(1400*pitch,0.30,0.010*vol,"sine",900*pitch,jit+0.1);
}else if(kind==="coolHiss"){
noise(0.80,0.035*vol,6400*pitch,"highpass",jit);
tone(3200*pitch,0.40,0.008*vol,"sine",2600*pitch,jit+0.1);
}else if(kind==="pressThunk"){
tone(120*pitch,0.16,0.090*vol,"sine",45*pitch,jit,true);
noise(0.06,0.060*vol,1800*pitch,"bandpass",jit,true);
tone(1900*pitch,0.22,0.022*vol,"sine",1200*pitch,jit+0.03,true);
}else if(kind==="coinCrate"){
tone(2100*pitch,0.08,0.050*vol,"sine",0,jit,true);
tone(2800*pitch,0.12,0.030*vol,"triangle",0,jit+0.03,true);
noise(0.05,0.025*vol,900*pitch,"bandpass",jit,true);
}else if(kind==="truckEngine"){
tone(46*pitch,0.80,0.045*vol,"sawtooth",78*pitch,jit);
noise(0.80,0.030*vol,220*pitch,"lowpass",jit);
}else if(kind==="truckDoor"){
tone(110*pitch,0.22,0.090*vol,"sine",40*pitch,jit,true);
noise(0.09,0.060*vol,760*pitch,"lowpass",jit,true);
tone(420*pitch,0.06,0.030*vol,"square",260*pitch,jit+0.02,true);
}else if(kind==="truckBrake"){
noise(0.50,0.045*vol,3600*pitch,"highpass",jit);
tone(150*pitch,0.20,0.014*vol,"sine",80*pitch,jit+0.05);
}else if(kind==="safeBolts"){
for(var sb=0;sb<3;sb++){ tone((520-sb*60)*pitch,0.07,0.040*vol,"square",300*pitch,jit+sb*rnd(0.10,0.15),true); noise(0.04,0.030*vol,2200*pitch,"bandpass",jit+sb*0.12,true); }
}else if(kind==="safeDoor"){
tone(90*pitch,0.40,0.060*vol,"sine",60*pitch,jit,true);
noise(0.30,0.020*vol,600*pitch,"lowpass",jit+0.02);
}else if(kind==="railSwitch"){
noise(0.05,0.055*vol,1500*pitch,"bandpass",jit);
tone(190*pitch,0.08,0.035*vol,"square",120*pitch,jit+0.01);
noise(0.05,0.045*vol,1100*pitch,"bandpass",jit+0.09);
}else if(kind==="coin"){
v=pickVariant(kind,3);
if(v===0){
tone(1568*pitch,0.12,0.068*vol,"sine",0,jit,true);
tone(2093*pitch,0.36,0.058*vol,"sine",0,jit+0.085,true);
}else if(v===1){
tone(1318.5*pitch,0.10,0.060*vol,"sine",0,jit,true);
tone(1760*pitch,0.12,0.055*vol,"sine",0,jit+0.065,true);
tone(2349*pitch,0.32,0.048*vol,"triangle",0,jit+0.13,true);
}else{
tone(1760*pitch,0.11,0.062*vol,"triangle",0,jit,true);
tone(2637*pitch,0.34,0.052*vol,"sine",0,jit+0.075,true);
}
}
}
window.__minePlaySound=playSound;
function stopAudio(){
if(!actx)return;
try{
if(typeof stopAllSolarHums==="function")stopAllSolarHums();
stopAmbient();
engineGain.gain.cancelScheduledValues(actx.currentTime);
engineGain.gain.setValueAtTime(0,actx.currentTime);
master.gain.cancelScheduledValues(actx.currentTime);
master.gain.setValueAtTime(0,actx.currentTime);
voices.slice().forEach(function(v){
v.sources.forEach(function(src){try{src.stop();}catch(e){}});
finishVoice(v);
});
var p=actx.suspend();
if(p&&p.catch)p.catch(function(){});
}catch(e){}
pauseSilentAudio();
previousSound=null;previousDrops={};
updateSoundButton();
}
function restoreAudio(){
if(!soundEnabled||audioClosed||document.hidden)return;
unlockAudio();
if(actx&&master){
master.gain.cancelScheduledValues(actx.currentTime);
master.gain.setValueAtTime(.65,actx.currentTime);
ensureAmbient();
}
}
var lastSoundTapAt=0;
function handleSoundToggle(ev){
var now=Date.now();
if(now-lastSoundTapAt<350)return;
lastSoundTapAt=now;
if(ev){try{ev.preventDefault();ev.stopPropagation();}catch(e){}}
if(soundEnabled&&(!actx||actx.state!=="running")){
restoreAudio();
}else{
soundEnabled=!soundEnabled;
saveSound();
if(soundEnabled)restoreAudio();else stopAudio();
}
updateSoundButton();
}
function onSoundGesture(ev){
if(ev.target instanceof Element && ev.target.closest && ev.target.closest("#mineSound"))return;
if(soundEnabled&&(!actx||actx.state!=="running"))restoreAudio();
}
document.addEventListener("touchend",onSoundGesture,true);
soundButton.addEventListener("touchend",handleSoundToggle,false);
soundButton.addEventListener("click",handleSoundToggle,false);
document.addEventListener("click",function(ev){
if(ev.target instanceof Element && ev.target.closest && ev.target.closest("#mineSound"))return;
if(soundEnabled&&(!actx||actx.state!=="running"))restoreAudio();
});
document.addEventListener("click",function(ev){
if(ev.target instanceof Element && ev.target.closest("a[href^='farmview://']"))closeAudio();
},true);
function closeAudio(){audioClosed=true;stopAudio();}
window.mineStopAudio=closeAudio;
document.addEventListener("visibilitychange",function(){
if(document.hidden){
if(typeof onMineVisibilityHidden==="function")onMineVisibilityHidden();
stopAudio();
}else{
if(typeof onMineVisibilityShown==="function")onMineVisibilityShown();
if(!audioClosed&&soundEnabled)restoreAudio();
}
});
window.addEventListener("pagehide",closeAudio);
window.addEventListener("pageshow",function(ev){
if(ev.persisted){audioClosed=false;restoreAudio();}
});
function crossed(prev,now,at){
if(prev===now)return false;
if(now>prev&&now-prev<C)return Math.floor((now-at)/C)>Math.floor((prev-at)/C);
return false;
}
function updateSound(time){
if(probing)return;
var frame=soundFrame;
if(!canSound()||manual){
previousDrops=frame;
previousSound={time:time,head:state.loco,phase:state.phase};
if(engineGain&&actx&&!canSound())engineGain.gain.setTargetAtTime(0,actx.currentTime,.02);
return;
}
var prev=previousSound;
var dt=prev?time-prev.time:0;
var continuous=prev&&dt>0&&dt<.5;
if(continuous){
Object.keys(previousDrops).forEach(function(id){
var before=previousDrops[id],after=frame[id];
if(before.u<.68&&((!after)||after.u>=.68||after.u<before.u)){
if(before.kind!=="none")playSound(before.kind);
}
});
Object.keys(frame).forEach(function(id){
if(!previousDrops[id]&&frame[id].u>=.68&&frame[id].kind!=="none")playSound(frame[id].kind);
});
var f=(time%C)/C;
if(crossed(prev.time,time,T.toVault*C))playSound("whistle");
if(crossed(prev.time,time,(T.vault-.008)*C)&&cfg.payout)playSound("door");
if(active&&f<T.toUn+.005){
cfg.rigs.forEach(function(r,i){
if(!r.active)return;
var period=clamp(2.15/Math.sqrt(Math.max(.1,r.hr)),1.2,3.6);
if(period>loadDur*.98)period=loadDur*.98;
for(var n=0;n*period<loadDur;n++){
if(crossed(prev.time,time,(n*period+.13*period)))playSound("dig");
}
});
}
if(reloadUn){
var unStart=T.un+(T.toConf-T.un)*unDumpEnd;
for(var k=0;k<unReloadCount;k++){
var at=unStart+(T.toConf-unStart)*(k+.12)/unReloadCount;
if(crossed(prev.time,time,at*C))playSound("dig");
}
}
if(vaultReload){
var vat=T.vault+(T.toBtc-T.vault)*(vaultSplit+(1-vaultSplit)*.12);
if(crossed(prev.time,time,vat*C))playSound("dig");
}
var dx=state.loco[0]-prev.head[0],dy=state.loco[1]-prev.head[1];
var distance=Math.hypot(dx,dy),speed=distance/dt;
if(speed>8){
chugTimer-=dt;
if(chugTimer<=0){
playSound("chug");
chugTimer=clamp(45/speed,.12,.55);
}
railDistance+=distance;
if(railDistance>=150){playSound("rail");railDistance%=150;}
}else chugTimer=0;
}
var phase=state.phase;
var loadingMachine=(phase==="un"&&reloadUn)||phase==="pay"||(phase==="vault"&&vaultReload);
var working=active&&(phase==="load"||loadingMachine);
var level=working?(phase==="load"?.018:.013):0;
var now=actx.currentTime;
engineGain.gain.setTargetAtTime(level*(.88+.12*Math.sin(time*13)),now,.08);
engineOsc.frequency.setTargetAtTime((phase==="load"?48:57)+Math.sin(time*3.1)*3,now,.1);
engineOsc2.frequency.setTargetAtTime(phase==="load"?73:86,now,.1);
previousDrops=frame;
previousSound={time:time,head:state.loco,phase:state.phase};
}
updateSoundButton();
window.mineAudioState=function(){
return {enabled:soundEnabled,context:actx?actx.state:null,voices:voices.length,peakVoices:peakVoices,
maxVoices:maxVoices,storageWorks:storageWorks,closed:audioClosed,counts:Object.assign({},soundCounts),
engine:engineGain?engineGain.gain.value:0,
solarHums:typeof solarHums!=="undefined"?Object.keys(solarHums).map(function(i){return {rig:Number(i),watts:solarHums[i].watts,frequency:solarHums[i].frequency,volume:solarHums[i].volume};}):[]};
};
function tick(ts){
return;
if(started==null)started=ts;
render((ts-started)/1000);
window.requestAnimationFrame(tick);
}
window.mineSeek=function(seconds){manual=true;return render(seconds);};
window.mineState=function(){return state;};
window.mineTiming={cycle:C,phases:T};
function fitText(){
Array.prototype.forEach.call(document.querySelectorAll(".nm,.readings,.leftcol .pl24,.stitle,.stline,.btcsub,.btcline,.tangem-balance,.vmeta,.vtop,.ft,.vleft,.vright"),function(el){
el.style.fontSize="";
var base=parseFloat(getComputedStyle(el).fontSize);
var children=[];
if(el.classList.contains("readings")){
children=Array.prototype.slice.call(el.children);
children.forEach(function(ch){ch.style.fontSize="";ch._base=parseFloat(getComputedStyle(ch).fontSize);});
}
for(var k=0;k<8 && el.scrollWidth>el.clientWidth+0.5;k++){
var current=parseFloat(getComputedStyle(el).fontSize);
if(current<=7.5)break;
el.style.fontSize=(current-.5).toFixed(1)+"px";
if(children.length)children.forEach(function(ch){
ch.style.fontSize=(ch._base*(current-.5)/base).toFixed(2)+"px";
});
}
});
}
fitText();
fitMineViewport();
measure();ensureAllSidings();render(0);
var resizeTimer=null;
window.addEventListener("resize",function(){
clearTimeout(resizeTimer);
resizeTimer=setTimeout(function(){fitMineViewport();measure();ensureAllSidings();if(clockNow!=null)applyScene(clockNow);},80);
});
var play = {
mode: "waiting",
kind: null,
demo: false,
event: null,
start: 0,
duration: 12,
park: "vault",
queued: null
};
var clockNow = 0;
var accented = {};
var shareLayer = document.createElementNS(NS, "g");
shareLayer.setAttribute("id", "shareGems");
layer.appendChild(shareLayer);
var sharePool = [];
for (var si = 0; si < 8; si++) {
var sg = document.createElementNS(NS, "g");
sg.innerHTML = gemTemplate;
sg.style.display = "none";
shareLayer.appendChild(sg);
sharePool.push(sg);
}
var fx = document.createElementNS(NS, "g");
fx.setAttribute("id", "stepFx");
layer.appendChild(fx);
var caption = document.querySelector(".ft");
if (caption) {
caption.id = "mineCaption";
caption.textContent = "";
}
var hint = document.createElement("div");
hint.className = "mine-hint";
hint.textContent = "Tap a station to replay its step";
if (caption) caption.parentNode.insertBefore(hint, caption);
hint.style.display = "none";
function fmtPrl(v) {
if (v == null || !isFinite(v)) return "n/a";
return (Math.round(v * 1000) / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "") + " PRL";
}
function fmtBtc(v) {
if (v == null || !isFinite(v)) return "n/a";
return Number(v).toFixed(8).replace(/0+$/, "").replace(/\.$/, "") + " BTC";
}
function latestEvent(events) {
var best = null;
(events || []).forEach(function (e) {
if (!e || !isFinite(e.ms)) return;
if (!best || e.ms > best.ms) best = e;
});
return best;
}
function eventCaption(e, demo) {
if (!e) return "Waiting for the next step · shares keep arriving";
var when = e.labelTime || "";
var text;
if (e.kind === "payout") text = "Payout " + fmtPrl(e.prl) + " · " + when + " → SafeTrade";
else if (e.kind === "maturity") text = "Block " + (e.height == null ? "" : e.height + " ") + "matured" + (when ? " · " + when : "") + " → Confirmed";
else if (e.kind === "conversion") text = "BTC conversion" + (e.btc != null ? " " + (e.prl != null ? fmtPrl(e.prl) + " → " : "") + fmtBtc(e.btc) : "") + (when ? " · " + when : "");
else if (e.kind === "tangem") text = (e.btc != null ? "Sent " + fmtBtc(e.btc) + " to Tangem" : "Tangem transfer") + (when ? " · " + when : "");
else if (e.kind === "share") text = "Shares · small gems into Confirmed";
else if (e.kind === "deposit") text = "SafeTrade deposit · " + fmtPrl(e.prl) + (when ? " · " + when : "");
else text = "Last step · " + when;
return (demo ? "DEMO · " : "Last action · ") + text;
}
var capLine=document.createElement("span"),hintLine=document.createElement("span");
capLine.className="capline";hintLine.className="hintline";
hintLine.textContent="Tap a station to replay its step";
if(caption){caption.textContent="";caption.appendChild(capLine);caption.appendChild(hintLine);}
function setCaption(text){
var suffix=" · Tap a station to replay its step";
if(text.slice(-suffix.length)===suffix)text=text.slice(0,-suffix.length);
if(capLine.textContent!==text)capLine.textContent=text;
}
function parkFor(kind) {
if (kind === "tangem") return "tangem";
if (kind === "conversion") return "btc";
if (kind === "maturity") return "conf";
if (kind === "share") return "vault";
return "vault";
}
function durationFor(kind) {
if (kind === "share") return Math.max(10, digLoadDuration());
if (kind === "maturity") return 13;
if (kind === "deposit") return 13;
if (kind === "conversion") return 28;
if (kind === "tangem") return 22;
return 24;
}
function placeTrain(head, vehicleS) {
vehicleS=cars.map(function(c,i){return head-offsets[i];});
currentPose={head:head,cars:vehicleS.slice()};
var locoPos = G.path.at(head);
var right = locoPos.fx > .35;
loco.setAttribute("transform", "translate(" + locoPos.x.toFixed(2) + "," + locoPos.y.toFixed(2) + ") scale(" + (right ? TRAIN_SCALE : -TRAIN_SCALE) + "," + TRAIN_SCALE + ")");
cars.forEach(function (car, i) {
var cp = G.path.at(vehicleS[i]);
var r = cp.fx > .35;
car.setAttribute("transform", "translate(" + cp.x.toFixed(2) + "," + cp.y.toFixed(2) + ") scale(" + (r ? TRAIN_SCALE : -TRAIN_SCALE) + "," + TRAIN_SCALE + ")");
car.querySelector(".carlabel").setAttribute("transform", r ? "" : "scale(-1,1)");
});
var links = "";
var chain = [head].concat(vehicleS.slice().reverse());
for (var v = 0; v < chain.length - 1; v++) {
var front = chain[v], back = chain[v + 1], dpath = "";
var steps = Math.max(1, Math.ceil(Math.abs(front - back) / 16));
for (var k2 = 0; k2 <= steps; k2++) {
var p2 = G.path.at(lerp(back + 16, front - 17, k2 / steps));
dpath += (k2 ? "L" : "M") + p2.x.toFixed(1) + "," + p2.y.toFixed(1);
}
links += "<path d='" + dpath + "' fill='none' stroke='#9aa4ae' stroke-width='1.8'/>";
}
couplings.innerHTML = links;
return locoPos;
}
function parkTrain(where) {
if (!G) measure();
var head, vehicleS;
if (where === "home") {
head = G.locoHome;
vehicleS = G.home.slice();
} else {
head = G.stops[where] != null ? G.stops[where] : G.stops.vault;
if (where === "vault" && activeCars.length) head = G.vaultCarStops[activeCars[activeCars.length - 1]];
vehicleS = cars.map(function (c, i) { return head - offsets[i]; });
}
placeTrain(head, vehicleS);
cars.forEach(function (car) {
Array.prototype.forEach.call(car.querySelectorAll(".loadgem,.carcoins"), function (g) { show(g, false); });
car.querySelector(".gateL").setAttribute("transform", "");
car.querySelector(".gateR").setAttribute("transform", "");
});
}
function parkTrainHold(){
var p=play.hold||parkedPose(realPark());
parkTrain(play.parkBefore||realPark());
placeTrain(p.head,p.cars);
}
function realPark() {
var latest = latestEvent(cfg.events);
return latest ? parkFor(latest.kind) : "vault";
}
var digLoaderLayer=document.createElementNS(NS,"g");
digLoaderLayer.setAttribute("id","digLoaders");
layer.insertBefore(digLoaderLayer,falling);
var digLoaders=ex.map(function(e,i){
var l=makeLoader("digLoader"+i,cfg.rigs[i].active?"#45b7d1":"#59616b",cfg.rigs[i].active?"#26788f":"#3d444d");
digLoaderLayer.appendChild(l.root);
return l;
});
var digAddedTemplate=gemTemplate;
function pileTop(e){
var pile=e.pile;
var b=pile.getBoundingClientRect();
var body=document.body.getBoundingClientRect();
var gems=pile.querySelectorAll("use");
var top=Infinity;
Array.prototype.forEach.call(gems,function(g){
var r=g.getBoundingClientRect();
if(r.height>0)top=Math.min(top,r.top-body.top);
});
if(!isFinite(top))top=svgPoint(e.scene,132,88)[1];
return top;
}
function sceneMatrix(scene){
var fallback={a:1,b:0,c:0,d:1,e:0,f:0};
if(!scene)return fallback;
try{
var list=scene.transform&&scene.transform.baseVal;
if(list&&typeof list.consolidate==="function"){
var c=list.consolidate();
if(c&&c.matrix)return c.matrix;
}
if(list&&list.numberOfItems){
var m=null;
for(var i=0;i<list.numberOfItems;i++){
var item=list.getItem(i).matrix;
if(!m)m={a:item.a,b:item.b,c:item.c,d:item.d,e:item.e,f:item.f};
else{
m={a:m.a*item.a+m.c*item.b,b:m.b*item.a+m.d*item.b,c:m.a*item.c+m.c*item.d,d:m.b*item.c+m.d*item.d,e:m.a*item.e+m.c*item.f+m.e,f:m.b*item.e+m.d*item.f+m.f};
}
}
if(m)return m;
}
}catch(err){}
try{
if(scene.getCTM){
var ctm=scene.getCTM();
if(ctm)return ctm;
}
}catch(err){}
return fallback;
}
function drawSolar(i,p,time){ if(window.__mineFx)return;
ex[i].solarPhase=p;
var e=ex[i],r=cfg.rigs[i],svg=e.svg;
var solar=cfg.solar||{kw:null,night:false};
var night=!!solar.night;
var level=solar.kw!=null?clamp(solar.kw/20,0,1):0;
var on=!!(r&&r.active);
var beams=svg.querySelector(".solarBeams");
var battery=svg.querySelector(".storedBattery");
show(beams,on);show(battery,night);
show(svg.querySelector(".batteryFeed"),night&&on);
var mp=[[14,12],[36,12],[15,30]];
Array.prototype.forEach.call(svg.querySelectorAll(".heliostatMirror"),function(m,j){
var bright=night||solar.kw==null?0:level;
var c1=[42,55,70],c2=night?[170,210,190]:[225,246,255];
var mixAmt=bright>0?(.25+.75*bright):((night&&on)?.22:0);
var c=c1.map(function(v,k){return Math.round(lerp(v,c2[k],mixAmt));});
m.setAttribute("fill","rgb("+c.join(",")+")");
if(j<3){
m.setAttribute("stroke",bright?"#e8f8ff":"#46515e");
var tilt=0;
if(on){
var spread=0;
if(p>.78&&p<.86)spread=ease((p-.78)/.08);
else if(p>=.86)spread=1-ease((p-.86)/.14);
tilt=(j%2?-1:1)*12*spread;
}
m.setAttribute("transform","rotate("+tilt.toFixed(2)+" "+mp[j][0]+" "+mp[j][1]+")");
}
});
Array.prototype.forEach.call(svg.querySelectorAll(".fieldMirror"),function(m,j){
var base=svg.querySelector(".heliostatMirror");
m.setAttribute("fill",base.getAttribute("fill"));
var spread=0;
if(on){
if(p>.78&&p<.86)spread=ease((p-.78)/.08);
else if(p>=.86)spread=1-ease((p-.86)/.14);
}
show(m,true);
m.setAttribute("transform","rotate("+((j%2?-1:1)*12*spread).toFixed(2)+" "+m.getAttribute("data-x")+" "+m.getAttribute("data-y")+")");
});
var power=r&&r.w!=null?Math.max(0,r.w):0;
var strength=clamp(power/2000,0,1);
var glow=svg.querySelector(".solarGlow"),core=svg.querySelector(".solarCore"),blast=svg.querySelector(".solarBlast");
show(blast,on);
if(on){
var source=e.source||[87,35];
[glow,core].forEach(function(line){
line.setAttribute("x1",source[0].toFixed(2));line.setAttribute("y1",source[1].toFixed(2));
var wm=sceneMatrix(e.scene);
line.setAttribute("x2",(wm.a*25+wm.e).toFixed(2));line.setAttribute("y2",(wm.d*35+wm.f).toFixed(2));
});
glow.setAttribute("stroke",r.color);
glow.setAttribute("stroke-width",(2+18*strength).toFixed(2));
core.setAttribute("stroke-width",(1+5*strength).toFixed(2));
var charging=p>.86;
glow.setAttribute("opacity",(charging?.18+.25*strength:.2+.55*strength).toFixed(2));
core.setAttribute("opacity",(.45+.55*strength).toFixed(2));
Array.prototype.forEach.call(svg.querySelectorAll(".solarRay"),function(ray){
show(ray,!night);
ray.setAttribute("stroke-width",(.6+1.8*strength).toFixed(2));
ray.setAttribute("opacity",(.15+.55*Math.max(level,.15)*(.4+.6*strength)).toFixed(2));
});
var flashing=p<.23;
blast.setAttribute("r",((flashing?5:3)+(flashing?12:5)*strength).toFixed(2));
blast.setAttribute("opacity",flashing?"1":".7");
}
var cracked=on&&p>=.08&&p<.94;
show(svg.querySelector(".rockCrack"),true);
show(svg.querySelector(".rockGlow"),cracked&&p<.3);
var flash=svg.querySelector(".blastFlash"),debris=svg.querySelector(".blastDebris");
var burst=on&&p<.20;
show(flash,burst&&p<.12);
show(debris,burst);
if(burst){
flash.setAttribute("opacity",(1-p/.14).toFixed(2));
Array.prototype.forEach.call(debris.children,function(bit,k){
var u=p/.20;
var vx=12+(k*7)%29;
var vy=-15-(k*11)%22;
var xx=25+vx*u;
var yy=35+vy*u+75*u*u;
bit.setAttribute("transform","translate("+xx.toFixed(1)+" "+Math.min(92,yy).toFixed(1)+") rotate("+(k*47+u*160).toFixed(0)+")");
});
debris.setAttribute("opacity",Math.min(1,(1-p/.20)*2).toFixed(2));
}
show(svg.querySelector(".rockExposed"),on&&p>=.12&&p<.32);
battery.querySelector(".batteryGlow").setAttribute("opacity",on?(.25+.55*strength).toFixed(2):".08");
}
function setStockGrowth(e,n,taken){
n=Math.max(0,Math.min(3,n));
var key=n+"-"+(taken?1:0);
if(e.stockKey===key)return;
e.stockKey=key;
var h="";
for(var k=0;k<n;k++){
h+="<g transform='translate("+(126+(k%2)*12)+","+(k<2?57:49)+") scale(.72)'>"+digAddedTemplate+"</g>";
}
e.added.innerHTML=h;
e.added.removeAttribute("transform");
positionStockGrowth(e);
}
function positionStockGrowth(e){
var m=e.scene.getScreenCTM();
if(!m)return;
var top=pileTop(e);
var body=document.body.getBoundingClientRect();
var q=e.svg.createSVGPoint();q.x=m.e;q.y=top+body.top;
var local=q.matrixTransform(m.inverse());
e.added.setAttribute("transform","translate(0,"+(local.y-2-57).toFixed(2)+")");
}
function isDigEventRunning(){
return play.mode==="replay"&&(play.kind==="share"||play.kind==="payout");
}
function drawShares(time,strength,fixedPhase){
var usedShares=0;
var diggingNow=isDigEventRunning();
ex.forEach(function(e,i){
var r=cfg.rigs[i];
if(!r||!r.active||!diggingNow){
drawEx(e,{x:86,y:82,gem:false,tilt:-30,jaw:35});
drawSolar(i,0,time);
setStockGrowth(e,0,false);
return;
}
var period=clamp(2.4/Math.sqrt(Math.max(.1,r.hr)),1.4,4.2);
var p=fixedPhase!=null?fixedPhase:(((time/period)+i*.23)%1);
var pose=excavatorPose(e,p);
pose.gem=p>.30&&p<.70;
drawEx(e,pose);
drawSolar(i,p,time);
var origin=svgPoint(e.scene,132,e.drop[1]+7);
var landing=Math.max(origin[1]+3,pileTop(e)+2);
if(landing-origin[1]>22)landing=origin[1]+22;
positionStockGrowth(e);
setStockGrowth(e,p>=.81?2:1,false);
});
for(var k=usedShares;k<sharePool.length;k++)show(sharePool[k],false);
void strength;
}
function hideShares(){sharePool.forEach(function(g){show(g,false);});}
function digParticle(x,y,coinScale){
}
function drawDigLoaders(v){
digLoaders.forEach(function(l,i){
var e=ex[i],r=cfg.rigs[i];
if(!G||!e)return;
var axis=G.path.at(G.home[i]).x;
var flipX=function(xx){return e.mirror?2*axis-xx:xx;};
var pile=[flipX(svgPoint(e.scene,143,82)[0]),svgPoint(e.scene,143,82)[1]];
var ground=svgPoint(e.scene,0,94)[1];
var car=G.path.at(G.home[i]);
var rightPile=[flipX(svgPoint(e.scene,157,78)[0]),svgPoint(e.scene,157,78)[1]];
var actualCar=car;
car={x:axis,y:car.y};
var lst=window.__mineLoadState, spo=window.__mineSidingPose;
var sidingHere=!!(lst&&lst.active&&lst.parkedRig===i&&spo&&spo.cars&&spo.cars[i]);
if(sidingHere){
var scx=spo.cars[i].x, scy=spo.cars[i].y;
car={x:e.mirror?2*axis-scx:scx,y:scy};
}
if(lst&&lst.active&&!sidingHere)v=-1;
var idleX=Math.min(car.x-32,Math.max(rightPile[0]+17,(rightPile[0]+car.x)/2));
var x=idleX,y=ground,dir=-1;
var bx=idleX-22,by=ground-17,tilt=0,held=false;
var loaded=0;
if(v>=0&&r.active){
var cycles=2;
var cv=v>=1?1:(v*cycles)%1;
var cycle=Math.min(cycles-1,Math.floor(v*cycles));
if(v>=1){cv=1;cycle=cycles-1;}
loaded=cycle+(cv>=.82?1:0);
if(v>=1)loaded=cycles;
var scoopX=rightPile[0]-2;
var approachX=Math.min(car.x-30,scoopX+23);
var carTop=car.y-25;
if(cv<.18){
var a=ease(cv/.18);
dir=-1;x=lerp(idleX,approachX,a);
bx=lerp(idleX-22,scoopX,a);
by=lerp(ground-17,rightPile[1]-5,a);
}else if(cv<.30){
dir=-1;x=approachX;bx=scoopX;
by=rightPile[1]-5-5*ease((cv-.18)/.12);
held=cv>=.23;tilt=-18;
}else if(cv<.65){
var b=ease((cv-.30)/.35);
dir=cv<.38?-1:1;
x=lerp(approachX,car.x-34,b);
y=lerp(ground,car.y+12,b*.35);
if(dir<0){bx=x-18;by=lerp(rightPile[1]-10,carTop,b);}
else{bx=lerp(x+18,car.x,b);by=lerp(rightPile[1]-10,carTop,b);}
if(cv<.38){
var turn=(cv-.30)/.08;
bx=lerp(scoopX,x+0,turn);
}else if(cv<.46){
var turn2=(cv-.38)/.08;
bx=lerp(x,x+18,turn2);
}else{
bx=lerp(x+18,car.x,ease((cv-.46)/.19));
}
by=lerp(rightPile[1]-10,carTop,b);
held=true;tilt=-12;
}else if(cv<.86){
dir=1;x=car.x-34;y=lerp(ground,car.y+12,.35);
bx=car.x;by=carTop;
tilt=lerp(-12,-105,ease((cv-.65)/.12));
held=cv<.70;
if(cv>=.70&&cv<.82){
var fu=(cv-.70)/.12;
var endY=car.y-10;
digParticle(car.x,carTop+3+(endY-carTop-3)*fu*fu,.58);
}
}else{
var d=ease((cv-.86)/.14);
dir=d<.5?1:-1;
x=lerp(car.x-34,idleX,d);
y=lerp(lerp(ground,car.y+12,.35),ground,d);
bx=x+dir*18;by=lerp(carTop,ground-17,d);
tilt=lerp(-105,0,d);
}
}
show(l.root,true);
var ls=.78;
var fd=e.mirror?-dir:dir;
var fx=flipX(x),fbx=flipX(bx);
l.body.setAttribute("transform","translate("+fx.toFixed(2)+","+(y-14*ls).toFixed(2)+") scale("+(fd*ls)+","+ls+")");
var ax=fx+fd*8,ay=y-21;
setLine(l.armDark,ax,ay,fbx,by);
setLine(l.arm,ax,ay,fbx,by);
setLine(l.piston,ax,ay+4,(ax+fbx)/2,(ay+by)/2+3);
l.bucket.setAttribute("transform","translate("+fbx.toFixed(2)+","+by.toFixed(2)+") scale("+(fd*.9)+",.9) rotate("+tilt.toFixed(1)+")");
show(l.held,held);
l.root.setAttribute("opacity",r.active?"1":".55");
if(v>=0&&r.active){
Array.prototype.forEach.call(cars[i].querySelectorAll(".loadgem"),function(g){
show(g,Number(g.getAttribute("data-load"))<loaded);
});
if(v>0)setStockGrowth(e,held?1:2,held);
}
});
}
function setDoor(angle) {
var door = document.getElementById("vaultDoor");
if (door) door.setAttribute("transform", "rotate(" + angle.toFixed(1) + " 187 116)");
}
function setSafeDoor(open) {
var safe = document.getElementById("tangemSafe");
if (!safe) return;
var door = safe.querySelector("[data-safe-door]");
if (!door) {
door = document.createElementNS(NS, "g");
door.setAttribute("data-safe-door", "1");
door.innerHTML = "<circle cx='78' cy='34' r='13' fill='none' stroke='#d5dee8' stroke-width='2' stroke-dasharray='5 4'/>";
safe.appendChild(door);
}
door.setAttribute("transform", "rotate(" + (open * 280).toFixed(1) + " 78 34)");
door.style.opacity = open > .02 ? "1" : "0";
}
function pulseClock(amount) {
var clock = document.querySelector(".clock");
if (!clock) return;
clock.style.transform = "scale(" + (1 + .35 * amount).toFixed(3) + ")";
clock.style.transformOrigin = "center";
}
function fillThreshold(amount) {
var bar = document.querySelector("#stConfirmed .progress i");
if (!bar) return;
if (amount == null) {
bar.style.width = "";
return;
}
bar.style.width = (Math.max(0, Math.min(1, amount)) * 100).toFixed(1) + "%";
}
function swingUnGate(amount) {
var bin = document.getElementById("binUn");
if (!bin) return;
var gate = bin.querySelector(".ungate");
if (!gate) {
gate = document.createElement("i");
gate.className = "ungate";
gate.style.cssText = "position:absolute;right:10px;bottom:0;width:18px;height:8px;background:linear-gradient(#d0d7de,#8b949e);border:1px solid #e6edf3;border-radius:2px;transform-origin:left center;z-index:7;pointer-events:none";
bin.appendChild(gate);
}
gate.style.transform = "rotate(" + (-70 * amount).toFixed(1) + "deg)";
gate.style.opacity = amount > .02 ? "1" : ".35";
}
function accent(kind, key) {
if (accented[key]) return;
accented[key] = true;
if (!canSound()) return;
if (kind === "share") {
tone(1320, .08, .035, "sine", 980);
} else if (kind === "maturity") {
tone(620, .16, .05, "triangle", 880);
tone(980, .22, .04, "sine", 0, .12);
} else if (kind === "payout") {
playSound("whistle");
} else if (kind === "deposit") {
playSound("door");
} else if (kind === "conversion") {
tone(420, .08, .06, "square", 180);
tone(1568, .18, .05, "sine", 0, .1, true);
} else if (kind === "tangem") {
tone(180, .22, .07, "sawtooth", 90);
tone(2093, .28, .045, "sine", 0, .16, true);
}
}
function mapReplay(kind, u) {
if (kind === "payout") return lerp(.46, .735, u);
if (kind === "deposit") return lerp(.60, .735, u);
if (kind === "conversion") return lerp(.610, .828, u);
if (kind === "tangem") return lerp(.74, .912, u);
return 0;
}
function applyCore(time) {
clockNow = time;
if (!G) measure();
var kind = play.kind;
var u = play.mode === "replay" ? clamp((time - play.start) / play.duration, 0, 1) : 0;
if (play.mode === "replay" && (kind === "payout" || kind === "deposit" || kind === "conversion" || kind === "tangem")) {
director.forceF = mapReplay(kind, u);
director.convert = kind === "conversion" || (kind === "tangem" && false);
director.visitBtc = kind === "conversion" || kind === "tangem";
director.cold = kind === "tangem";
var savedPayout = cfg.payout;
cfg.payout = true;
render(director.forceF * C);
cfg.payout = savedPayout;
hideShares();
if (kind === "payout") {
fillThreshold(u < .18 ? u / .18 : 1);
if (u > .28) accent("payout", play.start + ":whistle");
}
if (kind === "payout" || kind === "deposit") {
var doorU = kind === "deposit" ? clamp(u / .35, 0, 1) : clamp((u - .62) / .2, 0, 1);
setDoor(doorU * 78);
if (doorU > .2) accent("deposit", play.start + ":door");
}
if (kind === "conversion" && u > .55) accent("conversion", play.start + ":stamp");
if (kind === "tangem") {
setSafeDoor(clamp((u - .62) / .25, 0, 1));
if (u > .66) accent("tangem", play.start + ":safe");
cars.forEach(function (car) { car.classList.add("armored"); });
}
return;
}
director.forceF = 0;
director.convert = false;
director.visitBtc = false;
director.cold = false;
render(0);
hideShares();
if (play.mode === "replay" && kind === "maturity") {
parkTrainHold();
var clockU = clamp(u / .45, 0, 1);
pulseClock(clockU);
swingUnGate(0);
if (u > .4) accent("maturity", play.start + ":mature");
drawShares(time);
return;
}
if (play.mode === "replay" && kind === "share") {
var unP=play.shareUnPose||parkedPose("un");
placeTrain(unP.head,unP.cars);
state.phase="un";
if(u>.15)accent("share",play.start+":share");
return;
}
if(window.__mineLoadState){
window.__mineLoadState.active=false;
window.__mineLoadState.carFill=[0,0,0,0];
window.__mineLoadState.pouring=[0,0,0,0];
window.__mineLoadState.parkedRig=-1;
}
window.__mineSidingPose=null;
parkTrain(play.park || realPark());
setDoor(0);
setSafeDoor(0);
swingUnGate(0);
pulseClock(0);
fillThreshold(null);
cars.forEach(function (car) { car.classList.remove("armored"); });
drawShares(time);
if (play.mode !== "replay") {
var latest = latestEvent(cfg.events);
setCaption((latest ? eventCaption(latest, false) + " · waiting" : "Waiting for the next step · shares keep arriving") + " · Tap a station to replay its step");
}
}
var currentPose=null;
function copyTrain(p){return p?{head:p.head,cars:p.cars.slice()}:null;}
function parkedPose(where){
if(where==="home")return {head:G.locoHome,cars:G.home.slice()};
var head=G.stops[where]!=null?G.stops[where]:G.stops.vault;
if(where==="vault"&&activeCars.length)head=G.vaultCarStops[activeCars[activeCars.length-1]];
return {head:head,cars:cars.map(function(c,i){return head-offsets[i];})};
}
function trainDistance(a,b){
var d=Math.abs(a.head-b.head);
a.cars.forEach(function(c,i){d=Math.max(d,Math.abs(c-b.cars[i]));});
return d;
}
function travelDuration(a,b){
var d=trainDistance(a,b);
if(d<1)return 0;
return Math.max(2.6, d/95 + 1.6);
}
function blendTrain(a,b,u){
var e=trapProfile(u);
var h=lerp(a.head,b.head,e);
return {head:h,cars:cars.map(function(c,i){return h-offsets[i];})};
}
function baseScene(){
director.forceF=0;director.convert=false;director.visitBtc=false;director.cold=false;
render(0);hideShares();
}
function drawTravel(a,b,u,time,cargo){
baseScene();
var p=blendTrain(a,b,u);
var lp=placeTrain(p.head,p.cars);
cars.forEach(function(car,i){
Array.prototype.forEach.call(car.querySelectorAll(".loadgem,.carcoins"),function(g){show(g,false);});
car.querySelector(".gateL").setAttribute("transform","");
car.querySelector(".gateR").setAttribute("transform","");
if(cargo&&cfg.rigs[i].active){
Array.prototype.forEach.call(car.querySelectorAll(".loadgem"),function(g){
show(g,Number(g.getAttribute("data-load"))<2);
});
}
});
var moving=u>0&&u<1;
loco.classList.toggle("moving",moving);
layer.classList.toggle("running",moving);
state.time=time;
state.phase="travel";
state.loco=[lp.x,lp.y];
state.cars=p.cars.map(function(c){var q=G.path.at(c);return [q.x,q.y];});
soundFrame={};
if(!probing)updateSound(time);
drawShares(time);
}
var sidingCache={key:"",routes:[]};
window.__mineSidingPose=null;
function sidingScenes(){return Array.prototype.slice.call(document.querySelectorAll("canvas.fxScene"));}
function sidingLayoutKey(){
var batch=window.__mineRouteBatch;
if(batch&&batch.key!=null&&batch.G===G)return batch.key;
var body=document.body.getBoundingClientRect();
var scs=batch?(batch.scenes||(batch.scenes=sidingScenes())):sidingScenes();
var t0=scs[0]?Math.round(scs[0].getBoundingClientRect().top):0;
var h0=scs[0]?Math.round(scs[0].getBoundingClientRect().height):0;
var t2=scs[2]?Math.round(scs[2].getBoundingClientRect().top):0;
var key=[Math.round(body.width),Math.round(body.height),t0,h0,t2,G?Math.round(G.locoHome):0,G?Math.round(G.path.len):0].join(",");
if(batch){batch.key=key;batch.G=G;}
return key;
}
function sidingRoute(i,skipDraw){
if(!sidingCache)sidingCache={key:"",routes:[]};
var batch=window.__mineRouteBatch;
var cv=(batch?(batch.scenes||(batch.scenes=sidingScenes())):sidingScenes())[i];
if(!cv||!G)return null;
var key=sidingLayoutKey();
if(sidingCache.key!==key){sidingCache={key:key,routes:[]};}
if(sidingCache.routes[i])return sidingCache.routes[i];
var body=document.body.getBoundingClientRect();
var b=cv.getBoundingClientRect();
var sc=body.width>0?body.width/Math.max(1,document.body.offsetWidth):1;
if(!isFinite(sc)||sc<=0)sc=1;
var left=(b.left-body.left)/sc, top=(b.top-body.top)/sc, w=b.width/sc, h=b.height/sc;
var homeL=G.path.at(G.locoHome);
var cx=homeL.x;
var right=(i%2)===1, lower=i>=2;
var sy=top+h-7;
var rad=10;
var deepX=right?left+w-6:left+6;
var pts=[[deepX,sy]];
var bx=right?cx+rad:cx-rad;
pts.push([bx,sy]);
var ey=lower?sy-rad:sy+rad;
for(var k=1;k<=10;k++){
var t=k/10,u=1-t;
pts.push([u*u*bx+2*u*t*cx+t*t*cx, u*u*sy+2*u*t*sy+t*t*ey]);
}
var farY=lower?Math.min(ey-4,top-2):Math.max(ey+4,homeL.y+4);
pts.push([cx,farY]);
var path=pathOf(pts);
var qJ=path.len-Math.abs(farY-ey);
var route={path:path,pts:pts,qJ:qJ,cx:cx,sy:sy,left:left,top:top,w:w,h:h,right:right,lower:lower,deepX:deepX,farY:farY,curveEnd:pts.length-2};
route.qAtX=function(x){return right?deepX-x:x-deepX;};
sidingCache.routes[i]=route;
if(!skipDraw)drawSidingRails();
return route;
}
function ensureAllSidings(){
if(!G)return;
for(var si=0;si<4;si++)sidingRoute(si,true);
drawSidingRails();
}
window.__mineEnsureSidings=ensureAllSidings;
var depotCache={key:"",route:null};
function depotRoute(){
var batch=window.__mineRouteBatch;
if(batch&&batch.hasDepot&&batch.depotG===G&&batch.depotCache===depotCache)return batch.depot;
var result=depotRouteUncached();
if(batch){batch.hasDepot=true;batch.depotG=G;batch.depotCache=depotCache;batch.depot=result;}
return result;
}
function depotRouteUncached(){
if(!depotCache)depotCache={key:"",route:null};
var el=document.getElementById("trainDepot");
var yard=document.getElementById("depotYard");
if(!el||!yard||!G)return null;
var cs=getComputedStyle(el);
if(cs.display==="none"||el.offsetHeight<4)return null;
var key=sidingLayoutKey();
if(depotCache&&depotCache.key===key&&depotCache.route)return depotCache.route;
var body=document.body.getBoundingClientRect();
var sc=body.width>0?body.width/Math.max(1,document.body.offsetWidth):1;
if(!isFinite(sc)||sc<=0)sc=1;
var yb=yard.getBoundingClientRect();
var eb=el.getBoundingClientRect();
var W=(document.documentElement&&document.documentElement.clientWidth)||document.body.clientWidth;
var R=W-8;
var y=(eb.top+eb.bottom)/2;
y=(y-body.top)/sc;
var left=(yb.left-body.left)/sc+8;
var right=Math.min(R-12,(yb.right-body.left)/sc-4);
var rad=8;
var pts=[[R,y-rad]];
for(var k=1;k<=8;k++){
var t=k/8,u=1-t;
pts.push([u*u*R+2*u*t*R+t*t*(R-rad), u*u*(y-rad)+2*u*t*y+t*t*y]);
}
pts.push([left,y]);
var path=pathOf(pts);
var usableW=Math.max(120, right-left-22);
var step=usableW/4;
var berths=[];
var slotL=left+2, slotW=(right-2-slotL)/4;
for(var b=0;b<4;b++){
var carX=slotL+(b+0.5)*slotW-6.2;
var locoX=carX+21;
berths.push({rig:b,carX:carX,locoX:locoX,y:y,qLoco:path.len-(locoX-left),qCar:path.len-(carX-left)});
}
var r={path:path,pts:pts,y:y,left:left,right:right,R:R,rad:rad,berths:berths,slotL:slotL,slotW:slotW,rect:{x:(eb.left-body.left)/sc,y:(eb.top-body.top)/sc,w:eb.width/sc,h:eb.height/sc}};
depotCache={key:key,route:r};
return r;
}
function rigSpurPose(i){
var r=sidingRoute(i,true);
if(!r)return null;
var pileLogical=r.right?176-65:65;
var pileX=r.left+pileLogical/176*r.w;
var pileHalf=17, gap=10, carHalf=10;
var carX=r.right?pileX-(pileHalf+gap+carHalf):pileX+(pileHalf+gap+carHalf);
var qLocoMax=Math.max(30,r.qJ-16);
var qCar=clamp(r.qAtX(carX),10,Math.max(10,qLocoMax-21));
var qLoco=Math.min(qLocoMax,qCar+21);
var pCar=r.path.at(qCar), pLoco=r.path.at(qLoco);
return {
rig:i,
qCar:qCar,
qLoco:qLoco,
car:{x:pCar.x,y:pCar.y,flip:r.right,fx:pCar.fx,fy:pCar.fy},
loco:{x:pLoco.x,y:pLoco.y,flip:r.right,fx:pLoco.fx,fy:pLoco.fy}
};
}
function rigDepotPose(i){
var dr=depotRoute();
if(!dr||!dr.berths[i])return null;
var b=dr.berths[i];
return {
rig:i,
car:{x:b.carX,y:b.y,flip:false,fx:1,fy:0},
loco:{x:b.locoX,y:b.y,flip:false,fx:1,fy:0}
};
}
function buildSpurToDepotPath(i){
var sr=sidingRoute(i,true), dr=depotRoute();
if(!sr||!dr||!G)return null;
var sp=rigSpurPose(i);
if(!sp)return null;
var b=dr.berths[i];
var sites=Array.prototype.slice.call(document.querySelectorAll(".site")).map(rect);
var exitY=sites[3].b+4;
var middle=sr.cx, R=dr.R, rad=6;
var pts=[];
function add(x,y){
if(pts.length){
var prev=pts[pts.length-1];
if(Math.hypot(prev[0]-x,prev[1]-y)<0.5)return;
}
pts.push([x,y]);
}
for(var q=sp.qCar;q<=sr.qJ;q+=4){var p=sr.path.at(q);add(p.x,p.y);}
var jPt=sr.path.at(sr.qJ);add(jPt.x,jPt.y);
add(middle,exitY-4);
for(var k=1;k<=6;k++){var t=k/6,u=1-t;add(u*u*middle+2*u*t*middle+t*t*(middle+4),u*u*(exitY-4)+2*u*t*exitY+t*t*exitY);}
add(R-4,exitY);
for(var k2=1;k2<=6;k2++){var t2=k2/6,u2=1-t2;add(u2*u2*(R-4)+2*u2*t2*R+t2*t2*R,u2*u2*exitY+2*u2*t2*exitY+t2*t2*(exitY+4));}
add(R,dr.y-dr.rad);
for(var k3=1;k3<=8;k3++){var t3=k3/8,u3=1-t3;add(u3*u3*R+2*u3*t3*R+t3*t3*(R-dr.rad),u3*u3*(dr.y-dr.rad)+2*u3*t3*dr.y+t3*t3*dr.y);}
add(b.locoX,dr.y);
add(b.carX,dr.y);
var pth=pathOf(pts);
return {path:pth, startLocoS:21, endLocoS:Math.max(21,pth.len-21)};
}
function buildSpurToUnPath(i){
var sr=sidingRoute(i,true);
if(!sr||!G)return null;
var sp=rigSpurPose(i);
if(!sp)return null;
var pts=[];
function add(x,y){
if(pts.length){
var prev=pts[pts.length-1];
if(Math.hypot(prev[0]-x,prev[1]-y)<0.5)return;
}
pts.push([x,y]);
}
for(var q=sp.qCar;q<=sr.qJ;q+=4){var p=sr.path.at(q);add(p.x,p.y);}
var jPt=sr.path.at(sr.qJ);add(jPt.x,jPt.y);
var sStart=mainSNear(jPt.x,jPt.y);
var sEnd=G.stops.un;
for(var s=sStart+4;s<=sEnd;s+=5){var mp=G.path.at(s);add(mp.x,mp.y);}
var ep=G.path.at(sEnd);add(ep.x,ep.y);
var pth=pathOf(pts);
return {path:pth, startLocoS:21, endLocoS:pth.len};
}
var oak307Cache = new WeakMap();
var OAK307_SCALE = 0.58;
var OAK307_DISTANCE = 21.6;
var oak307History=[];
function oak307Index(path){
var c=oak307Cache.get(path);
if(c&&c.pts===path.pts&&c.n===path.pts.length)return c;
var lens=[0];
for(var i=1;i<path.pts.length;i++){
lens.push(lens[i-1]+Math.hypot(path.pts[i][0]-path.pts[i-1][0],path.pts[i][1]-path.pts[i-1][1]));
}
c={pts:path.pts,n:path.pts.length,lens:lens};
oak307Cache.set(path,c);
return c;
}
function oak307At(path,s){
var c=oak307Index(path),p=c.pts,l=c.lens,n=p.length;
if(n===1)return {x:p[0][0],y:p[0][1],fx:1,fy:0};
var lo=1,hi=n-1;
while(lo<hi){var mid=(lo+hi)>>1;if(l[mid]<s)lo=mid+1;else hi=mid;}
var i=lo;
if(l[i]-l[i-1]<0.00001){
for(var j=i-1;j>=1;j--){if(l[j]-l[j-1]>=0.00001){i=j;break;}}
if(l[i]-l[i-1]<0.00001)for(var k=lo+1;k<n;k++){if(l[k]-l[k-1]>=0.00001){i=k;break;}}
}
var d=l[i]-l[i-1]||1,t=(s-l[i-1])/d;
return {x:p[i-1][0]+(p[i][0]-p[i-1][0])*t,
y:p[i-1][1]+(p[i][1]-p[i-1][1])*t,
fx:(p[i][0]-p[i-1][0])/d,fy:(p[i][1]-p[i-1][1])/d};
}
function oak307Project(path,p){
if(!path||!path.pts||path.pts.length<2||!p)return null;
var c=oak307Index(path),best=null;
for(var i=1;i<path.pts.length;i++){
var a=path.pts[i-1],b=path.pts[i],dx=b[0]-a[0],dy=b[1]-a[1];
var dd=dx*dx+dy*dy;
if(dd<0.000001)continue;
var t=Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy)/dd));
var x=a[0]+dx*t,y=a[1]+dy*t,dist=Math.hypot(p.x-x,p.y-y);
if(!best||dist<best.dist-0.00001)best={s:c.lens[i-1]+(c.lens[i]-c.lens[i-1])*t,dist:dist};
}
return best;
}
function oak307Pipe(ri,L){
if(typeof pipelineRoute!=="function"||!G||!play||play.mode!=="replay"||typeof isPipelineKind!=="function"||!isPipelineKind(play.kind))return null;
var reverse=play.segment==="return"&&play.returnToPark;
var outbound=play.segment==="to-demo"&&play.pipelineFromPark;
if(!reverse&&!outbound)return null;
var target=reverse?play.returnFrom:play.stepStart;
var r=pipelineRoute(ri,target);
if(!r)return null;
var elapsed=typeof simTime==="number"?Math.max(0,simTime-play.start):0;
var out=play.outDur||0;
var progress=reverse?1-clamp((elapsed-out-play.duration)/Math.max(.001,play.backDur),0,1):clamp(elapsed/Math.max(.001,out),0,1);
var e=reverse?1-trapProfile(1-progress):trapProfile(progress);
var s=e<=0?r.start:lerp(r.start,r.path.len,e);
var q=oak307At(r.path,s);
if(Math.hypot(q.x-L.x,q.y-L.y)>1.5){
var pr=oak307Project(r.path,L);
if(!pr||pr.dist>2)return null;
s=pr.s;
}
return {path:r.path,s:s,pipeline:true};
}
function oak307Orient(p,ux,uy){
var o=Object.assign({},p);
var flip=!(ux>.35);
var a=Math.atan2(uy,ux);
if(flip)a-=Math.PI;
while(a>Math.PI)a-=2*Math.PI;
while(a<-Math.PI)a+=2*Math.PI;
o.flip=flip;
o.oak307Angle=a;
o.fx=ux;o.fy=uy;
return o;
}
function oak307Point(p,x,y,time){
var a=p.oak307Angle||0,sx=p.flip?-OAK307_SCALE:OAK307_SCALE;
return {x:p.x+Math.cos(a)*x*sx-Math.sin(a)*y*OAK307_SCALE,
y:p.y+(p.oak307Jostle||0)+Math.sin(a)*x*sx+Math.cos(a)*y*OAK307_SCALE};
}
function oak307Couple(trains){
var previous=window.__mineRouteBatch;
window.__mineRouteBatch=previous||{};
try{
trains.forEach(function(tr){
if(!tr.loco||!tr.car)return;
var L=Object.assign({},tr.loco),C=Object.assign({},tr.car);
var meta=L.oak307Rail||C.oak307Rail||null;
var dx=0,dy=0;
if(!meta&&tr.location==="mainline"&&G&&G.path){
meta=oak307Pipe(tr.rig,L);
if(!meta&&currentPose&&typeof currentPose.head==="number"){
var main=oak307At(G.path,currentPose.head);
meta={path:G.path,s:currentPose.head,pipeline:true};
dx=L.x-main.x;dy=L.y-main.y;
}
}
if(meta){
var path=meta.path;
var base=oak307At(path,meta.s);
if(!meta.pipeline){dx=L.x-base.x;dy=L.y-base.y;}
var direction=-1;
if(meta.pipeline&&path===G.path&&currentPose&&currentPose.cars&&
typeof currentPose.cars[0]==="number"&&currentPose.cars[0]>currentPose.head+.01)direction=1;
var anchorCar=!meta.pipeline;
var anchor=anchorCar?C:L;
var anchorS=meta.pipeline?meta.s:(typeof meta.carS==="number"?meta.carS:meta.s-21);
if(anchorCar){
var cb=oak307At(path,anchorS);
dx=C.x-cb.x;dy=C.y-cb.y;
direction=1;
}else direction=direction;
var target=OAK307_DISTANCE;
function candidate(d){
var q=oak307At(path,anchorS+direction*d);
q.x+=dx;q.y+=dy;
return q;
}
var lo=0,hi=2,found=false;
for(var step=1;step<=30;step++){
hi=step*2;
var qq=candidate(hi);
if(Math.hypot(qq.x-anchor.x,qq.y-anchor.y)>=target){lo=hi-2;found=true;break;}
}
if(found){
for(var it=0;it<12;it++){
var mid=(lo+hi)/2,qm=candidate(mid);
if(Math.hypot(qm.x-anchor.x,qm.y-anchor.y)<target)lo=mid;else hi=mid;
}
var np=candidate((lo+hi)/2);
if(anchorCar)L=Object.assign({},L,{x:np.x,y:np.y});
else C=Object.assign({},C,{x:np.x,y:np.y});
}else meta=null;
}
if(!meta){
var vx=L.x-C.x,vy=L.y-C.y,vd=Math.hypot(vx,vy);
if(vd<.001){
var sp=tr.car;
vx=sp.flip?-1:1;vy=0;
if(sp.fx!=null&&sp.fy!=null){vx=sp.fx;vy=sp.fy;}
vd=Math.hypot(vx,vy)||1;
}
L.x=C.x+vx/vd*OAK307_DISTANCE;
L.y=C.y+vy/vd*OAK307_DISTANCE;
}
var ux=L.x-C.x,uy=L.y-C.y,len=Math.hypot(ux,uy)||1;
ux/=len;uy/=len;
var now307=typeof simTime==="number"?simTime:0;
var desired307=Math.atan2(uy,ux);
var hist307=oak307History[tr.rig];
var anchorNow307=meta&&meta.pipeline?L:C;
var anchorPrev307=hist307?(meta&&meta.pipeline?hist307.L:hist307.C):null;
if(hist307&&now307>=hist307.time&&now307-hist307.time<.5&&
Math.hypot(anchorNow307.x-anchorPrev307.x,anchorNow307.y-anchorPrev307.y)<35){
var state307=hist307;
if(now307!==hist307.time || hist307.rendered!==true){
state307=Object.assign({},hist307,{before:hist307.angle,beforeSmoothing:hist307.smoothing});
}
var previous307=state307.before;
var diff307=desired307-previous307;
while(diff307>Math.PI)diff307-=2*Math.PI;
while(diff307<-Math.PI)diff307+=2*Math.PI;
var smoothing307=state307.beforeSmoothing;
var turn307=state307.turn||1;
if(!smoothing307&&Math.abs(diff307)>.55){
smoothing307=true;
turn307=diff307<0?-1:1;
}
var angle307=desired307;
if(smoothing307){
var elapsed307=Math.max(0,now307-hist307.frameStart);
var directed307=diff307;
if(turn307>0&&directed307<0)directed307+=2*Math.PI;
if(turn307<0&&directed307>0)directed307-=2*Math.PI;
if(Math.abs(diff307)<.55)directed307=diff307;
var limit307=Math.max(.001,elapsed307*10.5);
if(Math.abs(directed307)<=limit307){
smoothing307=false;
}else{
angle307=previous307+(directed307<0?-1:1)*limit307;
}
}
if(smoothing307){
var sx307=Math.cos(angle307)*OAK307_DISTANCE,sy307=Math.sin(angle307)*OAK307_DISTANCE;
if(meta&&meta.pipeline)C=Object.assign({},C,{x:L.x-sx307,y:L.y-sy307});
else L=Object.assign({},L,{x:C.x+sx307,y:C.y+sy307});
ux=Math.cos(angle307);uy=Math.sin(angle307);
}
var frameStart307=(now307===hist307.time)?hist307.frameStart:hist307.time;
oak307History[tr.rig]={
angle:angle307,time:now307,smoothing:smoothing307,turn:turn307,
L:{x:L.x,y:L.y},C:{x:C.x,y:C.y},
before:previous307,beforeSmoothing:state307.beforeSmoothing,
frameStart:frameStart307,rendered:true
};
}else{
oak307History[tr.rig]={
angle:desired307,time:now307,smoothing:false,turn:1,
L:{x:L.x,y:L.y},C:{x:C.x,y:C.y},
before:desired307,beforeSmoothing:false,frameStart:now307,rendered:true
};
}
L=oak307Orient(L,ux,uy);
C=oak307Orient(C,ux,uy);
tr.loco=L;tr.car=C;
});
}finally{window.__mineRouteBatch=previous;}
}
function oak307DrawCoupler(ctx,tr,time){
var L=tr.loco,C=tr.car;
if(!L||!C||L.oak307Angle==null||C.oak307Angle==null)return;
var j=tr.moving?Math.sin(time*11+tr.rig*1.3)*.5:0;
L=Object.assign({},L,{oak307Jostle:j});
C=Object.assign({},C,{oak307Jostle:j});
var a=oak307Point(C,15.5,2.5,time);
var b=oak307Point(L,-17,3.2,time);
var m={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
ctx.save();
ctx.lineCap="round";
ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
ctx.strokeStyle="#11161c";ctx.lineWidth=3.6;ctx.stroke();
ctx.strokeStyle="#d7dee5";ctx.lineWidth=1.8;ctx.stroke();
ctx.beginPath();ctx.arc(m.x,m.y,1.35,0,Math.PI*2);
ctx.fillStyle="#e3bd68";ctx.fill();
ctx.strokeStyle="#20262d";ctx.lineWidth=.55;ctx.stroke();
ctx.restore();
}
function poseOnPath(pth, locoS, carBehind, flipReverse){
var lS=clamp(locoS,0,pth.len);
var cS=clamp(locoS-(carBehind||21),0,pth.len);
var lp=pth.at(lS), cp=pth.at(cS);
var lFlip=flipReverse?(lp.fx>.35):!(lp.fx>.35);
var cFlip=flipReverse?(cp.fx>.35):!(cp.fx>.35);
var rail307={path:pth,s:lS,carS:cS,pipeline:false};
return {
loco:{x:lp.x,y:lp.y,flip:lFlip,fx:lp.fx,fy:lp.fy,oak307Rail:rail307},
car:{x:cp.x,y:cp.y,flip:cFlip,fx:cp.fx,fy:cp.fy,oak307Rail:rail307}
};
}
function drawSidingRails(){
if(!sidingCache)sidingCache={key:"",routes:[]};
var rails=document.getElementById("railLayer");
if(!rails)return;
var g=document.getElementById("sidingRails");
if(!g){
g=document.createElementNS(NS,"g");
g.setAttribute("id","sidingRails");
rails.appendChild(g);
}
for(var ri=0;ri<4;ri++){if(!sidingCache.routes[ri])sidingRoute(ri,true);}
var html="";
for(var i=0;i<4;i++){
var r=sidingCache.routes[i];
if(!r)continue;
var d=r.pts.slice(0,r.curveEnd+1).map(function(p,k){return (k?"L":"M")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
var ties="";
for(var q=5;q<r.qJ-2;q+=8.5){
var p=r.path.at(q);
var nx=-p.fy,ny=p.fx;
ties+="<line x1='"+(p.x-nx*4.8).toFixed(1)+"' y1='"+(p.y-ny*4.8).toFixed(1)+"' x2='"+(p.x+nx*4.8).toFixed(1)+"' y2='"+(p.y+ny*4.8).toFixed(1)+"' stroke='#6b513c' stroke-width='1.9'/>";
}
var jPt=r.pts[r.curveEnd];
var endX=r.deepX, endY=r.sy;
html+="<g class='rigSpur' data-rig='"+i+"'>"+
"<path d='"+d+"' fill='none' stroke='#181e26' stroke-width='11.5' stroke-linejoin='round'/>"+ties+
"<path d='"+d+"' fill='none' stroke='#9aa6b2' stroke-width='1.4' transform='translate(0,-3)'/>"+
"<path d='"+d+"' fill='none' stroke='#9aa6b2' stroke-width='1.4' transform='translate(0,3)'/>"+
"<circle cx='"+jPt[0].toFixed(1)+"' cy='"+jPt[1].toFixed(1)+"' r='2.6' fill='#d7b15a' stroke='#1b2028' stroke-width='0.9'/>"+
"<rect x='"+(endX-2).toFixed(1)+"' y='"+(endY-5).toFixed(1)+"' width='4' height='10' rx='1' fill='#b84a39' stroke='#e6edf3' stroke-width='0.7'/>"+
"</g>";
}
var dr=depotRoute();
if(dr){
var dd=dr.pts.map(function(p,k){return (k?"L":"M")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
var dties="";
for(var dq=6;dq<dr.path.len-4;dq+=8.5){
var dp=dr.path.at(dq);
var dnx=-dp.fy,dny=dp.fx;
dties+="<line x1='"+(dp.x-dnx*4.4).toFixed(1)+"' y1='"+(dp.y-dny*4.4).toFixed(1)+"' x2='"+(dp.x+dnx*4.4).toFixed(1)+"' y2='"+(dp.y+dny*4.4).toFixed(1)+"' stroke='#6b513c' stroke-width='1.7'/>";
}
var berthMarks="";
if(dr.slotL!=null){for(var dv=1;dv<4;dv++){var dxv=dr.slotL+dv*dr.slotW;berthMarks+="<line class='depotDivider' x1='"+dxv.toFixed(1)+"' y1='"+(dr.y-9).toFixed(1)+"' x2='"+dxv.toFixed(1)+"' y2='"+(dr.y+9).toFixed(1)+"' stroke='#d7b15a' stroke-width='1.1' stroke-dasharray='2,1.6' opacity='0.8'/>";}}
for(var bi=0;bi<dr.berths.length;bi++){
var bh=dr.berths[bi];
var bc=(cfg.rigs[bi]&&cfg.rigs[bi].color)||"#8b949e";
berthMarks+="<line x1='"+(bh.carX-9).toFixed(1)+"' y1='"+(bh.y+7.5).toFixed(1)+"' x2='"+(bh.locoX+9).toFixed(1)+"' y2='"+(bh.y+7.5).toFixed(1)+"' stroke='"+bc+"' stroke-width='1.6' opacity='0.55'/>";
}
html+="<g class='depotTrack'>"+
"<path d='"+dd+"' fill='none' stroke='#181e26' stroke-width='10.5' stroke-linejoin='round'/>"+dties+
"<path d='"+dd+"' fill='none' stroke='#9aa6b2' stroke-width='1.3' transform='translate(0,-2.6)'/>"+
"<path d='"+dd+"' fill='none' stroke='#9aa6b2' stroke-width='1.3' transform='translate(0,2.6)'/>"+
berthMarks+
"<circle cx='"+dr.R.toFixed(1)+"' cy='"+(dr.y-dr.rad).toFixed(1)+"' r='2.6' fill='#d7b15a' stroke='#1b2028' stroke-width='0.9'/>"+
"<rect x='"+(dr.left-2).toFixed(1)+"' y='"+(dr.y-5).toFixed(1)+"' width='4' height='10' rx='1' fill='#b84a39' stroke='#e6edf3' stroke-width='0.7'/>"+
"</g>";
}
g.innerHTML=html;
}
function sidingStop(i){
var r=sidingRoute(i);
if(!r)return null;
var pileLogical=r.right?176-65:65;
var pileX=r.left+pileLogical/176*r.w;
var pileHalf=17, gap=12, carHalf=11;
var targetX=r.right?pileX-(pileHalf+gap+carHalf):pileX+(pileHalf+gap+carHalf);
var behind=r.lower?22+(4-i)*22:0;
var leadX=r.right?targetX+behind:targetX-behind;
var q=r.qAtX(leadX);
if(q<14)q=14;
if(q>r.qJ-4)q=r.qJ-4;
return {q:q,targetX:targetX,pileX:pileX,leadX:leadX};
}
function sidingHomeQ(i){
var r=sidingRoute(i);
var leadS=r.lower?G.locoHome:G.home[0];
var leadY=G.path.at(leadS).y;
var d=r.lower?(r.sy-leadY):(leadY-(r.sy+10));
if(d<0)d=0;
return r.qJ+d;
}
function mainSNear(x,y){
var best=0,bd=Infinity;
for(var s=0;s<=G.path.len;s+=2){
var p=G.path.at(s);
var dd=Math.hypot(p.x-x,p.y-y);
if(dd<bd){bd=dd;best=s;}
}
return best;
}
function sidingPose(i,qLead){
var r=sidingRoute(i);
var carQ=[], locoQ;
if(!r.lower){
for(var c=0;c<4;c++)carQ[c]=qLead+(offsets[0]-offsets[c]);
locoQ=qLead+offsets[0];
}else{
locoQ=qLead;
for(var c2=0;c2<4;c2++)carQ[c2]=qLead+22+(offsets[c2]-offsets[3]);
}
function pt(q){
if(q<=r.path.len){var p=r.path.at(q);return {x:p.x,y:p.y,flip:!(p.fx>.35),fx:p.fx,fy:p.fy};}
var extra=q-r.path.len;
var endP=r.path.at(r.path.len);
var s=mainSNear(endP.x,endP.y);
var m=G.path.at(r.lower?s-extra:s+extra);
return {x:m.x,y:m.y,flip:!(m.fx>.35),fx:m.fx,fy:m.fy};
}
return {loco:pt(locoQ),cars:carQ.map(pt),rig:i,qLead:qLead};
}
function activeDigRigs(){
var a=[];
for(var i=0;i<4;i++)if(cfg.rigs[i]&&cfg.rigs[i].active)a.push(i);
return a;
}
function sidingSchedule(){
var rigs=activeDigRigs();
var phases=[], t=0;
rigs.forEach(function(i){
var r=sidingRoute(i);
if(!r)return;
var homeQ=sidingHomeQ(i), stop=sidingStop(i);
var d=Math.abs(homeQ-stop.q);
var mv=Math.max(1.8,d/50+0.9);
phases.push({type:"in",rig:i,t0:t,t1:t+mv,from:homeQ,to:stop.q});t+=mv;
phases.push({type:"load",rig:i,t0:t,t1:t+4.8,q:stop.q});t+=4.8;
phases.push({type:"out",rig:i,t0:t,t1:t+mv,from:stop.q,to:homeQ});t+=mv;
});
return {phases:phases,total:Math.max(t,1.2),rigs:rigs};
}
function digLoadDuration(){
if(!G)measure();
try{return Math.max(6.6,sidingSchedule().total+0.3);}catch(e){return 6.6;}
}
var probing=false;
var DIG_LOAD=6.6;
function digLoadLen(){return digLoadDuration();}
window.__mineLoadState={active:false,v:-1,braking:false,departing:false,carFill:[0,0,0,0],pouring:[0,0,0,0],loaderPass:0,loaderU:0};
function updateLoadState(elapsed,total){
var st=window.__mineLoadState;
if(elapsed<0||elapsed>=total){
st.active=false;st.v=-1;st.braking=false;st.departing=false;st.rig=-1;st.parkedRig=-1;
for(var k=0;k<4;k++){st.pouring[k]=0;}
window.__mineSidingPose=null;
return st;
}
st.active=true;
var sched=sidingSchedule();
parkTrain("home");
window.__mineSidingPose=null;
st.rig=-1;st.parkedRig=-1;st.v=-1;st.braking=false;st.departing=false;
for(var z=0;z<4;z++){st.pouring[z]=0;}
var ph=null;
for(var pi=0;pi<sched.phases.length;pi++){
var cand=sched.phases[pi];
if(elapsed>=cand.t0&&elapsed<cand.t1){ph=cand;break;}
}
function rigTargetFill(ri){
var rg=cfg.rigs&&cfg.rigs[ri];
if(!rg||!rg.active)return 0;
var totHr=0;
for(var k=0;k<4;k++){if(cfg.rigs[k]&&cfg.rigs[k].active)totHr+=Math.max(0,cfg.rigs[k].hr||0);}
var shareRatio=totHr>0?(Math.max(0,rg.hr||0)/totHr):0.5;
var evPrl=(play.event&&play.event.prl!=null)?Number(play.event.prl):null;
var amtScale=(evPrl!=null&&isFinite(evPrl)&&evPrl>0)?clamp(evPrl/Math.max(1,cfg.threshold||20),0.25,1):0.75;
return clamp(amtScale*(0.55+0.45*shareRatio),0.22,1);
}
if(!ph){
st.departing=true;st.v=1;st.loaderPass=1;st.loaderU=1;
for(var j=0;j<4;j++){st.carFill[j]=rigTargetFill(j);}
if(!probing&&!accented[play.start+":depHorn"]){accented[play.start+":depHorn"]=true;playSound("trainHorn");}
return st;
}
var u=(elapsed-ph.t0)/Math.max(0.001,ph.t1-ph.t0);
st.rig=ph.rig;
st.phaseType=ph.type;
if(ph.type==="load"){
window.__mineSidingPose=sidingPose(ph.rig,ph.q);
st.parkedRig=ph.rig;
st.v=u;
var passes=2;
var pass=Math.min(passes-1,Math.floor(u*passes));
var pu=(u*passes)%1;
if(u>=1){pass=passes-1;pu=1;}
st.loaderPass=pass;st.loaderU=pu;
var passFill=pu<0.62?0:(pu>=0.86?1:ease((pu-0.62)/0.24));
for(var i=0;i<4;i++){
var on=(i===ph.rig);
st.pouring[i]=(on&&pu>=0.62&&pu<=0.86)?Math.sin(Math.PI*(pu-0.62)/0.24):0;
if(on)st.carFill[i]=clamp((pass+passFill)/passes,0,1)*rigTargetFill(i);
else if(!(cfg.rigs[i]&&cfg.rigs[i].active))st.carFill[i]=0;
}
if(!probing){
if(pu>=0.18&&!accented[play.start+":sc"+ph.rig+pass]){accented[play.start+":sc"+ph.rig+pass]=true;playSound("loaderPickup");}
if(pu>=0.64&&!accented[play.start+":pr"+ph.rig+pass]){accented[play.start+":pr"+ph.rig+pass]=true;playSound("loaderDump");playSound("gemClink");}
if(pu>=0.88&&!accented[play.start+":bk"+ph.rig+pass]){accented[play.start+":bk"+ph.rig+pass]=true;playSound("backupBeep");}
}
return st;
}
var e=trapProfile(u);
var q=lerp(ph.from,ph.to,e);
window.__mineSidingPose=sidingPose(ph.rig,q);
st.v=-1;
if(ph.type==="in"){
st.braking=u>0.7;
if(!probing&&u>0.8&&!accented[play.start+":brake"+ph.rig]){accented[play.start+":brake"+ph.rig]=true;playSound("brakeHiss");}
}
return st;
}
function renderMain(u,time){
window.__mineLoadState.active=false;
var ss=play.start,sd=play.duration;
play.start=time-u*(sd-play.prelude);
play.duration=sd-play.prelude;
try{applyCore(time);}
finally{play.start=ss;play.duration=sd;}
}
var depotTransitions=[];
var depotTransitNow=null;
var trainLocations=[0,1,2,3].map(function(i){return (cfg.rigs[i]&&cfg.rigs[i].active)?"spur":"depot";});
try{
var prevRaw=window.localStorage&&window.localStorage.getItem("farmMineRigActive");
var curArr=[0,1,2,3].map(function(i){return !!(cfg.rigs[i]&&cfg.rigs[i].active);});
if(prevRaw){
var prevArr=JSON.parse(prevRaw);
if(Array.isArray(prevArr)&&prevArr.length===4){
for(var ti=0;ti<4;ti++){
if(prevArr[ti]!==curArr[ti]){
trainLocations[ti]=prevArr[ti]?"spur":"depot";
depotTransitions.push({rig:ti,to:curArr[ti]?"spur":"depot"});
}
}
}
}
if(window.localStorage)window.localStorage.setItem("farmMineRigActive",JSON.stringify(curArr));
}catch(e){}
function updateDepotCount(){
var el=document.getElementById("depotCount");
if(!el)return;
var n=0;
for(var i=0;i<4;i++)if(trainLocations[i]==="depot")n++;
var countText=n+" parked";
if(el.textContent!==countText)el.textContent=countText;
}
function queueRigTransition(rigIdx, active){
if(rigIdx<0||rigIdx>3||!cfg.rigs[rigIdx])return;
var wasActive=!!cfg.rigs[rigIdx].active;
cfg.rigs[rigIdx].active=!!active;
var siteEl=document.querySelectorAll(".site")[rigIdx];
if(siteEl)siteEl.classList.toggle("parked",!active);
var targetLoc=active?"spur":"depot";
if(wasActive!==!!active || trainLocations[rigIdx]!==targetLoc){
depotTransitions=depotTransitions.filter(function(tr){return tr.rig!==rigIdx;});
if(trainLocations[rigIdx]!==targetLoc){
depotTransitions.push({rig:rigIdx,to:targetLoc});
}
}
activeCars=[];
cfg.rigs.forEach(function(r,idx){if(r.active)activeCars.push(idx);});
activeCars.sort(function(a,b){return b-a;});
try{
if(window.localStorage)window.localStorage.setItem("farmMineRigActive",JSON.stringify(cfg.rigs.map(function(r){return !!r.active;})));
}catch(e){}
window.__mineTrainDirty=true;
updateDepotCount();
}
function stepDepotTransitions(time){
if(play.mode==="replay")return null;
if(!depotTransitNow&&depotTransitions.length){
var next=depotTransitions.shift();
var pObj=buildSpurToDepotPath(next.rig);
if(pObj){
var dist=Math.max(40,pObj.endLocoS-pObj.startLocoS);
var dur=clamp(dist/115,1.6,4.2);
depotTransitNow={rig:next.rig,to:next.to,t0:time,dur:dur,pathObj:pObj};
trainLocations[next.rig]=next.to==="spur"?"transit-to-spur":"transit-to-depot";
updateDepotCount();
}else{
trainLocations[next.rig]=next.to;
updateDepotCount();
}
}
if(depotTransitNow){
var u=clamp((time-depotTransitNow.t0)/Math.max(0.01,depotTransitNow.dur),0,1);
var e=trapProfile(u);
var po=depotTransitNow.pathObj;
var sLoco=depotTransitNow.to==="depot"?lerp(po.startLocoS,po.endLocoS,e):lerp(po.endLocoS,po.startLocoS,e);
var pose=poseOnPath(po.path,sLoco,21,depotTransitNow.to==="spur");
var out={rig:depotTransitNow.rig,loco:pose.loco,car:pose.car,to:depotTransitNow.to,u:u};
if(u>=1){
trainLocations[depotTransitNow.rig]=depotTransitNow.to;
depotTransitNow=null;
updateDepotCount();
}
return out;
}
return null;
}
function multiShareRigs(){
var a=activeDigRigs();
return a.length?a:[0];
}
function multiShareSchedule(){
var rigs=multiShareRigs();
var loadT=rigs.length>=3?2.2:2.8;
var unloadT=1.6;
var phases=[], t=0;
rigs.forEach(function(ri){
var pObj=buildSpurToUnPath(ri);
var dist=pObj?Math.max(60,pObj.endLocoS-pObj.startLocoS):220;
var mv=clamp(dist/85,2.2,4.4);
phases.push({type:"load",rig:ri,t0:t,t1:t+loadT});t+=loadT;
phases.push({type:"to-un",rig:ri,t0:t,t1:t+mv,pathObj:pObj});t+=mv;
phases.push({type:"unload",rig:ri,t0:t,t1:t+unloadT,pathObj:pObj});t+=unloadT;
phases.push({type:"return",rig:ri,t0:t,t1:t+mv,pathObj:pObj});t+=mv;
});
return {phases:phases,total:Math.max(t,4.0),rigs:rigs};
}
function rigShareTargetFill(ri){
var rg=cfg.rigs&&cfg.rigs[ri];
if(!rg)return 0;
if(!rg.active && !(play.demo && ri===0))return 0;
var totHr=0;
for(var k=0;k<4;k++){if(cfg.rigs[k]&&cfg.rigs[k].active)totHr+=Math.max(0,cfg.rigs[k].hr||0);}
var shareRatio=totHr>0?(Math.max(0,rg.hr||0)/totHr):1;
var evPrl=(play.event&&play.event.prl!=null)?Number(play.event.prl):null;
var amtScale=(evPrl!=null&&isFinite(evPrl)&&evPrl>0)?clamp(evPrl/Math.max(1,cfg.threshold||20),0.3,1):0.78;
return clamp(amtScale*(0.45+0.55*shareRatio),0.25,1);
}
window.__mineMultiShare=null;
function renderMultiShare(elapsed,time){
var sched=multiShareSchedule();
var st=window.__mineLoadState;
st.active=false;st.v=-1;st.braking=false;st.departing=false;st.rig=-1;st.parkedRig=-1;
for(var z=0;z<4;z++){st.pouring[z]=0;}
var ph=sched.phases[sched.phases.length-1];
for(var pi=0;pi<sched.phases.length;pi++){
if(elapsed>=sched.phases[pi].t0&&elapsed<sched.phases[pi].t1){ph=sched.phases[pi];break;}
}
var u=clamp((elapsed-ph.t0)/Math.max(0.001,ph.t1-ph.t0),0,1);
var ri=ph.rig;
var targetFill=rigShareTargetFill(ri);
var sp=rigSpurPose(ri);
var pose=null, fill=0, unloadU=0;
if(ph.type==="load"){
pose=sp?{loco:sp.loco,car:sp.car}:null;
st.active=true;st.rig=ri;st.parkedRig=ri;st.phaseType="load";st.v=u;
var passes=2, pass=Math.min(passes-1,Math.floor(u*passes)), pu=(u*passes)%1;
if(u>=1){pass=passes-1;pu=1;}
st.loaderPass=pass;st.loaderU=pu;
var pf=pu<0.62?0:(pu>=0.86?1:ease((pu-0.62)/0.24));
fill=clamp((pass+pf)/passes,0,1)*targetFill;
st.carFill[ri]=fill;
st.pouring[ri]=(pu>=0.62&&pu<=0.86)?Math.sin(Math.PI*(pu-0.62)/0.24):0;
if(pose){
var cArr=[null,null,null,null];cArr[ri]=pose.car;
window.__mineSidingPose={loco:pose.loco,cars:cArr,rig:ri};
}
if(!probing){
if(pu>=0.18&&!accented[play.start+":msc"+ri+pass]){accented[play.start+":msc"+ri+pass]=true;playSound("loaderPickup");}
if(pu>=0.64&&!accented[play.start+":mpr"+ri+pass]){accented[play.start+":mpr"+ri+pass]=true;playSound("loaderDump");playSound("gemClink");}
}
}else if(ph.type==="to-un"){
window.__mineSidingPose=null;
var eOut=trapProfile(u);
var po=ph.pathObj||buildSpurToUnPath(ri);
pose=po?poseOnPath(po.path,lerp(po.startLocoS,po.endLocoS,eOut),21,false):null;
fill=targetFill;
st.carFill[ri]=fill;
if(pose)currentPose={head:lerp(G.home[ri],G.stops.un,eOut),cars:cars.map(function(){return lerp(G.home[ri],G.stops.un,eOut)-spacing;})};
}else if(ph.type==="unload"){
window.__mineSidingPose=null;
var poU=ph.pathObj||buildSpurToUnPath(ri);
pose=poU?poseOnPath(poU.path,poU.endLocoS,21,false):null;
unloadU=u;
fill=targetFill*(1-ease(u));
st.carFill[ri]=fill;
currentPose=parkedPose("un");
if(!probing&&u>=0.15&&!accented[play.start+":mun"+ri]){accented[play.start+":mun"+ri]=true;playSound("gemClink");}
}else{
window.__mineSidingPose=null;
var eRet=trapProfile(u);
var poR=ph.pathObj||buildSpurToUnPath(ri);
pose=poR?poseOnPath(poR.path,lerp(poR.endLocoS,poR.startLocoS,eRet),21,true):null;
fill=0; // Empty return!
st.carFill[ri]=0;
if(pose)currentPose={head:lerp(G.stops.un,G.home[ri],eRet),cars:cars.map(function(){return lerp(G.stops.un,G.home[ri],eRet)-spacing;})};
}
window.__mineMultiShare={rig:ri,type:ph.type,u:u,pose:pose,fill:fill,unloadU:unloadU};
baseScene();
drawShares(time,0,clamp((elapsed%2.2)/2.2,0,.999));
drawDigLoaders(st.v>=0?st.v:-1);
}
function renderSequence(time){
var elapsed=clamp(time-play.start,0,play.duration);
if(play.kind==="share"){
renderMultiShare(elapsed,time);
return;
}
window.__mineMultiShare=null;
if(play.prelude>0){
if(elapsed<digLoadLen()){
baseScene();
var st=updateLoadState(elapsed,digLoadLen());
drawShares(time,0,clamp((elapsed%2.2)/2.2,0,.999));
drawDigLoaders(st.v>=0?st.v:-1);
return;
}
window.__mineLoadState.active=false;
window.__mineSidingPose=null;
if(elapsed<play.prelude){
var destPose=play.kind==="share"?play.shareUnPose:play.payoutMainStart;
drawTravel(parkedPose("home"),destPose,(elapsed-digLoadLen())/(play.prelude-digLoadLen()),time,true);
return;
}
}
window.__mineLoadState.active=false;
window.__mineSidingPose=null;
var mainDur=play.duration-(play.prelude||0);
renderMain(clamp((elapsed-(play.prelude||0))/mainDur,0,1),time);
}
var demoBadge=document.createElement("div");
demoBadge.id="demoBadge";
demoBadge.setAttribute("role","status");
demoBadge.innerHTML="DEMO<small>simulation</small>";
var demoHeader=document.querySelector(".hd h1");
if(demoHeader)demoHeader.appendChild(demoBadge);
else document.body.appendChild(demoBadge);
function waitingCaption(){
var latest=latestEvent(cfg.events);
return latest?eventCaption(latest,false)+" · waiting":"Waiting for the next step · shares keep arriving";
}
function updateDemoBadge(){
var on=play.mode==="replay"&&play.demo;
document.body.classList.toggle("demoRunning",on);
demoBadge.style.display=on?"block":"none";
}
var solarHums={},solarAudioLast=[],solarLastBlast=-10;
function solarHumCount(){
return Object.keys(solarHums).length;
}
function stopSolarHum(i){
var h=solarHums[i];
if(!h)return;
delete solarHums[i];
try{h.osc.stop();h.osc2.stop();}catch(e){}
try{h.gain.disconnect();h.osc.disconnect();h.osc2.disconnect();}catch(e){}
}
function stopAllSolarHums(){
Object.keys(solarHums).forEach(stopSolarHum);
solarAudioLast=[];
}
function setSolarHum(i,watts){
if(!actx)return;
var level=clamp((watts||0)/2000,0,1);
var h=solarHums[i];
if(!h){
if(voices.length+solarHumCount()>=maxVoices){
var victim=voices.find(function(v){return !v.priority;});
if(!victim)return;
try{victim.sources.forEach(function(src){src.stop();});}catch(e){}
finishVoice(victim);
}
var gain=actx.createGain();
gain.gain.setValueAtTime(.0001,actx.currentTime);
var osc=actx.createOscillator(),osc2=actx.createOscillator();
osc.type="sine";osc2.type="triangle";
var filter=actx.createBiquadFilter();filter.type="lowpass";filter.frequency.value=420;
osc.connect(filter);osc2.connect(filter);filter.connect(gain);gain.connect(master);
osc.start();osc2.start();
h=solarHums[i]={gain:gain,osc:osc,osc2:osc2,watts:watts,frequency:0,volume:0};
soundCounts.solarHum=(soundCounts.solarHum||0)+1;
peakVoices=Math.max(peakVoices,voices.length+solarHumCount());
}
var now=actx.currentTime;
var freq=72+78*level+i*3;
var vol=(.006+.014*level)/Math.sqrt(Math.max(1,activeCars.length));
h.watts=watts;h.frequency=freq;h.volume=vol;
oscFreq(h,now,freq,vol);
}
function oscFreq(h,now,freq,vol){
h.osc.frequency.setTargetAtTime(freq,now,.12);
h.osc2.frequency.setTargetAtTime(freq*1.5,now,.12);
h.gain.gain.setTargetAtTime(vol,now,.12);
}
function solarVoice(kind,parts,priority){
if(!canSound()||probing||manual)return;
var duration=0;
parts.forEach(function(p){duration=Math.max(duration,(p.delay||0)+p.duration);});
var v=voice(duration,.001,priority);
if(!v)return;
var now=actx.currentTime;
v.gain.gain.cancelScheduledValues(now);
v.gain.gain.setValueAtTime(1,now);
parts.forEach(function(p){
var st=now+(p.delay||0),en=st+p.duration;
var g=actx.createGain();
g.gain.setValueAtTime(.0001,now);
g.gain.setValueAtTime(.0001,st);
if(p.rise){
g.gain.exponentialRampToValueAtTime(Math.max(.0002,p.volume),st+p.duration*.85);
g.gain.exponentialRampToValueAtTime(.0001,en);
}else{
g.gain.exponentialRampToValueAtTime(Math.max(.0002,p.volume),st+.006);
g.gain.exponentialRampToValueAtTime(.0001,en);
}
var src;
if(p.noise){
src=actx.createBufferSource();src.buffer=noiseBuffer;src.loop=true;
var f=actx.createBiquadFilter();f.type=p.type||"bandpass";f.frequency.value=p.freq||900;f.Q.value=p.q||.8;
src.connect(f);f.connect(g);
}else{
src=actx.createOscillator();src.type=p.type||"sine";
src.frequency.setValueAtTime(p.freq,st);
if(p.end)src.frequency.exponentialRampToValueAtTime(p.end,en);
src.connect(g);
}
g.connect(v.gain);
v.sources.push(src);v.remaining++;
src.onended=function(){
try{src.disconnect();g.disconnect();}catch(e){}
v.remaining--;
if(v.remaining<=0)finishVoice(v);
};
src.start(st);src.stop(en+.02);
});
soundCounts[kind]=(soundCounts[kind]||0)+1;
}
function updateSolarAudio(time){
if(!canSound()){
if(solarHumCount())stopAllSolarHums();
return;
}
cfg.rigs.forEach(function(r,i){
if(!r.active||r.w===0){
stopSolarHum(i);solarAudioLast[i]=null;return;
}
setSolarHum(i,r.w);
var period=clamp(2.4/Math.sqrt(Math.max(.1,r.hr)),1.4,4.2);
var p=ex[i].solarPhase||0;
var prev=solarAudioLast[i];
solarAudioLast[i]=p;
if(manual||probing||prev==null)return;
var delta=p-prev;
if(delta<0)delta+=1;
if(delta<=0||delta>.5)return;
function crossedPhase(at){
if(p>=prev)return prev<at&&p>=at;
return at>prev||at<=p;
}
});
}
function isPipelineKind(k){return k==="payout"||k==="deposit"||k==="conversion";}
function pipelineOwner(){
if(play&&play.mode==="replay"&&isPipelineKind(play.kind)&&play.pipelineRig!=null)return play.pipelineRig;
for(var i=0;i<4;i++)if(cfg.rigs[i]&&cfg.rigs[i].active)return i;
return 0;
}
var pipelineRouteCache={key:null,routes:null};
function pipelineRoute(ri,target){
var sr=sidingRoute(ri,true);
if(!sr||!G||!target)return null;
var depot=trainLocations[ri]==="depot"?rigDepotPose(ri):null;
var home=depot||rigSpurPose(ri);
if(!home)return null;
var key=G.path.pts.map(function(p){return p[0].toFixed(1)+","+p[1].toFixed(1);}).join(";");
key+="|"+sidingLayoutKey()+"|"+(depot?[depot.loco.x,depot.loco.y].join(","):"spur");
if(pipelineRouteCache.key!==key)pipelineRouteCache={key:key,routes:{}};
var rk=ri+":"+target.head.toFixed(2)+":"+(target.cars?target.cars[0].toFixed(2):"");
if(pipelineRouteCache.routes[rk])return pipelineRouteCache.routes[rk];
var pts=[];
function add(x,y){
var p=pts[pts.length-1];
if(!p||Math.hypot(p[0]-x,p[1]-y)>0.01)pts.push([x,y]);
}
var join;
if(depot){
var dr=depotRoute(),b=dr.berths[ri];
add(home.car.x,home.car.y);
add(home.loco.x,home.loco.y);
var qBranch=0,best=Infinity;
for(var dq=0;dq<=dr.path.len;dq+=2){
var dp=dr.path.at(dq);
if(Math.abs(dp.y-dr.y)<0.01){qBranch=dq;break;}
}
var bp=dr.path.at(qBranch);
add(bp.x,bp.y);
for(var j=dr.path.pts.length-1;j>=0;j--){
var rp=dr.path.pts[j];
if(rp[0]>bp.x+0.01)add(rp[0],rp[1]);
}
join=mainSNear(dr.path.pts[0][0],dr.path.pts[0][1]);
}else{
add(home.car.x,home.car.y);
add(home.loco.x,home.loco.y);
var acc=0;
for(var si=1;si<sr.pts.length;si++){
var p0=sr.pts[si-1],p1=sr.pts[si];
acc+=Math.hypot(p1[0]-p0[0],p1[1]-p0[1]);
if(acc>home.qLoco+0.01&&acc<=sr.qJ+0.01)add(p1[0],p1[1]);
}
var jp=sr.path.at(sr.qJ);
add(jp.x,jp.y);
join=mainSNear(jp.x,jp.y);
}
var mj=G.path.at(join);add(mj.x,mj.y);
var main=[];
var ms=0;
for(var mi=0;mi<G.path.pts.length;mi++){
if(mi>0)ms+=Math.hypot(G.path.pts[mi][0]-G.path.pts[mi-1][0],G.path.pts[mi][1]-G.path.pts[mi-1][1]);
main.push({s:ms,p:G.path.pts[mi]});
}
if(target.head>=join){
for(var a=0;a<main.length;a++)if(main[a].s>join&&main[a].s<target.head)add(main[a].p[0],main[a].p[1]);
}else{
for(var z=main.length-1;z>=0;z--)if(main[z].s<join&&main[z].s>target.head)add(main[z].p[0],main[z].p[1]);
}
var end=G.path.at(target.head);add(end.x,end.y);
var route={path:pathOf(pts),home:home,start:Math.hypot(home.loco.x-home.car.x,home.loco.y-home.car.y)};
pipelineRouteCache.routes[rk]=route;
return route;
}
function pipelineTravelDuration(ri,target){
var r=pipelineRoute(ri,target);
if(!r)return travelDuration(currentPose||parkedPose("home"),target);
var riTarget=pipelineRoute(ri,{head:(target.cars&&target.cars[0]!=null?target.cars[0]:target.head-offsets[0]),cars:[(target.cars&&target.cars[0]!=null?target.cars[0]:target.head-offsets[0])]});
var d=Math.max(0,r.path.len-r.start,riTarget?riTarget.path.len:0);
return Math.max(2.6,d/155);
}
function pipelineDrawPose(time){
if(play.mode!=="replay"||!isPipelineKind(play.kind)||!currentPose)return null;
var reverse=play.segment==="return"&&play.returnToPark;
var outbound=play.segment==="to-demo"&&play.pipelineFromPark;
if(!reverse&&!outbound)return null;
var ri=pipelineOwner();
var target=reverse?play.returnFrom:play.stepStart;
var r=pipelineRoute(ri,target);
if(!r)return null;
var elapsed=Math.max(0,time-play.start);
var out=play.outDur||0;
var progress=reverse?1-clamp((elapsed-out-play.duration)/Math.max(.001,play.backDur),0,1):clamp(elapsed/Math.max(.001,out),0,1);
var e=reverse?1-trapProfile(1-progress):trapProfile(progress);
if(e<=0)return {loco:Object.assign({},r.home.loco),car:Object.assign({},r.home.car)};
var mainCar=target.cars&&target.cars[0]!=null?target.cars[0]:target.head-offsets[0];
var mainGap=target.head-mainCar;
var lp=null,cp=null;
function point(p){return {x:p.x,y:p.y,flip:reverse?(p.fx>.35):!(p.fx>.35),fx:p.fx,fy:p.fy};}
var carRoute=pipelineRoute(ri,{head:mainCar,cars:[mainCar]});
var s=lerp(r.start,r.path.len,e);
lp=point(r.path.at(s));
cp=point(carRoute.path.at(carRoute.path.len*e));
if(e>=1){
var endLoco=G.path.at(target.head),endCar=G.path.at(mainCar);
lp=point(endLoco);lp.flip=!(endLoco.fx>.35);
cp=point(endCar);cp.flip=!(endCar.fx>.35);
}
return {loco:lp,car:cp};
}
function finishPlay(){ window.__mineIdleApplied=false; window.__mineMultiShare=null;
play.mode="waiting";
play.kind=null;
play.demo=false;
play.event=null;
play.park=realPark();
play.segment="waiting";
accented={};
director.forceF=0;
updateDemoBadge();
setCaption(waitingCaption());
}
function pathLandmarks(g){
if(!g||!g.path||!g.stops)return null;
var vStop=(activeCars.length&&g.vaultCarStops)?g.vaultCarStops[activeCars[activeCars.length-1]]:g.stops.vault;
return [0,g.locoHome,g.stops.un,g.stops.conf,g.stops.pay,vStop,g.stops.btc,g.stops.tangem,g.path.len];
}
function remapHead(h,oldG,newG){
if(typeof h!=="number"||!isFinite(h))return h;
var a=pathLandmarks(oldG), b=pathLandmarks(newG);
if(!a||!b)return h;
if(h<=a[0])return b[0];
for(var i=0;i<a.length-1;i++){
if(h<=a[i+1]){
var span=a[i+1]-a[i];
var frac=span>0.001?(h-a[i])/span:0;
return b[i]+frac*(b[i+1]-b[i]);
}
}
return b[b.length-1];
}
function remapPose(pose,oldG,newG){
if(!pose||typeof pose.head!=="number")return pose;
var nh=remapHead(pose.head,oldG,newG);
return {head:nh,cars:cars.map(function(c,i){return nh-offsets[i];})};
}
function remapAllPoses(oldG,newG){
if(currentPose)currentPose=remapPose(currentPose,oldG,newG);
if(play){
if(play.from)play.from=remapPose(play.from,oldG,newG);
if(play.stepStart)play.stepStart=remapPose(play.stepStart,oldG,newG);
if(play.stepEnd)play.stepEnd=remapPose(play.stepEnd,oldG,newG);
if(play.returnTo)play.returnTo=remapPose(play.returnTo,oldG,newG);
if(play.returnFrom)play.returnFrom=remapPose(play.returnFrom,oldG,newG);
if(play.returnTarget)play.returnTarget=remapPose(play.returnTarget,oldG,newG);
if(play.payoutMainStart)play.payoutMainStart=remapPose(play.payoutMainStart,oldG,newG);
if(play.hold)play.hold=remapPose(play.hold,oldG,newG);
}
}
var refineryExpand=0, refineryOpenState=false, lastLayoutDt=0.016;
var layoutMode="refineryOpen";
var elMine=document.querySelector(".mine");
var elPipeStations=Array.prototype.slice.call(document.querySelectorAll(".pipeline .station"));
var elVault=document.getElementById("stVault");
var elBtc=document.getElementById("stBtc");
var elTangem=document.getElementById("stTangem");
var refineryClosedPx=null, refineryOpenPx=null, refineryVpKey="";
function viewportKey(){return ((document.documentElement&&document.documentElement.clientWidth)||window.innerWidth||0)+"x"+((document.documentElement&&document.documentElement.clientHeight)||window.innerHeight||0);}
function clearRefineryInline(){
if(elMine){elMine.style.flexBasis="";elMine.style.removeProperty("height");elMine.style.removeProperty("min-height");elMine.style.removeProperty("max-height");}
elPipeStations.forEach(function(el){el.style.removeProperty("height");});
if(elVault)elVault.style.removeProperty("height");
if(elBtc)elBtc.style.removeProperty("height");
if(elTangem)elTangem.style.removeProperty("height");
}
function snapshotHeights(){
var sts=[];
elPipeStations.forEach(function(el){
if(el.id==="stBtc"||el.id==="stTangem")return;
sts.push(el.getBoundingClientRect().height);
});
return {
mine:elMine?elMine.getBoundingClientRect().height:0,
sts:sts,
vault:elVault?elVault.getBoundingClientRect().height:0,
btc:elBtc?elBtc.getBoundingClientRect().height:0,
tangem:elTangem?elTangem.getBoundingClientRect().height:0
};
}
function measureEndpoints(){
var wasOpen=document.body.classList.contains("refineryOpen");
var wasTruck=document.body.classList.contains("truckOpen");
var prevExpand=refineryExpand;
refineryExpand=0;
clearRefineryInline();
if(document.documentElement){document.documentElement.classList.remove("refineryOpen","truckOpen");document.documentElement.style.overflowY="";}
document.body.classList.remove("refineryOpen","truckOpen");
document.body.style.overflowY="";
document.body.style.removeProperty("height");
if(typeof fitMineViewport==="function")fitMineViewport();
refineryClosedPx=snapshotHeights();
clearRefineryInline();
if(document.documentElement)document.documentElement.classList.add(layoutMode);
document.body.classList.add(layoutMode);
refineryOpenPx=snapshotHeights();
if(layoutMode==="refineryOpen"&&refineryClosedPx&&refineryOpenPx){
refineryOpenPx.mine=refineryClosedPx.mine;
refineryOpenPx.sts=refineryClosedPx.sts.slice();
refineryOpenPx.vault=refineryClosedPx.vault;
refineryOpenPx.tangem=refineryClosedPx.tangem;
}
refineryExpand=prevExpand;
if(document.documentElement){
document.documentElement.classList.remove("refineryOpen","truckOpen");
document.documentElement.classList.toggle("refineryOpen",wasOpen);
document.documentElement.classList.toggle("truckOpen",wasTruck);
}
document.body.classList.remove("refineryOpen","truckOpen");
document.body.classList.toggle("refineryOpen",wasOpen);
document.body.classList.toggle("truckOpen",wasTruck);
refineryVpKey=viewportKey();
}
function setMineH(v){
if(!elMine)return;
var px=v.toFixed(2)+"px";
elMine.style.flexBasis=px;
elMine.style.setProperty("height",px,"important");
elMine.style.setProperty("min-height",px,"important");
elMine.style.setProperty("max-height",px,"important");
}
function applyRefineryHeights(e){
applyRefineryHeightsBase(e);
var ready=false;
if(document.body.classList.contains("truckOpen")&&elTangem){
ready=elTangem.offsetHeight>=68;
}
document.body.classList.toggle("truckRoadReady",ready);
var refScroll=(layoutMode==="refineryOpen"&&e>0.001)||document.body.classList.contains("refineryOpen");
if(document.documentElement){
document.documentElement.classList.toggle("refineryOpen",refScroll);
document.documentElement.classList.toggle("truckOpen",document.body.classList.contains("truckOpen"));
document.documentElement.style.overflowY=refScroll?"auto":"";
}
document.body.style.overflowY=refScroll?"auto":"";
if(refScroll)document.body.style.setProperty("height","auto","important");
else document.body.style.removeProperty("height");
window.__mineBoxCache=null;
window.__mineTrainDirty=true;
if(typeof resizeTrain==="function")resizeTrain();
}
function applyRefineryHeightsBase(e){
var raw=clamp(e,0,1);
refineryVpKey=viewportKey();
if(raw<=0){
clearRefineryInline();
document.body.classList.remove("refineryOpen","truckOpen");
return;
}
if(raw>=1){
if(!refineryClosedPx||!refineryOpenPx)measureEndpoints();
var o1=refineryOpenPx;
if(o1){
setMineH(o1.mine);
var k1=0;
elPipeStations.forEach(function(el){if(el.id==="stBtc"||el.id==="stTangem")return;el.style.setProperty("height",(o1.sts[k1]||0).toFixed(2)+"px","important");k1++;});
if(elVault)elVault.style.setProperty("height",o1.vault.toFixed(2)+"px","important");
if(elBtc)elBtc.style.setProperty("height",o1.btc.toFixed(2)+"px","important");
if(elTangem)elTangem.style.setProperty("height",o1.tangem.toFixed(2)+"px","important");
}
document.body.classList.remove("refineryOpen","truckOpen");
document.body.classList.add(layoutMode);
return;
}
if(!refineryClosedPx||!refineryOpenPx)measureEndpoints();
var u=ease(raw);
var c=refineryClosedPx, o=refineryOpenPx;
setMineH(lerp(c.mine,o.mine,u));
var k=0;
elPipeStations.forEach(function(el){
if(el.id==="stBtc"||el.id==="stTangem")return;
el.style.setProperty("height",lerp(c.sts[k]||0,o.sts[k]||0,u).toFixed(2)+"px","important");k++;
});
if(elVault)elVault.style.setProperty("height",lerp(c.vault,o.vault,u).toFixed(2)+"px","important");
if(elBtc)elBtc.style.setProperty("height",lerp(c.btc,o.btc,u).toFixed(2)+"px","important");
if(elTangem)elTangem.style.setProperty("height",lerp(c.tangem,o.tangem,u).toFixed(2)+"px","important");
document.body.classList.remove("refineryOpen","truckOpen");
document.body.classList.toggle(layoutMode,layoutMode==="truckOpen"?u>0:u>0.96);
}
function syncRefineryLayout(dt){
var target=play.mode!=="replay"?null:play.kind==="conversion"?"refineryOpen":play.kind==="tangem"?"truckOpen":null;
if(target&&target!==layoutMode){
layoutMode=target;refineryClosedPx=null;refineryOpenPx=null;window.__mineBoxCache=null;
}
var want=target&&target===layoutMode?1:0;
var step=Math.min(0.024, Math.max(0.001, dt||0.016))/(layoutMode==="truckOpen"?0.65:1.4);
var next=refineryExpand;
if(want>refineryExpand) next=Math.min(1,refineryExpand+step);
else if(want<refineryExpand) next=Math.max(0,refineryExpand-step);
var resized=refineryVpKey!==viewportKey();
var changed=Math.abs(next-refineryExpand)>1e-5||(want===1&&!refineryOpenState)||(want===0&&refineryOpenState&&next===0)||resized;
if(changed){
refineryExpand=next;
refineryOpenState=refineryExpand>0.12;
if(resized){refineryClosedPx=null;refineryOpenPx=null;}
applyRefineryHeights(refineryExpand);
fitMineViewport();
measure();if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
}
}
function applyScene(time,dt){
clockNow=time;
lastLayoutDt=dt!=null?dt:0.016;
try{syncRefineryLayout(lastLayoutDt);}catch(e){showMineError(e);}
if(!G)measure();
if(play.mode!=="replay"){
if(!window.__mineIdleApplied){
drawDigLoaders(-1);
fx.innerHTML="";
applyCore(time);
positionStockGrowthAll();
updateDemoBadge();
window.__mineIdleApplied=true;
}
updateSolarAudio(time);
return;
}
window.__mineIdleApplied=false;
drawDigLoaders(-1);
if(fx.childNodes.length) fx.innerHTML="";
if(play.mode==="replay"){
var elapsed=Math.max(0,time-play.start);
var out=play.outDur||0,back=play.backDur||0;
if(elapsed<out){
play.segment="to-demo";
drawTravel(play.from,play.stepStart,elapsed/out,time,false);
}else if(elapsed<out+play.duration){
play.segment="step";
renderSequence(play.start+(elapsed-out));
}else if(elapsed<out+play.duration+back){
play.segment="return";
if(!play.returnFrom){
play.returnFrom=copyTrain(currentPose)||play.stepEnd;
if(isPipelineKind(play.kind)&&play.returnToPark){
var _retRig=pipelineOwner();
var _retS=G.home[_retRig]!=null?G.home[_retRig]:G.locoHome;
play.returnTarget={head:_retS,cars:cars.map(function(){return _retS-spacing;})};
play.backDur=pipelineTravelDuration(_retRig,play.returnFrom);
}else{
play.returnTarget=parkedPose(realPark());
play.backDur=travelDuration(play.returnFrom,play.returnTarget);
}
back=play.backDur;
}
if(back<=0){
finishPlay();
applyCore(time);
}else{
drawTravel(play.returnFrom,play.returnTarget,(elapsed-out-play.duration)/back,time,false);
}
}else{
finishPlay();
applyCore(time);
}
if(play.mode==="replay"){
setCaption(eventCaption(play.event||{kind:play.kind,labelTime:""},play.demo));
}
}else{
applyCore(time);
}
if(play.mode==="replay"&&play.segment==="step"){
var t=time-play.start-(play.outDur||0);
var localLoading=(play.kind==="payout"&&play.prelude>0&&t<play.prelude)||play.kind==="share"||play.kind==="maturity";
if(!localLoading)drawShares(time);
}
positionStockGrowthAll();
updateDemoBadge();
updateSolarAudio(time);
}
function positionStockGrowthAll(){
ex.forEach(function(e){if(e.added)positionStockGrowth(e);});
}
function startPlay(kind,demo,event,interrupt){
if(play.mode==="replay"){
if(!interrupt)return;
if(play.demo&&play.kind===kind&&!interrupt)return;
}
if(!G)measure();
var _wasWaiting=play.mode!=="replay";
var _dRig=0;for(var _di=0;_di<4;_di++){if(cfg.rigs[_di]&&cfg.rigs[_di].active){_dRig=_di;break;}}
var _spurMainS=(G&&G.home&&G.home[_dRig]!=null)?G.home[_dRig]:(G?G.locoHome:0);
var _spurStartPose={head:_spurMainS,cars:cars.map(function(){return _spurMainS-spacing;})};
var _wasPipeline=!_wasWaiting&&isPipelineKind(play.kind);
var saved=_wasWaiting?_spurStartPose:(copyTrain(currentPose)||parkedPose(play.park||realPark()));
play.mode="replay";
play.kind=kind;
play.demo=!!demo;
play.event=event||null;
play.start=clockNow;
play.pipelineRig=_dRig;
if(!_wasWaiting&&isPipelineKind(play.kind)&&play.pipelineRigOwner!=null&&_wasPipeline)play.pipelineRig=play.pipelineRigOwner;
play.pipelineRigOwner=play.pipelineRig;
play.pipelineFromPark=_wasWaiting;
play.returnToPark=false;
play.returnFrom=null;
play.returnTarget=null;
play.parkBefore=play.park||realPark();
play.hold=saved;
play.prelude=0;
play.duration=durationFor(kind);
accented={};
probing=true;
var startClock=clockNow;
var prevPose=copyTrain(currentPose);
try{
if(kind==="payout"&&activeCars.length){
play.prelude=0;
}else if(kind==="share"){
play.prelude=0;
play.duration=multiShareSchedule().total;
}
renderSequence(play.start);
play.stepStart=copyTrain(currentPose);
renderSequence(play.start+play.duration);
play.stepEnd=copyTrain(currentPose);
}finally{
clockNow=startClock;
if(prevPose)currentPose=prevPose;
probing=false;
accented={};
}
if((kind==="payout"||kind==="share")&&window.__mineLoadState){
window.__mineLoadState.active=false;
window.__mineLoadState.carFill=[0,0,0,0];
window.__mineLoadState.parkedRig=-1;
window.__mineSidingPose=null;
}
play.from=saved;
play.returnTo=parkedPose(realPark());
play.outDur=kind==="share"?0:(trainDistance(saved,play.stepStart)>=1?travelDuration(saved,play.stepStart):0);
play.backDur=kind==="share"?0:travelDuration(play.stepEnd,play.returnTo);
if(isPipelineKind(kind)){
if(play.pipelineFromPark)play.outDur=pipelineTravelDuration(play.pipelineRig,play.stepStart);
play.returnTo=copyTrain(_spurStartPose);
play.backDur=pipelineTravelDuration(play.pipelineRig,play.stepEnd);
play.returnToPark=true;
}
if(demo){
demoBadge.innerHTML="DEMO<small>running</small>";
demoBadge.style.display="block";
document.body.classList.add("demoRunning");
}
updateDemoBadge();
setCaption((demo?"DEMO running · ":"")+eventCaption(event||{kind:kind,labelTime:""},demo));
previousSound=null;
applyScene(clockNow,0.016);
}
function bindTap(el, kind, eventFactory) {
if (!el) return;
el.style.cursor = "pointer";
el.style.touchAction = "manipulation";
el.addEventListener("touchstart", function(){ el.classList.add("tapPress"); }, {passive:true});
el.addEventListener("touchend", function(){ setTimeout(function(){ el.classList.remove("tapPress"); }, 160); }, {passive:true});
el.addEventListener("touchcancel", function(){ el.classList.remove("tapPress"); }, {passive:true});
var lastTap = 0, touchStartPos = null;
function fire(ev) {
if (ev && ev.target && ev.target.closest && ev.target.closest("a,button")) return;
var now = Date.now();
if (now - lastTap < 350) return;
lastTap = now;
if (ev) { try { ev.stopPropagation(); } catch (e) {} }
demoBadge.innerHTML = "DEMO<small>running</small>";
demoBadge.style.display = "block";
document.body.classList.add("demoRunning");
setCaption("DEMO running · " + kind);
startPlay(kind, true, eventFactory(), true);
}
el.addEventListener("touchstart", function (ev) {
if (ev.touches && ev.touches[0]) touchStartPos = { x: ev.touches[0].clientX, y: ev.touches[0].clientY };
}, { passive: true });
el.addEventListener("touchend", function (ev) {
if (touchStartPos && ev.changedTouches && ev.changedTouches[0]) {
var dx = ev.changedTouches[0].clientX - touchStartPos.x;
var dy = ev.changedTouches[0].clientY - touchStartPos.y;
touchStartPos = null;
if (Math.hypot(dx, dy) > 18) return;
}
fire(ev);
}, false);
el.addEventListener("click", fire, false);
}
Array.prototype.forEach.call(document.querySelectorAll(".site"), function (el) {
bindTap(el, "share", function () { return { kind: "share" }; });
});
bindTap(document.getElementById("stUnconfirmed"), "maturity", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "maturity"; })[0];
return m || { kind: "maturity", labelTime: "demo" };
});
bindTap(document.getElementById("stConfirmed"), "payout", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "payout"; })[0];
return m || { kind: "payout", prl: cfg.lastPayout, labelTime: "demo" };
});
bindTap(document.getElementById("stPayout"), "payout", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "payout"; })[0];
return m || { kind: "payout", prl: cfg.lastPayout, labelTime: "demo" };
});
bindTap(document.getElementById("stVault"), "deposit", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "payout"; })[0];
return { kind: "deposit", prl: m ? m.prl : cfg.lastPayout, labelTime: m ? m.labelTime : "" };
});
bindTap(document.getElementById("stBtc"), "conversion", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "conversion"; })[0];
return m || { kind: "conversion", labelTime: "demo" };
});
bindTap(document.getElementById("stTangem"), "tangem", function () {
var m = (cfg.events || []).filter(function (e) { return e.kind === "tangem"; })[0];
return m || { kind: "tangem", labelTime: "demo" };
});
function fitMineViewport(){
try{
var body=document.body;
body.style.transform="";
body.style.width="";
body.style.height="";
var vh=(document.documentElement&&document.documentElement.clientHeight)||window.innerHeight, vw=(document.documentElement&&document.documentElement.clientWidth)||window.innerWidth;
var inRefinery=body.classList.contains("refineryOpen")||(typeof layoutMode!=="undefined"&&layoutMode==="refineryOpen"&&typeof refineryExpand==="number"&&refineryExpand>0.001);
if(!inRefinery&&!body.classList.contains("truckOpen")){
var dm=document.getElementById("mineArea");
var dps=Array.prototype.slice.call(document.querySelectorAll("#minePipeline .station"));
var dv=document.getElementById("stVault"),db=document.getElementById("stBtc"),dtg=document.getElementById("stTangem");
var dh=document.querySelector(".hd"),df=document.querySelector(".ft"),dp=document.getElementById("minePipeline");
if(dm&&dps.length===3&&dv&&db&&dtg&&dh&&df&&dp){
var bc=getComputedStyle(body);
var avail=vh-(parseFloat(bc.paddingTop)||0)-(parseFloat(bc.paddingBottom)||0);
function margins(el){var c=getComputedStyle(el);return (parseFloat(c.marginTop)||0)+(parseFloat(c.marginBottom)||0);}
var pc=getComputedStyle(dp);
var dd=document.getElementById("trainDepot");
var ddH=(dd&&getComputedStyle(dd).display!=="none")?(dd.getBoundingClientRect().height+margins(dd)):0;
var gaps=margins(dp)+(parseFloat(pc.rowGap)||0)*2+margins(dv)+margins(db)+margins(dtg)+margins(df);
var usable=avail-dh.getBoundingClientRect().height-df.getBoundingClientRect().height-ddH-gaps-1;
var minH=[37,37,37,56,41,40], pref=[43,43,43,70,50,46], maxH=[52,52,52,88,64,52];
function sum(a){return a.reduce(function(x,y){return x+y;},0);}
var target=vh>=780?vh*.565:vh*.525;
var mineH=Math.min(target,usable-sum(minH));
mineH=Math.max(vh*.30,mineH);
var remain=usable-mineH;
if(remain>sum(pref)){
var grow=Math.min(vh*.585-mineH,(remain-sum(pref))*.65);
mineH+=Math.max(0,grow);remain=usable-mineH;
}
var hs=minH.slice(),k;
if(remain<=sum(pref)){
var f=Math.max(0,Math.min(1,(remain-sum(minH))/(sum(pref)-sum(minH))));
for(k=0;k<6;k++)hs[k]=minH[k]+(pref[k]-minH[k])*f;
}else{
var f2=Math.min(1,(remain-sum(pref))/(sum(maxH)-sum(pref)));
for(k=0;k<6;k++)hs[k]=pref[k]+(maxH[k]-pref[k])*f2;
}
function setH(el,h){el.style.setProperty("height",Math.floor(h*10)/10+"px","important");}
setH(dm,mineH);
dm.style.setProperty("min-height",Math.floor(mineH*10)/10+"px","important");
dm.style.setProperty("max-height",Math.floor(mineH*10)/10+"px","important");
dm.style.flexBasis=Math.floor(mineH*10)/10+"px";
dps.forEach(function(el,k){setH(el,hs[k]);});
setH(dv,hs[3]);setH(db,hs[4]);setH(dtg,hs[5]);
}
}else{
}
var bottom=0;
for(var i=0;i<body.children.length;i++){
var ch=body.children[i];
var chPos=getComputedStyle(ch).position;
if(chPos==="absolute"||chPos==="fixed")continue;
var b=ch.getBoundingClientRect();
if(b.bottom>bottom)bottom=b.bottom;
}
var tangem=document.getElementById("stTangem");
if(tangem)bottom=Math.max(bottom,tangem.getBoundingClientRect().bottom);
var ft=document.querySelector(".ft");
if(ft)bottom=Math.max(bottom,ft.getBoundingClientRect().bottom);
if(bottom>vh+1&&!inRefinery){
var over=bottom-vh;
var dm2=document.getElementById("mineArea");
if(dm2){
var curM=dm2.getBoundingClientRect().height;
var nextM=Math.max(160,Math.floor(curM-over-2));
dm2.style.setProperty("height",nextM+"px","important");
dm2.style.setProperty("min-height",nextM+"px","important");
dm2.style.setProperty("max-height",nextM+"px","important");
dm2.style.flexBasis=nextM+"px";
}
}
window.__mineFit={vh:vh,bottom:bottom};
}catch(err){showMineError(err);}
}
fitMineViewport();
var initial = latestEvent(cfg.events);
play.park = initial ? parkFor(initial.kind) : "vault";
try{applyRefineryHeights(0);fitMineViewport();measure();}catch(e){showMineError(e);}
var simTime = 0;
var lastPerfMs = null;
var lastDirectorAt = Date.now();
function perfNow(){
return (window.performance&&typeof window.performance.now==="function")?window.performance.now():Date.now();
}
function onMineVisibilityHidden(){ lastPerfMs=null; }
function onMineVisibilityShown(){ lastPerfMs=null; }
function scheduleDirector(){
if(window.requestAnimationFrame)window.requestAnimationFrame(function(){directorTick();});
else setTimeout(function(){directorTick();},16);
}
function directorTick() {
lastDirectorAt=Date.now();
if (manual && !window.__mineDirectorManual) return;
if (document.hidden) { lastPerfMs=null; scheduleDirector(); return; }
var now=perfNow();
var rawDt=lastPerfMs==null?0.016:(now-lastPerfMs)/1000;
lastPerfMs=now;
var dt=clamp(rawDt, 0.001, 0.025);
simTime += dt;
try { applyScene(simTime, dt); }
catch (err) { showMineError(err); }
scheduleDirector();
}
scheduleDirector();
setInterval(function(){
if(manual && !window.__mineDirectorManual)return;
if(!document.hidden && Date.now()-lastDirectorAt>450){
directorTick();
}
},450);
try {
if (initial) startPlay(initial.kind === "payout" ? "payout" : initial.kind, false, initial);
else setCaption("Waiting for the next step · shares keep arriving");
} catch (err) { showMineError(err); }
window.mineSeek = function (seconds) {
manual = true;
return applyScene(seconds);
};
window.minePlayState = function () {
return { mode: play.mode, kind: play.kind, demo: play.demo, park: play.park,
segment:play.segment||"waiting",caption:capLine.textContent,
badge:getComputedStyle(demoBadge).display!=="none",
train:copyTrain(currentPose),loco:currentPose?[G.path.at(currentPose.head).x,G.path.at(currentPose.head).y]:null,
outDur:play.outDur||0,backDur:play.backDur||0,duration:play.duration,prelude:play.prelude||0 };
};
function startMineFx(){
try{
var dpr=Math.min(1.5,window.devicePixelRatio||1);
var night=!!(cfg.solar&&cfg.solar.night);
var fx=cfg.fx||{};
var scenes=[];
var svgs=Array.prototype.slice.call(document.querySelectorAll("svg.ex"));
svgs.forEach(function(svg,i){
var mach=svg.parentNode;
if(!mach)return;
var c=document.createElement("canvas");
c.className="fxScene";
c.setAttribute("aria-hidden","true");
c.style.cssText="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:3;";
mach.appendChild(c);
svg.style.opacity="0";
scenes.push({canvas:c,ctx:c.getContext("2d"),svg:svg,mach:mach,i:i,parts:[],lastP:null,blastAt:-9,shake:0,wheel:0,loaderX:null,loaderTravel:0,cracks:0});
});
if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
var trainCanvas=document.createElement("canvas");
trainCanvas.id="fxTrain";
trainCanvas.style.cssText="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:21;";
document.body.appendChild(trainCanvas);
var tctx=trainCanvas.getContext("2d");
var layer=document.getElementById("trainLayer");
var rails=document.getElementById("railLayer");
if(layer)layer.style.opacity="0";
var loco=document.getElementById("tloco");
var cars=Array.prototype.slice.call(document.querySelectorAll(".tcar"));
var falling=document.getElementById("fallingGems");
var lastTrain=null, trainSpin=0, lastTs=null, frameMs=0, frames=0, frameAcc=0;
var geode={active:false,t0:0,scale:1};
var stars=[];
for(var si=0;si<28;si++) stars.push({x:((si*47)%100)/100,y:((si*29)%70)/100,p:si*0.7,s:0.6+(si%3)*0.35});
var motes=[];
for(var mi=0;mi<10;mi++) motes.push({x:(mi*37)%100/100,y:(mi*19)%100/100,v:0.02+(mi%4)*0.01});
function rockInfo(){
var diff=fx.diff, base=fx.baseline;
var text=fx.diffText||"n/a";
if(diff==null) return {kind:"granite",label:"Rock: n/a · diff n/a",blasts:3,gems:3,hard:0.5};
var ratio=(base&&base>0)?diff/base:1;
var kind="granite", hard=0.55;
if(ratio<0.92){kind="sandstone";hard=0.25;}
else if(ratio>1.08){kind="basalt";hard=0.9;}
var ch=fx.change24;
var chTxt=ch==null?"":(" ("+(ch>0?"↑":"↓")+Math.abs(ch).toFixed(0)+"% 24h)");
var effortRatio=1;
if(fx.hashEh&&fx.hashEh>0) effortRatio=diff/(fx.hashEh*1e18);
var blasts=Math.max(1,Math.min(6,Math.round(2+hard*3)));
var gems=kind==="sandstone"?5:(kind==="basalt"?2:3);
return {kind:kind,label:"Rock: "+kind+" · diff "+text+chTxt,blasts:blasts,gems:gems,hard:hard,effortRatio:effortRatio};
}
var rock=rockInfo();
var header=document.getElementById("digSolar");
if(header){
var lab=document.createElement("span");
lab.id="mineRockLuck";
lab.style.cssText="font-size:7px;font-weight:600;color:#e6edf3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0;text-align:right;";
var effort=fx.roundEffort;
var last10=fx.last10;
var luck="Luck: effort "+(effort==null?"n/a":Math.round(effort)+"%")+" · last 10 blocks "+(last10==null?"n/a":Math.round(last10)+"%");
lab.textContent=luck;
header.appendChild(lab);
}
function protectCanvas(c){
if(!c)return;
function n(v,d){v=Number(v);return isFinite(v)?v:(d||0);}
function r(v){return Math.max(0.01,n(v,0.01));}
function guard(g){
var add=g.addColorStop.bind(g);
g.addColorStop=function(o,color){return add(Math.max(0,Math.min(1,n(o,0))),color);};
return g;
}
var linear=c.createLinearGradient.bind(c);
c.createLinearGradient=function(x0,y0,x1,y1){
return guard(linear(n(x0),n(y0),n(x1),n(y1)));
};
var radial=c.createRadialGradient.bind(c);
c.createRadialGradient=function(x0,y0,r0,x1,y1,r1){
return guard(radial(n(x0),n(y0),r(r0),n(x1),n(y1),r(r1)));
};
var arc=c.arc.bind(c);
c.arc=function(x,y,radius,a,b,ccw){
return arc(n(x),n(y),r(radius),n(a),n(b),!!ccw);
};
if(typeof c.ellipse==="function"){
var ellipse=c.ellipse.bind(c);
c.ellipse=function(x,y,rx,ry,rot,a,b,ccw){
return ellipse(n(x),n(y),r(rx),r(ry),n(rot),n(a),n(b),!!ccw);
};
}else{
c.ellipse=function(x,y,rx,ry,rot,a,b,ccw){
rx=r(rx);ry=r(ry);rot=n(rot);a=n(a);b=n(b);
var steps=24,span=b-a;
if(!ccw&&span<0)span+=Math.PI*2;
if(ccw&&span>0)span-=Math.PI*2;
for(var i=0;i<=steps;i++){
var t=a+span*i/steps;
var px=rx*Math.cos(t),py=ry*Math.sin(t);
var xx=n(x)+px*Math.cos(rot)-py*Math.sin(rot);
var yy=n(y)+px*Math.sin(rot)+py*Math.cos(rot);
if(i===0)c.moveTo(xx,yy);else c.lineTo(xx,yy);
}
};
}
}
for(var pc=0;pc<scenes.length;pc++)protectCanvas(scenes[pc].ctx);
protectCanvas(tctx);
function resizeCanvas(c,force){
var b=(!force&&c.__cachedBox&&c.__cachedBox.width>2)?c.__cachedBox:c.getBoundingClientRect();
c.__cachedBox=b;
var w=Math.max(1,Math.round(b.width*dpr)), h=Math.max(1,Math.round(b.height*dpr));
if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
return b;
}
function resizeTrain(){
var vw2=(document.documentElement&&document.documentElement.clientWidth)||window.innerWidth;
var vh2=(document.documentElement&&document.documentElement.clientHeight)||window.innerHeight;
if(document.body&&(document.body.classList.contains("refineryOpen")||document.body.classList.contains("truckOpen"))){
vh2=Math.max(vh2,document.body.scrollHeight||0,document.documentElement?document.documentElement.scrollHeight:0);
}
var w=Math.max(1,Math.round(vw2*dpr)), h=Math.max(1,Math.round(vh2*dpr));
if(trainCanvas.width!==w||trainCanvas.height!==h){trainCanvas.width=w;trainCanvas.height=h;}
trainCanvas.style.width=vw2+"px";
trainCanvas.style.height=vh2+"px";
}
function spawn(sc,p){
if(sc.parts.length>=150) sc.parts.shift();
sc.parts.push(p);
}
function burst(sc,x,y,n,kind){
for(var k=0;k<n;k++){
var a=-Math.PI*0.15 - Math.random()*Math.PI*0.7;
var sp=18+Math.random()*46;
spawn(sc,{kind:kind,x:x,y:y,vx:Math.cos(a)*sp*(Math.random()<0.5?-1:1),vy:-Math.abs(Math.sin(a))*sp-10,life:0.45+Math.random()*0.55,age:0,rot:Math.random()*6,vr:(Math.random()-0.5)*8,size:1.2+Math.random()*2.2,bounce:kind==="chunk"});
}
}
function tempColor(t){
if(t==null) return "#8fb7d8";
if(t>=80) return "#ff5a3c";
if(t>=70) return "#ffb14a";
if(t>=55) return "#d7e7f2";
return "#7ec8ff";
}
function fin(v,d){v=Number(v);return isFinite(v)?v:d;}
function safeRadial(ctx,x0,y0,r0,x1,y1,r1){
r0=Math.max(0.01,fin(r0,0.01));
r1=Math.max(0.01,fin(r1,0.01));
return ctx.createRadialGradient(fin(x0,0),fin(y0,0),r0,fin(x1,0),fin(y1,0),r1);
}
function safeStop(g,o,c){
o=fin(o,0); if(o<0)o=0; if(o>1)o=1;
try{g.addColorStop(o,c);}catch(e){}
}
function easeIO(t){t=Math.max(0,Math.min(1,fin(t,0)));return t*t*(3-2*t);}
function lerp(a,b,t){return a+(b-a)*t;}
var VALID_GEM_CONTAINERS={rock:1,rubble:1,bucket:1,pile:1,hopper:1,car:1,chute:1,belt:1,crusher:1,mold:1,press:1,crate:1,bin:1,elevator:1,unload:1,refinery:1};
window.__mineGemAudit={total:0,freeCount:0,freeSites:[],byContainer:{}};
function recordGemContainer(container){
var a=window.__mineGemAudit;
a.total++;
if(!container||!VALID_GEM_CONTAINERS[container]){
a.freeCount++;
if(a.freeSites.length<20)a.freeSites.push(String(container||"missing"));
}else{
a.byContainer[container]=(a.byContainer[container]||0)+1;
}
}
var _gemSprite=null;
function getGemSprite(){
if(_gemSprite)return _gemSprite;
var c=document.createElement("canvas");
c.width=48;c.height=48;
var g=c.getContext("2d");
g.translate(24,24);
var s=16;
g.beginPath();
g.moveTo(0,-s*1.05);g.lineTo(s*0.92,-s*0.25);g.lineTo(s*0.62,s*0.92);g.lineTo(-s*0.62,s*0.92);g.lineTo(-s*0.92,-s*0.25);g.closePath();
var gr=g.createLinearGradient(-s,-s,s,s);
gr.addColorStop(0,"#ffffff");gr.addColorStop(0.28,"#efe0ff");gr.addColorStop(0.65,"#c096f8");gr.addColorStop(1,"#7a46c8");
g.fillStyle=gr;g.fill();
g.strokeStyle="#542894";g.lineWidth=1.8;g.stroke();
g.beginPath();g.moveTo(0,-s*1.05);g.lineTo(s*0.36,-s*0.25);g.lineTo(0,s*0.92);g.lineTo(-s*0.36,-s*0.25);g.closePath();
g.fillStyle="rgba(255,255,255,0.42)";g.fill();
g.beginPath();g.moveTo(-s*0.92,-s*0.25);g.lineTo(s*0.92,-s*0.25);g.strokeStyle="rgba(255,255,255,0.65)";g.lineWidth=1.2;g.stroke();
_gemSprite=c;
return c;
}
function drawGem(ctx,x,y,s,rot,glow,container){
recordGemContainer(container);
if(!glow&&(!rot||Math.abs(rot)<0.05)&&s>=1.5&&s<=14){
var sp=getGemSprite();
var d=s*3.0;
ctx.drawImage(sp,x-d*0.5,y-d*0.5,d,d);
return;
}
recordGemContainer(container);
s=fin(s,2)*1.28;
ctx.save();
ctx.translate(x,y);
ctx.rotate(rot||0);
if(glow){
ctx.save();
ctx.globalCompositeOperation="lighter";
var g=safeRadial(ctx,0,0,0,0,0,Math.abs(fin(s,2))*2.2);
safeStop(g,0,"rgba(220,190,255,0.55)");
safeStop(g,1,"rgba(120,80,255,0)");
ctx.fillStyle=g;
ctx.beginPath();ctx.arc(0,0,s*2.2,0,Math.PI*2);ctx.fill();
ctx.restore();
}
var grd=ctx.createLinearGradient(-s,-s,s,s);
grd.addColorStop(0,"#fff7ff");
grd.addColorStop(0.35,"#e7c6ff");
grd.addColorStop(0.7,"#8f7cf0");
grd.addColorStop(1,"#4b43b9");
ctx.fillStyle=grd;
ctx.beginPath();
ctx.moveTo(-s, -s*0.25);
ctx.lineTo(-s*0.55,-s*0.9);
ctx.lineTo(s*0.55,-s*0.9);
ctx.lineTo(s,-s*0.25);
ctx.lineTo(0,s);
ctx.closePath();
ctx.fill();
ctx.strokeStyle="rgba(255,255,255,0.75)";
ctx.lineWidth=0.6;
ctx.stroke();
ctx.beginPath();
ctx.moveTo(-s*0.55,-s*0.9);ctx.lineTo(-s*0.35,-s*0.25);ctx.lineTo(0,s);
ctx.moveTo(s*0.55,-s*0.9);ctx.lineTo(s*0.35,-s*0.25);ctx.lineTo(0,s);
ctx.moveTo(-s,-s*0.25);ctx.lineTo(s,-s*0.25);
ctx.strokeStyle="rgba(255,255,255,0.45)";
ctx.stroke();
ctx.fillStyle="rgba(255,255,255,0.85)";
ctx.beginPath();
ctx.moveTo(-s*0.25,-s*0.72);ctx.lineTo(s*0.05,-s*0.55);ctx.lineTo(-s*0.15,-s*0.42);
ctx.fill();
ctx.restore();
}
function starBurst(ctx,x,y,u,scale){
var a=Math.sin(Math.PI*Math.max(0,Math.min(1,u)));
if(a<=0.02)return;
ctx.save();
ctx.translate(x,y);
ctx.globalCompositeOperation="lighter";
ctx.globalAlpha=a;
ctx.strokeStyle="#fff6d8";
ctx.lineWidth=0.8;
var R=(2+6*a)*(scale||1);
for(var k=0;k<4;k++){
var ang=k*Math.PI/4 + u;
ctx.beginPath();
ctx.moveTo(Math.cos(ang)*R, Math.sin(ang)*R);
ctx.lineTo(-Math.cos(ang)*R, -Math.sin(ang)*R);
ctx.stroke();
}
ctx.restore();
}
function rockPalette(kind){
if(kind==="sandstone") return {base:"#b96b43",mid:"#e69a58",dark:"#593027",edge:"#ffd08a",vein:"#ffe7b0"};
if(kind==="basalt") return {base:"#41466f",mid:"#62689d",dark:"#20243f",edge:"#a0a6dc",vein:"#8fd3ff"};
return {base:"#75638f",mid:"#a383b5",dark:"#392c50",edge:"#d6bde8",vein:"#d7c7ff"};
}
function drawRock(ctx,sc,p,active,time,mirror){
var pal=rockPalette(rock.kind);
ctx.save();
ctx.beginPath();
ctx.moveTo(-6,96);ctx.lineTo(-5,28);ctx.lineTo(4,16);ctx.lineTo(8,4);ctx.lineTo(20,0);ctx.lineTo(28,14);ctx.lineTo(34,30);ctx.lineTo(42,40);ctx.lineTo(40,58);ctx.lineTo(50,70);ctx.lineTo(46,96);
ctx.closePath();
var g=ctx.createLinearGradient(0,0,20,96);
g.addColorStop(0,pal.edge);g.addColorStop(0.45,pal.mid);g.addColorStop(1,pal.base);
ctx.fillStyle=g;ctx.fill();
ctx.strokeStyle=pal.dark;ctx.lineWidth=1.4;ctx.stroke();
ctx.fillStyle=pal.base;
ctx.globalAlpha=0.45;
ctx.beginPath();ctx.moveTo(8,4);ctx.lineTo(20,0);ctx.lineTo(18,24);ctx.lineTo(4,32);ctx.closePath();ctx.fill();
ctx.globalAlpha=1;
var effort=fx.roundEffort;
var luckGlow=effort==null?0.25:Math.max(0.08,Math.min(1,(140-effort)/140));
var vein="#79f5ff";
ctx.save();
ctx.globalCompositeOperation="lighter";
ctx.strokeStyle=vein;
ctx.globalAlpha=0.65+0.25*luckGlow;
ctx.lineWidth=1.1;
ctx.beginPath();
ctx.moveTo(16,8);ctx.lineTo(12,22);ctx.lineTo(22,34);ctx.lineTo(16,48);ctx.lineTo(26,60);ctx.lineTo(20,76);
ctx.stroke();
ctx.restore();
var crackProg=active?Math.min(1, sc.cracks/Math.max(1,rock.blasts)):0.15;
ctx.strokeStyle=pal.dark;
ctx.lineWidth=1.3;
ctx.beginPath();
ctx.moveTo(18,6);
if(crackProg>0.15) ctx.lineTo(14,20);
if(crackProg>0.35) ctx.lineTo(24,32);
if(crackProg>0.55) ctx.lineTo(18,48);
if(crackProg>0.75) ctx.lineTo(28,62);
if(crackProg>0.9) ctx.lineTo(22,84);
ctx.stroke();
ctx.save();
ctx.beginPath();
ctx.moveTo(-6,96);ctx.lineTo(-5,28);ctx.lineTo(4,16);ctx.lineTo(8,4);ctx.lineTo(20,0);ctx.lineTo(28,14);ctx.lineTo(34,30);ctx.lineTo(42,40);ctx.lineTo(40,58);ctx.lineTo(50,70);ctx.lineTo(46,96);
ctx.closePath();ctx.clip();
for(var strata=0;strata<6;strata++){
var sy=15+strata*14;
ctx.fillStyle=strata%2?"rgba(40,20,55,.25)":"rgba(255,224,160,.22)";
ctx.beginPath();ctx.moveTo(-8,sy);ctx.lineTo(14,sy-4);ctx.lineTo(32,sy+1);ctx.lineTo(53,sy-3);
ctx.lineTo(53,sy+3);ctx.lineTo(30,sy+7);ctx.lineTo(12,sy+2);ctx.lineTo(-8,sy+6);ctx.closePath();ctx.fill();
}
var shade=ctx.createLinearGradient(0,0,50,0);
shade.addColorStop(0,"rgba(255,245,210,.20)");shade.addColorStop(.45,"rgba(255,255,255,0)");shade.addColorStop(1,"rgba(25,12,45,.48)");
ctx.fillStyle=shade;ctx.fillRect(-8,0,61,98);
function seam(points,color){
ctx.beginPath();
points.forEach(function(pt,i){if(i)ctx.lineTo(pt[0],pt[1]);else ctx.moveTo(pt[0],pt[1]);});
ctx.lineJoin="round";ctx.lineCap="round";
ctx.globalAlpha=.25;ctx.strokeStyle=color;ctx.lineWidth=6;ctx.stroke();
ctx.globalAlpha=.85;ctx.lineWidth=2.3;ctx.stroke();
ctx.globalAlpha=1;ctx.strokeStyle="#f5ffff";ctx.lineWidth=.75;ctx.stroke();
}
seam([[7,89],[12,75],[10,62],[23,53],[22,39],[31,29]],"#d58cff");
seam([[36,91],[38,76],[31,66],[39,55],[34,45]],"#59f2e4");
ctx.restore();
ctx.restore();
}
function cardList(rig){
var cards=(fx.cards&&rig&&fx.cards[rig.key])||[];
if(!Array.isArray(cards)) cards=[];
var count=rig&&rig.gpus!=null?Number(rig.gpus):NaN;
var n=(isFinite(count)&&count>=0&&Math.floor(count)===count)?count:cards.length;
if(count===0&&cards.length>0)n=cards.length;
var out=[];
for(var i=0;i<n;i++) out.push(cards[i]||{});
return out;
}
function mirrorLayout(n){
var pos=[];
if(n<=0) return pos;
var topCount=n<=4?Math.min(2,n):(n<=6?3:4);
var botCount=Math.max(0,n-topCount);
var xMin=115, xMax=168;
function rowPts(cnt,y){
if(cnt<=0)return;
if(cnt===1){pos.push({x:(xMin+xMax)/2,y:y});return;}
var step=(xMax-xMin)/(cnt-1);
if(cnt===2){pos.push({x:129,y:y});pos.push({x:156,y:y});return;}
if(cnt===3){pos.push({x:120,y:y});pos.push({x:143,y:y});pos.push({x:166,y:y});return;}
for(var j=0;j<cnt;j++) pos.push({x:xMin+j*step,y:y});
}
if(botCount===0){
rowPts(topCount,22);
}else{
rowPts(topCount,12);
rowPts(botCount,32);
}
return pos;
}
var powerModeHyst={};
function rigEnergyState(rig, idx){
var ov=window.__mineSolarOverride;
var base=(rig&&rig.energy)||{bank:"yurt",pvKw:null,capKw:10,capFrac:0,soc:50,socColor:"#3fb950",night:night,mode:"battery"};
var pvKw=(ov&&ov.pvKw!==undefined)?(typeof ov.pvKw==="object"?ov.pvKw[base.bank]:ov.pvKw):base.pvKw;
var isNight=(ov&&ov.night!==undefined)?!!ov.night:!!base.night;
var soc=(ov&&ov.soc!==undefined)?(typeof ov.soc==="object"?ov.soc[base.bank]:ov.soc):base.soc;
var socColor=soc==null?"#8b949e":(soc>=40?"#3fb950":(soc>=20?"#ffb020":"#ff6b6b"));
var capKw=base.capKw||10;
var capFrac=(pvKw!=null&&capKw>0)?pvKw/capKw:0;
var rigKw=(rig&&rig.w!=null&&rig.w>0)?rig.w/1000:0;
var loadFrac=(pvKw!=null&&rigKw>0.05)?pvKw/rigKw:(pvKw!=null&&pvKw>0.25?1:0);
var prev=powerModeHyst[idx];
var mode="battery";
if(ov&&ov.mode){
mode=ov.mode;
}else if(!isNight&&pvKw!=null&&pvKw>0.05){
var batCap=prev==="battery"?0.24:0.22;
var batLoad=prev==="battery"?0.55:0.50;
var solCap=prev==="solar"?0.30:0.32;
var solLoad=prev==="solar"?0.85:0.90;
if(capFrac<batCap||(rigKw>0.05&&loadFrac<batLoad))mode="battery";
else if(capFrac>=solCap&&(rigKw<=0.05||loadFrac>=solLoad))mode="solar";
else mode="hybrid";
}
powerModeHyst[idx]=mode;
return {bank:base.bank,pvKw:pvKw,capKw:capKw,capFrac:capFrac,rigKw:rigKw,loadFrac:loadFrac,soc:soc,socColor:socColor,night:isNight,mode:mode};
}
function drawSiteBattery(ctx,rig,active,time,en){
var soc=en&&en.soc!=null?Math.max(0,Math.min(100,en.soc)):0;
var col=(en&&en.socColor)||"#3fb950";
var discharging=active&&(en.mode==="battery"||en.mode==="hybrid");
var pulse=discharging?(0.78+0.22*Math.sin(time*7.5)):0;
var night=!!(en&&en.night);
ctx.save();
ctx.lineCap="round";ctx.lineJoin="round";
var postX=174.3;
var pgd=ctx.createLinearGradient(postX-1.3,0,postX+1.3,0);
pgd.addColorStop(0,"#2f3944");pgd.addColorStop(0.45,"#8d9aa8");pgd.addColorStop(1,"#232b34");
ctx.fillStyle="#5d6772";ctx.fillRect(postX-2.6,95.2,5.2,2.2);
ctx.strokeStyle="#2b333c";ctx.lineWidth=0.4;ctx.strokeRect(postX-2.6,95.2,5.2,2.2);
ctx.fillStyle=pgd;ctx.fillRect(postX-1.2,40.2,2.4,55.2);
ctx.fillStyle="#c3ccd5";
for(var pb=43;pb<95;pb+=6.5){ctx.fillRect(postX-0.35,pb,0.7,0.7);}
function conduit(){
ctx.beginPath();
ctx.moveTo(152.2,89.6);
ctx.lineTo(149.4,89.6);
ctx.quadraticCurveTo(147.6,89.6,147.6,91.4);
ctx.lineTo(147.6,97.4);
ctx.quadraticCurveTo(147.6,100.4,149.6,100.4);
ctx.lineTo(172.6,100.4);
ctx.quadraticCurveTo(postX,98.3,postX,98.6);
ctx.lineTo(postX,41.6);
ctx.lineTo(171.0,41.6);
}
ctx.strokeStyle="rgba(0,0,0,0.35)";ctx.lineWidth=3.6;ctx.save();ctx.translate(0,0.7);conduit();ctx.stroke();ctx.restore();
ctx.strokeStyle="#05080b";ctx.lineWidth=3.2;conduit();ctx.stroke();
ctx.strokeStyle=discharging?"#4f8f99":"#56626e";ctx.lineWidth=2.0;conduit();ctx.stroke();
ctx.strokeStyle=discharging?"rgba(150,240,250,0.55)":"rgba(190,200,210,0.35)";ctx.lineWidth=0.45;conduit();ctx.stroke();
ctx.fillStyle="#aab4be";
for(var cl=48;cl<95;cl+=9){ctx.fillRect(postX-1.9,cl,3.8,0.9);}
ctx.fillStyle="#8b95a0";ctx.fillStyle="#6d7782";ctx.fillRect(155.6,99.3,1.1,2.2);ctx.fillRect(165.4,99.3,1.1,2.2);
ctx.fillStyle="rgba(0,0,0,0.38)";
ctx.beginPath();ctx.ellipse(161.3,97.6,15.2,1.5,0,0,Math.PI*2);ctx.fill();
var pad=ctx.createLinearGradient(0,93.0,0,97.2);
pad.addColorStop(0,"#a3acb6");pad.addColorStop(0.5,"#7d8792");pad.addColorStop(1,"#525b66");
ctx.fillStyle=pad;
ctx.beginPath();ctx.moveTo(147.2,93.0);ctx.lineTo(175.4,93.0);ctx.lineTo(176.0,96.6);ctx.lineTo(146.6,96.6);ctx.closePath();ctx.fill();
ctx.strokeStyle="#343c45";ctx.lineWidth=0.5;ctx.stroke();
ctx.strokeStyle="rgba(40,46,54,0.55)";ctx.lineWidth=0.35;
ctx.beginPath();ctx.moveTo(156,93.2);ctx.lineTo(155.6,96.4);ctx.moveTo(166,93.2);ctx.lineTo(166.3,96.4);ctx.stroke();
ctx.fillStyle="#6b5a48";
[[146.0,97.0],[147.4,97.6],[175.6,97.4],[170.0,97.8],[150.2,97.9]].forEach(function(g){ctx.fillRect(g[0],g[1],0.8,0.5);});
if(discharging){
ctx.save();ctx.globalCompositeOperation="lighter";
var hg=safeRadial(ctx,162,74,3,162,74,22+2*pulse);
safeStop(hg,0,"rgba(57,208,216,"+(0.20*pulse).toFixed(3)+")");
safeStop(hg,1,"rgba(57,208,216,0)");
ctx.fillStyle=hg;ctx.beginPath();ctx.arc(162,74,22+2*pulse,0,Math.PI*2);ctx.fill();
ctx.restore();
}
var rx=152.6, ry=54.5, rw=19.2, rb=93.0;
ctx.fillStyle="#1a212a";
ctx.beginPath();ctx.moveTo(rx+rw,ry);ctx.lineTo(rx+rw+1.6,ry-1.2);ctx.lineTo(rx+rw+1.6,rb-1.2);ctx.lineTo(rx+rw,rb);ctx.closePath();ctx.fill();
ctx.fillStyle="#4a5663";
ctx.beginPath();ctx.moveTo(rx,ry);ctx.lineTo(rx+1.6,ry-1.2);ctx.lineTo(rx+rw+1.6,ry-1.2);ctx.lineTo(rx+rw,ry);ctx.closePath();ctx.fill();
var body=ctx.createLinearGradient(rx,ry,rx+rw,ry);
body.addColorStop(0,"#2a333e");body.addColorStop(0.5,"#3a4552");body.addColorStop(1,"#1e262f");
ctx.fillStyle=body;ctx.fillRect(rx,ry,rw,rb-ry);
ctx.strokeStyle="#0d1218";ctx.lineWidth=0.7;ctx.strokeRect(rx,ry,rw,rb-ry);
ctx.fillStyle="#596573";ctx.fillRect(rx+0.5,ry+0.5,1.5,rb-ry-1.0);ctx.fillRect(rx+rw-2.0,ry+0.5,1.5,rb-ry-1.0);
ctx.fillStyle="#151b22";
for(var hh=ry+1.4;hh<rb-1;hh+=1.9){ctx.fillRect(rx+1.0,hh,0.55,0.55);ctx.fillRect(rx+rw-1.55,hh,0.55,0.55);}
var ix=rx+1.4, iw=rw-2.8;
var ty=ry+0.8, th=5.0;
ctx.fillStyle="#4a5663";ctx.fillRect(ix,ty,iw,th);
ctx.strokeStyle="#12181f";ctx.lineWidth=0.4;ctx.strokeRect(ix,ty,iw,th);
ctx.fillStyle="rgba(230,238,246,0.30)";ctx.fillRect(ix+0.3,ty+0.25,iw-0.6,0.35);
ctx.fillStyle="#161c23";ctx.fillRect(ix+0.5,ty+0.8,2.8,3.6);
ctx.strokeStyle="#7d8996";ctx.lineWidth=0.3;ctx.strokeRect(ix+0.5,ty+0.8,2.8,3.6);
ctx.fillStyle=discharging||active?"#e04b3c":"#8a939d";ctx.fillRect(ix+1.35,ty+(discharging||active?1.1:2.6),1.1,1.7);
var lgx=ix+4.0, lgw=9.2, lgn=10;
ctx.fillStyle="#070b0f";ctx.fillRect(lgx-0.35,ty+1.2,lgw+0.7,2.8);
ctx.strokeStyle="#6b7785";ctx.lineWidth=0.3;ctx.strokeRect(lgx-0.35,ty+1.2,lgw+0.7,2.8);
for(var sg2=0;sg2<lgn;sg2++){
var lit=(sg2+0.5)/lgn*100<=soc;
ctx.fillStyle=lit?col:"#222b35";
ctx.fillRect(lgx+sg2*(lgw/lgn)+0.1,ty+1.6,(lgw/lgn)-0.2,2.0);
}
ctx.fillStyle=active?"#5dff8a":"#34404a";ctx.beginPath();ctx.arc(ix+iw-1.9,ty+1.9,0.6,0,Math.PI*2);ctx.fill();
ctx.fillStyle=discharging?"#7cf6ff":"#34404a";ctx.beginPath();ctx.arc(ix+iw-0.8,ty+1.9,0.6,0,Math.PI*2);ctx.fill();
ctx.fillStyle="#8d99a6";ctx.fillRect(ix+iw-2.3,ty+3.2,2.0,0.45);
var mTop=ty+th+0.55, mH=6.6, mGap=0.5;
for(var m=0;m<4;m++){
var my0=mTop+m*(mH+mGap);
var mg2=ctx.createLinearGradient(0,my0,0,my0+mH);
mg2.addColorStop(0,"#5c6876");mg2.addColorStop(0.2,"#434e5b");mg2.addColorStop(1,"#28313b");
ctx.fillStyle=mg2;ctx.fillRect(ix,my0,iw,mH);
ctx.strokeStyle="#0e1319";ctx.lineWidth=0.45;ctx.strokeRect(ix,my0,iw,mH);
ctx.fillStyle="rgba(225,234,242,0.38)";ctx.fillRect(ix+0.3,my0+0.25,iw-0.6,0.35);
ctx.fillStyle="#74818f";ctx.fillRect(ix,my0,0.8,mH);ctx.fillRect(ix+iw-0.8,my0,0.8,mH);
ctx.fillStyle="#d3dbe3";ctx.fillRect(ix+0.25,my0+mH/2-0.25,0.32,0.5);ctx.fillRect(ix+iw-0.55,my0+mH/2-0.25,0.32,0.5);
[ix+1.2, ix+iw-3.4].forEach(function(hx){
ctx.fillStyle="#9aa6b2";ctx.fillRect(hx,my0+1.6,0.55,mH-3.2);ctx.fillRect(hx+1.65,my0+1.6,0.55,mH-3.2);
ctx.fillStyle="#d5dde5";ctx.fillRect(hx,my0+mH/2-0.55,2.2,1.1);
ctx.fillStyle="#6d7986";ctx.fillRect(hx,my0+mH/2+0.25,2.2,0.3);
});
ctx.fillStyle="#0c1116";ctx.fillRect(ix+3.8,my0+1.5,2.3,mH-3.0);
ctx.strokeStyle="#66727f";ctx.lineWidth=0.3;
for(var vl=0;vl<3;vl++){ctx.beginPath();ctx.moveTo(ix+4.0,my0+2.2+vl*1.1);ctx.lineTo(ix+5.9,my0+2.2+vl*1.1);ctx.stroke();}
var gx=ix+6.6, gw=5.4;
ctx.fillStyle="#060a0d";ctx.fillRect(gx-0.3,my0+1.5,gw+0.6,2.5);
ctx.strokeStyle="#5d6976";ctx.lineWidth=0.25;ctx.strokeRect(gx-0.3,my0+1.5,gw+0.6,2.5);
for(var s5=0;s5<6;s5++){
var on5=(s5+0.5)/6*100<=soc;
ctx.fillStyle=on5?col:"#1f2831";
ctx.fillRect(gx+s5*(gw/6)+0.09,my0+1.9,(gw/6)-0.18,1.7);
}
ctx.fillStyle=discharging?(Math.sin(time*5+m)>0?"#7cf6ff":"#2b8f99"):(active?"#3fb950":"#3a444e");
ctx.beginPath();ctx.arc(gx+1.0,my0+5.0,0.5,0,Math.PI*2);ctx.fill();
ctx.fillStyle=active?"#f2cc60":"#3a444e";ctx.beginPath();ctx.arc(gx+2.6,my0+5.0,0.5,0,Math.PI*2);ctx.fill();
ctx.fillStyle="#7f8b98";ctx.fillRect(gx+3.8,my0+4.7,1.4,0.6);
}
ctx.fillStyle="#1b222a";ctx.fillRect(rx-0.4,rb-1.3,rw+0.8,1.3);
ctx.fillStyle="#b8c2cc";ctx.fillRect(rx+0.6,94.0,0.8,0.6);ctx.fillRect(rx+rw-1.4,94.0,0.8,0.6);
var vx=146.9, vy=76.0, vw=5.2, vb=93.0;
ctx.fillStyle="rgba(0,0,0,0.25)";ctx.fillRect(vx-0.4,vy+1,0.6,vb-vy);
var vg=ctx.createLinearGradient(vx,vy,vx+vw,vy);
vg.addColorStop(0,"#d9dee3");vg.addColorStop(0.6,"#b3bcc5");vg.addColorStop(1,"#7f8a95");
ctx.fillStyle=vg;rr(ctx,vx,vy,vw,vb-vy,0.7);ctx.fill();
ctx.strokeStyle="#3a434d";ctx.lineWidth=0.45;rr(ctx,vx,vy,vw,vb-vy,0.7);ctx.stroke();
ctx.fillStyle=discharging?"#1d6f7a":"#1a2a33";ctx.fillRect(vx+0.8,vy+1.2,vw-1.6,2.6);
ctx.fillStyle=discharging?"#9ff6ff":"#4f7f8a";ctx.fillRect(vx+1.2,vy+1.7,vw-2.6,0.5);ctx.fillRect(vx+1.2,vy+2.7,vw-3.4,0.5);
ctx.strokeStyle="#5b6670";ctx.lineWidth=0.35;
ctx.beginPath();ctx.arc(vx+vw/2,vy+8.2,1.8,0,Math.PI*2);ctx.stroke();
ctx.save();ctx.translate(vx+vw/2,vy+8.2);ctx.rotate(discharging?time*10:0);
ctx.beginPath();ctx.moveTo(-1.5,0);ctx.lineTo(1.5,0);ctx.moveTo(0,-1.5);ctx.lineTo(0,1.5);ctx.stroke();
ctx.restore();
for(var iv=0;iv<3;iv++){ctx.beginPath();ctx.moveTo(vx+0.9,vy+11.6+iv*1.2);ctx.lineTo(vx+vw-0.9,vy+11.6+iv*1.2);ctx.stroke();}
ctx.fillStyle=discharging?"#7cf6ff":(active?"#3fb950":"#6e7681");ctx.beginPath();ctx.arc(vx+vw/2,vy+5.2,0.55,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#0b0f14";ctx.lineWidth=1.2;
ctx.beginPath();ctx.moveTo(rx,vy+2.0);ctx.lineTo(vx+vw,vy+2.0);ctx.stroke();
ctx.strokeStyle="#d0453b";ctx.lineWidth=0.55;
ctx.beginPath();ctx.moveTo(rx,vy+2.0);ctx.lineTo(vx+vw,vy+2.0);ctx.stroke();
ctx.strokeStyle="#0b0f14";ctx.lineWidth=0.9;
ctx.beginPath();ctx.moveTo(rx,vy+3.6);ctx.lineTo(vx+vw,vy+3.6);ctx.stroke();
ctx.restore();
}
function drawBatteryBeam(ctx,rig,p,time,animate,hybrid){
var power=rig.w!=null?Math.max(0,rig.w):0;
var strength=Math.max(0.28,Math.min(1,power/2000));
var scale=hybrid?0.72:1.0;
var flicker=animate?0.92+0.08*Math.sin(time*17):1;
var postX=174.3;
var pts=[[152.2,89.6],[149.4,89.6],[147.6,91.4],[147.6,97.4],[149.6,100.4],[172.6,100.4],[postX,98.6],[postX,41.6],[171.0,41.6]];
var seg=[],total=0;
for(var i=1;i<pts.length;i++){var L=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);seg.push(L);total+=L;}
function at(u){
var d=u*total;
for(var j=0;j<seg.length;j++){
if(d<=seg[j]||j===seg.length-1){var t=seg[j]>0?Math.min(1,d/seg[j]):0;return [pts[j][0]+(pts[j+1][0]-pts[j][0])*t,pts[j][1]+(pts[j+1][1]-pts[j][1])*t];}
d-=seg[j];
}
return pts[pts.length-1];
}
ctx.save();
ctx.lineCap="round";
var cards=cardList(rig), pos=mirrorLayout(cards.length);
var avg=(rig.w!=null&&cards.length)?rig.w/cards.length:0;
var rowsY=[];
for(var r0=0;r0<pos.length;r0++){if(rowsY.indexOf(pos[r0].y)<0)rowsY.push(pos[r0].y);}
var fR=-1e9,fL=1e9;
for(var q2=0;q2<pos.length;q2++){fR=Math.max(fR,pos[q2].x);fL=Math.min(fL,pos[q2].x);}
fR+=10.6;fL-=11.2;
if(pos.length){
ctx.strokeStyle="rgba(90,220,235,"+(0.75*scale).toFixed(3)+")";ctx.lineWidth=1.0;
ctx.beginPath();ctx.moveTo(171.0,41.6);ctx.lineTo(fR,41.6);ctx.lineTo(fR,Math.min.apply(null,rowsY)+5.3);ctx.stroke();
for(var ry=0;ry<rowsY.length;ry++){
var yy=rowsY[ry]+5.3;
var leftMost=1e9;
for(var q3=0;q3<pos.length;q3++){if(pos[q3].y===rowsY[ry])leftMost=Math.min(leftMost,pos[q3].x);}
ctx.beginPath();ctx.moveTo(fR,yy);ctx.lineTo(leftMost,yy);ctx.stroke();
}
}
ctx.save();ctx.globalCompositeOperation="lighter";
for(var k=0;k<5;k++){
var pu=(time*(animate?0.55:0.25)+k/5)%1;
var pp=at(pu);
var gl=safeRadial(ctx,pp[0],pp[1],0,pp[0],pp[1],2.6+0.6*strength);
safeStop(gl,0,"rgba(190,250,255,"+(0.95*scale).toFixed(3)+")");
safeStop(gl,1,"rgba(57,208,216,0)");
ctx.fillStyle=gl;ctx.beginPath();ctx.arc(pp[0],pp[1],2.6+0.6*strength,0,Math.PI*2);ctx.fill();
}
ctx.restore();
for(var m=0;m<pos.length;m++){
var mx=pos[m].x,my=pos[m].y;
var watts=(cards[m]&&cards[m].power_w!=null)?cards[m].power_w:avg;
var lit=watts>1;
ctx.strokeStyle=lit?"#3aa6b0":"#5b6773";ctx.lineWidth=0.9;
ctx.beginPath();ctx.moveTo(mx,my+5.3);ctx.lineTo(mx,my+6.4);ctx.stroke();
if(!lit)continue;
var bright=Math.max(0.3,Math.min(1,watts/200));
var fl=0.8+0.2*Math.sin(time*6+m*1.7);
ctx.save();ctx.globalCompositeOperation="lighter";
var eg=safeRadial(ctx,mx,my,1,mx,my,9);
safeStop(eg,0,"rgba(90,230,255,"+(0.34*bright*fl*scale*flicker).toFixed(3)+")");
safeStop(eg,1,"rgba(57,208,216,0)");
ctx.fillStyle=eg;ctx.beginPath();ctx.arc(mx,my,9,0,Math.PI*2);ctx.fill();
ctx.restore();
ctx.strokeStyle="rgba(120,240,255,"+((0.55+0.35*bright)*scale*fl).toFixed(3)+")";ctx.lineWidth=0.9;
ctx.strokeRect(mx-8.1,my-5.3,16.2,10.4);
if(!hybrid){
ctx.save();ctx.globalCompositeOperation="lighter";
ctx.strokeStyle="rgba(120,232,255,"+((0.40+0.45*bright)*fl*flicker).toFixed(3)+")";
ctx.lineWidth=1.1+1.2*bright;
ctx.beginPath();ctx.moveTo(mx-4,my);ctx.lineTo(96,20);ctx.stroke();
ctx.restore();
}
}
if(!hybrid){
ctx.save();ctx.globalCompositeOperation="lighter";
var fg=safeRadial(ctx,96,20,0,96,20,10);
safeStop(fg,0,"rgba(210,250,255,"+(0.6*flicker).toFixed(3)+")");
safeStop(fg,0.55,"rgba(80,210,240,0.28)");
safeStop(fg,1,"rgba(57,208,216,0)");
ctx.fillStyle=fg;ctx.beginPath();ctx.arc(96,20,10,0,Math.PI*2);ctx.fill();
ctx.restore();
}
ctx.restore();
}
function drawDish(ctx,rig,active,p,time,nightNow,solarOn,solarDim){
var cards=cardList(rig);
var n=cards.length;
var avg=(rig.w!=null&&n)?rig.w/n:0;
var fxPt=96, fyPt=20;
ctx.save();
ctx.strokeStyle="#6a7785";ctx.lineWidth=1.6;
ctx.beginPath();ctx.moveTo(86,34);ctx.lineTo(86,44);ctx.moveTo(86,38);ctx.lineTo(80,45);ctx.moveTo(86,38);ctx.lineTo(92,45);ctx.stroke();
ctx.beginPath();
ctx.moveTo(87,6);
ctx.quadraticCurveTo(72,20,87,34);
ctx.quadraticCurveTo(101,20,87,6);
var dg=ctx.createLinearGradient(74,7,100,33);
var sOn = solarOn !== undefined ? !!solarOn : (active && !nightNow);
var sScale = solarDim ? 0.48 : 1.0;
dg.addColorStop(0, sOn?"#eef9ff":"#8fa2b4");
dg.addColorStop(0.55, sOn?"#8ad0f5":"#55687c");
dg.addColorStop(1, sOn?"#4688b8":"#2c3540");
ctx.fillStyle=dg;ctx.fill();
ctx.strokeStyle=sOn?(rig.color||"#f0a35a"):"#5c6a78";ctx.lineWidth=sOn?1.7:1.2;ctx.stroke();
ctx.strokeStyle=sOn?"rgba(255,255,255,0.55)":"rgba(200,215,230,0.22)";ctx.lineWidth=0.8;
ctx.beginPath();ctx.moveTo(87,9);ctx.quadraticCurveTo(96,20,87,31);ctx.stroke();
if(sOn){
var charge=p>0.78? (p-0.78)/0.22 : 0.40;
ctx.save();
var cg=safeRadial(ctx,fxPt,fyPt,0,fxPt,fyPt,8+4*charge);
safeStop(cg,0,"rgba(255,246,198,"+((0.55+0.25*charge)*sScale).toFixed(3)+")");
safeStop(cg,0.55,"rgba(255,188,72,"+((0.28+0.15*charge)*sScale).toFixed(3)+")");
safeStop(cg,1,"rgba(255,160,50,0)");
ctx.fillStyle=cg;
ctx.beginPath();ctx.arc(fxPt,fyPt,9+4*charge,0,Math.PI*2);ctx.fill();
ctx.restore();
}
var pos=mirrorLayout(n);
var rows={};
for(var q=0;q<n;q++){var ry=pos[q].y.toFixed(1);(rows[ry]=rows[ry]||[]).push(pos[q].x);}
var rowKeys=Object.keys(rows).map(Number).sort(function(a,b){return a-b;});
var fL=1e9,fR=-1e9;
for(var q2=0;q2<n;q2++){fL=Math.min(fL,pos[q2].x);fR=Math.max(fR,pos[q2].x);}
fL-=11.2;fR+=10.6;
var powered=active;
if(n>0){
var topY=rowKeys[0], botY=rowKeys[rowKeys.length-1];
ctx.save();
ctx.lineCap="butt";
var postTop=topY-7.2, postBot=botY+7.6;
[[fL,1],[fR,1]].forEach(function(pp){
var g=ctx.createLinearGradient(pp[0]-1.1,0,pp[0]+1.1,0);
g.addColorStop(0,"#3b4654");g.addColorStop(0.45,"#9aa7b5");g.addColorStop(1,"#2c3540");
ctx.fillStyle=g;ctx.fillRect(pp[0]-1.1,postTop,2.2,postBot-postTop);
ctx.fillStyle="#1b222b";
for(var hy=postTop+1.6;hy<postBot-1;hy+=3.2){ctx.fillRect(pp[0]-0.45,hy,0.9,0.9);}
});
for(var rk=0;rk<rowKeys.length;rk++){
var yy=rowKeys[rk];
[[yy-5.9],[yy+5.3]].forEach(function(rr2){
var g2=ctx.createLinearGradient(0,rr2[0],0,rr2[0]+1.5);
g2.addColorStop(0,"#b4c0cc");g2.addColorStop(0.5,"#6f7d8c");g2.addColorStop(1,"#343e4a");
ctx.fillStyle=g2;ctx.fillRect(fL-1.1,rr2[0],fR-fL+2.2,1.5);
ctx.fillStyle="rgba(20,26,34,0.7)";ctx.fillRect(fL-1.1,rr2[0]+1.3,fR-fL+2.2,0.35);
});
rows[yy.toFixed(1)].forEach(function(cx){
ctx.fillStyle="#1f6b3a";ctx.fillRect(cx-6.5,yy+4.4,13,1.2);
});
}
if(rowKeys.length>1){
ctx.strokeStyle="rgba(120,134,150,0.8)";ctx.lineWidth=0.8;
ctx.beginPath();ctx.moveTo(fL+0.5,topY+6.6);ctx.lineTo(fR-0.5,botY-6.4);ctx.stroke();
}
ctx.restore();
}
for(var i=0;i<n;i++){
var mx=pos[i].x, my=pos[i].y;
var card=cards[i]||{};
var watts=card.power_w;
if(watts==null) watts=active?avg:0;
var on=sOn && watts>1;
var live=powered && watts>1;
if(on){
var bright=Math.max(0.25,Math.min(1,watts/200));
ctx.save();
ctx.globalCompositeOperation="lighter";
ctx.strokeStyle="rgba(255,238,165,"+((0.42+0.48*bright)*sScale).toFixed(3)+")";
ctx.lineWidth=(1.1+1.3*bright)*sScale;
ctx.beginPath();ctx.moveTo(mx-4,my);ctx.lineTo(fxPt,fyPt);ctx.stroke();
ctx.restore();
}
ctx.save();
ctx.fillStyle="#20262e";ctx.fillRect(mx-1.0,my+5.6,2.0,1.4);
ctx.fillStyle="#8d99a6";ctx.fillRect(mx-9.6,my-6.0,1.5,11.6);
ctx.fillStyle="#d3dbe3";ctx.fillRect(mx-9.6,my-6.0,0.45,11.6);
ctx.fillStyle="#2a323c";
for(var vs=0;vs<4;vs++)ctx.fillRect(mx-9.25,my-4.6+vs*2.2,0.8,1.3);
var x1=mx-8.1, y1=my-5.3, cw=16.2, ch=10.4;
var sg=ctx.createLinearGradient(x1,y1,x1,y1+ch);
if(live){sg.addColorStop(0,"#56626f");sg.addColorStop(1,"#262e38");}
else{sg.addColorStop(0,"#4a5562");sg.addColorStop(1,"#232a33");}
ctx.fillStyle=sg;rr(ctx,x1,y1,cw,ch,1.2);ctx.fill();
ctx.strokeStyle=live?"#aebac6":"#7d8996";ctx.lineWidth=0.6;rr(ctx,x1,y1,cw,ch,1.2);ctx.stroke();
ctx.fillStyle=live?"#c9a36a":"#9a8462";
for(var fn=0;fn<11;fn++){ctx.fillRect(x1+1.0+fn*1.3,y1+0.45,0.65,1.25);}
ctx.fillStyle=live?"#b9c3cc":"#8b96a1";
for(var fn2=0;fn2<5;fn2++){ctx.fillRect(x1+cw-1.25,y1+2.4+fn2*1.35,0.8,0.7);}
var spin=live?time*9+i*0.9:i*0.7;
var fanR=3.55;
for(var f=0;f<2;f++){
var fx=mx-3.9+f*7.9, fy=my+0.55;
ctx.fillStyle="#141a21";ctx.beginPath();ctx.arc(fx,fy,fanR,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#aab5c0";ctx.lineWidth=0.55;ctx.beginPath();ctx.arc(fx,fy,fanR,0,Math.PI*2);ctx.stroke();
ctx.save();
ctx.translate(fx,fy);ctx.rotate(spin*(f?-1:1));
ctx.fillStyle=live?"#8b98a6":"#74808d";
for(var bl=0;bl<7;bl++){
ctx.rotate(Math.PI*2/7);
ctx.beginPath();ctx.moveTo(0.6,-0.35);ctx.lineTo(fanR-0.45,-1.25);ctx.lineTo(fanR-0.45,0.35);ctx.lineTo(0.6,0.55);ctx.closePath();ctx.fill();
}
ctx.restore();
ctx.fillStyle=live?(rig.color||"#f0a35a"):"#5b6672";ctx.beginPath();ctx.arc(fx,fy,1.25,0,Math.PI*2);ctx.fill();
ctx.fillStyle="rgba(255,255,255,0.55)";ctx.beginPath();ctx.arc(fx-0.35,fy-0.35,0.4,0,Math.PI*2);ctx.fill();
}
ctx.fillStyle="#c0c8d0";
[[x1+0.9,y1+ch-0.9],[x1+cw-0.9,y1+ch-0.9]].forEach(function(s){ctx.beginPath();ctx.arc(s[0],s[1],0.38,0,Math.PI*2);ctx.fill();});
ctx.fillStyle=live?"#5dff8a":"#3b4650";ctx.fillRect(x1+cw-2.6,y1+0.4,1.1,0.9);
ctx.fillStyle="#155a30";ctx.fillRect(x1+1.4,y1+ch-0.1,cw-2.2,1.35);
ctx.fillStyle="#e2b84a";
for(var gf=0;gf<12;gf++){ctx.fillRect(x1+2.0+gf*1.05,y1+ch+0.1,0.62,1.0);}
ctx.fillStyle="#0d3d20";ctx.fillRect(x1+7.6,y1+ch-0.1,0.7,1.35);
ctx.fillStyle="#0c0f13";ctx.fillRect(mx+3.6,y1-1.0,3.4,1.1);
ctx.fillStyle="#3a434d";ctx.fillRect(mx+3.9,y1-0.8,0.6,0.6);ctx.fillRect(mx+5.0,y1-0.8,0.6,0.6);ctx.fillRect(mx+6.1,y1-0.8,0.6,0.6);
if(on){
ctx.fillStyle="rgba(255,250,220,0.55)";ctx.fillRect(x1+0.8,y1+2.0,cw-2.4,0.45);
}
ctx.restore();
}
ctx.restore();
}
function drawBeam(ctx,rig,p,time,nightNow,animate){
var power=rig.w!=null?Math.max(0,rig.w):0;
var strength=Math.max(0.18,Math.min(1,power/2000));
var flicker=animate?0.93+0.06*Math.sin(time*14):1;
var pulse=animate?0.94+0.06*Math.sin(time*5.2):1;
var x1=96,y1=20,x2=18,y2=34;
ctx.save();
ctx.lineCap="round";
var bg=ctx.createLinearGradient(x1,y1,x2,y2);
if(nightNow){
bg.addColorStop(0,"rgba(110,175,255,"+(0.22*strength*flicker).toFixed(3)+")");
bg.addColorStop(1,"rgba(145,195,255,"+(0.32*strength*flicker).toFixed(3)+")");
}else{
bg.addColorStop(0,"rgba(255,185,72,"+(0.22*strength*flicker).toFixed(3)+")");
bg.addColorStop(1,"rgba(255,145,55,"+(0.34*strength*flicker).toFixed(3)+")");
}
ctx.strokeStyle=bg;
ctx.lineWidth=(5.5+6.5*strength)*pulse;
ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
ctx.strokeStyle=nightNow?"rgba(175,222,255,"+(0.50+0.25*strength).toFixed(3)+")":"rgba(255,222,128,"+(0.55+0.28*strength).toFixed(3)+")";
ctx.lineWidth=(2.4+2.6*strength)*pulse;
ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
ctx.strokeStyle="rgba(255,250,224,"+(0.82*flicker).toFixed(3)+")";
ctx.lineWidth=1.0+1.1*strength;
ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
if(animate){
for(var k=0;k<3;k++){
var pu=((time*1.35+k/3)%1);
var px=x1+(x2-x1)*pu, py=y1+(y2-y1)*pu;
ctx.fillStyle="rgba(255,248,210,"+(0.65*(1-Math.abs(pu-0.5))).toFixed(3)+")";
ctx.beginPath();ctx.arc(px,py,1.6+strength*0.8,0,Math.PI*2);ctx.fill();
}
}
var ig=safeRadial(ctx,x2,y2,0,x2,y2,7+3*strength);
safeStop(ig,0,"rgba(255,244,196,"+(0.72*flicker).toFixed(3)+")");
safeStop(ig,0.45,"rgba(255,168,68,"+(0.38*strength).toFixed(3)+")");
safeStop(ig,1,"rgba(255,120,40,0)");
ctx.fillStyle=ig;
ctx.beginPath();ctx.arc(x2,y2,7+3*strength,0,Math.PI*2);ctx.fill();
ctx.restore();
}
function digCycle(sc,active,time){
var T=11.5;
if(sc.digT0==null) sc.digT0=time-sc.i*2.1;
var realDig=!!active;
var u=0;
if(realDig){
u=((time-sc.digT0)/T)%1;
if(u<0) u+=1;
}
return {u:u,T:T,digging:realDig};
}
var DIG={gx:128,gy:114,px:72,py:134,ly:143,carX:165,es:1.14,ls:1.12};
function poly(ctx,pts,fill,stroke,lw){
ctx.beginPath();
for(var i=0;i<pts.length;i++){if(i===0)ctx.moveTo(pts[i][0],pts[i][1]);else ctx.lineTo(pts[i][0],pts[i][1]);}
ctx.closePath();
if(fill){ctx.fillStyle=fill;ctx.fill();}
if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw||0.8;ctx.stroke();}
}
function line(ctx,x1,y1,x2,y2,color,lw){
ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);
ctx.strokeStyle=color;ctx.lineWidth=lw;ctx.lineCap="round";ctx.stroke();
}
function oval(ctx,x,y,rx,ry,fill,stroke,lw){
ctx.beginPath();ctx.ellipse(x,y,Math.max(0.01,rx),Math.max(0.01,ry),0,0,Math.PI*2);
if(fill){ctx.fillStyle=fill;ctx.fill();}
if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw||0.8;ctx.stroke();}
}
function limb(ctx,a,b,w,color){
line(ctx,a[0],a[1],b[0],b[1],"#171b20",w+1.8);
line(ctx,a[0],a[1],b[0],b[1],color,w);
line(ctx,a[0],a[1]-w*0.22,b[0],b[1]-w*0.22,"rgba(255,235,190,0.35)",Math.max(0.5,w*0.22));
}
function piston(ctx,a,b){
var m=[lerp(a[0],b[0],0.55),lerp(a[1],b[1],0.55)];
line(ctx,a[0],a[1],b[0],b[1],"#171b20",2.5);
line(ctx,m[0],m[1],b[0],b[1],"#e2e8ee",1.15);
line(ctx,a[0],a[1],m[0],m[1],"#7f8b96",1.8);
}
function pileDims(amt){
return {h:4+34*amt,w:7+13*amt};
}
function crossed(prev,u,mark){
if(prev==null)return false;
if(u>=prev)return prev<mark&&u>=mark;
return prev<mark||u>=mark;
}
function updateDigState(sc,active,cyc,dt){
if(sc.pile==null){sc.pile=active?0.08:0.32;sc.pileShown=sc.pile;sc.dumps=0;}
var u=cyc.u,prev=sc.lastU;
if(active&&prev!=null){
if(crossed(prev,u,0.485)){sc.dumpAmount=pileDims(sc.pileShown).h;}
if(crossed(prev,u,0.615)){
sc.pile=Math.min(1,sc.pile+0.32);
sc.dumps=(sc.dumps||0)+1;
}
if(crossed(prev,u,0.868)){
sc.pile=Math.max(0.06,sc.pile-0.10);
}
if(crossed(prev,u,0.745)){
sc.pickupX=112;
}
}
if(active)sc.lastU=u;
if(sc.pickupX==null)sc.pickupX=112;
var k=1-Math.exp(-Math.max(0,dt)*14);
sc.pileShown=lerp(sc.pileShown,sc.pile,k);
if(Math.abs(sc.pile-sc.pileShown)<0.002)sc.pileShown=sc.pile;
}
var ARM1=36, ARM2=32;
function solveArm(tx,ty){
var sx=5,sy=-18;
var dx=tx-sx,dy=ty-sy;
var d=Math.sqrt(dx*dx+dy*dy);
d=Math.max(Math.abs(ARM1-ARM2)+0.5,Math.min(ARM1+ARM2-0.3,d));
var base=Math.atan2(dy,dx);
var c=(ARM1*ARM1+d*d-ARM2*ARM2)/(2*ARM1*d);
c=Math.max(-1,Math.min(1,c));
var a1=base-Math.acos(c);
var hx=sx+Math.cos(base)*d,hy=sy+Math.sin(base)*d;
var ex=sx+Math.cos(a1)*ARM1,ey=sy+Math.sin(a1)*ARM1;
var a2=Math.atan2(hy-ey,hx-ex)-a1;
while(a2< -Math.PI)a2+=Math.PI*2;
while(a2> Math.PI)a2-=Math.PI*2;
return [a1,a2];
}
function excDriveX(active,u){
var homeX=118, rockX=84;
if(!active)return homeX;
if(u<0.18)return lerp(homeX,rockX,easeIO(u/0.18));
if(u<0.38)return rockX;
if(u<0.56)return lerp(rockX,homeX,easeIO((u-0.38)/0.18));
return homeX;
}
function excPose(sc,active,u){
var c=sc.corr||1;
var gxNow=excDriveX(active,u);
function pose(t,theta,worldX,worldY,bucket,atGx){
var baseGx=(atGx!=null)?atGx:gxNow;
var f=-Math.cos(theta);
var reach=(worldX-baseGx)/DIG.es;
var forward=Math.abs(f)>0.2?reach/f:Math.abs(reach);
var yy=(worldY-DIG.gy)/(c*DIG.es)-Math.sin(theta)*forward*0.43;
var j=solveArm(forward,yy);
return {t:t,theta:theta,a1:j[0],a2:j[1],b:bucket};
}
var rest=pose(0,0,76,104,1.05,118);
if(!active)return {gx:118,theta:0,a1:rest.a1,a2:rest.a2,b:rest.b,load:0,dumping:false};
var pd=pileDims(sc.pileShown||0);
var dumpAmount=(u>=0.54&&u<0.74&&sc.dumpAmount!=null)?sc.dumpAmount:pd.h;
var dumpY=Math.max(92,Math.min(100,DIG.py-dumpAmount-14));
var K=[
pose(0.00,0,78,100,1.05,118),
pose(0.18,0,42,80,0.45,84),
pose(0.21,0,32,79,0.30,84),
pose(0.265,0,31,81,0.40,84),
pose(0.30,0,35,102,1.55,84),
pose(0.335,0,39,112,2.40,84),
pose(0.375,0,45,105,2.65,84),
pose(0.42,0,50,94,2.65,92),
pose(0.56,0,DIG.px+6,92,2.65,118),
pose(0.61,0,DIG.px,dumpY,2.55,118),
pose(0.66,0,DIG.px,dumpY,0.35,118),
pose(0.73,0,DIG.px,dumpY,0.25,118),
pose(0.84,0,80,96,1.05,118),
pose(1.00,0,78,100,1.05,118)
];
var i=0;
while(i<K.length-2&&u>=K[i+1].t)i++;
var A=K[i],B=K[i+1];
var e=easeIO((u-A.t)/Math.max(0.0001,B.t-A.t));
var load=0;
if(u>=0.27&&u<0.37)load=easeIO((u-0.27)/0.10);
else if(u>=0.37&&u<0.62)load=1;
else if(u>=0.62&&u<0.70)load=1-easeIO((u-0.62)/0.08);
var theta=lerp(A.theta,B.theta,e);
var raise=Math.sin(theta);
return {gx:gxNow,theta:theta,a1:lerp(A.a1,B.a1,e)-0.65*raise,a2:lerp(A.a2,B.a2,e)-0.15*raise,b:lerp(A.b,B.b,e),load:load,dumping:(u>=0.62&&u<0.71)};
}
function drawExcavator(ctx,rig,active,time,cyc,sc){
var u=cyc.u,c=sc.corr||1;
var body=rig.color||"#ffb000";
var dark=active?"#8f4d24":"#51465c";
var P=excPose(sc,active,u);
var gxNow=(P.gx!=null)?P.gx:DIG.gx;
if(sc.excLastX!=null)sc.excTravel=(sc.excTravel||0)+(gxNow-sc.excLastX);
sc.excLastX=gxNow;
var f=-Math.cos(P.theta),depth=Math.sin(P.theta);
ctx.save();
ctx.translate(gxNow,DIG.gy);
ctx.scale(DIG.es,c*DIG.es);
oval(ctx,0,-0.2,21,2.2,"rgba(0,0,0,0.35)");
ctx.fillStyle="#1c2025";ctx.strokeStyle="#a0a8b0";ctx.lineWidth=0.9;
ctx.beginPath();
ctx.moveTo(-15,-9);ctx.lineTo(15,-9);
ctx.quadraticCurveTo(20,-9,20,-4.5);ctx.quadraticCurveTo(20,0,15,0);
ctx.lineTo(-15,0);ctx.quadraticCurveTo(-20,0,-20,-4.5);ctx.quadraticCurveTo(-20,-9,-15,-9);
ctx.closePath();ctx.fill();ctx.stroke();
var treadShift=((sc.excTravel||0)%3.75+3.75)%3.75;
for(var tr=0;tr<9;tr++){
var txTop=-15+((tr*3.75+treadShift)%30);
var txBot=-15+((tr*3.75-treadShift+30)%30);
line(ctx,txTop,-8.7,txTop,-7.2,"#737d86",0.7);
line(ctx,txBot,-1.4,txBot,-0.2,"#737d86",0.7);
}
for(var w=0;w<5;w++){
var wx=-14+w*7;
oval(ctx,wx,-4.5,w===0||w===4?3.1:2.5,"#4b535c","#aeb7bf",0.65);
oval(ctx,wx,-4.5,0.9,"#c4ccd3");
}
oval(ctx,0,-9.4,15.5,3.1,"#303740","#101318",0.8);
ctx.fillStyle="#59636d";ctx.fillRect(-15.5,-12,31,2.6);
oval(ctx,0,-12,15.5,3.4,"#aab3bc","#252b31",0.8);
oval(ctx,0,-12,11.5,2.3,"#7c8791");
line(ctx,0,-12,15*f,-12+4*depth,"#ffe08a",1.3);
for(var tk=0;tk<12;tk++){
var ta=P.theta+tk*Math.PI/6;
var mx=-Math.cos(ta),my=Math.sin(ta);
if(my>=-0.15){
line(ctx,mx*11.8,-12+my*2.4,mx*15,-12+my*3.2,tk===0?"#fff3b0":"#293039",tk===0?1.7:0.7);
}
}
var engineX=-6.5*f;
poly(ctx,[[-17,-17],[17,-17],[18,-13.5],[-18,-13.5]],dark,"#171b20",0.8);
ctx.fillStyle=body;ctx.fillRect(-17,-18,34,2.2);
var counterX=-14*f;
ctx.fillStyle="#3b424a";
ctx.fillRect(counterX-3.5,-22,7,6);
ctx.strokeStyle="#171b20";ctx.lineWidth=0.7;ctx.strokeRect(counterX-3.5,-22,7,6);
ctx.fillStyle=body;
ctx.fillRect(engineX-7,-23,14,6.5);
ctx.strokeRect(engineX-7,-23,14,6.5);
for(var vent=0;vent<3;vent++)line(ctx,engineX-4+vent*3,-21.7,engineX-4+vent*3,-18.4,dark,0.8);
var exhaustX=-12*f;
line(ctx,exhaustX,-22,exhaustX,-26,"#252a30",1.8);
var cx=6.5*f,cw=13;
var left=cx-cw/2,right=cx+cw/2;
ctx.fillStyle=body;ctx.fillRect(left,-32,cw,15.5);
ctx.strokeStyle="#171b20";ctx.lineWidth=0.85;ctx.strokeRect(left,-32,cw,15.5);
var frontW=1.5+10.5*Math.abs(depth);
var facingLeft=f<0;
var glass=active?"#b9f2ff":"#6b91ad";
var frontGlass=active?"#d9fbff":"#82abc5";
var sideX,frontX;
if(facingLeft){frontX=left+0.8;sideX=left+frontW;}
else{sideX=left+0.8;frontX=right-frontW;}
if(cw-frontW-1.6>0.3){
ctx.fillStyle=glass;
ctx.fillRect(sideX,-30.5,Math.max(0.3,cw-frontW-1.6),10);
line(ctx,sideX+1,-22.2,sideX+Math.min(4,Math.max(1,cw-frontW-2)),-28.8,"rgba(255,255,255,0.65)",0.7);
}
ctx.fillStyle=frontGlass;
ctx.fillRect(frontX,-30.5,Math.max(0.5,frontW-0.8),10);
if(frontW>5)line(ctx,frontX+frontW/2,-30.5,frontX+frontW/2,-20.5,"#35404a",0.7);
ctx.fillStyle=active?"#f4c36b":"#77818b";
ctx.fillRect(left-1.2,-33.5,cw+2.4,2.3);
oval(ctx,cx,-34.2,1.25,depth*0.3+1.05,active?"#ffe08a":"#67717c");
ctx.fillStyle="rgba(20,24,32,.65)";
ctx.fillRect(left+2,-19,cw-4,1);
line(ctx,right+1.5,-29,right+1.5,-13,"#e7edf2",.8);
for(var step=0;step<3;step++)line(ctx,right+.5,-27+step*5,right+3,-27+step*5,"#e7edf2",.8);
function proj(x,y){return [f*x,y+depth*x*0.43];}
var b0=[5,-18];
var e0=[b0[0]+Math.cos(P.a1)*ARM1,b0[1]+Math.sin(P.a1)*ARM1];
var s0=[e0[0]+Math.cos(P.a1+P.a2)*ARM2,e0[1]+Math.sin(P.a1+P.a2)*ARM2];
var B=proj(b0[0],b0[1]),E=proj(e0[0],e0[1]),S=proj(s0[0],s0[1]);
limb(ctx,B,E,8.2,body);
limb(ctx,E,S,6.2,body);
ctx.fillStyle=body;ctx.strokeStyle="#171b20";ctx.lineWidth=0.8;
ctx.beginPath();ctx.arc(B[0],B[1],3.4,0,Math.PI*2);ctx.fill();ctx.stroke();
ctx.fillStyle="#d5dde6";ctx.beginPath();ctx.arc(B[0],B[1],1.5,0,Math.PI*2);ctx.fill();
piston(ctx,proj(2,-15),proj(lerp(b0[0],e0[0],0.58),lerp(b0[1],e0[1],0.58)+1));
piston(ctx,proj(lerp(b0[0],e0[0],0.65),lerp(b0[1],e0[1],0.65)-1),proj(lerp(e0[0],s0[0],0.35),lerp(e0[1],s0[1],0.35)));
oval(ctx,B[0],B[1],1.8,"#d5dde6","#171b20",0.6);
oval(ctx,E[0],E[1],1.7,"#d5dde6","#171b20",0.6);
ctx.save();
ctx.transform(f,depth*0.43,0,1,S[0],S[1]);
ctx.rotate(P.b);
ctx.scale(1.65,1.65);
ctx.beginPath();
ctx.moveTo(-2,-2.5);
ctx.quadraticCurveTo(3,-5.5,7,-2);
ctx.lineTo(7.5,2.8);
ctx.lineTo(4.5,2.2);
ctx.quadraticCurveTo(2,0.2,-1,3.6);
ctx.quadraticCurveTo(-4.5,1,-2,-2.5);
ctx.closePath();
ctx.fillStyle=active?"#aeb8c2":"#77818b";ctx.fill();
ctx.strokeStyle="#171b20";ctx.lineWidth=0.8;ctx.stroke();
for(var tooth=0;tooth<3;tooth++){
var zx=0+tooth*2.6;
poly(ctx,[[zx,2],[zx+1.5,2],[zx+1,4.1]],"#e0e5e9");
}
ctx.restore();
oval(ctx,S[0],S[1],1.25,"#e0e5e9","#171b20",0.5);
var cb=Math.cos(P.b),sb=Math.sin(P.b);
var lx=S[0]+f*(cb*4), ly=S[1]+depth*3*0.43+sb*4;
if(active&&P.load>0.01){
ctx.save();ctx.globalAlpha=P.load;
oval(ctx,lx,ly-1.2,5.2,2.8,"#9b8062","#3c3026",0.5);
var excN=eventCars()[sc.i]||0;
var half=Math.ceil(excN/2);
drawCountPile(ctx,half,lx,ly,18,12,2.5,"bucket","excavator"+sc.i);
ctx.restore();
}
ctx.fillStyle="#18212b";ctx.fillRect(cx-5,-36,10,2.6);
ctx.fillStyle=active?"#fffbd0":"#c9cbd0";
ctx.fillRect(cx-4,-35.5,3,1.6);ctx.fillRect(cx+1,-35.5,3,1.6);
for(var hz=0;hz<5;hz++){
ctx.fillStyle=hz%2?"#20232a":"#ffe9a3";
ctx.fillRect(-13+hz*5,-15.4,4,1.3);
}
if(active){
ctx.save();ctx.globalCompositeOperation="lighter";
var lamp=safeRadial(ctx,cx,-34.5,0,cx,-34.5,7);
safeStop(lamp,0,"rgba(255,244,170,.75)");safeStop(lamp,1,"rgba(255,220,100,0)");
ctx.fillStyle=lamp;ctx.fillRect(cx-7,-41.5,14,14);ctx.restore();
}
if(active&&cyc.digging){
var puff=(time*1.2)%1;
oval(ctx,exhaustX-puff*1.5,-27-puff*7,1.1+puff*1.8,1.1+puff*1.8,"rgba(180,190,200,"+(0.30*(1-puff))+")");
}
sc.phase=u;
sc.bucketWorld={x:gxNow+lx*DIG.es,y:DIG.gy+ly*c*DIG.es};
sc.exc={theta:P.theta,cabWidth:cw};
ctx.restore();
}
function drawExcDump(ctx,sc,active,cyc){
if(!active||!cyc.digging)return;
var u=cyc.u;
if(u<0.62||u>0.72)return;
var p=(u-0.62)/0.10;
var bx=sc.bucketWorld?sc.bucketWorld.x:DIG.px;
var by=sc.bucketWorld?sc.bucketWorld.y:(DIG.py-18);
ctx.save();
for(var i=0;i<5;i++){
var q=(p-i*0.07)/0.70; /* OAK303_DUMP_ONCE */
if(q<=0||q>=1)continue;
var x=lerp(bx,DIG.px+(i-2)*3.2,q);
var y=lerp(by+2,DIG.py-4,q*q);
if(i%2===0)drawGem(ctx,x,y,1.35,i*0.5,false,"pile");
else oval(ctx,x,y,1.7,1.2,"#9b7a58","#3b2d22",0.4);
}
ctx.restore();
}
function drawStockpile(ctx,sc,active,cyc,time){
var amt=sc.pileShown;
var pd=pileDims(amt);
var px=DIG.px,ground=DIG.py,h=pd.h,w=pd.w;
ctx.save();
oval(ctx,px,ground,w+2,2.4,"rgba(0,0,0,0.38)");
var prl=cfg.rigs[sc.i]?cfg.rigs[sc.i].prl24:0;
var count=prlGemCount(prl);
w=count>1?29:13;h=count>1?10:3;
var g=ctx.createLinearGradient(px-w,ground-h,px+w,ground);
g.addColorStop(0,"#e0b77d");g.addColorStop(.48,"#ad7546");g.addColorStop(1,"#68402d");
ctx.fillStyle=g;
ctx.beginPath();ctx.moveTo(px-w,ground);
ctx.quadraticCurveTo(px,ground-h*1.5,px+w,ground);ctx.closePath();ctx.fill();
var shownPile=count;
var load=window.__mineLoadState;
if(load&&load.active&&play.mode==="replay"&&load.parkedRig===sc.i){
var lifted=Math.min(count, Math.round((load.carFill&&load.carFill[sc.i]?load.carFill[sc.i]:0)*Math.min(count,3)));
shownPile=Math.max(0, count-lifted);
if(lifted>0 && window.__mineRecordHandoff){
window.__mineRecordHandoff("pile->loader->train","wheel-loader",count,shownPile,0,lifted,true,0);
}
}
drawCountPile(ctx,shownPile,px,ground,60,29,5.2,"pile","dig"+sc.i);
if(active&&cyc.digging&&h>10)starBurst(ctx,px-w*0.08,ground-h*0.4,(time*0.6+sc.i*0.2)%1,0.4);
ctx.restore();
}
function drawRubble(ctx,sc,active,cyc){
/* OAK303_ROCK_BREAK: chunks break off the rock face at the moment the bucket strikes it,
fall to the base and stay there. The scoop lifts a few; at least four always remain.
Chunk slots are fixed, so nothing flickers or rearranges between frames. */
var u=cyc.u;
var pal=rockPalette(rock.kind);
var GY=DIG.gy+0.5;
var SLOTS=[[27.5,0,2.9,0.3],[32,0,3.3,-0.4],[37,0,3.0,0.5],[42,0,2.7,-0.2],[46.5,0,2.3,0.35],
[30,3.4,2.6,-0.5],[35,3.8,2.9,0.25],[40,3.3,2.5,-0.35],[44,2.9,2.1,0.45],
[33,6.6,2.3,0.4],[37.5,6.9,2.4,-0.3],[42,6.0,1.9,0.2]];
var NS=SLOTS.length;
if(!sc.rubbleSlots){
sc.rubbleSlots=[];
var init=active?7:5;
for(var s0=0;s0<NS;s0++)sc.rubbleSlots.push(s0<init?1:0);
}
var slots=sc.rubbleSlots;
function chunk(x,y,sz,rot,col){
ctx.save();ctx.translate(x,y);ctx.rotate(rot);
poly(ctx,[[-sz,0],[-sz*0.45,-sz*0.8],[sz*0.55,-sz*0.65],[sz,sz*0.25],[sz*0.2,sz*0.65],[-sz*0.7,sz*0.55]],col,"#2d2925",0.55);
ctx.restore();
}
function slotPos(k){var S=SLOTS[k];return [S[0],GY-S[1]-S[2]*0.35];}
function present(){var n=0;for(var k=0;k<NS;k++)if(slots[k])n++;return n;}
function fillFree(n){var a=0;for(var k=0;k<NS&&a<n;k++)if(!slots[k]){slots[k]=1;a++;}return a;}
var HIT=0.21;
if(active){
var prev=sc.rubblePrevU;
if(prev!=null&&u<prev-0.5){
if(sc.rubbleBroken){fillFree(4);sc.rubbleBroken=false;}
sc.rubbleScooped=false;
}
if(crossed(prev,u,0.335)&&!sc.rubbleScooped){
sc.rubbleScooped=true;
if(sc.rubbleBroken){fillFree(4);sc.rubbleBroken=false;}
var removed=0;
for(var c2=NS-1;c2>=0&&removed<3;c2--){
if(slots[c2]&&present()-1>=4){slots[c2]=0;removed++;}
}
}
if(crossed(prev,u,HIT))sc.rubbleBroken=true;
if(u>=0.335&&sc.rubbleBroken){fillFree(4);sc.rubbleBroken=false;}
}
ctx.save();
oval(ctx,37,GY,15+present()*0.6,2.4,"rgba(0,0,0,0.34)");
for(var k=0;k<NS;k++){
if(!slots[k])continue;
var sp=slotPos(k),S=SLOTS[k];
chunk(sp[0],sp[1],S[2],S[3],k%2?pal.mid:pal.base);
}
drawGem(ctx,35,GY-2.6,1.45,0.2,false,"rubble");
drawGem(ctx,41,GY-1.8,1.35,-0.3,false,"rubble");
if(active&&u>=HIT&&u<HIT+0.05){
var f=1-(u-HIT)/0.05;
ctx.save();ctx.globalCompositeOperation="lighter";
for(var sp2=0;sp2<5;sp2++){
var ang=-2.6+sp2*0.55;
line(ctx,33.5,84,33.5+Math.cos(ang)*(4+7*(1-f)),84+Math.sin(ang)*(4+7*(1-f)),"rgba(255,236,170,"+(0.85*f).toFixed(3)+")",1.1);
}
ctx.restore();
}
if(active&&sc.rubbleBroken&&u>=HIT&&u<0.335){
var free=[];
for(var k2=0;k2<NS;k2++)if(!slots[k2])free.push(k2);
for(var fi=0;fi<4;fi++){
var q=(u-HIT-fi*0.012)/0.075;
if(q<=0)continue;
var target=free.length?free[fi%free.length]:(fi*3)%NS;
var tp=slotPos(target);
if(q>=1)continue;
var fx=lerp(33.5,tp[0],q)+Math.sin(q*Math.PI)*(fi-1.5)*1.2;
var fy=lerp(84,tp[1],q*q);
chunk(fx,fy,3.0+(fi%3)*0.5,(1-q)*(fi+1)*1.9,fi%2?pal.mid:pal.base);
}
}
if(active)sc.rubblePrevU=u;
ctx.restore();
}
function drawLoadingHopper(ctx,sc,active,cyc){
return;
var x=163,y=DIG.ly;
if(sc.hopperFill==null)sc.hopperFill=active?0.35:0.2;
var ls=window.__mineLoadState;
var pouring=active&&ls&&ls.active&&ls.pouring&&ls.pouring[sc.i]>0.05;
var u=cyc.u;
if(active&&crossed(sc.hopperPrev,u,0.038)){
sc.hopperFill=Math.min(1,sc.hopperFill+0.28);
}
if(pouring){
sc.hopperFill=Math.max(0.12,sc.hopperFill-0.012);
}
if(active)sc.hopperPrev=u;
ctx.save();
oval(ctx,x,y+0.6,12,2,"rgba(0,0,0,0.42)");
line(ctx,x-9,y,x-7,y-22,"#596570",2.1);
line(ctx,x+9,y,x+7,y-22,"#596570",2.1);
line(ctx,x-8,y-8,x+8,y-15,"#424d57",1.1);
line(ctx,x+8,y-8,x-8,y-15,"#424d57",1.1);
poly(ctx,[[x+4,y-17],[176,y-11],[176,y-7.5],[x+3,y-13]],"#6c7a87","#1b2229",0.75);
if(pouring){
line(ctx,x+5,y-15,176,y-9.5,"#d8c29d",2.2);
drawGem(ctx,172,y-10.5,1.2,0.4,true,"chute");
}
var fill=sc.hopperFill;
if(fill>0.05){
var mh=3+6*fill;
oval(ctx,x,y-22.5,8.5,mh*0.5,"#9b7650","#4b3827",0.5);
drawGem(ctx,x-3,y-23-mh*0.2,1.35,0.2,false,"hopper");
drawGem(ctx,x+2.5,y-23.5-mh*0.25,1.45,-0.3,true,"hopper");
}
var hg=ctx.createLinearGradient(x-11,y-25,x+11,y-14);
hg.addColorStop(0,"#7e8d9c");hg.addColorStop(0.5,"#586673");hg.addColorStop(1,"#3a4550");
poly(ctx,[[x-11,y-24],[x+11,y-24],[x+6,y-14],[x-6,y-14]],hg,"#d0d7de",0.75);
line(ctx,x-12,y-24,x+12,y-24,"#cfd8e0",1.4);
line(ctx,x-3,y-23.5,x-2,y-14.5,"#2a333c",0.8);
line(ctx,x+3,y-23.5,x+2,y-14.5,"#2a333c",0.8);
// Status beacon (green when pouring to train, amber when active)
oval(ctx,x-9.5,y-26,1.3,1.3,pouring?"#7dffa8":(active?"#ffe08a":"#46505a"));
ctx.restore();
}
function realParkedCarAtRig(rigIdx){
/* OAK295_REAL_CAR_ONLY */
var scObj=scenes[rigIdx];
if(!scObj||!scObj.canvas)return null;
var ls=window.__mineLoadState;
if(ls&&(ls.braking||ls.departing))return null;
var td=window.__mineTrainScreenData;
var car=null;
if(td&&td.trains&&td.trains.length){
for(var ti=0;ti<td.trains.length;ti++){
var tr=td.trains[ti];
if(tr&&tr.rig===rigIdx&&!tr.moving&&(tr.location==="spur"||(tr.location==="mainline"&&ls&&ls.active&&ls.parkedRig===rigIdx))&&tr.car){
car=tr.car;break;
}
}
}
if(!car){
var sp=window.__mineSidingPose;
if(ls&&ls.active&&ls.parkedRig===rigIdx&&ls.v>=0&&sp&&sp.cars&&sp.cars[rigIdx]){
car=sp.cars[rigIdx];
}
}
if(!car||!isFinite(car.x)||!isFinite(car.y))return null;
var cv=scObj.canvas.getBoundingClientRect();
var bodyR=document.body.getBoundingClientRect();
var scB=bodyR.width>0?bodyR.width/Math.max(1,document.body.offsetWidth):1;
var cvLeft=(cv.left-bodyR.left)/scB, cvRight=(cv.right-bodyR.left)/scB, cvBottom=(cv.bottom-bodyR.top)/scB;
if(car.x<cvLeft-16||car.x>cvRight+16)return null;
if(car.y<cvBottom-22||car.y>cvBottom+38)return null;
var mirrored=(rigIdx%2)===1;
var carLogical=mirrored?(cvRight-car.x)/((cv.width/scB)/176):(car.x-cvLeft)/((cv.width/scB)/176);
var locoLogical=null;
try{
var locoP=null, tdL=window.__mineTrainScreenData;
if(tdL&&tdL.trains){for(var li=0;li<tdL.trains.length;li++){var trL=tdL.trains[li];if(trL&&trL.rig===rigIdx&&trL.loco){locoP=trL.loco;break;}}}
if(!locoP&&window.__mineSidingPose&&window.__mineSidingPose.rig===rigIdx&&window.__mineSidingPose.loco)locoP=window.__mineSidingPose.loco;
if(locoP&&isFinite(locoP.x))locoLogical=mirrored?(cvRight-locoP.x)/((cv.width/scB)/176):(locoP.x-cvLeft)/((cv.width/scB)/176);
}catch(eL){locoLogical=null;}
return {car:car,carLogical:carLogical,locoLogical:locoLogical,scale:((cv.width/scB)/176)};
}
/* OAK301B persistent dig-site loader.
Bucket pivot at lift=1 is 14.5 * DIG.ls (16.24) and tipped mouth is ~18.25
logical units ahead of s.x, so OAK301_REACH=17.2 centres the tipped bucket
directly over carLogical on both normal and mirrored rigs, iPhone & iPad. */
var OAK301_PARK=160, OAK301_PICK=112, OAK301_REACH=17.2;
function oak301DumpSpot(pc){
var side=-1;
if(pc.locoLogical!=null&&isFinite(pc.locoLogical)&&pc.locoLogical<pc.carLogical)side=1;
var x=pc.carLogical+side*OAK301_REACH;
if(x<14||x>166){
var alt=pc.carLogical-side*OAK301_REACH;
var altClear=pc.locoLogical==null||Math.abs(alt-pc.locoLogical)>16;
if(alt>=14&&alt<=166&&altClear){side=-side;x=alt;}
else x=Math.max(14,Math.min(166,x));
}
return {x:x,dir:-side,side:side};
}
function oak301Desired(sc,active){
var d={x:OAK301_PARK,dir:-1,lift:0,tip:0,load:0,phase:"park",carPresent:false,wantTip:false,carLogical:null,scale:1};
if(!active)return d;
var ls=window.__mineLoadState;
var pc=realParkedCarAtRig(sc.i);
if(pc){d.carPresent=true;d.carLogical=pc.carLogical;d.scale=pc.scale||1;}
var mine=!!(ls&&ls.active&&ls.parkedRig===sc.i&&ls.v>=0);
if(!mine){
// Not this rig's loading turn. If it still carries a load from an interrupted
// trip, keep holding it (never tip it onto bare ground) and stay where it is.
if(sc.oak301&&sc.oak301.carry>0.05&&sc.oak301.phase!=="park"){d.phase="hold";d.x=sc.oak301.x;}
return d;
}
if(!pc){
// Loading turn, but the car is not (yet) stopped on the spur: wait.
if(sc.oak301&&sc.oak301.carry>0.05){d.phase="hold";d.x=sc.oak301.x;}
else if(ls.braking){d.phase="toPile";d.x=OAK301_PICK;}
return d;
}
if(ls.braking||ls.departing){
if(ls.braking){d.phase="toPile";d.x=OAK301_PICK;}
return d;
}
var spot=oak301DumpSpot(pc);
d.dumpX=spot.x;d.dumpDir=spot.dir;
var pu=ls.loaderU||0,a;
if(pu<0.22){
a=easeIO(pu/0.22);d.x=lerp(OAK301_PARK,OAK301_PICK,a);d.dir=-1;d.phase="toPile";
}else if(pu<0.34){
a=easeIO((pu-0.22)/0.12);d.x=OAK301_PICK-1.8*Math.sin(a*Math.PI);d.dir=-1;d.lift=0.25*a;d.load=a;d.phase="scoop";
}else if(pu<0.54){
a=easeIO((pu-0.34)/0.20);d.x=lerp(OAK301_PICK,spot.x,a);d.dir=(spot.x<OAK301_PICK)?-1:1;d.lift=lerp(0.25,1,a);d.load=1;d.phase="toCar";
}else if(pu<0.80){
d.x=spot.x;d.dir=spot.dir;d.lift=1;d.tip=easeIO(Math.min(1,(pu-0.54)/0.12));
d.load=1-easeIO(Math.min(1,(pu-0.56)/0.20));d.phase="dump";d.wantTip=true;
}else{
a=easeIO((pu-0.80)/0.20);d.x=lerp(spot.x,OAK301_PARK,a);d.dir=(OAK301_PARK>=spot.x)?1:-1;
if(a>0.85)d.dir=lerp(d.dir,-1,(a-0.85)/0.15);
d.lift=1-a;d.tip=1-a;d.phase="back";
}
return d;
}
function loaderState(sc,active,u){
var now=(typeof performance!=="undefined"?performance.now():Date.now())/1000;
var st=sc.oak301;
if(!st){st=sc.oak301={x:OAK301_PARK,dir:-1,lift:0,tip:0,load:0,carry:0,t:now,phase:"park"};}
var dt=Math.max(0,Math.min(0.25,now-st.t));st.t=now;
var d=oak301Desired(sc,active);
// Continuous drive: fast enough to track eased 4-rig passes (1.1s/pass) without lag,
// while preventing any instant jump on phase entry or interruption.
var spd=(d.phase==="park"||d.phase==="hold")?160:520;
var dx=d.x-st.x, maxStep=Math.max(2.0,spd*dt);
if(Math.abs(dx)<=maxStep)st.x=d.x; else st.x+=Math.sign(dx)*maxStep;
var arrived=Math.abs(d.x-st.x)<1.2;
var moving=Math.abs(dx)>0.05;
// Facing follows travel direction while driving; otherwise the desired facing.
var wantDir=d.dir;
if(moving&&Math.abs(dx)>0.3&&d.phase!=="scoop")wantDir=dx<0?-1:1;
if(d.phase==="dump"&&arrived){wantDir=d.dumpDir;st.dir=d.dumpDir;}
var dd=wantDir-st.dir, mStep=Math.max(0.15,12*dt);
if(Math.abs(dd)<=mStep)st.dir=wantDir; else st.dir+=Math.sign(dd)*mStep;
var tip=d.tip, load=d.load, lift=d.lift;
if(d.phase==="hold"){
tip=0;load=st.carry;lift=st.carry>0.05?0.6:0;
}else if(d.wantTip){
// Tip only once standing at the dump spot beside the real car.
if(!arrived||!d.carPresent){tip=0;load=1;lift=1;}
}else if(d.phase==="park"&&!arrived){
lift=st.lift;tip=0;load=st.carry;
}
if(d.phase==="dump"&&arrived&&d.carPresent)st.carry=load;
else if(d.phase==="scoop")st.carry=load;
else if(d.phase==="toCar")st.carry=1;
else if(d.phase==="park"&&arrived)st.carry=0;
st.lift=lift;st.tip=tip;st.load=load;st.phase=d.phase;
var s={x:st.x,dir:st.dir,lift:lift,tip:tip,load:load,moving:moving,carPresent:d.carPresent,
phase:d.phase,arrived:arrived,carLogical:d.carLogical,scale:d.scale,target:d.x};
return s;
}
function oak301UnusedLegacyLoaderState(sc,active,u){
var park=160,pick=112,hopperX=142;
var s={x:park,dir:-1,lift:0,tip:0,load:0,moving:false,carPresent:false};
if(!active)return s;
var ls=window.__mineLoadState;
var parkedCar=realParkedCarAtRig(sc.i);
if(ls&&ls.active&&ls.parkedRig===sc.i&&ls.v>=0&&parkedCar){
s.carPresent=true;
hopperX=Math.max(130,Math.min(152,parkedCar.carLogical-18));
park=Math.max(pick+12,Math.min(153,hopperX+8));
}
if(ls&&ls.active&&ls.parkedRig===sc.i&&ls.v>=0&&!ls.braking&&!ls.departing){
var pu=ls.loaderU||0;
var a;
if(pu<0.22){
a=easeIO(pu/0.22);s.x=lerp(park,pick,a);s.dir=-1;s.moving=true;
}else if(pu<0.34){
a=easeIO((pu-0.22)/0.12);s.x=pick-1.8*Math.sin(a*Math.PI);s.dir=-1;s.lift=0.25*a;s.load=a;
}else if(pu<0.54){
a=easeIO((pu-0.34)/0.20);s.x=lerp(pick,hopperX,a);s.dir=a<0.25?-Math.cos(a*4*Math.PI):1;s.lift=lerp(0.25,1,a);s.load=1;s.moving=true;
}else if(pu<0.80){
s.x=hopperX;s.dir=1;s.lift=1;s.tip=easeIO(Math.min(1,(pu-0.54)/0.12));
s.load=1-easeIO(Math.min(1,(pu-0.56)/0.20));
}else{
a=easeIO((pu-0.80)/0.20);s.x=lerp(hopperX,park,a);s.dir=a<0.7?1:-Math.cos((a-0.7)/0.3*Math.PI);s.lift=1-a;s.tip=1-a;s.moving=true;
}
return s;
}
var a;
s.x=park;return s;
if(u>=0.75&&u<0.84){
a=easeIO((u-0.75)/0.09);s.x=lerp(park,pick,a);s.moving=true;
}else if(u>=0.84&&u<0.895){
a=easeIO((u-0.84)/0.055);s.x=pick-2*Math.sin(a*Math.PI);s.lift=0.25*a;s.load=a;
}else if(u>=0.895&&u<0.955){
a=easeIO((u-0.895)/0.06);s.x=lerp(pick,park,a);s.lift=lerp(0.25,0.65,a);s.load=1;s.moving=true;
}else if(u>=0.955){
a=easeIO((u-0.955)/0.045);s.x=park;s.dir=-Math.cos(a*Math.PI);s.lift=0.65;s.load=1;
}else if(u<0.065){
if(sc.loaderHasTrip){
if(u<0.018){
a=easeIO(u/0.018);s.x=lerp(park,hopperX,a);s.dir=1;s.lift=lerp(0.65,1,a);s.load=1;s.moving=true;
}else if(u<0.047){
s.x=hopperX;s.dir=1;s.lift=1;s.tip=easeIO((u-0.018)/0.016);
s.load=1-easeIO((u-0.024)/0.020);
}else{
a=easeIO((u-0.047)/0.018);s.x=lerp(hopperX,park,a);s.dir=1;s.lift=1-a;s.tip=1-a;s.moving=true;
}
}
}else if(u>=0.065&&u<0.095){
if(sc.loaderHasTrip){
a=easeIO((u-0.065)/0.030);s.x=park;s.dir=Math.cos(a*Math.PI);
}
}
return s;
}
function drawLoader(ctx,sc,active,time,dt){
var cyc=digCycle(sc,active,time),u=cyc.u;
if(active&&crossed(sc.loaderPrev,u,0.895))sc.loaderHasTrip=true;
if(active)sc.loaderPrev=u;
var s=loaderState(sc,active,u);
if(sc.loaderX!=null){
var delta=s.x-sc.loaderX;
sc.loaderTravel=(sc.loaderTravel||0)+delta;
if(active&&Math.abs(delta)>0.22&&Math.random()<0.28){
spawn(sc,{kind:"smoke",x:s.x-Math.sign(delta)*6,y:DIG.ly-1,vx:0,vy:-3-Math.random()*3,life:0.55,age:0,rot:0,vr:0,size:1.5,bounce:false,follow:true});
}
}
sc.loaderX=s.x;
var bob=s.moving?Math.sin((sc.loaderTravel||0)*0.65)*0.38:0;
var c=sc.corr||1;
var lc=1+(c-1)*0.65;
ctx.save();
ctx.translate(s.x,DIG.ly);
ctx.scale(DIG.ls,DIG.ls);
oval(ctx,0,0.4,12,1.9,"rgba(0,0,0,0.40)");
ctx.translate(0,bob);
ctx.scale(1,lc);
var f=s.dir,turn=Math.sin(Math.acos(Math.max(-1,Math.min(1,f))));
var body=active?"#22c7e8":"#35a9bd";
var dark=active?"#16758f":"#1d6477";
var bg=ctx.createLinearGradient(0,-10,0,-4);
bg.addColorStop(0,active?"#55cce5":"#6e7782");bg.addColorStop(1,dark);
poly(ctx,[[-10,-10],[9,-10],[10,-4],[-10,-4]],bg,"#17252b",0.8);
var cab=-3.5*f;
ctx.fillStyle=body;ctx.fillRect(cab-4.5,-18,9,8.5);
ctx.strokeStyle="#17252b";ctx.lineWidth=0.7;ctx.strokeRect(cab-4.5,-18,9,8.5);
ctx.fillStyle=active?"#b5e6f5":"#394550";ctx.fillRect(cab-3.3,-16.8,6.6,5.4);
if(turn>0.55)line(ctx,cab,-16.8,cab,-11.4,dark,0.7);
line(ctx,cab-5.3,-18.3,cab+5.3,-18.3,dark,1.5);
// Exhaust stack on loader
line(ctx,cab-5.2*f,-10,cab-5.2*f,-15,"#262c32",1.3);
var ax=4*f,ay=-8;
var bx=(12+2.5*s.lift)*f;
var by=-5-12*s.lift;
line(ctx,ax,ay,bx,by,"#17252b",3.1);
line(ctx,ax,ay,bx,by,"#8ed5e3",1.8);
ctx.save();
ctx.transform(f,turn*0.25,0,1,bx,by);
ctx.rotate(s.tip*0.95);
poly(ctx,[[-1.5,-3.5],[1,-3.5],[3.5,2.5],[-2,3],[-3,-1]],"#b0bac4","#17252b",0.7);
ctx.restore();
if(s.load>0.01){
ctx.save();ctx.globalAlpha=s.load;
oval(ctx,bx,by-1.5,2.6,1.6,"#9b7650");
var loaderLoad=window.__mineLoadState;
var loaderN=eventCars()[sc.i]||0;
var firstPass=Math.ceil(loaderN/2);
var passN=loaderLoad&&loaderLoad.loaderPass===1?loaderN-firstPass:firstPass;
if(loaderLoad&&loaderLoad.active&&loaderLoad.parkedRig===sc.i&&loaderLoad.loaderU>=.56&&loaderLoad.loaderU<=.80)passN=0;
if(play.mode!=="replay")passN=0;
drawCountPile(ctx,passN,bx,by-1,18,14,passN<=2?3.0:2.4,"bucket","loader"+sc.i);
ctx.restore();
}
ctx.fillStyle=active?"#fffbd0":"#d5e3e8";
ctx.fillRect(cab-2,-20,4,1.8);
ctx.fillRect(9*f-1,-9,2.5,2.5);
[-6,6].forEach(function(wx){
var wy=-3.4;
oval(ctx,wx,wy,3.5,"#171b20","#6f7880",0.7);
var ang=(sc.loaderTravel||0)/3.5;
line(ctx,wx-Math.cos(ang)*2.2,wy-Math.sin(ang)*2.2,wx+Math.cos(ang)*2.2,wy+Math.sin(ang)*2.2,"#c5ced6",0.8);
line(ctx,wx-Math.sin(ang)*2.2,wy+Math.cos(ang)*2.2,wx+Math.sin(ang)*2.2,wy-Math.cos(ang)*2.2,"#9aa4ae",0.6);
});
ctx.restore();
var ls=window.__mineLoadState;
var tipping=false;
if(tipping){
for(var i=0;i<5;i++){
var q=((time*3.2+i*0.19)%1);
var px=158+(i%3)*2.2;
var py=lerp(DIG.ly-24,DIG.ly-20,q*q);
if(i%2===0)drawGem(ctx,px,py,1.15,i,false,"hopper");
else oval(ctx,px,py,1.1,0.9,"#a18a70");
}
}
sc.loaderState=s;
sc.oak301Pour=null;
var lsP=window.__mineLoadState;
if(active&&s.carPresent&&s.tip>0.05&&s.arrived&&lsP&&lsP.active&&lsP.parkedRig===sc.i&&lsP.v>=0&&!lsP.braking&&!lsP.departing){
var puP=lsP.loaderU||0;
if(puP>=0.56&&puP<=0.80){ /* OAK301_POUR_INTO_CAR */
try{
var pcPour=realParkedCarAtRig(sc.i);
if(pcPour&&pcPour.car){
var cvP=sc.canvas.getBoundingClientRect();
var bodyRP=document.body.getBoundingClientRect();
var scBP=bodyRP.width>0?bodyRP.width/Math.max(1,document.body.offsetWidth):1;
var cvLP=(cvP.left-bodyRP.left)/scBP, cvRP=(cvP.right-bodyRP.left)/scBP, cvTP=(cvP.top-bodyRP.top)/scBP;
var sxP=(cvP.width/scBP)/176, syP=(cvP.height/scBP)/150;
var mirP=(sc.i%2)===1;
var lipLogX=s.x+((12+2.5*s.lift)*s.dir+s.dir*1.8)*(DIG.ls||1.12);
var lipLogY=DIG.ly+(-5-12*s.lift+1.5)*(DIG.ls||1.12);
var lipScrX=mirP?(cvRP-lipLogX*sxP):(cvLP+lipLogX*sxP);
var lipScrY=cvTP+lipLogY*syP;
var ptN=eventCars()[sc.i]||0;
var fN=Math.ceil(ptN/2);
var pN=lsP.loaderPass===1?(ptN-fN):fN;
sc.oak301Pour={
x0:lipScrX, y0:lipScrY,
x1:pcPour.car.x, y1:pcPour.car.y-3,
u:(puP-0.56)/0.24,
n:Math.max(3,Math.min(8,pN||4)),
rig:sc.i,
bucketLog:s.x+(12+2.5*s.lift)*(DIG.ls||1.12)*s.dir,
carLog:pcPour.carLogical
};
}
}catch(ePour){}
var fP=s.dir;
var bxP=(12+2.5*s.lift)*fP;
var byP=-5-12*s.lift;
var carTopP=2;
if(s.carLogical!=null&&isFinite(s.carLogical)){
// Land inside the real car: aim the stream at the car centre.
var fAim=(Math.abs(s.dir)>0.2)?s.dir:(s.dir<0?-1:1);
var aimLocal=((s.carLogical-s.x)/(DIG.ls||1))/fAim-2;
bxP=bxP; /* bucket stays */
var oak301Aim=aimLocal;
}
ctx.save();
ctx.translate(s.x,DIG.ly);
ctx.scale(DIG.ls,DIG.ls);
var pourTotal=eventCars()[sc.i]||0;
var firstN=Math.ceil(pourTotal/2);
var pourN=lsP.loaderPass===1?pourTotal-firstN:firstN;
var pourU=(puP-.56)/.24;
for(var gi=0;gi<pourN;gi++){
var gyP=lerp(byP+2,carTopP,pourU*pourU);
var cols=Math.min(pourN,8);
var offX=((gi%cols)-(cols-1)/2)*1.8;
var offY=-Math.floor(gi/cols)*1.8;
var gxP=bxP+fP*2+offX;
if(typeof oak301Aim==="number"&&isFinite(oak301Aim)){
var landX=fP*oak301Aim+offX*0.6;
gxP=lerp(bxP+fP*2+offX,landX,Math.min(1,pourU*1.4));
}
drawGem(ctx,gxP,gyP+offY,pourN>8?.65:2.2,0,false,"chute");
}
ctx.restore();
}
}
}
function drawParticles(ctx,sc,dt){
for(var i=sc.parts.length-1;i>=0;i--){
var p=sc.parts[i];
p.age+=dt;
if(p.age>=p.life){sc.parts.splice(i,1);continue;}
if(p.kind!=="smoke"){
p.vy+=70*dt;
p.vx*=Math.pow(0.35,dt);
} else {
p.vy-=8*dt;
p.vx=0;
p.size+=6*dt;
}
p.x+=p.vx*dt;
p.y+=p.vy*dt;
p.rot+=p.vr*dt;
if(p.bounce && p.y>127){p.y=127;p.vy=-Math.abs(p.vy)*0.38;p.vx*=0.7;}
var fade=1-p.age/p.life;
ctx.save();
ctx.globalAlpha=Math.max(0,fade);
if(p.kind==="spark"){
ctx.globalCompositeOperation="lighter";
ctx.strokeStyle="#ffe7a3";
ctx.lineWidth=1.1;
ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x-p.vx*0.04,p.y-p.vy*0.04);ctx.stroke();
} else if(p.kind==="smoke"){
ctx.fillStyle="rgba(255,231,190,0.62)";
ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,Math.PI*2);ctx.fill();
} else {
ctx.translate(p.x,p.y);ctx.rotate(p.rot);
ctx.fillStyle="#c2ad91";
ctx.fillRect(-p.size,-p.size*0.6,p.size*1.6,p.size);
}
ctx.restore();
}
}
function drawScene(sc,time,dt){
var ctx=sc.ctx;
var box=resizeCanvas(sc.canvas);
if(box.width<2||box.height<2)return;
ctx.setTransform(dpr,0,0,dpr,0,0);
ctx.clearRect(0,0,box.width,box.height);
var rig=(cfg.rigs&&cfg.rigs[sc.i])||{};
var meta=(fx.rigs&&fx.rigs[sc.i])||{};
rig.key=meta.key||rig.key;
rig.gpus=meta.gpus;
rig.color=rig.color||meta.color;
var active=!!rig.active;
var hr=rig.hr||0;
sc.corr=(box.width/176)/(box.height/150);
var cyc=digCycle(sc,active,time);
var p=cyc.u;
var digging=!!cyc.digging;
updateDigState(sc,digging,cyc,dt);
if(!window.__mineDigBounds)window.__mineDigBounds=[];
window.__mineDigBounds[sc.i]={
rig:sc.i, active:active, digging:digging, gpuCount:cardList(rig).length,
dish:{x1:72,y1:6,x2:101,y2:45},
mirrors:{x1:107,y1:6,x2:176,y2:44},
excavator:{x1:DIG.gx-20,y1:72,x2:DIG.gx+20,y2:136},
beam:{x1:96,y1:20,x2:18,y2:34}
};
var primarySound=(sc.i===0)||!(cfg.rigs&&cfg.rigs[0]&&cfg.rigs[0].active);
if(active && cyc.digging && sc.lastDigU!=null){
if(crossed(sc.lastDigU,cyc.u,0.03)&&primarySound&&typeof playSound==="function")playSound("beamZap");
if(crossed(sc.lastDigU,cyc.u,0.20)){
sc.blastAt=time;
sc.shake=0.65;
sc.cracks=Math.min(rock.blasts,sc.cracks+1);
burst(sc,18,49,10,"spark");
for(var sm=0;sm<4;sm++) spawn(sc,{kind:"smoke",x:32+sm*3,y:126,vx:(Math.random()-0.3)*7,vy:-5-Math.random()*6,life:1.1,age:0,rot:0,vr:0,size:2.2,bounce:false});
if(primarySound&&typeof playSound==="function")playSound("rockCrack");
}
if(crossed(sc.lastDigU,cyc.u,0.31)&&primarySound&&typeof playSound==="function"){playSound("hydraulic");playSound("trackClank");}
if(crossed(sc.lastDigU,cyc.u,0.38)){
for(var ds=0;ds<6;ds++)spawn(sc,{kind:"smoke",x:38+ds*3,y:126,vx:(Math.random()-0.5)*8,vy:-6-Math.random()*5,life:0.85,age:0,rot:0,vr:0,size:1.9,bounce:false});
if(primarySound&&typeof playSound==="function"){playSound("dig");playSound("engineRev");}
}
if(crossed(sc.lastDigU,cyc.u,0.49)&&primarySound&&typeof playSound==="function")playSound("hydraulic");
if(crossed(sc.lastDigU,cyc.u,0.615)){
if(window.__mineRecordHandoff){
window.__mineRecordHandoff("excavator->pile","excavator-bucket",1,0,0,1,true,0);
}
for(var dp=0;dp<4;dp++)spawn(sc,{kind:"smoke",x:DIG.px-5+dp*3.5,y:DIG.py-6,vx:(Math.random()-0.5)*10,vy:-6-Math.random()*6,life:0.95,age:0,rot:0,vr:0,size:2.1,bounce:false});
if(primarySound&&typeof playSound==="function")playSound("rubblePour");
}
if(crossed(sc.lastDigU,cyc.u,0.90)&&primarySound&&typeof playSound==="function")playSound("backupBeep");
if(crossed(sc.lastDigU,cyc.u,0.025)&&sc.loaderHasTrip&&primarySound&&typeof playSound==="function"){playSound("loaderDump");playSound("gemClink");}
}
if(active)sc.lastDigU=cyc.u;
sc.shake=Math.max(0,sc.shake-dt*3.2);
var mirror=(sc.i%2)===1;
ctx.save();
ctx.scale(box.width/176, box.height/150);
if(mirror){ctx.translate(176,0);ctx.scale(-1,1);}
if(sc.shake>0){
ctx.translate((Math.random()-0.5)*2.2*sc.shake,(Math.random()-0.5)*1.6*sc.shake);
}
var en=rigEnergyState(rig,sc.i);
var nightNow=!!en.night;
var cloudyNow=!nightNow&&(en.mode==="battery"||en.capFrac<0.22);
var terrainKey=nightNow?"N":(cloudyNow?"C":"S");
if(!sc.terrain || sc.terrainKey!==terrainKey){
sc.terrain=document.createElement("canvas");
sc.terrain.width=352;sc.terrain.height=300;
var tc=sc.terrain.getContext("2d");
tc.scale(2,2);
var sky=tc.createLinearGradient(0,0,0,120);
if(nightNow){sky.addColorStop(0,"#101a49");sky.addColorStop(.6,"#343b80");sky.addColorStop(1,"#755388");}
else if(cloudyNow){sky.addColorStop(0,"#445568");sky.addColorStop(.55,"#6d7e90");sky.addColorStop(1,"#a5b0ba");}
else {sky.addColorStop(0,"#168bd5");sky.addColorStop(.55,"#65c9ed");sky.addColorStop(1,"#ffe0a3");}
tc.fillStyle=sky;tc.fillRect(0,0,176,150);
if(nightNow){
tc.fillStyle="#fff5dc";
stars.forEach(function(st){tc.fillRect(st.x*176,st.y*65,st.s,st.s);});
tc.beginPath();tc.arc(53,15,5,0,Math.PI*2);tc.fill();
}else if(cloudyNow){
// Soft overcast cloud deck covering the sky
tc.fillStyle="rgba(205,216,226,0.48)";
tc.beginPath();tc.ellipse(38,14,24,7,0,0,Math.PI*2);tc.ellipse(58,12,20,8,0,0,Math.PI*2);tc.ellipse(76,16,18,6,0,0,Math.PI*2);tc.fill();
tc.fillStyle="rgba(165,178,192,0.42)";
tc.beginPath();tc.ellipse(122,15,28,7,0,0,Math.PI*2);tc.ellipse(148,13,22,7,0,0,Math.PI*2);tc.fill();
}else{
var sun=tc.createRadialGradient(52,14,1,52,14,22);
sun.addColorStop(0,"#fffde0");sun.addColorStop(.3,"rgba(255,244,174,.95)");sun.addColorStop(1,"rgba(255,231,150,0)");
tc.fillStyle=sun;tc.fillRect(28,0,50,38);
}
function terrain(points,top,bottom,y0,y1){
var gr=tc.createLinearGradient(0,y0,0,y1);
gr.addColorStop(0,top);gr.addColorStop(1,bottom);
tc.fillStyle=gr;tc.beginPath();
points.forEach(function(pt,i){if(i)tc.lineTo(pt[0],pt[1]);else tc.moveTo(pt[0],pt[1]);});
tc.closePath();tc.fill();
}
terrain([[0,78],[15,60],[30,65],[48,43],[64,55],[79,48],[98,68],[117,52],[139,62],[157,45],[176,57],[176,150],[0,150]],
night?"#514d8a":"#a58bb5",night?"#302e62":"#725f91",43,150);
terrain([[0,91],[20,76],[39,82],[61,66],[78,73],[91,63],[112,79],[133,69],[151,78],[176,65],[176,150],[0,150]],
night?"#704965":"#d77e55",night?"#422f50":"#a94f43",63,150);
terrain([[0,104],[28,91],[52,96],[73,84],[101,91],[126,82],[151,91],[176,84],[176,150],[0,150]],
night?"#86513f":"#edaa62",night?"#452d36":"#b7653d",82,150);
tc.save();
tc.beginPath();tc.moveTo(0,104);tc.lineTo(28,91);tc.lineTo(52,96);tc.lineTo(73,84);tc.lineTo(101,91);tc.lineTo(126,82);tc.lineTo(151,91);tc.lineTo(176,84);tc.lineTo(176,150);tc.lineTo(0,150);tc.closePath();tc.clip();
var bands=night?["#9a5b43","#704033","#a66a43","#593634","#80503b","#49302f"]:["#c87343","#f0bd78","#b85f3b","#e69a56","#984b35","#cc7d48"];
for(var bi2=0;bi2<bands.length;bi2++){
var by2=94+bi2*6;
tc.fillStyle=bands[bi2];tc.beginPath();tc.moveTo(0,by2);
tc.bezierCurveTo(45,by2-7,90,by2+5,176,by2-5);
tc.lineTo(176,by2-2);tc.bezierCurveTo(90,by2+8,45,by2-4,0,by2+3);tc.closePath();tc.fill();
}
tc.restore();
terrain([[0,121],[32,117],[65,120],[103,115],[139,119],[176,116],[176,150],[0,150]],
night?"#6b4937":"#d99b59",night?"#3f2b29":"#8e512f",116,150);
tc.strokeStyle=night?"#a67850":"#ffd18b";tc.lineWidth=1.2;
tc.beginPath();tc.moveTo(0,121);tc.lineTo(32,117);tc.lineTo(65,120);tc.lineTo(103,115);tc.lineTo(139,119);tc.lineTo(176,116);tc.stroke();
terrain([[0,135],[45,132],[100,134],[176,130],[176,144],[0,146]],
night?"#59403a":"#f0c184",night?"#382a2b":"#a8663d",130,146);
for(var peb=0;peb<18;peb++){
var pebX=(peb*47+11)%176,pebY=123+(peb*7)%12;
tc.fillStyle=peb%2?"rgba(80,42,30,.45)":"rgba(255,224,169,.55)";
tc.beginPath();tc.ellipse(pebX,pebY,1.5+(peb%3), .8,0,0,Math.PI*2);tc.fill();
}
// Rear excavator terrace with a lit lip and shaded cliff face.
terrain([[100,108],[109,104],[151,103],[176,106],[176,122],[151,120],[133,123],[111,119],[102,115]],
night?"#9b6650":"#f3bd78",night?"#513a46":"#a95d3e",103,123);
tc.strokeStyle=night?"#c18b65":"#ffe0a5";tc.lineWidth=1.4;
tc.beginPath();tc.moveTo(100,108);tc.lineTo(109,104);tc.lineTo(151,103);tc.lineTo(176,106);tc.stroke();
tc.fillStyle="rgba(65,30,55,.30)";
tc.beginPath();tc.moveTo(105,113);tc.lineTo(126,116);tc.lineTo(151,112);tc.lineTo(176,114);
tc.lineTo(176,122);tc.lineTo(151,120);tc.lineTo(133,123);tc.lineTo(111,119);tc.closePath();tc.fill();
var outcrops=[[42,88,13],[61,80,10],[157,85,16],[174,91,12]];
outcrops.forEach(function(o,k){
var ox=o[0],oy=o[1],ow=o[2];
tc.fillStyle=night?"rgba(130,100,150,.75)":(k%2?"#e9a064":"#cf754b");
tc.beginPath();tc.moveTo(ox-ow,oy+12);tc.lineTo(ox-ow*.65,oy+1);tc.lineTo(ox,oy-5);
tc.lineTo(ox+ow*.7,oy+2);tc.lineTo(ox+ow,oy+13);tc.closePath();tc.fill();
tc.fillStyle="rgba(65,35,80,.32)";
tc.beginPath();tc.moveTo(ox,oy-5);tc.lineTo(ox+ow*.7,oy+2);tc.lineTo(ox+ow,oy+13);tc.lineTo(ox+2,oy+13);tc.closePath();tc.fill();
tc.strokeStyle="rgba(255,235,190,.65)";tc.lineWidth=.9;
tc.beginPath();tc.moveTo(ox-ow*.65,oy+1);tc.lineTo(ox,oy-5);tc.lineTo(ox+ow*.7,oy+2);tc.stroke();
});
var rearVeins=[[[43,96],[51,92],[58,94],[67,87],[74,88]],[[151,91],[158,87],[165,90],[176,85]]];
rearVeins.forEach(function(v,k){
tc.beginPath();v.forEach(function(pt,j){if(j)tc.lineTo(pt[0],pt[1]);else tc.moveTo(pt[0],pt[1]);});
tc.lineJoin="round";
tc.strokeStyle=k?"rgba(75,245,225,.28)":"rgba(201,125,255,.30)";tc.lineWidth=5;tc.stroke();
tc.strokeStyle=k?"#6fffea":"#e2a5ff";tc.lineWidth=1.4;tc.stroke();
});
var depth=tc.createLinearGradient(0,122,0,150);
depth.addColorStop(0,"rgba(40,20,55,0)");depth.addColorStop(1,"rgba(30,20,45,.65)");
tc.fillStyle=depth;tc.fillRect(0,122,176,28);
tc.fillStyle="#302632";tc.fillRect(0,141,176,9);
sc.terrainNight=nightNow;
sc.terrainKey=terrainKey;
}
ctx.drawImage(sc.terrain,0,0,176,150);
ctx.save();
ctx.translate(0,3);
ctx.scale(0.72,125/96);
drawRock(ctx,sc,p,active,time,mirror);
ctx.restore();
if(active&&cyc.u<0.30){
var heat=cyc.u<0.20?easeIO((cyc.u-0.025)/0.175):1-easeIO((cyc.u-0.20)/0.10);
ctx.save();
ctx.translate(-4,-8);
ctx.globalCompositeOperation="lighter";
var heatG=safeRadial(ctx,22,57,0,22,57,7+14*heat);
safeStop(heatG,0,"rgba(255,190,80,"+(0.85*heat)+")");
safeStop(heatG,0.5,"rgba(255,100,30,"+(0.45*heat)+")");
safeStop(heatG,1,"rgba(255,80,20,0)");
ctx.fillStyle=heatG;ctx.fillRect(0,30,46,55);
ctx.globalCompositeOperation="source-over";
var branches=[[[22,57],[16,49],[18,40],[11,31]],[[22,57],[28,66],[25,76],[31,87]],[[22,57],[12,62],[7,73]],[[22,57],[29,49],[27,39]],[[25,76],[17,85],[18,98]]];
var crack=Math.max(0,Math.min(1,(cyc.u-0.04)/0.16));
ctx.globalAlpha=cyc.u<0.25?1:1-easeIO((cyc.u-0.25)/0.05);
for(var bi=0;bi<branches.length;bi++){
var br=branches[bi];
var progress=crack*(br.length-1);
ctx.beginPath();ctx.moveTo(br[0][0],br[0][1]);
for(var bj=1;bj<br.length;bj++){
var v=Math.max(0,Math.min(1,progress-(bj-1)));
ctx.lineTo(lerp(br[bj-1][0],br[bj][0],v),lerp(br[bj-1][1],br[bj][1],v));
if(v<1)break;
}
ctx.strokeStyle=cyc.u<0.20?"#ffcc70":"#211a17";
ctx.lineWidth=1.2;ctx.stroke();
}
ctx.restore();
}
// oak304b-cards: old central mirror strut removed; the mining-card frame is drawn in drawDish
// Excavator, pile and loader sit cleanly in the lower quarry below y=64.
drawStockpile(ctx,sc,active,cyc,time);
drawExcavator(ctx,rig,digging,time,cyc,sc);
drawExcDump(ctx,sc,active,cyc);
drawLoadingHopper(ctx,sc,active,cyc);
drawLoader(ctx,sc,active,time,dt);
// Site battery bank + dish/mirrors + appropriate energy flow (solar, battery, or hybrid)
var solarActive=active&&!nightNow&&(en.mode==="solar"||en.mode==="hybrid");
var battActive=active&&(en.mode==="battery"||en.mode==="hybrid");
drawDish(ctx,rig,active,p,time,nightNow,solarActive,en.mode==="hybrid");
drawSiteBattery(ctx,rig,active,time,en);
if(solarActive||battActive){
// oak304-focus: battery energy reaches the rock through the same dish beam as solar
var beamA=(cyc.digging?0.92:0.78)*(en.mode==="hybrid"?0.72:(en.mode==="battery"?0.9:1.0));
if(cyc.digging&&cyc.u<0.24)beamA=en.mode==="hybrid"?0.55:1;
ctx.save();ctx.globalAlpha=beamA;
drawBeam(ctx,rig,p,time,nightNow&&!solarActive,cyc.digging);
ctx.restore();
}
if(battActive){
var bA=cyc.digging?0.96:0.82;
if(cyc.digging&&cyc.u<0.24)bA=1;
ctx.save();ctx.globalAlpha=bA;
drawBatteryBeam(ctx,rig,p,time,cyc.digging,en.mode==="hybrid");
ctx.restore();
}
sc.powerState=en;
// impact bloom
var since=time-sc.blastAt;
if(active && since>=0 && since<0.45){
var flash=since/0.45;
ctx.save();
ctx.globalCompositeOperation="lighter";
var bloom=safeRadial(ctx,18,49,0,18,49,6+16*(1-flash));
safeStop(bloom,0,"rgba(255,255,240,"+(0.9*(1-flash))+")");
safeStop(bloom,0.4,"rgba(255,190,80,"+(0.55*(1-flash))+")");
safeStop(bloom,1,"rgba(255,120,40,0)");
ctx.fillStyle=bloom;
ctx.beginPath();ctx.arc(18,49,6+16*(1-flash),0,Math.PI*2);ctx.fill();
ctx.restore();
}
drawRubble(ctx,sc,active,cyc);
drawParticles(ctx,sc,dt);
// All rig readings are in the dedicated information strip above the scene.
var vg=safeRadial(ctx,88,70,30,88,75,110);
vg.addColorStop(0,"rgba(0,0,0,0)");
vg.addColorStop(1,"rgba(0,0,0,0.12)");
ctx.fillStyle=vg;ctx.fillRect(0,0,176,150);
if(geode.active && sc.i===0){
var gt=(time-geode.t0);
if(gt>2.6) geode.active=false;
else {
ctx.save();
ctx.globalCompositeOperation="lighter";
var glow=safeRadial(ctx,22,56,2,22,56,26);
glow.addColorStop(0,"rgba(255,230,140,"+(0.42*Math.sin(Math.PI*clamp(gt/2.6,0,1)))+")");
glow.addColorStop(1,"rgba(180,120,255,0)");
ctx.fillStyle=glow;ctx.beginPath();ctx.arc(22,56,26,0,Math.PI*2);ctx.fill();
ctx.restore();
}
}
ctx.restore();
}
function parseTranslate(el){
if(!el)return null;
var tr=el.getAttribute("transform")||"";
var m=tr.match(/translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)\s*scale\(([-0-9.]+)/);
if(!m)return null;
return {x:parseFloat(m[1]),y:parseFloat(m[2]),flip:parseFloat(m[3])<0};
}
function drawWheel(ctx,x,y,r,spin){
ctx.save();
ctx.translate(x,y);
ctx.rotate(spin);
ctx.fillStyle="#161b22";
ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#d0d7de";ctx.lineWidth=0.8;ctx.stroke();
ctx.beginPath();ctx.moveTo(-r*0.7,0);ctx.lineTo(r*0.7,0);ctx.moveTo(0,-r*0.7);ctx.lineTo(0,r*0.7);ctx.stroke();
ctx.restore();
}
var trainPuffs=[], lastTrainSpeed=0, puffAnchor=null;
function spawnTrainPuff(x,y,vx,vy,kind){
var lp=puffAnchor;
if(!lp||!locoVisible(lp))return;
var st=stackPoint(lp);
if(trainPuffs.length>30)trainPuffs.shift();
var ang=tangentAngle(lp), c=Math.cos(ang), sn=Math.sin(ang);
var wx=x-st.x, wy=y-st.y;
trainPuffs.push({lx:wx*c+wy*sn,ly:-wx*sn+wy*c,dx:wx,dy:wy,rise:0,age:0,life:kind==="brake"?0.55:0.95,size:kind==="brake"?1.8:2.2,kind:kind,epoch:puffEpoch});
}
function locoVisible(p){
if(!p)return false;
var mine=document.querySelector(".mine");
if(!mine)return true;
var b=mine.getBoundingClientRect(), body=document.body.getBoundingClientRect();
var sc=body.width>0?body.width/Math.max(1,document.body.offsetWidth):1;
var top=(b.top-body.top)/sc, bot=(b.bottom-body.top)/sc;
return p.y>top-4 && p.y<bot+14 && p.x>-20 && p.x<body.width/sc+20;
}
function stackPoint(p){
var a=tangentAngle(p);
var lx=p.flip?-9:9, ly=-16;
return {x:p.x+lx*Math.cos(a)-ly*Math.sin(a), y:p.y+lx*Math.sin(a)+ly*Math.cos(a)};
}
function svgCarFill(carEl,idx){
var cg=window.__mineCargo;
if(cg&&cg.fill&&cg.fill[idx]!=null)return cg.fill[idx];
var ls=window.__mineLoadState;
if(ls&&ls.active&&ls.carFill&&ls.carFill[idx]!=null)return ls.carFill[idx];
if(!carEl)return 0;
var gems=carEl.querySelectorAll(".loadgem");
var vis=0;
for(var k=0;k<gems.length;k++){
var g=gems[k];
if(g.style&&g.style.display!=="none"&&g.getAttribute("display")!=="none")vis++;
}
return gems.length?Math.min(1,vis/gems.length):0;
}
function tangentAngle(pos){
if(pos&&pos.oak307Angle!=null)return pos.oak307Angle;
if(!pos||pos.fx==null||pos.fy==null)return 0;
var fx=pos.flip?-pos.fx:pos.fx, fy=pos.flip?-pos.fy:pos.fy;
if(Math.abs(fy)<0.02)return 0;
return Math.atan2(fy,fx);
}
var puffEpoch=0, puffVp="";
function drawTrain(time,dt){
resizeTrain();
tctx.setTransform(dpr,0,0,dpr,0,0);
tctx.clearRect(0,0,(document.documentElement&&document.documentElement.clientWidth)||window.innerWidth,(document.documentElement&&document.documentElement.clientHeight)||window.innerHeight);
var body=document.body.getBoundingClientRect();
function posePoint(sVal){
if(!G||!G.path||typeof sVal!=="number"||!isFinite(sVal))return null;
var q=G.path.at(sVal);
return {x:q.x,y:q.y,flip:!(q.fx>.35),fx:q.fx,fy:q.fy};
}
var lp=(currentPose&&G)?posePoint(currentPose.head):null;
var speed=0, teleported=false;
if(lp&&lastTrain&&dt>0){
var dx=lp.x-lastTrain.x, dy=lp.y-lastTrain.y;
var dist=Math.sqrt(dx*dx+dy*dy);
speed=dist/dt;
trainSpin += dist*0.26;
teleported=dist>Math.max(40,dt*900);
if(teleported){trainPuffs.length=0;puffEpoch++;}
}
lastTrainSpeed=speed;
if(lp) lastTrain={x:lp.x,y:lp.y};
try{ updateCargo(dt); }catch(err){}
var carPositions=(currentPose&&G&&currentPose.cars)?currentPose.cars.map(function(cs){return posePoint(cs);}):[];
var sidingPoseNow=window.__mineSidingPose;
if(sidingPoseNow&&sidingPoseNow.loco){
lp=sidingPoseNow.loco;
carPositions=sidingPoseNow.cars.map(function(c){return c?{x:c.x,y:c.y,flip:c.flip}:null;});
}
if(window.__tangemFreeze|| (play.mode==="replay"&&play.kind==="tangem")){
var keepFrozen=(play.mode==="replay"&&play.kind==="tangem");
if(!window.__tangemFreeze&&lp){
var anchors=[];
document.querySelectorAll(".site,.pipeline .station,#stVault,#stBtc,#stTangem").forEach(function(el){anchors.push(el);});
var bb=document.body.getBoundingClientRect();
var scz=bb.width>0?bb.width/Math.max(1,document.body.offsetWidth):1;
function anchorOf(p){
if(!p)return null;
var best=null,bd=Infinity,by=0;
anchors.forEach(function(el){
var q=el.getBoundingClientRect();
var isSite=el.classList.contains("site");
var ay=((isSite?q.bottom:q.top)-bb.top)/scz+(isSite?-5:9);
var ax=(q.left-bb.left)/scz;
var d=Math.abs(p.y-ay);
if(isSite&&(p.x<ax||p.x>ax+q.width/scz))d+=1000;
if(d<bd){bd=d;best=el;by=ay;}
});
return {p:{x:p.x,y:p.y,flip:p.flip},el:best,ay:by};
}
window.__tangemFreeze={loco:anchorOf(lp),cars:carPositions.map(anchorOf)};
}
if(window.__tangemFreeze){
var bb2=document.body.getBoundingClientRect();
var sc2=bb2.width>0?bb2.width/Math.max(1,document.body.offsetWidth):1;
function frozenPoint(a){
if(!a)return null;
if(!a.el)return a.p;
var q=a.el.getBoundingClientRect(),isSite=a.el.classList.contains("site");
var ay=((isSite?q.bottom:q.top)-bb2.top)/sc2+(isSite?-5:9);
return {x:a.p.x,y:a.p.y+ay-a.ay,flip:a.p.flip};
}
if(keepFrozen){
lp=frozenPoint(window.__tangemFreeze.loco);
carPositions=window.__tangemFreeze.cars.map(frozenPoint);
}else{
// Wait until the road has collapsed so the train is released on its original track.
if(layoutMode==="truckOpen"&&refineryExpand>0&&play.mode!=="replay"){
lp=frozenPoint(window.__tangemFreeze.loco);
carPositions=window.__tangemFreeze.cars.map(frozenPoint);
}else window.__tangemFreeze=null;
}
}
}
var transitPose=stepDepotTransitions(time);
var ms, designatedRig, pipelineActive, pipelineVisual, allRigTrains, sharedOwner, primaryTr, drInfo;
var previousRouteBatch=window.__mineRouteBatch;
window.__mineRouteBatch={};
try{
ms=window.__mineMultiShare;
designatedRig=0;
for(var dri=0;dri<4;dri++){if(cfg.rigs[dri]&&cfg.rigs[dri].active){designatedRig=dri;break;}}
pipelineActive=(play.mode==="replay"&&play.kind!=="share"&&play.kind!=="tangem");
if(pipelineActive&&isPipelineKind(play.kind))designatedRig=pipelineOwner();
pipelineVisual=pipelineDrawPose(simTime);
allRigTrains=[];
sharedOwner=-1;
for(var rti=0;rti<4;rti++){
var rCol=(cfg.rigs[rti]&&cfg.rigs[rti].color)||"#f2cc60";
var rLoc=trainLocations[rti]||((cfg.rigs[rti]&&cfg.rigs[rti].active)?"spur":"depot");
var tLoco=null, tCar=null, tFill=0, tGems=0, tMoving=false;
if(ms && ms.rig===rti && ms.pose){
tLoco=ms.pose.loco; tCar=ms.pose.car; tFill=ms.fill||0;
tGems=tFill>0.03?Math.max(1,Math.round(tFill*6)):0;
tMoving=(ms.type==="to-un"||ms.type==="return");
if(ms.type!=="load")sharedOwner=rti;
rLoc=ms.type==="load"?"spur":"mainline";
}else if(transitPose && transitPose.rig===rti){
tLoco=transitPose.loco; tCar=transitPose.car; tFill=0; tGems=0; tMoving=true;
sharedOwner=rti;
rLoc=transitPose.to==="spur"?"transit-to-spur":"transit-to-depot";
}else if(pipelineActive && rti===designatedRig && lp){
tLoco=pipelineVisual?pipelineVisual.loco:lp;
tCar=pipelineVisual?pipelineVisual.car:(carPositions[0]||posePoint(currentPose?(currentPose.head-spacing):null));
tFill=Math.max(svgCarFill(cars[0],0),svgCarFill(cars[rti],rti));
var gc=carGemCounts();
tGems=gc.reduce(function(a,b){return a+b;},0);
tMoving=speed>3;
sharedOwner=rti;
rLoc="mainline";
}else if(rLoc==="depot"){
var dp=rigDepotPose(rti);
if(dp){tLoco=dp.loco;tCar=dp.car;}
else{var spF=rigSpurPose(rti);if(spF){tLoco=spF.loco;tCar=spF.car;}}
}else{
var spP=rigSpurPose(rti);
if(spP){tLoco=spP.loco;tCar=spP.car;}
}
allRigTrains.push({rig:rti,color:rCol,location:rLoc,loco:tLoco,car:tCar,fill:tFill,gems:tGems,moving:tMoving});
}
oak307Couple(allRigTrains);
primaryTr=allRigTrains[sharedOwner>=0?sharedOwner:(ms?ms.rig:designatedRig)]||allRigTrains[0];
if(primaryTr&&primaryTr.loco){
lp=primaryTr.loco;
carPositions=[null,null,null,null];
carPositions[primaryTr.rig]=primaryTr.car;
}
updateDepotCount();
window.__mineRouteBatch=null;
drInfo=depotRoute();
}finally{window.__mineRouteBatch=previousRouteBatch;previousRouteBatch=null;}
window.__mineTrainScreenData={
loco:lp?{x:lp.x,y:lp.y}:null,
cars:carPositions.map(function(c){return c?{x:c.x,y:c.y}:null;}),
trains:allRigTrains.map(function(t){return {rig:t.rig,color:t.color,location:t.location,loco:t.loco?{x:+t.loco.x.toFixed(1),y:+t.loco.y.toFixed(1)}:null,car:t.car?{x:+t.car.x.toFixed(1),y:+t.car.y.toFixed(1)}:null,fill:+t.fill.toFixed(3),gems:t.gems,moving:t.moving};}),
sharedTrackOwner:sharedOwner,
depot:{rect:drInfo?drInfo.rect:null,parkedRigs:allRigTrains.filter(function(t){return t.location==="depot";}).map(function(t){return t.rig;}),parkedCount:allRigTrains.filter(function(t){return t.location==="depot";}).length},
powerModes:scenes.map(function(sc){return sc.powerState||null;}),
head:currentPose?currentPose.head:null,
carS:currentPose&&currentPose.cars?currentPose.cars.slice():[],
mode:play.mode,kind:play.kind,seg:play.segment,demo:play.demo,
refineryExpand:refineryExpand
};
puffAnchor=lp;
// OAK302: drive wheel-on-rail audio from the trains drawn in this frame.
if(typeof window.__mineRailSound==="function"){
window.__mineRailSound(typeof allRigTrains!=="undefined"?allRigTrains:null,
time,dt,lp,speed,teleported);
}
// Spawn against the locomotive actually drawn this frame (siding / frozen poses included).
if(lp&&dt>0){
if(!teleported&&speed>10&&Math.random()<0.45&&locoVisible(lp)){
var sp0=stackPoint(lp);
spawnTrainPuff(sp0.x,sp0.y,0,0,"exhaust");
}
if(!teleported&&locoVisible(lp)&&(lastTrainSpeed-speed)>28){
var sp1=stackPoint(lp);
spawnTrainPuff(sp1.x,sp1.y+14,0,0,"brake");
}
}
function vehicle(pos,kind,idx,fill,accentCol,gemOverride,isMoving){
if(!pos)return;
var moving=isMoving!==undefined?!!isMoving:(speed>3);
var jostle=moving?Math.sin(time*11+idx*1.3)*0.5:0;
var sag=kind==="car"?(fill||0)*2.4:0;
tctx.save();
tctx.translate(pos.x,pos.y+jostle);
tctx.fillStyle="rgba(0,0,0,0.36)";
tctx.beginPath();tctx.ellipse(0,6.5,10.5,2.1,0,0,Math.PI*2);tctx.fill();
var tang=tangentAngle(pos);
if(tang)tctx.rotate(tang);
tctx.scale(pos.flip?-0.58:0.58,0.58);
if(kind==="loco"){
// Night headlight beam cone
if(night){
tctx.save();
tctx.globalCompositeOperation="lighter";
var hl=safeRadial(tctx,16,-8,1,30,-8,26);
safeStop(hl,0,"rgba(255,245,190,0.45)");
safeStop(hl,1,"rgba(255,230,140,0)");
tctx.fillStyle=hl;
tctx.beginPath();tctx.moveTo(16,-11);tctx.lineTo(44,-22);tctx.lineTo(44,4);tctx.lineTo(16,-5);tctx.closePath();tctx.fill();
tctx.restore();
}
tctx.fillStyle="#22272e";
tctx.fillRect(7,-22,5,7);
tctx.fillRect(6,-23,7,2);
// Cab & shaded diesel hood
var lg=tctx.createLinearGradient(0,-17,0,4);
lg.addColorStop(0,"#ff7870");lg.addColorStop(0.55,"#d93830");lg.addColorStop(1,"#8f1c1c");
tctx.fillStyle=lg;
tctx.fillRect(-16,-17,15,19);
tctx.fillRect(-1,-13,17,15);
tctx.strokeStyle="#201313";tctx.lineWidth=1;tctx.strokeRect(-16,-17,15,19);
// Rig-color stripe along hood so each rig's train is immediately recognizable
if(accentCol){
tctx.fillStyle=accentCol;
tctx.fillRect(-1,-7,17,3.2);
}
tctx.fillStyle="#aee3f7";
tctx.fillRect(-13,-14,9,7);
tctx.fillStyle=accentCol||"#f2c14e";
tctx.fillRect(-18,-19,19,2.5);
tctx.fillRect(14,-11,3,5); // headlight lamp
tctx.fillStyle="#2b3138";
tctx.fillRect(-18,2,36,4);
tctx.beginPath();tctx.moveTo(16,2);tctx.lineTo(22,6);tctx.lineTo(16,6);tctx.closePath();tctx.fill();
drawWheel(tctx,-10,8,3.6,trainSpin);
drawWheel(tctx,0,8,3.6,trainSpin+0.5);
drawWheel(tctx,10,8,3.6,trainSpin+1.0);
// Connecting rod
tctx.strokeStyle="#e6edf3";tctx.lineWidth=1.1;
var rx=Math.cos(trainSpin)*2.1,ry=Math.sin(trainSpin)*2.1;
tctx.beginPath();tctx.moveTo(-10+rx,8+ry);tctx.lineTo(10+rx,8+ry);tctx.stroke();
} else {
// Wheels stay on rails while body sags slightly under load!
drawWheel(tctx,-9,8,3.4,trainSpin);
drawWheel(tctx,8,8,3.4,trainSpin+0.6);
tctx.translate(0,sag);
tctx.fillStyle="#1c2128";
tctx.fillRect(-15,-12,30,13);
if(fill>0.03){
var mh=4+11*fill;
tctx.fillStyle="#8a6848";
tctx.beginPath();
tctx.moveTo(-14,-11);
tctx.quadraticCurveTo(0,-11-mh,14,-11);
tctx.closePath();tctx.fill();
void mh;
}
var cg=tctx.createLinearGradient(0,-12,0,5);
cg.addColorStop(0,"#788290");cg.addColorStop(0.55,"#4a5460");cg.addColorStop(1,"#2d343d");
tctx.fillStyle=cg;
tctx.fillRect(-16,-11,32,14);
tctx.strokeStyle="#cfd8e0";tctx.lineWidth=1;tctx.strokeRect(-16,-11,32,14);
tctx.strokeStyle="#262c34";tctx.lineWidth=1;
tctx.beginPath();tctx.moveTo(-6,-11);tctx.lineTo(-6,3);tctx.moveTo(6,-11);tctx.lineTo(6,3);tctx.stroke();
if(accentCol){
tctx.fillStyle=accentCol;
tctx.fillRect(-15,-2.5,30,2.8);
}
// Gems sit in the open top, one per separate slot, drawn over the car walls.
{
var nGems=gemOverride!=null?gemOverride:(carGemCounts()[idx]||0);
drawCountPile(tctx,nGems,0,-8,36,24,4,"car","car"+idx);
}
}
tctx.restore();
}
for(var dti=0;dti<allRigTrains.length;dti++){
var dtTr=allRigTrains[dti];
if(dtTr.car)vehicle(dtTr.car,"car",dtTr.rig,dtTr.fill,dtTr.color,dtTr.gems,dtTr.moving);
if(dtTr.loco)vehicle(dtTr.loco,"loco",dtTr.rig,0,dtTr.color,0,dtTr.moving);
oak307DrawCoupler(tctx,dtTr,time);
}
var ls=window.__mineLoadState;
if(false&&ls&&ls.active&&ls.pouring){
for(var pi=0;pi<scenes.length;pi++){
var pa=ls.pouring[pi]||0;
var cp=carPositions[pi];
if(pa<=0.04||!cp)continue;
var box=scenes[pi].canvas.getBoundingClientRect();
var isRight=(pi%2)===1;
var chuteX=isRight?(box.left-body.left+1):(box.right-body.left-1);
var hopperMouthY=box.top-body.top+box.height*(DIG.ly-11)/150;
var chuteEndY=cp.y-8;
tctx.save();
tctx.strokeStyle="#cfd8e0";tctx.lineWidth=6.5;tctx.lineCap="round";
tctx.beginPath();tctx.moveTo(chuteX,hopperMouthY);tctx.lineTo(cp.x,chuteEndY);tctx.stroke();
tctx.strokeStyle="#2f3a45";tctx.lineWidth=4.2;
tctx.beginPath();tctx.moveTo(chuteX,hopperMouthY);tctx.lineTo(cp.x,chuteEndY);tctx.stroke();
for(var k=0;k<4;k++){
var q=((time*1.6+k*0.25)%1);
var gx=lerp(chuteX,cp.x,q);
var gy=lerp(hopperMouthY,chuteEndY,q);
drawGem(tctx,gx,gy,2.1,time*1.5+k,false,"chute");
}
if(Math.random()<0.35){
tctx.fillStyle="rgba(210,190,150,0.28)";
tctx.beginPath();tctx.arc(cp.x,cp.y-8,2.2,0,Math.PI*2);tctx.fill();
}
tctx.restore();
}
}
var vpNow=(window.innerWidth||0)+"x"+(window.innerHeight||0);
var playKeyNow=play.mode+":"+play.kind+":"+(play.start||0);
if(vpNow!==puffVp||playKeyNow!==window.__puffPlayKey){
trainPuffs.length=0;puffEpoch++;puffVp=vpNow;window.__puffPlayKey=playKeyNow;
}
var stackNow=lp&&locoVisible(lp)?stackPoint(lp):null;
var puffAudit=[];
for(var ti=trainPuffs.length-1;ti>=0;ti--){
var pf=trainPuffs[ti];
pf.age+=dt;
if(pf.age>=pf.life||!stackNow||pf.epoch!==puffEpoch){trainPuffs.splice(ti,1);continue;}
pf.rise+=9*dt;
var pa=tangentAngle(lp), pc=Math.cos(pa), ps=Math.sin(pa);
pf.x=stackNow.x+pf.lx*pc-pf.ly*ps;
pf.y=stackNow.y+pf.lx*ps+pf.ly*pc-pf.rise;
pf.size+=3.8*dt;
puffAudit.push({x:+pf.x.toFixed(1),y:+pf.y.toFixed(1),sx:+stackNow.x.toFixed(1),sy:+stackNow.y.toFixed(1),age:+pf.age.toFixed(2)});
var al=(1-pf.age/pf.life)*(pf.kind==="brake"?0.42:0.32);
tctx.save();
tctx.fillStyle=pf.kind==="brake"?("rgba(235,245,255,"+al+")"):("rgba(155,165,175,"+al+")");
tctx.beginPath();tctx.arc(pf.x,pf.y,pf.size,0,Math.PI*2);tctx.fill();
tctx.restore();
}
window.__minePuffAudit={puffs:puffAudit,loco:lp?{x:+lp.x.toFixed(1),y:+lp.y.toFixed(1),visible:!!stackNow}:null};
}
function relBox(id){
if(window.__mineBoxCache&&window.__mineBoxCache[id])return window.__mineBoxCache[id];
var el=document.getElementById(id);
if(!el)return null;
var b=el.getBoundingClientRect(), body=document.body.getBoundingClientRect();
var r={x:b.left-body.left,y:b.top-body.top,w:b.width,h:b.height};
if(window.__mineBoxCache)window.__mineBoxCache[id]=r;
return r;
}
function rr(ctx,x,y,w,h,r){
r=Math.min(r,w/2,h/2);
ctx.beginPath();
ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);
ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
}
function coin(ctx,x,y,r){
ctx.save();
ctx.fillStyle="#8c4e0c";ctx.beginPath();ctx.ellipse(x,y+r*0.35,r,r*0.45,0,0,Math.PI*2);ctx.fill();
var g=ctx.createLinearGradient(x-r,y-r,x+r,y+r);
g.addColorStop(0,"#fff1b8");g.addColorStop(0.45,"#f0b13a");g.addColorStop(1,"#a86510");
ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#ffe6a3";ctx.lineWidth=0.7;ctx.stroke();
ctx.fillStyle="#fff6d8";ctx.font="bold "+Math.max(6,r*1.3).toFixed(1)+"px Arial";
ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("B",x,y+0.4);
ctx.restore();
}
var refSound={};
function refAccent(key,kind){
if(refSound[key])return;
refSound[key]=1;
try{ if(typeof playSound==="function") playSound(kind); }catch(e){}
}
// ===== oak227u: persistent cargo, detailed unloading, refinery flow, armored truck, synced sounds =====
function mineSnd(kind){ try{ if(typeof window.__minePlaySound==="function") window.__minePlaySound(kind); }catch(e){} }
var cargoState={fill:[0,0,0,0],key:"",unloaded:false,unloadU:0,destSeg:"",lastFill:[0,0,0,0],snd:{}};
window.__mineCargo=cargoState;
function cargoDestSeg(kind){
if(kind==="share")return "un";
if(kind==="maturity")return "conf";
if(kind==="payout")return "vault";
if(kind==="deposit")return "vault";
if(kind==="conversion")return "btc";
return "";
}
function eventAmountPrl(){
var e=play.event||{},k=play.kind,v=null;
if(k==="payout"||k==="deposit")v=e.prl!=null?e.prl:cfg.lastPayout;
else if(k==="conversion"){
v=e.prl;
if(!(Number(v)>0) && play.demo) v=3;
}
else if(k==="maturity"||k==="share"){
// The maturity event's prl is the whole network block reward, not __FARM_P_OWNER__'s reward.
if(e.personal_prl!=null)v=e.personal_prl;
else if(k==="share"&&cfg.pps)v=cfg.confirmed;
else v=cfg.unconfirmed;
if(k==="maturity"&&!(Number(v)>0))v=cfg.confirmed;
}
v=Number(v);
return isFinite(v)&&v>0?v:0;
}
function eventCars(){
var n=play.mode==="replay"?prlGemCount(eventAmountPrl()):0;
var out=[0,0,0,0],ids=[];
for(var i=0;i<4;i++){
if(cfg.rigs[i]&&cfg.rigs[i].active)ids.push(i);
}
if(!ids.length)ids=[0];
// Keep a single payment together when it contains fewer gems than cars.
var weights=ids.map(function(i){return Math.max(0.001,Number(cfg.rigs[i]&&cfg.rigs[i].hr)||1);});
var totalW=weights.reduce(function(a,b){return a+b;},0),given=0;
var rem=ids.map(function(id,j){
var raw=n*weights[j]/totalW;
out[id]=Math.floor(raw);given+=out[id];
return {id:id,f:raw-out[id]};
});
rem.sort(function(a,b){return b.f-a.f||a.id-b.id;});
for(var q=0;q<n-given;q++)out[rem[q%rem.length].id]++;
return out;
}
function gemStart(k,total){return .10+(k/Math.max(1,total))*.46;}
function carGemCounts(){
if(window.__mineMultiShare){var _ms=window.__mineMultiShare;var _mo=[0,0,0,0];if(_ms.type!=="return"&&_ms.fill>0.03)_mo[_ms.rig]=Math.max(1,Math.round(_ms.fill*6));return _mo;}
var alloc=eventCars(),total=alloc.reduce(function(a,b){return a+b;},0);
var cg=cargoState,ls=window.__mineLoadState,k=0,out=[0,0,0,0];
if(play.mode!=="replay")return out;
for(var i=0;i<4;i++){
var a=alloc[i];
if(cg.unloadU>0){
for(var g=0;g<a;g++,k++){
if(cg.unloadU<gemStart(k,total))out[i]++;
}
}else if(ls&&ls.active){
if(a>0){
var passes=sidingSchedule().phases,visited=false,parked=false;
var completed=ls.departing;
for(var pp=0;pp<passes.length;pp++){
if(passes[pp].rig===i&&passes[pp].type==="load"){
if(ls.rig===i){
parked=ls.parkedRig===i;
visited=!parked&&ls.phaseType==="out";
}else if(ls.rig>=0){
var order=passes.filter(function(q){return q.type==="load";}).map(function(q){return q.rig;});
visited=order.indexOf(i)<order.indexOf(ls.rig);
}
break;
}
}
if(completed||visited)out[i]=a;
else if(parked){
var first=Math.ceil(a/2),second=a-first;
var cur=ls.loaderPass===1?second:first;
var before=ls.loaderPass===1?first:0;
var delivered=ls.loaderU>.80?cur:0;
out[i]=Math.min(a,before+delivered);
}else out[i]=0;
}
}else if(cg.stationMode){
out[i]=Math.max(0,Math.min(a,Math.round(a*clamp(cg.stationFill||0,0,1))));
}else{
out[i]=cg.fill[i]>0?a:0;
}
if(cg.unloaded)out[i]=0;
}
return out;
}
function loadTargetForCount(ri){
var rg=cfg.rigs&&cfg.rigs[ri];
if(!rg||!rg.active)return 0;
var totHr=0;
for(var k=0;k<4;k++){if(cfg.rigs[k]&&cfg.rigs[k].active)totHr+=Math.max(0,cfg.rigs[k].hr||0);}
var shareRatio=totHr>0?(Math.max(0,rg.hr||0)/totHr):0.5;
var evPrl=(play.event&&play.event.prl!=null)?Number(play.event.prl):null;
var amtScale=(evPrl!=null&&isFinite(evPrl)&&evPrl>0)?clamp(evPrl/Math.max(1,cfg.threshold||20),0.25,1):0.75;
return clamp(amtScale*(0.55+0.45*shareRatio),0.22,1);
}
function drawCountPile(ctx,n,cx,bottom,w,h,maxSize,container,bucket){
var lay=prlPileLayout(n,cx,bottom,w,h,maxSize);
/* OAK303_PILE_CANVAS: back (higher) gems first, each with its own size and rotation. */
var order=lay.pts.map(function(pt,i){return {pt:pt,i:i};}).sort(function(a,b){return (a.pt[1]-b.pt[1])||(a.i-b.i);});
for(var oi=0;oi<order.length;oi++){
var pt=order[oi].pt;
drawGem(ctx,pt[0],pt[1],(lay.s/1.28)*((pt[3]!=null&&isFinite(pt[3]))?pt[3]:1),pt[2]||0,false,container);
}
if(bucket)recordExact(bucket,n);
return lay;
}
function recordExact(name,n){
if(!window.__mineExactCounts)window.__mineExactCounts={};
window.__mineExactCounts[name]=n;
}
function amountLabel(v){
var n=Number(v)||0;
if(n>0&&n<.001)return n.toFixed(6)+" PRL";
return n.toFixed(3)+" PRL";
}
function updateCargo(dt){
var cg=cargoState;
var key=play.mode+":"+play.kind+":"+(play.start||0)+":"+(play.demo?1:0);
var ls=window.__mineLoadState;
if(play.mode!=="replay"){
if(cg.key!=="idle"){cg.key="idle";}
for(var z=0;z<4;z++) cg.fill[z]=0;
cg.unloadU=0; cg.unloaded=false;
return;
}
if(cg.key!==key){
cg.key=key; cg.unloadU=0; cg.unloaded=false; cg.snd={};
var carries=(play.kind==="deposit");
cg.stationMode=false; cg.stationFill=0;
var initialAlloc=eventCars();
for(var q=0;q<4;q++) cg.fill[q]=carries&&initialAlloc[q]>0?0.66:0;
}
if(ls&&ls.active&&ls.carFill){
for(var i=0;i<4;i++){
if(ls.parkedRig===i) cg.fill[i]=clamp(ls.carFill[i]||0,0,1);
}
}
var seg=play.segment||"";
var dest=cargoDestSeg(play.kind);
var ph=(typeof state!=="undefined"&&state&&state.phase)||"";
if(dest&&seg==="step"&&ph===dest){
var unloadSecs=(dest==="vault"||dest==="btc")?6.4:2.6;
cg.unloadU=clamp(cg.unloadU+(dt||0.016)/unloadSecs,0,1);
var drop=clamp((cg.unloadU-0.25)/0.6,0,1);
if(!cg.unloadBase) cg.unloadBase=cg.fill.slice();
for(var j=0;j<4;j++) cg.fill[j]=(cg.unloadBase[j]||0)*(1-drop);
if(cg.unloadU>=1){cg.unloaded=true; for(var k2=0;k2<4;k2++) cg.fill[k2]=0;}
} else if(cg.unloaded){
for(var k3=0;k3<4;k3++) cg.fill[k3]=0;
}
if(!(dest&&seg==="step"&&ph===dest)) cg.unloadBase=null;
if(play.mode==="replay"&&(play.kind==="payout"||play.kind==="conversion")&&!(cg.unloadU>0)&&!cg.unloaded){
var ff=director.forceF||0;
var loaded=0;
if(play.segment==="step"||play.segment==="return"){
if(play.kind==="payout") loaded=clamp((ff-T.pay)/Math.max(0.001,T.toVault-T.pay),0,1);
else loaded=clamp((ff-T.vault)/Math.max(0.001,T.toBtc-T.vault),0,1);
if(play.segment==="return") loaded=1;
}
cg.stationMode=true;
cg.stationFill=loaded;
var allocS=eventCars();
for(var si=0;si<4;si++) cg.fill[si]=allocS[si]>0?0.66*loaded:0;
} else {
cg.stationMode=false;
}
window.__mineCargoAudit={fill:cg.fill.slice(),seg:seg,ph:ph,kind:play.kind,unloadU:cg.unloadU,stationFill:cg.stationFill||0,forceF:director.forceF||0};
}
function drawUnloadDetail(time){
var cg=cargoState;
if(play.mode!=="replay"){window.__mineUnloadAudit=null;return;}
if(play.kind==="share"||play.kind==="maturity"){window.__mineUnloadAudit=null;return;}
var seg=play.segment||"";
var dest=cargoDestSeg(play.kind);
var ph=(typeof state!=="undefined"&&state&&state.phase)||"";
if(!dest||seg!=="step"||ph!==dest||cg.unloadU<=0){window.__mineUnloadAudit=null;return;}
var td=window.__mineTrainScreenData;
if(!td||!td.cars)return;
var u=cg.unloadU;
if(!cg.snd.gate&&u>0.05){cg.snd.gate=1;mineSnd("gateHydraulic");}
if(!cg.snd.pour&&u>0.25){cg.snd.pour=1;mineSnd("hopperPour");}
if(dest==="vault"){
drawConveyorUnload(dest,u,td,time);
if(window.__mineRecordHandoff && window.__mineUnloadAudit){
var ua=window.__mineUnloadAudit;
window.__mineRecordHandoff("train->vault","bottom-gate+conveyor",ua.total,Math.max(0,ua.total-ua.landed),0,ua.landed,true,0);
}
} else if(dest==="btc"){
var stB=relBox("stBtc");
if(!stB || stB.h<=120) drawConveyorUnload(dest,u,td,time);
}
}
// Every gem is tracked individually and stays visible from the car until it lands.
var unloadMem={key:"",pile:0,delivered:0};
function chestPoint(vx,vy){
var svg=document.getElementById("vaultSvg");
if(!svg)return null;
var m=svg.getScreenCTM(), b=document.body.getBoundingClientRect();
var sc=b.width>0?b.width/Math.max(1,document.body.offsetWidth):1;
var pt=svg.createSVGPoint();pt.x=vx;pt.y=vy;
var q=pt.matrixTransform(m);
return {x:(q.x-b.left)/sc,y:(q.y-b.top)/sc};
}
function drawConveyorUnload(dest,u,td,time){
var cg=cargoState;
var key=String(play.start)+":"+play.kind;
if(unloadMem.key!==key){unloadMem={key:key,pile:0,delivered:0,base:null};}
var cars=(td.cars||[]).filter(function(c){return !!c;});
if(!cars.length)return;
var audit=[];
tctx.save();
// Which cars carry gems for this unload.
var loaded=[];
cars.forEach(function(c,i){
var base=(cg.unloadBase&&cg.unloadBase[i]);
if(base==null)base=cg.fill[i];
var allocN=eventCars()[i]||0;
if(allocN>0)loaded.push({c:c,i:i,base:base,n:allocN});
});
if(!loaded.length){tctx.restore();return;}
var gateOpen=clamp(u/0.08,0,1)*(u>0.94?clamp((1-u)/0.06,0,1):1);
loaded.forEach(function(L){
var c=L.c;
tctx.save();
tctx.translate(c.x,c.y+4);
tctx.strokeStyle="#d0d7de";tctx.lineWidth=1.2;
tctx.fillStyle="#6e7884";
tctx.save();tctx.rotate(gateOpen*1.1);tctx.fillRect(-10,0,10,2.4);tctx.strokeRect(-10,0,10,2.4);tctx.restore();
tctx.save();tctx.rotate(-gateOpen*1.1);tctx.fillRect(0,0,10,2.4);tctx.strokeRect(0,0,10,2.4);tctx.restore();
tctx.restore();
});
var path=null;
if(dest==="vault")path=vaultConveyorPath(loaded);
else path=refineryConveyorPath(loaded);
if(!path){tctx.restore();return;}
drawConveyorMachine(path,u,time,dest);
// Gem schedule: each loaded car releases its gems one by one.
var gems=[];
loaded.forEach(function(L,li){
var n=L.n;
for(var g=0;g<n;g++)gems.push({car:L.c,idx:li,g:g,n:n});
});
var total=gems.length;
var landed=0;
gems.forEach(function(gm,k){
var start=0.10+ (k/Math.max(1,total))*0.46;
var span=0.40;
var t=(u-start)/span;
if(t<0){
// still in the car, visible in the car slots
return;
}
var pos=gemAlongPath(path,gm.car,clamp(t,0,1));
if(t>=1){landed++;return;}
drawGem(tctx,pos.x,pos.y,(total>12?1.35:2.0),0.4*k,total<=12,pos.container);
audit.push({k:k,x:+pos.x.toFixed(1),y:+pos.y.toFixed(1),stage:pos.stage,t:+t.toFixed(3)});
});
// Pile grows by exactly the gems that have landed.
if(dest==="vault")drawVaultPile(path,landed,total);
else {
drawCountPile(tctx,landed,path.hopCx,path.hopTop+29,Math.max(30,Math.min(52,Math.ceil(Math.sqrt(landed))*5.2)),24,2.56,"crusher","crusher");
}
window.__mineUnloadAudit={dest:dest,u:+u.toFixed(3),gems:audit,landed:landed,total:total,path:path.audit};
if(dest==="vault"&&!probing&&play.mode==="replay"&&play.segment==="step"&&u<1){
if(!cg.snd.pearlVaultConveyor&&u>0.25){cg.snd.pearlVaultConveyor=1;mineSnd("vaultConveyor");}
var pearlPreviousVault=cg.snd.pearlVaultLanded||0;
if(landed>pearlPreviousVault){
cg.snd.pearlVaultLanded=landed;
if(!cg.snd.pearlVaultFirst){cg.snd.pearlVaultFirst=1;mineSnd("vault");}
else mineSnd("gem");
}
}
tctx.restore();
}
function vaultConveyorPath(loaded){
var vb=relBox("stVault");
var chest=relBox("mineChest");
if(!vb||!chest)return null;
var floor=chestPoint(187,143);
var right=chestPoint(258,140);
if(!floor||!right)return null;
var carY=loaded[0].c.y;
var xs=loaded.map(function(L){return L.c.x;});
var carMin=Math.min.apply(null,xs), carMax=Math.max.apply(null,xs);
// clear of the vault door, onto a conveyor that runs back left into the vault.
var hopperY=carY+15;
var chuteX=Math.max(carMax+34, right.x+10);
var beltY=floor.y-7;
return {
kind:"vault",carMin:carMin,carMax:carMax,hopperY:hopperY,chuteX:chuteX,
beltY:beltY,entryX:right.x,pileX:floor.x,pileY:floor.y-2,chest:chest,floor:floor,
cars:loaded.map(function(L){return L.c.x;}),
audit:{hopperY:+hopperY.toFixed(1),chuteX:+chuteX.toFixed(1),beltY:+beltY.toFixed(1),entryX:+right.x.toFixed(1),pileX:+floor.x.toFixed(1)}
};
}
function refineryConveyorPath(loaded){
var st=relBox("stBtc");
if(!st)return null;
var carY=loaded[0].c.y;
var xs=loaded.map(function(L){return L.c.x;});
var big=st.h>120;
var x=st.x+3, y=st.y+(big?26:22), w=st.w-6;
// Same header offset as the refinery drawing (expanded header sits below the unload belt).
var topY=y+(big?46:7)+14;
var elevX=x+w*0.065;
var hopCx=x+w*0.185;
var hopperY=carY+19;
var beltY=carY+28;
var hopTop=topY+6;
return {
kind:"btc",carMin:Math.min.apply(null,xs),carMax:Math.max.apply(null,xs),
hopperY:hopperY,beltY:beltY,elevX:elevX,hopCx:hopCx,hopTop:hopTop,big:big,
cars:loaded.map(function(L){return L.c.x;}),
audit:{hopperY:+hopperY.toFixed(1),beltY:+beltY.toFixed(1),elevX:+elevX.toFixed(1),hopCx:+hopCx.toFixed(1),hopTop:+hopTop.toFixed(1)}
};
}
function gemAlongPath(path,car,t){
if(path.kind==="vault"){
if(t<0.28){
var a=easeIO(t/0.28);
return {x:car.x,y:lerp(car.y+6,path.beltY-5,a),stage:"drop",container:"hopper"};
}
if(t<0.86){
var c=easeIO((t-0.28)/0.58);
return {x:lerp(car.x,path.pileX,c),y:path.beltY-5,stage:c>0.55?"inside":"belt",container:"belt"};
}
var d=easeIO((t-0.86)/0.14);
return {x:path.pileX,y:lerp(path.beltY-5,path.pileY-8,d),stage:"pile",container:"vault"};
}
var hx=car.x;
if(t<0.16){
var a2=easeIO(t/0.16);
return {x:hx,y:lerp(car.y+6,path.hopperY,a2),stage:"drop",container:"hopper"};
}
if(t<0.34){
var b2=easeIO((t-0.16)/0.18);
return {x:hx,y:lerp(path.hopperY,path.beltY-5,b2),stage:"chute",container:"chute"};
}
if(t<0.66){
var c2=easeIO((t-0.34)/0.32);
return {x:lerp(hx,path.elevX,c2),y:path.beltY-5,stage:"belt",container:"belt"};
}
if(t<0.84){
var d2=easeIO((t-0.66)/0.18);
return {x:path.elevX,y:lerp(path.beltY-5,path.hopTop-9,d2),stage:"elevator",container:"elevator"};
}
if(t<0.93){
var e2=easeIO((t-0.84)/0.09);
return {x:lerp(path.elevX,path.hopCx,e2),y:path.hopTop-9,stage:"discharge",container:"chute"};
}
var f2=easeIO((t-0.93)/0.07);
return {x:path.hopCx,y:lerp(path.hopTop-9,path.hopTop+22,f2*f2),stage:"hopper",container:"hopper"};
}
function beltRollers(x0,x1,y,moving,time,dir){
var L=Math.abs(x1-x0);
var n=Math.max(2,Math.floor(L/13));
var shift=moving?((time*22)%13):0;
for(var i=0;i<=n;i++){
var rx=Math.min(x0,x1)+i*13+(dir<0?-shift:shift);
if(rx<Math.min(x0,x1)-1||rx>Math.max(x0,x1)+1)continue;
tctx.fillStyle="#1a1f25";
tctx.beginPath();tctx.arc(rx,y,3.1,0,Math.PI*2);tctx.fill();
tctx.fillStyle="#c5ced6";
tctx.beginPath();tctx.arc(rx,y,1.7,0,Math.PI*2);tctx.fill();
if(moving){
var ang=time*8*dir;
tctx.strokeStyle="#6d7884";tctx.lineWidth=0.7;
tctx.beginPath();tctx.moveTo(rx-Math.cos(ang)*1.6,y-Math.sin(ang)*1.6);tctx.lineTo(rx+Math.cos(ang)*1.6,y+Math.sin(ang)*1.6);tctx.stroke();
}
}
}
function hopperShape(cx,top,bot,halfTop,halfBot){
var g=tctx.createLinearGradient(cx-halfTop,top,cx+halfTop,bot);
g.addColorStop(0,"#9aa7b4");g.addColorStop(0.5,"#5d6a77");g.addColorStop(1,"#2e3740");
tctx.fillStyle=g;
tctx.beginPath();
tctx.moveTo(cx-halfTop,top);tctx.lineTo(cx+halfTop,top);tctx.lineTo(cx+halfBot,bot);tctx.lineTo(cx-halfBot,bot);
tctx.closePath();tctx.fill();
tctx.strokeStyle="#d5dde4";tctx.lineWidth=1;tctx.stroke();
}
function drawConveyorMachine(path,u,time,dest){
tctx.save();
var carrying=u>0.14&&u<0.94;
if(path.kind==="vault"){
tctx.fillStyle="rgba(0,0,0,0.35)";
tctx.fillRect(path.pileX-8,path.beltY+8,path.chuteX-path.pileX+22,4);
path.cars.forEach(function(cx){
hopperShape(cx,path.hopperY-9,path.hopperY+2,13,5);
});
tctx.strokeStyle="#7d8b99";tctx.lineWidth=4;
path.cars.forEach(function(cx){
tctx.beginPath();tctx.moveTo(cx,path.hopperY+2);tctx.lineTo(cx,path.beltY-3);tctx.stroke();
});
var bx0=path.pileX-10, bx1=Math.max(path.carMax+16, path.pileX+20);
var bg=tctx.createLinearGradient(0,path.beltY-3,0,path.beltY+4);
bg.addColorStop(0,"#596674");bg.addColorStop(1,"#232a31");
tctx.fillStyle=bg;
tctx.fillRect(bx0,path.beltY-3,bx1-bx0,7);
tctx.strokeStyle="#c3ccd5";tctx.lineWidth=1;
tctx.strokeRect(bx0,path.beltY-3,bx1-bx0,7);
beltRollers(bx0+4,bx1-4,path.beltY+7,carrying,time,-1);
tctx.strokeStyle="#6b7682";tctx.lineWidth=1.5;
for(var lx=bx0+12;lx<bx1-6;lx+=28){
tctx.beginPath();tctx.moveTo(lx,path.beltY+10);tctx.lineTo(lx,path.beltY+16);tctx.stroke();
}
// vault side opening where the belt enters
tctx.fillStyle="#07090c";
tctx.fillRect(path.entryX-5,path.beltY-14,10,18);
tctx.strokeStyle="#e6d3a6";tctx.lineWidth=1.2;
tctx.strokeRect(path.entryX-5,path.beltY-14,10,18);
} else {
path.cars.forEach(function(cx){
hopperShape(cx,path.hopperY-9,path.hopperY+2,13,5);
});
tctx.strokeStyle="#7d8b99";tctx.lineWidth=4;
path.cars.forEach(function(cx){
tctx.beginPath();tctx.moveTo(cx,path.hopperY+2);tctx.lineTo(cx,path.beltY-3);tctx.stroke();
});
var rx0=path.elevX-10, rx1=path.carMax+16;
tctx.fillStyle="rgba(0,0,0,0.35)";
tctx.fillRect(rx0,path.beltY+8,rx1-rx0,4);
var bg2=tctx.createLinearGradient(0,path.beltY-3,0,path.beltY+4);
bg2.addColorStop(0,"#596674");bg2.addColorStop(1,"#232a31");
tctx.fillStyle=bg2;
tctx.fillRect(rx0,path.beltY-3,rx1-rx0,7);
tctx.strokeStyle="#c3ccd5";tctx.lineWidth=1;
tctx.strokeRect(rx0,path.beltY-3,rx1-rx0,7);
beltRollers(rx0+4,rx1-4,path.beltY+7,carrying,time,-1);
var ey0=path.hopTop-13, ey1=path.beltY+4;
tctx.fillStyle="#242b33";
tctx.fillRect(path.elevX-8,ey0,16,ey1-ey0);
tctx.strokeStyle="#c3ccd5";tctx.lineWidth=1;
tctx.strokeRect(path.elevX-8,ey0,16,ey1-ey0);
var span=Math.max(12,ey1-ey0-6);
for(var bk=0;bk<4;bk++){
var by=ey0+3+(((carrying?time*18:0)+bk*(span/4))%span);
tctx.fillStyle="#d2a24a";tctx.fillRect(path.elevX-5,by,10,4);
tctx.strokeStyle="#f0d59a";tctx.strokeRect(path.elevX-5,by,10,4);
}
tctx.strokeStyle="#9aa6b2";tctx.lineWidth=4;
tctx.strokeStyle="#2b333c";tctx.lineWidth=7;
tctx.beginPath();tctx.moveTo(path.elevX+6,path.hopTop-12);tctx.lineTo(path.hopCx+4,path.hopTop-12);tctx.lineTo(path.hopCx+4,path.hopTop-3);tctx.stroke();
tctx.strokeStyle="#aab5c0";tctx.lineWidth=4;
tctx.beginPath();tctx.moveTo(path.elevX+6,path.hopTop-12);tctx.lineTo(path.hopCx,path.hopTop-12);tctx.lineTo(path.hopCx,path.hopTop-3);tctx.stroke();
}
tctx.restore();
}
function drawVaultPile(path,landed,total){
// The persistent SVG vault pile itself receives each landed gem.
window.__mineVaultLanded={key:String(play.start)+":"+play.kind,landed:landed,total:total};
}
// Persistent inventory: idle stations never animate and always show recorded balances.
var inventoryVault=Array.prototype.slice.call(document.querySelectorAll("#vaultSvg .vaultbase"));
var inventoryConf=Array.prototype.slice.call(document.querySelectorAll("#binConf .exactGem"));
var inventoryUn=Array.prototype.slice.call(document.querySelectorAll("#binUn .exactGem"));
function setGemVisibility(list,n){
n=Math.max(0,Math.min(list.length,n));
for(var i=0;i<list.length;i++){
var v=i<n?"":"none";
if(list[i].style.display!==v)list[i].style.display=v;
}
return n;
}
function confirmedTransfer(time){
var running=play.mode==="replay"&&(play.kind==="maturity"||play.kind==="share");
var confN=inventoryConf.length, unN=inventoryUn.length;
var landed=0,released=0,total=0;
window.__mineConfirmed= {running:false,chest:confN};
if(!running){
setGemVisibility(inventoryConf,confN);
setGemVisibility(inventoryUn,unN);
return;
}
var un=relBox("binUn"),conf=relBox("binConf"),st=relBox("stConfirmed"),us=relBox("stUnconfirmed");
var art=document.querySelector("#stConfirmed .artbox .stationArt");
if(!un||!conf||!st||!us||!art)return;
var ab=art.getBoundingClientRect(),bb=document.body.getBoundingClientRect();
var scale=bb.width>0?bb.width/Math.max(1,document.body.offsetWidth):1;
var blue={x:(ab.left-bb.left)/scale+ab.width/scale*.39,y:(ab.top-bb.top)/scale+ab.height/scale*.43};
total=prlGemCount(eventAmountPrl());
var elapsed=Math.max(0,clockNow-play.start-(play.outDur||0));
var prelude=play.prelude||0;
var begin=play.kind==="share"?prelude:0;
var u=play.segment==="step"?clamp((elapsed-begin)/Math.max(.1,play.duration-begin),0,1):0;
if(play.segment==="return")u=1;
// from the dig site; maturity takes gems out of the Unconfirmed bin.
var source={x:un.x+un.w*.5,y:un.y+un.h*.4};
var td=window.__mineTrainScreenData;
if(play.kind==="share"&&td&&td.cars){
var alloc=eventCars();
for(var ci=0;ci<td.cars.length;ci++)if(td.cars[ci]&&alloc[ci]>0){
source={x:td.cars[ci].x,y:td.cars[ci].y-7};break;
}
}
var active=u>0&&u<1&&total>0;
var tctx2=tctx;
// A fixed transfer channel runs along the narrow track band above the labels.
var channelY=st.y+5;
var armX=blue.x+35;
var beltY=st.y+st.h-4;
var chestX=conf.x+conf.w*.5;
var chestTop=conf.y+3;
var gemSize=total>12?1.0:1.65;
// Route below the station labels for the conveyor: use the upper track band instead,
// then bring each gem down into the open top of the golden chest.
var upper=st.y+4;
var armBase={x:blue.x+17,y:conf.y+conf.h-3};
var moving=[];
for(var k=0;k<total;k++){
var start=.03+(k/Math.max(1,total))*.30;
var q=(u-start)/.66;
if(q>=1){landed++;released++;continue;}
if(q<0)continue;
released++;
var x,y,stage;
if(q<.12){
var a=easeIO(q/.12);
x=source.x;y=lerp(source.y,channelY,a);stage="source";
}else if(q<.36){
var b=easeIO((q-.12)/.24);
x=lerp(source.x,blue.x,b);y=channelY;stage="incoming";
}else if(q<.43){
var c=(q-.36)/.07;
x=blue.x;y=lerp(channelY,blue.y,c*c);stage="blue bin";
}else if(q<.60){
var d=easeIO((q-.43)/.17);
x=lerp(blue.x,blue.x+39,d);
y=lerp(blue.y,upper+3,d)-Math.sin(d*Math.PI)*3;stage="arm";
}else if(q<.88){
var e=easeIO((q-.60)/.28);
x=lerp(blue.x+39,chestX,e);y=upper+3;stage="conveyor";
}else{
var f=(q-.88)/.12;
x=chestX;y=lerp(upper+3,conf.y+conf.h*.65,f*f);stage="chest drop";
}
moving.push({x:x,y:y,stage:stage,k:k});
}
var incoming=Math.min(confN,total);
var shown=confN-incoming+Math.min(incoming,landed);
setGemVisibility(inventoryConf,shown);
// The previous-stage bin releases its own gems as the transfer takes them.
if(play.kind==="maturity"){
var unLeft=Math.max(0, unN-released);
setGemVisibility(inventoryUn,unLeft);
if(released>0 && window.__mineRecordHandoff){
window.__mineRecordHandoff("unconfirmed->confirmed","transfer-conveyor",unN,unLeft,Math.max(0,confN-incoming),shown,true,0);
}
}else{
setGemVisibility(inventoryUn,unN);
if(released>0 && window.__mineRecordHandoff){
window.__mineRecordHandoff("train->unconfirmed","rail-chute+conveyor",total,Math.max(0,total-released),Math.max(0,confN-incoming),shown,true,0);
}
}
if(active){
tctx2.save();
tctx2.lineCap="round";tctx2.lineJoin="round";
function channel(points){
[[5,"#1d232b"],[3.2,"#9ca8b5"],[1.6,"#596473"]].forEach(function(styl){
tctx2.strokeStyle=styl[1];tctx2.lineWidth=styl[0];
tctx2.beginPath();
points.forEach(function(pt,i){if(i)tctx2.lineTo(pt[0],pt[1]);else tctx2.moveTo(pt[0],pt[1]);});
tctx2.stroke();
});
}
// Incoming machine: previous stage -> blue bin. Keep it above the station text.
channel([[source.x,source.y],[source.x,channelY],[blue.x,channelY],[blue.x,blue.y]]);
var carrying=moving.filter(function(m){return m.stage==="conveyor"||m.stage==="chest drop";}).length>0;
tctx2.fillStyle="#303943";tctx2.strokeStyle="#b5c0cc";tctx2.lineWidth=.7;
tctx2.fillRect(blue.x+35,upper+5,chestX-(blue.x+35),3);
tctx2.strokeRect(blue.x+35,upper+5,chestX-(blue.x+35),3);
for(var rx=blue.x+37;rx<chestX;rx+=12){
tctx2.fillStyle=carrying?"#e5d5a5":"#9aa5b1";
tctx2.beginPath();tctx2.arc(rx,upper+6.5,1,0,Math.PI*2);tctx2.fill();
}
var armGem=moving.filter(function(m){return m.stage==="arm";})[0];
var tip=armGem?{x:armGem.x,y:armGem.y+2}:{x:blue.x+5,y:upper+4};
tctx2.strokeStyle="#17191d";tctx2.lineWidth=3.8;
tctx2.beginPath();tctx2.moveTo(armBase.x,armBase.y);tctx2.lineTo((armBase.x+tip.x)/2,Math.min(armBase.y,tip.y)-4);tctx2.lineTo(tip.x,tip.y);tctx2.stroke();
tctx2.strokeStyle="#ffc928";tctx2.lineWidth=2.2;tctx2.stroke();
tctx2.fillStyle="#ffd45c";tctx2.beginPath();tctx2.arc(armBase.x,armBase.y,2.3,0,Math.PI*2);tctx2.fill();
moving.forEach(function(m){
tctx2.save();
drawGreenGem(tctx2,m.x,m.y,gemSize);
tctx2.restore();
});
tctx2.restore();
}
window.__mineConfirmed={running:active,u:u,total:total,landed:landed,released:released,chest:shown,moving:moving};
if(running&&!probing&&play.segment==="step"){
var pearlPreviousConf=cargoState.snd.pearlConfirmed||0;
if(landed>pearlPreviousConf){cargoState.snd.pearlConfirmed=landed;mineSnd("confirmedGem");}
}
}
function drawGreenGem(ctx,x,y,s){
recordGemContainer("chute");
ctx.save();ctx.translate(x,y);
ctx.fillStyle="#45e58a";ctx.strokeStyle="#d2ffe2";ctx.lineWidth=.5;
ctx.beginPath();ctx.moveTo(-s*1.3,-s*.3);ctx.lineTo(-s*.7,-s*1.15);ctx.lineTo(s*.7,-s*1.15);ctx.lineTo(s*1.3,-s*.3);ctx.lineTo(0,s*1.3);ctx.closePath();ctx.fill();ctx.stroke();
ctx.restore();
}
var conversionVaultGems=null,conversionVaultKey="";
function updatePersistentInventory(){
var n=inventoryVault.length;
var replay=play.mode==="replay";
var cg=cargoState;
if(replay&&(play.kind==="payout"||play.kind==="deposit")){
var ev=prlGemCount(eventAmountPrl());
var inc=Math.min(n,ev);
var landed=0;
var key=String(play.start)+":"+play.kind;
if(cg.unloaded||cg.unloadU>=1)landed=inc;
else if(cg.unloadU>0){
for(var k=0;k<ev;k++){
if((cg.unloadU-gemStart(k,ev))/.40>=1)landed++;
}
}else if(play.segment==="return")landed=inc;
n=n-inc+Math.min(inc,landed);
}
setGemVisibility(inventoryVault,n);
// During a conversion, an active unloading machine removes gems through the existing flow.
window.__mineVaultVisible=n;
recordExact("vault",n);
}
function drawMiniLoader(x,y,dir,carrying,scale){
var sc=scale||1;
tctx.save();
tctx.translate(x,y);
tctx.scale((dir<0?-1:1)*sc,sc);
tctx.fillStyle="#1b6f86";
tctx.fillRect(-9,-8,16,7);
tctx.fillStyle="#27b7d4";
tctx.fillRect(-6,-14,8,6);
tctx.fillStyle="#b7e7f2";
tctx.fillRect(-4.5,-12.5,5,3.5);
tctx.strokeStyle="#d5dee6";tctx.lineWidth=1.6;
tctx.beginPath();tctx.moveTo(5,-6);tctx.lineTo(12,-12);tctx.stroke();
tctx.fillStyle="#9aa6b2";
tctx.fillRect(10,-15,6,4);
tctx.fillStyle="#111";
tctx.beginPath();tctx.arc(-5,-1,2.2,0,Math.PI*2);tctx.arc(4,-1,2.2,0,Math.PI*2);tctx.fill();
if(carrying) drawGem(tctx,13,-16,2.2,0,true,"loader");
tctx.restore();
}
function hideGems(list, keep){
if(!list)return;
keep=Math.max(0,Math.min(list.length,keep));
for(var i=0;i<list.length;i++){
var v=i<keep?"":"none";
if(list[i].style.display!==v)list[i].style.display=v;
}
}
var oak301bParkCache={key:"",pay:null,vault:null};
var oak301bMiniState={pay:null,vault:null};
window.__mineStationMiniState=oak301bMiniState;
function oak301bStationPark(which){
var key=window.innerWidth+"x"+window.innerHeight;
if(oak301bParkCache.key!==key){
oak301bParkCache={key:key,pay:null,vault:null};
var bodyR=document.body.getBoundingClientRect();
var scB=bodyR.width>0?bodyR.width/Math.max(1,document.body.offsetWidth):1;
function textGapIn(sel, splitRatio){
var root=document.querySelector(sel);
if(!root)return null;
var rr=root.getBoundingClientRect();
var rx=(rr.left-bodyR.left)/scB, rw=rr.width/scB, rb=(rr.bottom-bodyR.top)/scB;
var splitX=rx+rw*splitRatio;
var leftR=rx+40, rightX=rx+rw-10;
var tw=(window.__mineTW||(window.__mineTW=function(root){try{if(typeof document.createTreeWalker==="function"&&typeof NodeFilter!=="undefined")return document.createTreeWalker(root,NodeFilter.SHOW_TEXT);}catch(e){}var L=[];(function w(n){if(!n)return;if(n.nodeType===3)L.push(n);var c=n.childNodes||[];for(var i=0;i<c.length;i++)w(c[i]);})(root);var k=0;return {nextNode:function(){return k<L.length?L[k++]:null;}};}))(root);
var tn;
while((tn=tw.nextNode())){
if(!tn.textContent||!tn.textContent.trim())continue;
var rng=(window.__mineRG||(window.__mineRG=function(tn){try{if(typeof document.createRange==="function"){var r=document.createRange();r.selectNodeContents(tn);return r;}}catch(e){}return tn.parentNode||tn;}))(tn);
var tr=rng.getBoundingClientRect();
if(tr.width<=0||tr.height<=0)continue;
var tx=(tr.left-bodyR.left)/scB, tR=(tr.right-bodyR.left)/scB;
if((tx+tR)*0.5<splitX){if(tR>leftR)leftR=tR;}
else {if(tx<rightX)rightX=tx;}
}
return {rx:rx,rw:rw,rb:rb,leftR:leftR,rightX:rightX,gap:rightX-leftR};
}
var pg=textGapIn("#stPayout",0.52);
if(pg&&pg.gap>=24){
var px=pg.gap>90?(pg.rightX-34):((pg.leftR+pg.rightX)*0.5-3);
oak301bParkCache.pay={x:px,y:pg.rb-4,dir:1,scale:pg.gap<42?0.85:1};
}else{
var payB=relBox("payoutPile");
if(payB)oak301bParkCache.pay={x:payB.x-105,y:payB.y+payB.h*0.75,dir:1,scale:0.9};
}
var vg=textGapIn("#stVault",0.72);
var vgEl=document.querySelector("#stVault .vgauge");
var vgTop=vgEl?((vgEl.getBoundingClientRect().top-bodyR.top)/scB):(vg?vg.rb-8:0);
if(vg&&vg.gap>=22){
var vx=vg.gap>120?(vg.rightX-36):((vg.leftR+vg.rightX)*0.5-3);
oak301bParkCache.vault={x:vx,y:vgTop-1,dir:vg.gap>120?-1:1,scale:vg.gap<42?0.85:1};
}else{
var chB=relBox("mineChest");
if(chB)oak301bParkCache.vault={x:chB.x+chB.w+120,y:chB.y+chB.h-4,dir:-1,scale:0.85};
}
}
return oak301bParkCache[which];
}
function oak301bStepMini(id,tx,ty,dir,carrying,scale){
var now=(typeof performance!=="undefined"?performance.now():Date.now())/1000;
var st=oak301bMiniState[id];
if(!st){st=oak301bMiniState[id]={x:tx,y:ty,dir:dir,t:now,scale:scale||1};}
var dt=Math.max(0,Math.min(0.25,now-st.t));st.t=now;
var dx=tx-st.x, dy=ty-st.y, dist=Math.hypot(dx,dy);
var maxStep=Math.max(2.5,260*dt);
if(dist<=maxStep){st.x=tx;st.y=ty;st.dir=dir;}
else{st.x+=(dx/dist)*maxStep;st.y+=(dy/dist)*maxStep;if(Math.abs(dx)>0.5)st.dir=dx>=0?1:-1;}
st.scale=scale||1;
drawMiniLoader(st.x,st.y,st.dir,carrying,st.scale);
return st;
}
function drawParkedStationLoaders(skipPayout,skipVault){
/* OAK301B_STATION_PARK: park clear of all text and drive back smoothly. */
if(!skipPayout){
var pP=oak301bStationPark("pay");
if(pP)oak301bStepMini("pay",pP.x,pP.y,pP.dir,false,pP.scale);
}
if(!skipVault){
var pV=oak301bStationPark("vault");
if(pV)oak301bStepMini("vault",pV.x,pV.y,pV.dir,false,pV.scale);
}
}
function drawReverseTransfers(time){
window.__mineReverseAudit=null;
if(play.mode!=="replay"||(play.segment!=="step"&&play.segment!=="return")){
drawParkedStationLoaders(false,false);
return;
}
var kind=play.kind;
if(kind!=="payout"&&kind!=="conversion"){
drawParkedStationLoaders(false,false);
return;
}
var ff=director.forceF||0;
var td=window.__mineTrainScreenData;
var cars=(td&&td.cars)?td.cars.filter(function(c){return !!c;}):[];
var total=prlGemCount(eventAmountPrl());
if(total<=0)total=kind==="conversion"&&play.demo?3:0;
if(total<=0)return;
function carTarget(){
if(!cars.length)return null;
var alloc=eventCars(), best=null;
for(var i=0;i<cars.length;i++) if(alloc[i]>0){best=cars[i];break;}
return best||cars[0];
}
function carry(src,dst,u,label){
var miniId=(label&&label.indexOf("vault")===0)?"vault":"pay";
var pk=oak301bStationPark(miniId)||{x:src.x+24,y:src.y,dir:1,scale:1};
var x,y,dir=dst.x>=src.x?1:-1,carrying=false,picked=0,dropped=0;
if(u<0.20){
var a=easeIO(u/0.20);
x=lerp(pk.x,src.x,a); y=lerp(pk.y,src.y,a);
dir=src.x>=pk.x?1:-1;
}else if(u<0.34){
x=src.x; y=src.y; picked=easeIO((u-0.20)/0.14); carrying=picked>0.45;
}else if(u<0.68){
var b=easeIO((u-0.34)/0.34);
x=lerp(src.x,dst.x,b); y=lerp(src.y,dst.y,b); carrying=true; picked=1;
}else if(u<0.84){
x=dst.x; y=dst.y; carrying=u<0.76; picked=1; dropped=easeIO((u-0.68)/0.16);
}else{
var c=easeIO((u-0.84)/0.16);
x=lerp(dst.x,pk.x,c); y=lerp(dst.y,pk.y,c);
dir=pk.x>=dst.x?1:-1; picked=1; dropped=1;
}
var stM=oak301bStepMini(miniId,x,y,dir,carrying,pk.scale||1);
if(u>=0.68&&u<0.86){
var d=clamp((u-0.68)/0.16,0,1);
drawGem(tctx,dst.x,lerp(stM.y-14,dst.y,d),2.3,0,true,"drop");
}
return {picked:picked,dropped:dropped,x:stM.x,y:stM.y};
}
if(kind==="payout"){
var conf=relBox("binConf"), pay=relBox("payoutPile");
if(!conf||!pay)return;
var confSrc={x:conf.x+conf.w*0.5,y:conf.y+conf.h*0.55};
var payDst={x:pay.x+pay.w*0.5,y:pay.y+pay.h*0.45};
var confList=inventoryConf;
var payList=Array.prototype.slice.call(document.querySelectorAll("#payoutPile .exactGem"));
var toPay=clamp((ff-0.455)/(0.495-0.455),0,1);
var toTrain=clamp((ff-T.pay)/Math.max(0.001,T.toVault-T.pay),0,1);
if(play.segment==="return"){toPay=1;toTrain=1;}
var moved=0, loaded=0;
if(ff<T.pay && play.segment==="step"){
var m=carry(confSrc,payDst,toPay,"confirmed->payout");
moved=m.dropped>=0.98?total:Math.floor(total*m.picked*0.5);
if(m.dropped>0)moved=Math.max(moved,Math.round(total*m.dropped));
hideGems(confList, Math.max(0, confList.length-moved));
hideGems(payList, Math.max(payList.length, moved?moved:payList.length));
if(moved>0 && payList.length===0) drawGem(tctx,payDst.x,payDst.y,2.4,0,true,"payout");
}else{
moved=total;
hideGems(confList, Math.max(0, confList.length-total));
}
if(ff>=T.pay || play.segment==="return"){
var car=carTarget();
if(car && play.segment==="step" && ff<T.toVault){
var m2=carry(payDst,{x:car.x,y:car.y-8},toTrain,"payout->train");
loaded=m2.dropped>0?Math.round(total*m2.dropped):0;
hideGems(payList, Math.max(0, total-loaded));
}else{
loaded=total;
if(ff<T.vault) hideGems(payList,0);
}
}
window.__mineReverseAudit={kind:kind,f:+ff.toFixed(3),total:total,confirmedMoved:moved,loadedToTrain:loaded,segment:play.segment};
drawParkedStationLoaders(play.segment==="step"&&ff<T.toVault,false);
if(window.__mineRecordHandoff){
if(moved>0) window.__mineRecordHandoff("confirmed->payout","station-loader",total,Math.max(0,total-moved),0,moved,true,0);
if(loaded>0) window.__mineRecordHandoff("payout->train","station-loader",total,Math.max(0,total-loaded),0,loaded,true,0);
}
return;
}
var chest=relBox("mineChest");
if(!chest)return;
var vsrc={x:chest.x+chest.w*0.55,y:chest.y+chest.h*0.62};
var loadU=clamp((ff-T.vault)/Math.max(0.001,T.toBtc-T.vault),0,1);
if(play.segment==="return")loadU=1;
var car2=carTarget();
var loaded2=0;
if(car2 && play.segment==="step" && ff<T.toBtc){
var mv=carry(vsrc,{x:car2.x,y:car2.y-6},loadU,"vault->train");
loaded2=mv.dropped>0?Math.round(total*mv.dropped):0;
}else{
loaded2=Math.round(total*loadU);
}
if(loaded2>0 && inventoryVault.length){
var shown=window.__mineVaultVisible;
if(shown==null)shown=inventoryVault.length;
hideGems(inventoryVault, Math.max(0, shown-loaded2));
window.__mineVaultVisible=Math.max(0, shown-loaded2);
}
drawParkedStationLoaders(false,!!(car2&&play.segment==="step"&&ff<T.toBtc));
window.__mineReverseAudit={kind:kind,f:+ff.toFixed(3),total:total,loadedToTrain:loaded2,segment:play.segment};
if(window.__mineRecordHandoff && loaded2>0){
window.__mineRecordHandoff("vault->train","station-loader",total,Math.max(0,total-loaded2),0,loaded2,true,0);
}
}
function drawRefineryFlow(time){
var st=relBox("stBtc");
if(!st||st.w<40)return;
var running=play.mode==="replay"&&play.kind==="conversion";
if(!running)return;
var elapsed=Math.max(0,clockNow-play.start);
var refDur=Math.max(0.1,(play.outDur||0)+play.duration);
var u=clamp(elapsed/refDur,0,1);
var big=st.h>120;
var x=st.x+3, y=st.y+(big?30:26), w=st.w-6;
var rows=big?2:1;
function stage(i){
if(rows===1){var cw=w/6;return {x:x+cw*i+cw/2,y:y+st.h*0.45};}
var col=i%3, rw=Math.floor(i/3), cw3=w/3;
return {x:x+cw3*col+cw3/2, y:y+rw*(st.h*0.38)+(st.h*0.22)};
}
var links=[[0,1,0.10,0.20],[1,2,0.30,0.38],[2,3,0.46,0.54],[3,4,0.62,0.70],[4,5,0.80,0.88]];
var sndMap=["conveyor","jawGrind","beltRumble","smelterRoar","pourSizzle"];
window.__mineRefFlow=[];
tctx.save();
for(var L=0;L<links.length;L++){
var a=stage(links[L][0]), b=stage(links[L][1]);
// visible connector
var t0=links[L][2], t1=links[L][3];
if(u<t0||u>t1+0.04)continue;
var p=clamp((u-t0)/(t1-t0),0,1);
p=p*p*(3-2*p);
if(!cargoState.snd["ref"+L]){cargoState.snd["ref"+L]=1;mineSnd(sndMap[L]);}
for(var n=0;n<3;n++){
var pn=clamp(p-n*0.12,0,1);
var px=lerp(a.x,b.x,pn), py=lerp(a.y+8,b.y-6,pn);
if(L>=3){
// BTC coins after smelting
tctx.fillStyle="#ffd166";tctx.strokeStyle="#7a4e00";tctx.lineWidth=1.2;
tctx.beginPath();tctx.arc(px,py,big?6:4.2,0,Math.PI*2);tctx.fill();tctx.stroke();
tctx.fillStyle="#7a4e00";tctx.font="bold "+(big?7:5)+"px sans-serif";tctx.textAlign="center";tctx.fillText("B",px,py+2);
}else{
drawGem(tctx,px,py,big?4.6:3.4,pn*3,true,"refinery");
}
window.__mineRefFlow.push({x:px,y:py,link:L});
}
}
if(u>0.90&&!cargoState.snd.press){cargoState.snd.press=1;mineSnd("pressThunk");}
if(u>0.94&&!cargoState.snd.crate){cargoState.snd.crate=1;mineSnd("coinCrate");}
if(u>0.96&&!cargoState.snd.fork){cargoState.snd.fork=1;mineSnd("forklift");}
tctx.restore();
}
var truckState={key:"",snd:{}};
function drawArmoredTruck(time){
var running=play.mode==="replay"&&play.kind==="tangem";
document.body.classList.toggle("truckDemo",!!(running&&play.demo));
if(!running){truckState.key="";window.__mineTruck=null;window.__mineTruckContinuity=null;return;}
var btc=relBox("stBtc"), tg=relBox("stTangem");
if(!btc||!tg)return;
var key=String(play.start);
if(truckState.key!==key){truckState.key=key;truckState.snd={};}
var elapsed=Math.max(0,clockNow-play.start);
var dur=play.demo?7.5:Math.max(10,(play.outDur||0)+play.duration);
var u=clamp(elapsed/dur,0,1);
// Dedicated road lane between the Tangem rail and the wallet labels.
if(!document.body.classList.contains("truckRoadReady"))return;
var road=relBox("tangemRoad");
if(!road||road.h<4)return;
var k=Math.min(1.45,(road.h-3)/30);
var roadY=road.y+road.h-1.5-11.5*k;
var safeLeft=road.x+1, safeW=Math.min(62,road.w*0.17);
var safeDoorX=safeLeft+safeW;
var dockX=road.x+road.w-4-30*k;
var bridgeW=12;
var safePadX=safeDoorX+bridgeW+22*k;
var loadX=dockX-4*k;
var roofY=roadY-17*k;
var safeMidY=road.y+road.h*0.5;
tctx.save();
var centerY=road.y+road.h-2;
// dashed curb markings along the lower edge of the lane
tctx.setLineDash([7,5]);tctx.strokeStyle="#8b96a2";tctx.lineWidth=1;
tctx.beginPath();tctx.moveTo(safeDoorX,road.y+2);tctx.lineTo(road.x+road.w-2,road.y+2);tctx.stroke();
tctx.setLineDash([]);
var loadTop=btc.y+btc.h-3;
// Phases:
// 0.20..0.52: Smooth trapezoidal drive leftward to safePadX + brake & backup beep
// 0.84..1.00: Smooth departure back toward BTC dock
var tx=dockX, facingLeft=true, rearOpen=false, safeOpen=0, wheelSpin=0;
var coinPos=null;
if(u<0.10){
tx=dockX; rearOpen=u<0.09;
if(u>0.01&&!truckState.snd.loadDoor){truckState.snd.loadDoor=1;mineSnd("truckDoor");}
if(u>0.09&&!truckState.snd.loadClose){truckState.snd.loadClose=1;mineSnd("truckDoor");}
var fkRear=dockX-22*k;
var fkStart=Math.max(road.x+14,fkRear-70*k);
var fkX2, barOnFork=true, fkDir=1;
if(u<0.055){ fkX2=lerp(fkStart,fkRear-16*k,easeIO(clamp((u-0.005)/0.05,0,1))); }
else if(u<0.08){ fkX2=fkRear-16*k+lerp(0,12*k,easeIO((u-0.055)/0.025)); barOnFork=false; }
else { fkX2=fkRear-4*k-lerp(0,fkRear-4*k-fkStart,easeIO(clamp((u-0.08)/0.02,0,1))); barOnFork=false; fkDir=-1; }
truckState.fork={x:fkX2,bar:barOnFork,dir:fkDir,spin:(fkX2-fkStart)/(3*k)};
if(u>=0.055&&u<0.08){
var lp=easeIO((u-0.055)/0.025);
coinPos={x:lerp(fkRear-4*k,dockX-8*k,lp),y:roadY-6*k,phase:"load"};
if(lp>0.85&&!truckState.snd.loadCoin){truckState.snd.loadCoin=1;mineSnd("coinCrate");}
} else if(u>=0.08){
coinPos=null;
}
}else if(u<0.52){
var dp=(u-0.10)/0.42;
tx=lerp(dockX,safePadX,trapProfile(dp));
wheelSpin=dp*28;
if(!truckState.snd.eng){truckState.snd.eng=1;mineSnd("truckEngine");}
if(dp>0.74&&!truckState.snd.brk){truckState.snd.brk=1;mineSnd("truckBrake");}
if(dp>0.82&&!truckState.snd.beep){truckState.snd.beep=1;mineSnd("backupBeep");}
}else if(u<0.84){
tx=safePadX;
rearOpen=(u>=0.54&&u<=0.80);
if(u>=0.56&&u<0.63) safeOpen=(u-0.56)/0.07;
else if(u>=0.63&&u<=0.78) safeOpen=1;
else if(u>0.78&&u<=0.84) safeOpen=1-(u-0.78)/0.06;
if(u>0.54&&!truckState.snd.uDoor){truckState.snd.uDoor=1;mineSnd("truckDoor");}
if(u>0.56&&!truckState.snd.bolts){truckState.snd.bolts=1;mineSnd("safeBolts");}
if(u>0.59&&!truckState.snd.sOpen){truckState.snd.sOpen=1;mineSnd("safeDoor");}
if(u>=0.63&&u<=0.77){
var up=clamp((u-0.63)/0.12,0,1);
// Smooth continuous carry from truck rear bay into Tangem safe with brief hold at handoff
coinPos={x:lerp(safePadX-22*k,safeLeft+safeW*0.48,up*up*(3-2*up)),y:safeMidY+2,phase:"unload",bar:true};
if(up>0.88&&!truckState.snd.uCoin){truckState.snd.uCoin=1;mineSnd("truckUnload");}
}
if(u>0.79&&!truckState.snd.sClose){truckState.snd.sClose=1;mineSnd("safeDoor");mineSnd("safeBolts");}
if(u>0.81&&!truckState.snd.uDoorClose){truckState.snd.uDoorClose=1;mineSnd("truckDoor");}
}else{
var rp=(u-0.84)/0.16;
tx=lerp(safePadX,dockX,trapProfile(rp));
facingLeft=false; wheelSpin=-rp*18;
if(!truckState.snd.dep){truckState.snd.dep=1;mineSnd("truckEngine");}
}
// Tangem safe in its own bay at the left end of the road.
var safeTop=road.y+1, safeBot=road.y+road.h-2, safeH=Math.max(2,safeBot-safeTop);
tctx.save();
tctx.beginPath();tctx.rect(road.x,road.y,road.w,road.h);tctx.clip();
tctx.fillStyle="#596675";tctx.strokeStyle="#c4ced6";tctx.lineWidth=1.2;
rr(tctx,safeLeft,safeTop,safeW,safeH,3);tctx.fill();tctx.stroke();
tctx.fillStyle="#101820";
tctx.fillRect(safeLeft+4,safeTop+4,safeW-8,Math.max(1,safeH-8));
// Belt bridge connecting the safe door to the truck's rear door.
var beltY=roadY-5*k+7;
beltY=Math.min(beltY,road.y+road.h-4);
tctx.fillStyle="#b7c2cc";
tctx.fillRect(safeDoorX-1,safeMidY+7,bridgeW+5,3);
tctx.fillStyle="#8995a1";
for(var brx=safeDoorX+1;brx<safeDoorX+bridgeW+4;brx+=4){
tctx.beginPath();tctx.arc(brx,safeMidY+11,1.3,0,Math.PI*2);tctx.fill();
}
// Safe door swings open toward the inside edge.
var leafW=(safeW-8)*(1-safeOpen*0.82);
tctx.fillStyle="#35414d";tctx.strokeStyle="#ffd166";tctx.lineWidth=1.2;
tctx.fillRect(safeLeft+4,safeTop+4,leafW,Math.max(1,safeH-8));
if(safeOpen<0.35&&k>0.6){
tctx.fillStyle="#ffd166";tctx.font="bold "+Math.max(7,Math.min(10,safeH*0.23)).toFixed(1)+"px Arial";
tctx.textAlign="center";tctx.textBaseline="middle";
tctx.fillText(play.demo?"DEMO":"TANGEM",safeLeft+4+leafW/2,safeMidY);
}
tctx.restore();
tctx.save();
tctx.beginPath();tctx.rect(road.x,road.y,road.w,road.h);tctx.clip();
tctx.translate(tx,roadY);
tctx.scale(k,k);
tctx.fillStyle="rgba(0,0,0,0.45)";
tctx.beginPath();tctx.ellipse(0,8,29,3.5,0,0,Math.PI*2);tctx.fill();
tctx.fillStyle="#4f5e4d";tctx.strokeStyle="#e2eaef";tctx.lineWidth=1.3;
rr(tctx,-22,-17,36,21,2);tctx.fill();tctx.stroke();
tctx.fillStyle="#3a4739";tctx.fillRect(-19,-14,30,6);
tctx.fillStyle="#9fb0bd";tctx.fillRect(-21,-1,34,2);
// Gold BTC emblem on side
tctx.fillStyle="#ffd166";tctx.font="bold 8px Arial";tctx.textAlign="center";tctx.textBaseline="middle";
tctx.fillText("₿ BTC",-4,-6);
tctx.fillStyle="#39463b";tctx.strokeStyle="#e2eaef";tctx.lineWidth=1.2;
rr(tctx,14,-13,14,17,2);tctx.fill();tctx.stroke();
tctx.fillStyle="#9fd6ff";tctx.fillRect(19,-11,7,6);
// Headlight
tctx.fillStyle="#fff3b0";tctx.fillRect(27,-4,2.5,4);
var blink=Math.sin(time*14)>0;
tctx.fillStyle=blink?"#ffb703":"#7a5200";
tctx.beginPath();tctx.arc(18,-15,2.5,0,Math.PI*2);tctx.fill();
if(rearOpen){
tctx.fillStyle="#151b16";tctx.fillRect(-22,-15,4,17);
tctx.fillStyle="#6c7c6a";tctx.strokeStyle="#e2eaef";tctx.lineWidth=1;
tctx.fillRect(-27,-16,5,19);tctx.strokeRect(-27,-16,5,19);
}
// Heavy rubber tires with rotating hubcaps
[-13,19].forEach(function(wx){
tctx.save();tctx.translate(wx,5);tctx.rotate(-wheelSpin);
tctx.fillStyle="#121417";tctx.beginPath();tctx.arc(0,0,5.2,0,Math.PI*2);tctx.fill();
tctx.fillStyle="#9aa6b2";tctx.beginPath();tctx.arc(0,0,2.4,0,Math.PI*2);tctx.fill();
tctx.strokeStyle="#252c34";tctx.lineWidth=1;tctx.beginPath();tctx.moveTo(-2.4,0);tctx.lineTo(2.4,0);tctx.stroke();
tctx.restore();
});
tctx.restore();
// Forklift with the gold bar on its forks, entering through the rear door.
if(u<0.20&&truckState.fork){
var fk=truckState.fork;
tctx.save();tctx.translate(fk.x,roadY);tctx.scale(k,k);
tctx.fillStyle="rgba(0,0,0,0.4)";tctx.beginPath();tctx.ellipse(0,8,14,2.5,0,0,Math.PI*2);tctx.fill();
tctx.fillStyle="#e0a21f";tctx.fillRect(-12,-9,16,9);
tctx.fillStyle="#2a3138";tctx.fillRect(-11,-18,10,9);
tctx.fillStyle="#9fd3ef";tctx.fillRect(-9,-16,6,5);
[-8,2].forEach(function(wx){
tctx.save();tctx.translate(wx,4);tctx.rotate(fk.spin);
tctx.fillStyle="#121417";tctx.beginPath();tctx.arc(0,0,3.6,0,Math.PI*2);tctx.fill();
tctx.strokeStyle="#c5ced6";tctx.lineWidth=0.9;tctx.beginPath();tctx.moveTo(-2.6,0);tctx.lineTo(2.6,0);tctx.moveTo(0,-2.6);tctx.lineTo(0,2.6);tctx.stroke();
tctx.restore();
});
tctx.strokeStyle="#d0d7de";tctx.lineWidth=1.6;
tctx.beginPath();tctx.moveTo(5,-1);tctx.lineTo(5,-16);tctx.stroke();
tctx.beginPath();tctx.moveTo(5,-2);tctx.lineTo(15,-2);tctx.stroke();
if(fk.bar){
var bg=tctx.createLinearGradient(0,-7,0,-2);
bg.addColorStop(0,"#fff1a8");bg.addColorStop(0.5,"#f2c230");bg.addColorStop(1,"#a8740c");
tctx.fillStyle=bg;tctx.fillRect(5,-7,11,4.5);
tctx.strokeStyle="#7a5200";tctx.lineWidth=0.7;tctx.strokeRect(5,-7,11,4.5);
}
tctx.restore();
}
// Visible large BTC coin during load or unload handoff
if(coinPos){
var cr=Math.max(3.5,Math.min(6.5,road.h*0.16));
if(coinPos.phase==="load"||coinPos.phase==="unload"){
var bw=Math.max(9,14*k), bh=Math.max(4,6*k);
var bgr=tctx.createLinearGradient(0,coinPos.y-bh/2,0,coinPos.y+bh/2);
bgr.addColorStop(0,"#fff1a8");bgr.addColorStop(0.5,"#f2c230");bgr.addColorStop(1,"#a8740c");
tctx.fillStyle=bgr;tctx.fillRect(coinPos.x-bw/2,coinPos.y-bh/2,bw,bh);
tctx.strokeStyle="#7a5200";tctx.lineWidth=0.8;tctx.strokeRect(coinPos.x-bw/2,coinPos.y-bh/2,bw,bh);
} else {
tctx.save();
tctx.fillStyle="#ffd166";tctx.strokeStyle="#7a4600";tctx.lineWidth=1.2;
tctx.beginPath();tctx.arc(coinPos.x,coinPos.y,cr,0,Math.PI*2);tctx.fill();tctx.stroke();
tctx.fillStyle="#5a3100";tctx.font="bold "+(cr*1.2).toFixed(1)+"px Arial";tctx.textAlign="center";tctx.textBaseline="middle";
tctx.fillText("₿",coinPos.x,coinPos.y+0.5);
tctx.restore();
}
}
if(window.__mineRecordHandoff){
var deliveredBtc=u>=0.77?1:0;
var srcBtc=u>=0.12?0:1;
window.__mineRecordHandoff("refinery->truck->tangem","forklift+armored-truck+belt-bridge",1,srcBtc,0,deliveredBtc,true,0);
}
window.__mineTruck={u:+u.toFixed(3),x:+tx.toFixed(1),y:+roadY.toFixed(1),rearOpen:rearOpen,safeOpen:+safeOpen.toFixed(2),coin:coinPos,
road:road,bounds:{x:tx-27*k,y:roadY-18*k,r:tx+30*k,b:roadY+11.5*k}};
window.__mineTruckContinuity=coinPos;
tctx.restore();
}
function syncedStepSounds(){
if(play.mode!=="replay")return;
var ls=window.__mineLoadState;
var s=cargoState.snd;
if(ls&&ls.active&&ls.departing&&!s.horn){s.horn=1;mineSnd("trainHorn");mineSnd("couplerClank");}
if(ls&&ls.active&&ls.braking&&!s.brk){s.brk=1;mineSnd("brakeHiss");}
if(ls&&ls.active&&!ls.braking&&!ls.departing){s.brk=0;}
}
function drawStationMachines(time){
// Confirmed transfers are drawn by confirmedTransfer, only for share/maturity events.
}
function drawFixedMachines(time){
var activeRep=play.mode==="replay";
var pk=play.kind;
var specs=[
["stUnconfirmed","crane",activeRep&&(pk==="share"||pk==="maturity")],
["stConfirmed","belt",activeRep&&(pk==="maturity"||pk==="payout")],
["stPayout","hopper",activeRep&&pk==="payout"],
["stVault","elevator",activeRep&&(pk==="payout"||pk==="deposit")],
["stTangem","fork",activeRep&&pk==="tangem"]
];
specs.forEach(function(sp){
var b=relBox(sp[0]);
if(!b||b.w<10)return;
var run=!!sp[2];
var x=b.x+b.w-28, y=b.y+8;
tctx.save();
tctx.globalAlpha=0.95;
// Reserved machine bay between the station contents and the right-hand rail.
var railRight=document.body.clientWidth-14;
var bayRight=Math.min(b.x+b.w-3,railRight-8);
var bayLeft=bayRight-17;
if(sp[0]==="stUnconfirmed"||sp[0]==="stConfirmed"){
// Use the existing station loader and bin; avoid drawing over the bin.
tctx.restore();return;
}
var localLeft=sp[1]==="belt"?-6:sp[1]==="hopper"?-2:sp[1]==="fork"?-4:sp[1]==="elevator"?2:0;
var localRight=sp[1]==="belt"?24:sp[1]==="hopper"?20:sp[1]==="fork"?17:sp[1]==="elevator"?14:21;
var ms=Math.min(0.75,(bayRight-bayLeft)/(localRight-localLeft),(b.h-18)/25);
if(ms<=0){tctx.restore();return;}
var targetY=b.y+b.h-3-23*ms;
tctx.translate(bayLeft,-0);
tctx.translate(0,targetY);
tctx.scale(ms,ms);
tctx.translate(-x-localLeft,-y);
if(sp[1]==="crane"){
tctx.strokeStyle="#d0a24a";tctx.lineWidth=2;
tctx.beginPath();tctx.moveTo(x,y+22);tctx.lineTo(x,y);tctx.lineTo(x+18,y+4);tctx.stroke();
var swing=run?Math.sin(time*1.8)*3:0;
tctx.strokeStyle="#c5ced6";tctx.lineWidth=1;
tctx.beginPath();tctx.moveTo(x+16,y+4);tctx.lineTo(x+16+swing,y+14);tctx.stroke();
tctx.fillStyle="#8d99a6";tctx.fillRect(x+12+swing,y+14,8,5);
}else if(sp[1]==="belt"){
tctx.fillStyle="#3c4652";tctx.fillRect(x-6,y+12,28,5);
tctx.fillStyle="#9aa6b2";
for(var k=0;k<4;k++){var rx=x-4+(((run?time*18:0)+k*7)%26);tctx.beginPath();tctx.arc(rx,y+14.5,1.6,0,Math.PI*2);tctx.fill();}
}else if(sp[1]==="hopper"){
tctx.fillStyle="#4b5968";
tctx.beginPath();tctx.moveTo(x-2,y+4);tctx.lineTo(x+20,y+4);tctx.lineTo(x+14,y+16);tctx.lineTo(x+4,y+16);tctx.closePath();tctx.fill();
tctx.fillStyle=run?"#ffe08a":"#b08d42";tctx.fillRect(x+2,y+16,14,2);
}else if(sp[1]==="elevator"){
tctx.strokeStyle="#9aa6b2";tctx.lineWidth=1.5;
tctx.strokeRect(x+2,y,12,24);
var ey=run?(y+4+((time*10)%14)):(y+16);
tctx.fillStyle="#c9a15a";tctx.fillRect(x+4,ey,8,5);
}else{
var fx=run?(x+Math.sin(time*1.6)*3):x;
tctx.fillStyle="#d6a12e";tctx.fillRect(fx,y+12,14,7);
tctx.fillStyle="#2b333c";tctx.fillRect(fx+8,y+6,6,7);
tctx.fillStyle="#111";tctx.beginPath();tctx.arc(fx+3,y+20,2.2,0,Math.PI*2);tctx.arc(fx+11,y+20,2.2,0,Math.PI*2);tctx.fill();
tctx.strokeStyle="#cfd6dd";tctx.beginPath();tctx.moveTo(fx-1,y+18);tctx.lineTo(fx-1,y+8);tctx.stroke();
}
tctx.restore();
});
}
function drawRefinery(time){
var st=relBox("stBtc");
if(!st||st.w<40)return;
var running=play.mode==="replay"&&play.kind==="conversion";
var u=0;
if(running){
var stepElapsed=Math.max(0,clockNow-play.start-(play.outDur||0));
var uStep=clamp(stepElapsed/Math.max(0.1,play.duration),0,1);
var btcStart=(T.btc-0.610)/(0.828-0.610);
if(play.segment==="step"&&uStep>=btcStart){
u=clamp((uStep-btcStart)/(1-btcStart),0,1);
}else if(play.segment==="return"){
u=1;
}
}
var demo=running&&!!play.demo;
var hot=running&&u>0.001;
var big=st.h>120;
var prl="—", btc="—";
try{
var ev=(typeof newConversion!=="undefined"&&newConversion)?newConversion:null;
if(!ev && typeof data!=="undefined" && data && data.btc_conversion_last) ev=data.btc_conversion_last;
if(running||ev){
if(ev&&ev.prl!=null) prl=Number(ev.prl).toFixed(2)+" PRL";
if(ev&&ev.btc!=null) btc=Number(ev.btc).toFixed(8).replace(/0+$/,"").replace(/\.$/,"")+" BTC";
}
}catch(e){}
var x=st.x+3, y=st.y+(big?26:10), w=st.w-6;
if(!big){
var biEl=document.querySelector("#stBtc .btc-info");
if(biEl&&getComputedStyle(biEl).visibility!=="hidden"){
var infoBottom=y;
Array.prototype.forEach.call(biEl.children,function(ch){
var cb=ch.getBoundingClientRect();
if(cb.height>0&&getComputedStyle(ch).display!=="none"){
var bd=document.body.getBoundingClientRect();
var bs=bd.width>0?bd.width/Math.max(1,document.body.offsetWidth):1;
infoBottom=Math.max(infoBottom,(cb.bottom-bd.top)/bs+2);
}
});
y=infoBottom;
}
}
var h=st.y+st.h-y-2;
if(h<7)return;
var btcEl=document.getElementById("stBtc");
var isVacant=!running && btcEl && btcEl.classList.contains("vacant");
if(isVacant){
window.__mineRefContinuity={u:0,big:false,vacant:true,units:[]};
return;
}
var ctx=tctx;
ctx.save();
ctx.beginPath();ctx.rect(st.x,st.y-(big?24:6),st.w,st.h+(big?24:6));ctx.clip();
// Factory backdrop
rr(ctx,x,y,w,h,6);
var wall=ctx.createLinearGradient(0,y,0,y+h);
wall.addColorStop(0,hot?"#3a2b20":"#22262c");
wall.addColorStop(0.55,hot?"#281e18":"#191c22");
wall.addColorStop(1,"#0e1014");
ctx.fillStyle=wall;ctx.fill();
ctx.strokeStyle=hot?"#c89242":"#48505a";ctx.lineWidth=1.2;ctx.stroke();
ctx.save();rr(ctx,x,y,w,h,6);ctx.clip();
ctx.strokeStyle=hot?"rgba(255,190,120,0.065)":"rgba(255,255,255,0.03)";ctx.lineWidth=1;
var bh=big?11:7;
for(var by=y+bh;by<y+h;by+=bh){ctx.beginPath();ctx.moveTo(x,by);ctx.lineTo(x+w,by);ctx.stroke();}
ctx.restore();
var floorY=y+h-(big?12:6);
var flGrad=ctx.createLinearGradient(0,floorY,0,y+h);
flGrad.addColorStop(0,"#4a4038");flGrad.addColorStop(0.3,"#312a25");flGrad.addColorStop(1,"#181513");
ctx.fillStyle=flGrad;ctx.fillRect(x+1,floorY,w-2,y+h-floorY-1);
ctx.strokeStyle="rgba(255,220,170,0.18)";ctx.beginPath();ctx.moveTo(x+1,floorY);ctx.lineTo(x+w-1,floorY);ctx.stroke();
// Header
var fs=big?11.5:8;
ctx.font="bold "+fs+"px Arial";ctx.textBaseline="middle";ctx.textAlign="left";
// Expanded refinery: header sits below the train-unload belt that runs under the cars.
var hy=y+(big?46:7);
ctx.fillStyle=hot?"#ffd98a":"#9aa3ad";
var status=running?(demo?"DEMO refinery":"6 · BTC conversion · refining"):(big?"6 · BTC conversion · refinery idle":"Refinery idle");
if(big||h>=30)ctx.fillText(status,x+(big?40:6),hy);
ctx.textAlign="right";
var amt="PRL "+prl+" → BTC "+btc+(demo?" (DEMO)":"");
ctx.fillStyle=hot?"#fff1cc":"#8b949e";
if(big||h>=30)ctx.fillText(amt,x+w-6,hy);
function easeS(a,b,v){if(b<=a)return v>=b?1:0;var t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);}
function metal(x0,y0,x1,y1,a,b,c){var g=ctx.createLinearGradient(x0,y0,x1,y1);g.addColorStop(0,a);g.addColorStop(0.5,b);g.addColorStop(1,c);return g;}
function label(txt,cx,ly){
if(!big)return;
ctx.font="bold 9px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
var tw=ctx.measureText(txt).width+6;
ctx.fillStyle="rgba(8,10,13,0.78)";rr(ctx,cx-tw/2,ly-6,tw,12,3);ctx.fill();
ctx.fillStyle="#f1e2c2";ctx.fillText(txt,cx,ly);
}
function frag(px,py,s,col){
ctx.fillStyle=col||"#c4b0ff";
ctx.beginPath();ctx.moveTo(px-s,py);ctx.lineTo(px-s*0.3,py-s);ctx.lineTo(px+s*0.85,py-s*0.45);ctx.lineTo(px+s*0.35,py+s*0.85);ctx.closePath();ctx.fill();
ctx.strokeStyle="#ffffff";ctx.lineWidth=0.5;ctx.stroke();
}
function btcCoin(cx,cy,r,cool){
ctx.save();
var g=ctx.createRadialGradient(cx-r*0.35,cy-r*0.35,r*0.1,cx,cy,r);
if(cool<0.95){
g.addColorStop(0,"#fff4b8");
g.addColorStop(0.55,cool<0.5?"#ff8c28":"#f5b438");
g.addColorStop(1,cool<0.5?"#c23b08":"#9e5d0c");
}else{
g.addColorStop(0,"#fff8d6");g.addColorStop(0.55,"#f4b93e");g.addColorStop(1,"#995a0a");
}
ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#fff0b3";ctx.lineWidth=Math.max(0.8,r*0.14);ctx.stroke();
ctx.fillStyle="#5a3100";
ctx.font="bold "+Math.max(6.5,r*1.25).toFixed(1)+"px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
ctx.fillText("₿",cx,cy+0.5);
ctx.restore();
}
// Continuity tracker for audit (tracks each of the 3 conserved units across stages)
var cont={u:u,big:big,units:[]};
if(!big){
var my=h<30?y+h-1:y+h-6, mh=h<30?Math.max(6,h-2):Math.max(12,h-16);
ctx.fillStyle="#3a4552";
ctx.beginPath();ctx.moveTo(x+12,my-mh);ctx.lineTo(x+38,my-mh);ctx.lineTo(x+31,my-mh*0.45);ctx.lineTo(x+19,my-mh*0.45);ctx.closePath();ctx.fill();
ctx.fillStyle="#586472";ctx.fillRect(x+16,my-mh*0.45,18,mh*0.45);
ctx.strokeStyle="#3b444e";ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(x+34,my-4);ctx.lineTo(x+w*0.46,my-mh*0.55);ctx.stroke();
ctx.fillStyle="#9c4c28";ctx.fillRect(x+w*0.46,my-mh*0.85,w*0.14,mh*0.85);
ctx.fillStyle="#22120b";ctx.fillRect(x+w*0.49,my-mh*0.45,w*0.08,mh*0.35);
ctx.fillStyle="#454f5b";ctx.fillRect(x+w*0.60,my-7,w*0.16,7);
ctx.fillStyle="#6c7885";ctx.fillRect(x+w*0.77,my-mh*0.85,w*0.09,mh*0.85);
ctx.fillStyle="#b8823c";ctx.fillRect(x+w*0.88,my-10,12,10);
ctx.fillStyle="#e0a020";ctx.fillRect(x+w*0.93,my-9,11,9);
window.__mineRefContinuity=cont;
ctx.restore();
return;
}
// ===== EXPANDED CONNECTED TWO-DECK ZIGZAG PRODUCTION LINE =====
var topY=hy+14, botY=floorY, H=botY-topY;
var deck1Y=topY+H*0.47;
ctx.fillStyle=metal(0,deck1Y,0,deck1Y+6,"#6c7884","#444e59","#232930");
ctx.fillRect(x+6,deck1Y,w*0.66,6);
ctx.fillStyle="#353e47";
ctx.fillRect(x+12,deck1Y+6,5,botY-deck1Y-6);
ctx.fillRect(x+w*0.45,deck1Y+6,5,botY-deck1Y-6);
// Key connected coordinates (every machine physically touches the next!)
var elevX=x+w*0.065;
var hopCx=x+w*0.185, hopTop=topY+6, hopBot=topY+H*0.21, hopW=w*0.145;
var crushTop=hopBot, crushBot=deck1Y-8, crushW=w*0.135; // Hopper sits directly on Crusher mouth!
var beltX0=hopCx, beltY0=deck1Y-4; // Belt tail sits directly beneath Crusher outlet!
var beltX1=x+w*0.76, beltY1=deck1Y-12; // Belt head sits directly over Smelter charging funnel!
var smX=x+w*0.70, smW=w*0.25, smTop=deck1Y-4, smBot=botY;
var smMouthX=beltX1, smMouthY=smTop;
var tapX=smX, tapY=botY-H*0.27; // Smelter tap spout on left face of smelter
var troughEndX=x+w*0.60, troughEndY=botY-H*0.22; // Short trough ends directly over Mold Conveyor!
var moldY=botY-10; // Mold conveyor surface
var moldStartX=troughEndX, pressX=x+w*0.36; // Mold conveyor runs directly under Hydraulic Press!
var ejectX0=pressX-w*0.04, ejectX1=x+w*0.20, ejectY=moldY; // Short output conveyor from Press to Crate!
var crateCx=x+w*0.185, crateW=w*0.085, crateH=18; // Crate sits directly beneath eject belt end!
// Stage sound triggers (one-shot per conversion replay)
var snd=cargoState.snd;
function refSnd(k,kind){if(hot&&!snd["r2_"+k]){snd["r2_"+k]=1;mineSnd(kind);}}
// --- 1. SMELTER FURNACE (background masonry; right side spanning Upper -> Lower deck) ---
(function(){
// Chimney on far right
var chX=smX+smW*0.70, chW=smW*0.18;
ctx.fillStyle=metal(chX,0,chX+chW,0,"#7e4a35","#543022","#2d1912");
ctx.fillRect(chX,topY+4,chW,smTop-topY+2);
ctx.fillStyle="#241510";ctx.fillRect(chX-2,topY+2,chW+4,4);
// Charging funnel on top directly under belt head pulley
ctx.fillStyle="#4c5763";
ctx.beginPath();
ctx.moveTo(smMouthX-14,smMouthY-2);ctx.lineTo(smMouthX+14,smMouthY-2);
ctx.lineTo(smMouthX+8,smMouthY+8);ctx.lineTo(smMouthX-8,smMouthY+8);
ctx.closePath();ctx.fill();
ctx.strokeStyle="#aab5c0";ctx.lineWidth=1;ctx.stroke();
// Brick body
ctx.fillStyle=metal(smX,0,smX+smW,0,"#b05b32","#873f20","#532411");
rr(ctx,smX,smTop+4,smW,smBot-smTop-4,3);ctx.fill();
ctx.strokeStyle="#3d1a0c";ctx.lineWidth=1;ctx.stroke();
// Iron bands
ctx.fillStyle="#3c444d";
ctx.fillRect(smX-1,smTop+22,smW+2,4);
ctx.fillRect(smX-1,botY-24,smW+2,4);
// Firebox window
var fx=smX+smW*0.5, fy=botY-(botY-smTop)*0.40, fw=smW*0.52, fh=(botY-smTop)*0.30;
ctx.fillStyle="#180c08";rr(ctx,fx-fw/2,fy-fh/2,fw,fh,fh*0.4);ctx.fill();
var smeltHot=hot&&u>=0.34&&u<=0.78;
if(smeltHot){
refSnd("smelt","smelterRoar");
ctx.save();rr(ctx,fx-fw/2,fy-fh/2,fw,fh,fh*0.4);ctx.clip();
var mg=ctx.createLinearGradient(0,fy+fh/2,0,fy-fh/2);
mg.addColorStop(0,"#fff4b0");mg.addColorStop(0.5,"#ff9824");mg.addColorStop(1,"#b32408");
ctx.fillStyle=mg;ctx.fillRect(fx-fw/2,fy-fh/2,fw,fh);
for(var fi=0;fi<4;fi++){
var flx=fx-fw*0.33+fi*fw*0.22;
var flh=fh*(0.45+0.35*Math.abs(Math.sin(time*10+fi*1.7)));
ctx.fillStyle=fi%2?"#ffe880":"#ff781e";
ctx.beginPath();ctx.moveTo(flx-5,fy+fh/2);ctx.quadraticCurveTo(flx+Math.sin(time*12+fi)*2,fy+fh/2-flh,flx+5,fy+fh/2);ctx.fill();
}
ctx.restore();
for(var si=0;si<4;si++){
var age=(time*0.45+si*0.25)%1;
ctx.fillStyle="rgba(180,180,186,"+(0.36*(1-age))+")";
ctx.beginPath();ctx.arc(chX+chW/2+Math.sin(age*5+si)*3+age*5,topY-age*16,2+age*6,0,Math.PI*2);ctx.fill();
}
}
ctx.strokeStyle="#2a140a";ctx.lineWidth=1.2;rr(ctx,fx-fw/2,fy-fh/2,fw,fh,fh*0.4);ctx.stroke();
// The continuous pour assembly is drawn after the mold conveyor.
if(false){
ctx.strokeStyle="#586370";ctx.lineWidth=7;ctx.lineCap="round";
ctx.beginPath();ctx.moveTo(tapX+2,tapY);ctx.lineTo(troughEndX,troughEndY);ctx.stroke();
ctx.strokeStyle="#23282e";ctx.lineWidth=4;
ctx.beginPath();ctx.moveTo(tapX+2,tapY);ctx.lineTo(troughEndX,troughEndY);ctx.stroke();
}
label("Smelter",smX+smW*0.5,botY+6);
})();
(function(){
var eTop=hopTop, eBot=deck1Y-2;
ctx.fillStyle="#242b33";ctx.fillRect(elevX-7,eTop,14,eBot-eTop);
ctx.strokeStyle="#6c7885";ctx.lineWidth=1;ctx.strokeRect(elevX-7,eTop,14,eBot-eTop);
ctx.fillStyle="#505b66";
ctx.beginPath();ctx.moveTo(elevX+7,eTop+2);ctx.lineTo(hopCx-hopW*0.36,eTop+6);ctx.lineTo(hopCx-hopW*0.36,eTop+13);ctx.lineTo(elevX+7,eTop+10);ctx.closePath();ctx.fill();
// Moving elevator buckets
var nb=5, elevOn=hot&&u<0.28;
for(var bi=0;bi<nb;bi++){
var bt=((bi/nb)+(elevOn?time*0.42:0))%1;
var byy=eBot-6-bt*(eBot-eTop-12);
ctx.fillStyle="#d2a24a";ctx.fillRect(elevX-5,byy,10,4.5);
}
ctx.fillStyle=metal(hopCx-hopW/2,0,hopCx+hopW/2,0,"#98a5b2","#5e6a77","#333b44");
ctx.beginPath();
ctx.moveTo(hopCx-hopW/2,hopTop);ctx.lineTo(hopCx+hopW/2,hopTop);
ctx.lineTo(hopCx+hopW*0.22,hopBot);ctx.lineTo(hopCx-hopW*0.22,hopBot);
ctx.closePath();ctx.fill();
ctx.fillStyle="#12161c";
ctx.beginPath();
ctx.moveTo(hopCx-hopW/2+3,hopTop+2);ctx.lineTo(hopCx+hopW/2-3,hopTop+2);
ctx.lineTo(hopCx+hopW*0.18,hopBot-1);ctx.lineTo(hopCx-hopW*0.18,hopBot-1);
ctx.closePath();ctx.fill();
ctx.fillStyle="#d9b25a";ctx.fillRect(hopCx-hopW/2,hopTop-2,hopW,3);
var gateOpen=hot&&u>=0.08&&u<=0.34?1:0;
if(gateOpen) refSnd("hgate","hopperGate");
ctx.fillStyle="#e0b85a";
ctx.fillRect(hopCx-hopW*0.22-gateOpen*8,hopBot-2,hopW*0.22,3);
ctx.fillRect(hopCx+gateOpen*8,hopBot-2,hopW*0.22,3);
label("Hopper / Crusher",hopCx+hopW/2+47,hopTop+9);
})();
(function(){
var cw=crushW, ch=crushBot-crushTop;
// Back cutaway housing
ctx.fillStyle="#181c22";rr(ctx,hopCx-cw/2,crushTop,cw,ch,3);ctx.fill();
ctx.strokeStyle="#8b98a6";ctx.lineWidth=1.4;rr(ctx,hopCx-cw/2,crushTop,cw,ch,3);ctx.stroke();
var chewing=hot&&u>=0.12&&u<=0.40;
if(chewing) refSnd("crush","jawGrind");
var chew=chewing?(0.5+0.5*Math.sin(time*14)):0;
// Fixed left jaw
ctx.fillStyle=metal(hopCx-cw*0.35,0,hopCx-cw*0.15,0,"#dce3ea","#8e9aa6","#49535e");
ctx.beginPath();ctx.moveTo(hopCx-cw*0.36,crushTop+3);ctx.lineTo(hopCx-cw*0.14,crushTop+3);ctx.lineTo(hopCx-cw*0.08,crushBot-2);ctx.lineTo(hopCx-cw*0.30,crushBot-2);ctx.closePath();ctx.fill();
// Moving right jaw
ctx.save();ctx.translate(hopCx+cw*0.26,crushTop+3);ctx.rotate(-0.10-chew*0.22);
ctx.fillStyle=metal(-6,0,6,0,"#ffffff","#bcc7d2","#6c7885");
ctx.fillRect(-cw*0.10,0,cw*0.18,ch-5);
ctx.restore();
// Flywheel on right side
ctx.save();ctx.translate(hopCx+cw*0.44,crushTop+ch*0.38);ctx.rotate(chewing?time*8:0);
ctx.strokeStyle="#d6ad52";ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,7,0,Math.PI*2);ctx.stroke();
ctx.beginPath();ctx.moveTo(-7,0);ctx.lineTo(7,0);ctx.moveTo(0,-7);ctx.lineTo(0,7);ctx.stroke();
ctx.restore();
})();
(function(){
var beltOn=hot&&u>=0.20&&u<=0.58;
if(beltOn) refSnd("belt","beltRumble");
ctx.lineCap="round";
ctx.strokeStyle="#1a1f26";ctx.lineWidth=9;ctx.beginPath();ctx.moveTo(beltX0,beltY0);ctx.lineTo(beltX1,beltY1);ctx.stroke();
ctx.strokeStyle="#3b4550";ctx.lineWidth=5.5;ctx.beginPath();ctx.moveTo(beltX0,beltY0);ctx.lineTo(beltX1,beltY1);ctx.stroke();
// Rollers rotating at belt speed
var nR=8;
for(var ri=0;ri<=nR;ri++){
var rt=ri/nR, rx=lerp(beltX0,beltX1,rt), ry=lerp(beltY0,beltY1,rt)+4.5;
ctx.save();ctx.translate(rx,ry);ctx.rotate(beltOn?time*7:0);
ctx.fillStyle="#9aa6b2";ctx.beginPath();ctx.arc(0,0,3,0,Math.PI*2);ctx.fill();
ctx.strokeStyle="#252c34";ctx.lineWidth=0.8;ctx.beginPath();ctx.moveTo(-2.5,0);ctx.lineTo(2.5,0);ctx.stroke();
ctx.restore();
}
label("Belt conveyor",lerp(beltX0,beltX1,0.52),beltY0-18);
})();
// --- 5. MOLD CONVEYOR (Right -> Left, runs from under Smelter Trough straight under Press) + EJECT CONVEYOR ---
(function(){
// Mold conveyor track from moldStartX+10 to ejectX1
ctx.fillStyle="#222830";ctx.fillRect(ejectX1,moldY,moldStartX+14-ejectX1,6);
ctx.strokeStyle="#6a7684";ctx.lineWidth=1;ctx.strokeRect(ejectX1,moldY,moldStartX+14-ejectX1,6);
var beltMove2=hot&&u>=0.52&&u<=0.92;
for(var rx=ejectX1+6;rx<=moldStartX+10;rx+=14){
ctx.save();ctx.translate(rx,moldY+7.5);ctx.rotate(beltMove2?-time*6:0);
ctx.fillStyle="#9aa6b2";ctx.beginPath();ctx.arc(0,0,2.5,0,Math.PI*2);ctx.fill();
ctx.restore();
}
label("Mold line",(moldStartX+pressX)*0.5+6,botY+6);
})();
// Continuous cutaway pour channel: furnace port -> tap spout -> sloped trough
// -> elbow -> vertical downspout -> receiving mold on the mold conveyor.
var pourPts=[[smX+smW*0.24,tapY],[smX,tapY],[smX-9,tapY],[troughEndX,troughEndY],[moldStartX,moldY-4]];
function pourPath(head,tail){
head=head==null?1:head;tail=tail||0;
var lens=[],total=0;
for(var j=1;j<pourPts.length;j++){
var d=Math.hypot(pourPts[j][0]-pourPts[j-1][0],pourPts[j][1]-pourPts[j-1][1]);
lens.push(d);total+=d;
}
function at(f){
var dist=clamp(f,0,1)*total;
for(var j=0;j<lens.length;j++){
if(dist<=lens[j]||j===lens.length-1){
var q=lens[j]?clamp(dist/lens[j],0,1):0;
return [lerp(pourPts[j][0],pourPts[j+1][0],q),lerp(pourPts[j][1],pourPts[j+1][1],q)];
}
dist-=lens[j];
}
return pourPts[pourPts.length-1];
}
ctx.beginPath();
var p0=at(tail);ctx.moveTo(p0[0],p0[1]);
var acc=0;
for(var j=0;j<lens.length;j++){
acc+=lens[j];
var f=total?acc/total:0;
if(f>tail&&f<head)ctx.lineTo(pourPts[j+1][0],pourPts[j+1][1]);
}
var p1=at(head);ctx.lineTo(p1[0],p1[1]);
}
(function(){
ctx.save();
ctx.lineJoin="round";ctx.lineCap="butt";
// Brackets fastening the channel to the furnace and its lower support.
ctx.fillStyle="#3b444e";
ctx.fillRect(troughEndX+5,lerp(troughEndY,moldY,0.55),smX-troughEndX-3,4);
pourPath();ctx.strokeStyle="#11161b";ctx.lineWidth=14;ctx.stroke();
pourPath();ctx.strokeStyle="#b7c2cc";ctx.lineWidth=12;ctx.stroke();
pourPath();ctx.strokeStyle="#687585";ctx.lineWidth=9;ctx.stroke();
pourPath();ctx.strokeStyle="#211d1a";ctx.lineWidth=7;ctx.stroke();
// Bolted flange at the smelter wall and coupling on the spout.
[smX,smX-9,moldStartX+ (smX-9-moldStartX)*0.5].forEach(function(jx,ji){
var jy=ji<2?tapY:lerp(tapY,troughEndY,0.5);
ctx.fillStyle="#d2a85e";ctx.strokeStyle="#2b2117";ctx.lineWidth=1;
ctx.fillRect(jx-2,jy-8,4,16);ctx.strokeRect(jx-2,jy-8,4,16);
});
ctx.strokeStyle="#d2a85e";ctx.lineWidth=3;
ctx.beginPath();ctx.moveTo(moldStartX-8,lerp(troughEndY,moldY,0.5));ctx.lineTo(moldStartX+8,lerp(troughEndY,moldY,0.5));ctx.stroke();
// Receiving mold socket, joined to downspout above and conveyor below.
ctx.fillStyle="#46515d";ctx.strokeStyle="#c2ccd5";ctx.lineWidth=1.2;
ctx.beginPath();
ctx.moveTo(moldStartX-12,moldY-12);ctx.lineTo(moldStartX-6,moldY-12);
ctx.lineTo(moldStartX-6,moldY-3);ctx.lineTo(moldStartX+6,moldY-3);
ctx.lineTo(moldStartX+6,moldY-12);ctx.lineTo(moldStartX+12,moldY-12);
ctx.lineTo(moldStartX+10,moldY+1);ctx.lineTo(moldStartX-10,moldY+1);ctx.closePath();
ctx.fill();ctx.stroke();
ctx.restore();
cont.pourPath=pourPts.map(function(q){return [+q[0].toFixed(1),+q[1].toFixed(1)];});
})();
// --- 6. HYDRAULIC PRESS (straddles the conveyor at pressX; frame behind, ram in front) ---
var pressStroke=0;
(function(){
var pw=w*0.11, ph=H*0.42, pTop=botY-ph;
// Back pillars
ctx.fillStyle=metal(pressX-pw/2,0,pressX+pw/2,0,"#8d99a6","#525d68","#2a323a");
ctx.fillRect(pressX-pw/2,pTop,6,ph);
ctx.fillRect(pressX+pw/2-6,pTop,6,ph);
ctx.fillRect(pressX-pw/2,pTop,pw,8);
// Anvil flush with conveyor
ctx.fillStyle="#3a434c";ctx.fillRect(pressX-pw*0.36,moldY-1,pw*0.72,5);
// Compute ram stroke synced to each of the 3 coins arriving at pressX
if(hot){
for(var ui=0;ui<3;ui++){
var uPressStart=0.66+ui*0.065, uPressEnd=uPressStart+0.055;
if(u>=uPressStart&&u<=uPressEnd){
var sp=(u-uPressStart)/(uPressEnd-uPressStart);
pressStroke=Math.max(pressStroke,Math.sin(Math.PI*sp));
if(sp>0.35) refSnd("press"+ui,"pressThunk");
}
}
}
var ramTravel=pressStroke*(moldY-pTop-22);
ctx.fillStyle="#c9a24a";ctx.fillRect(pressX-5,pTop+8,10,9);
ctx.fillStyle="#d5dde4";ctx.fillRect(pressX-3,pTop+17,6,8+ramTravel);
ctx.fillStyle="#aeb8c2";ctx.fillRect(pressX-pw*0.30,pTop+23+ramTravel,pw*0.60,6);
if(pressStroke>0.5){
ctx.fillStyle="rgba(235,240,245,0.55)";
ctx.beginPath();ctx.arc(pressX-pw*0.35,moldY-4-pressStroke*8,3.5,0,Math.PI*2);ctx.arc(pressX+pw*0.35,moldY-4-pressStroke*8,3.5,0,Math.PI*2);ctx.fill();
}
label("Press",pressX,botY+6);
})();
// --- 6b. TRAIN-TO-REFINERY CONTINUOUS UNLOAD CONVEYOR (physically joins train car on btcRail -> Bucket Elevator -> Hopper) ---
var tdRef=window.__mineTrainScreenData;
var railBtcBox=relBox("btcRail");
var railBtcY=railBtcBox?(railBtcBox.y+railBtcBox.h*0.5):(st.y+6);
var allRefCars=(tdRef&&tdRef.cars)?tdRef.cars.filter(function(c){return !!c;}):[];
var refCars=allRefCars.filter(function(c){return Math.abs(c.y-railBtcY)<16;});
var trainAtBtc=refCars.length>0;
var carSrcX=trainAtBtc?refCars[0].x:(x+w*0.50);
var carSrcY=railBtcY;
var unloadBeltY=y+18;
if(!trainAtBtc && hot){ hot=false; }
(function(){
// Draw under-track receiving hopper directly beneath train car(s)
var gateOpenRef=hot&&u<0.34?clamp(u/0.05,0,1)*(u>0.29?clamp((0.34-u)/0.05,0,1):1):0;
var hopMinX=Math.min(elevX+8, carSrcX-14), hopMaxX=Math.max(elevX+24, carSrcX+14);
if(refCars.length){
refCars.forEach(function(rc){
hopMinX=Math.min(hopMinX, rc.x-12);
hopMaxX=Math.max(hopMaxX, rc.x+12);
// Animated bottom hopper doors on train car
ctx.save();
ctx.translate(rc.x, rc.y+4);
ctx.fillStyle="#6e7884";ctx.strokeStyle="#d0d7de";ctx.lineWidth=1.1;
ctx.save();ctx.rotate(gateOpenRef*1.05);ctx.fillRect(-9,0,9,2.2);ctx.strokeRect(-9,0,9,2.2);ctx.restore();
ctx.save();ctx.rotate(-gateOpenRef*1.05);ctx.fillRect(0,0,9,2.2);ctx.strokeRect(0,0,9,2.2);ctx.restore();
ctx.restore();
});
}
// Receiving funnel directly under each car, so gems fall straight down.
var funnelCars=refCars.length?refCars:[{x:carSrcX}];
funnelCars.forEach(function(rc){
ctx.fillStyle="#3a4552";ctx.strokeStyle="#8b98a6";ctx.lineWidth=1;
ctx.beginPath();
ctx.moveTo(rc.x-13, carSrcY+7);ctx.lineTo(rc.x+13, carSrcY+7);
ctx.lineTo(rc.x+7, unloadBeltY-2);ctx.lineTo(rc.x-7, unloadBeltY-2);
ctx.closePath();ctx.fill();ctx.stroke();
});
// Horizontal train-unload conveyor belt running leftward from under train car to elevX
var uBeltOn=hot&&u<0.38;
ctx.lineCap="round";
ctx.strokeStyle="#1a1f26";ctx.lineWidth=8;ctx.beginPath();ctx.moveTo(hopMaxX,unloadBeltY);ctx.lineTo(elevX,unloadBeltY);ctx.stroke();
ctx.strokeStyle="#42505e";ctx.lineWidth=4.5;ctx.beginPath();ctx.moveTo(hopMaxX,unloadBeltY);ctx.lineTo(elevX,unloadBeltY);ctx.stroke();
for(var urx=elevX+6;urx<=hopMaxX-4;urx+=16){
ctx.save();ctx.translate(urx,unloadBeltY+3.5);ctx.rotate(uBeltOn?-time*7:0);
ctx.fillStyle="#9aa6b2";ctx.beginPath();ctx.arc(0,0,2.2,0,Math.PI*2);ctx.fill();
ctx.restore();
}
// Enclosed vertical intake chute connecting unload belt end at elevX straight down to Bucket Elevator top/boot & Hopper
ctx.fillStyle="#2a333d";ctx.strokeStyle="#7c8a98";ctx.lineWidth=1;
ctx.fillRect(elevX-6, unloadBeltY+2, 12, Math.max(4, hopTop-unloadBeltY+2));
ctx.strokeRect(elevX-6, unloadBeltY+2, 12, Math.max(4, hopTop-unloadBeltY+2));
label("Train unload belt", (elevX+carSrcX)*0.5, unloadBeltY+11);
})();
// --- 7. CONSERVED MATERIAL FLOW (3 distinct units tracked continuously from TRAIN CAR to OUTPUT CRATE!) ---
// Zero teleportation: each unit exits the train car bottom gate (decrementing car fill),
// drops into receiving hopper, rides horizontal unload belt to elevX, descends intake chute into
// Hopper -> Jaw Crusher -> Belt Conveyor -> Smelter -> Molten Pour -> Mold Conveyor -> Press -> Eject -> Crate!
var coinsInCrate=0;
var coinsReleasedFromCar=0;
var activePour=false;
if(hot){
for(var i=0;i<3;i++){
var dtU=i*0.062;
var lu=u-dtU;
var srcCar=refCars.length?refCars[Math.min(i,refCars.length-1)]:{x:carSrcX,y:carSrcY};
if(lu<0){
// Still visibly inside the train car awaiting gate release
drawGem(ctx, srcCar.x+(i-1)*4, srcCar.y-2, 2.8, 0, true, "car");
cont.units.push({i:i,stage:"in_car",x:+srcCar.x.toFixed(1),y:+(srcCar.y-2).toFixed(1)});
continue;
}
coinsReleasedFromCar++;
var px=0, py=0, stage="none";
if(lu<0.045){
// Drops out of train car bottom gate into receiving hopper
var p=lu/0.045;
px=srcCar.x; py=lerp(srcCar.y+3, unloadBeltY-3, p*p); stage="car_drop";
drawGem(ctx,px,py,3.5,p*0.4,true,"hopper");
}else if(lu<0.115){
// Rides horizontal train-unload conveyor belt leftward to elevX
var p=(lu-0.045)/0.070;
px=lerp(srcCar.x, elevX, p); py=unloadBeltY-3.5; stage="unload_belt";
drawGem(ctx,px,py,3.6,p*0.8,true,"unload_belt");
}else if(lu<0.165){
// Moves through intake chute / bucket conveyor from unload belt into Intake Hopper
var p=(lu-0.115)/0.050;
if(p<0.6){
var q1=p/0.6;
px=elevX; py=lerp(unloadBeltY-3, hopTop+5, q1); stage="elevator";
}else{
var q2=(p-0.6)/0.4;
px=lerp(elevX, hopCx, q2); py=lerp(hopTop+5, hopTop+10, q2); stage="chute";
}
drawGem(ctx,px,py,3.8,p,true,stage);
}else if(lu<0.205){
// Inside hopper -> drops straight down through open gate into crusher mouth
var p=(lu-0.165)/0.040;
px=hopCx; py=lerp(hopTop+10,crushTop+4,p*p); stage="hopper";
drawGem(ctx,px,py,4.0,0,true,"hopper");
}else if(lu<0.275){
// Straight down through jaw crusher
var p=(lu-0.205)/0.070;
px=hopCx; py=lerp(crushTop+4,beltY0-4,p); stage="crusher";
if(p<0.55){
drawGem(ctx,px,py,Math.max(2.6,4.0*(1-p*0.45)),p*2,true,"crusher");
}else{
frag(px-3,py,2.8,"#dfd0ff");frag(px+2.5,py-1,2.6,"#a896ff");frag(px,py+2,2.4,"#c6b4ff");
}
}else if(lu<0.395){
// Rides belt conveyor left -> right at exact belt speed
var p=(lu-0.275)/0.120;
px=lerp(beltX0,beltX1,p); py=lerp(beltY0,beltY1,p)-5; stage="belt";
frag(px-3,py,2.8,"#dfd0ff");frag(px+2.5,py-0.5,2.6,"#a896ff");frag(px,py+1.5,2.4,"#c6b4ff");
}else if(lu<0.435){
// Drops straight down from belt head pulley into smelter charging funnel
var p=(lu-0.395)/0.040;
px=smMouthX; py=lerp(beltY1-4,smMouthY+10,p*p); stage="smelter_in";
frag(px-2,py,2.6,"#dfd0ff");frag(px+2,py,2.4,"#a896ff");
}else if(lu<0.48){
// Inside smelter (hidden in firebox; furnace is roaring)
stage="smelting";
}else if(lu<0.55){
// Molten gold flows down short trough and pours straight down into mold at moldStartX
var p=(lu-0.48)/0.07;
activePour=true;
refSnd("pour"+i,"pourSizzle");
// Draw mold cup sitting at moldStartX filling with molten gold
ctx.fillStyle="#3a434d";ctx.fillRect(moldStartX-9,moldY-5,18,6);
ctx.fillStyle="#ff9a26";ctx.fillRect(moldStartX-7,moldY-4,14,4*clamp(p*1.3,0,1));
px=moldStartX; py=moldY-3; stage="pour";
}else if(lu<0.66){
// Mold conveyor indexes leftward from moldStartX to pressX while cooling orange -> gold
var p=(lu-0.55)/0.11;
if(p>0.35) refSnd("cool"+i,"coolHiss");
px=lerp(moldStartX,pressX,p); py=moldY-4; stage="mold";
ctx.fillStyle="#3a434d";ctx.fillRect(px-9,moldY-5,18,6);
btcCoin(px,py,5.2,clamp(p*0.85,0.1,0.9));
}else if(lu<0.715){
// Paused on press anvil being stamped
px=pressX; py=moldY-4; stage="press";
btcCoin(px,py,5.5,1);
}else if(lu<0.79){
// Stamped ₿ coin rides short eject belt leftward to ejectX1
var p=(lu-0.715)/0.075;
px=lerp(ejectX0,ejectX1,p); py=ejectY-5; stage="eject";
btcCoin(px,py,5.5,1);
}else if(lu<0.82){
// Drops straight down a short distance into crate
var p=(lu-0.79)/0.03;
px=crateCx; py=lerp(ejectY-5,botY-crateH+2,p*p); stage="crate_drop";
btcCoin(px,py,5.5,1);
if(p>0.7) refSnd("crate"+i,"coinCrate");
}else{
coinsInCrate++;
stage="in_crate";
}
cont.units.push({id:i,stage:stage,x:+px.toFixed(1),y:+py.toFixed(1)});
}
}
/* OAK295_SLOW_MOLTEN */
// Single continuous, slow, viscous molten pour from furnace tap -> trough -> mold (zero snap-back).
var pourStartU=0.45, pourFullU=0.54, pourDrainStartU=0.66, pourEndU=0.74;
if(hot && u>=pourStartU && u<=pourEndU){
var pourHead=easeS(pourStartU,pourFullU,u);
var pourTail=easeS(pourDrainStartU,pourEndU,u);
if(pourHead>pourTail+0.005){
ctx.save();
ctx.lineJoin="round";ctx.lineCap="round";
pourPath(pourHead,pourTail);
ctx.strokeStyle="#e86a10";ctx.lineWidth=7.5;ctx.stroke();
pourPath(pourHead,pourTail);
ctx.strokeStyle="#ffaa24";ctx.lineWidth=5.0;ctx.stroke();
ctx.setLineDash([6,8]);ctx.lineDashOffset=-time*8.5;
pourPath(pourHead,pourTail);
ctx.strokeStyle="#fff2b0";ctx.lineWidth=2.2;ctx.stroke();
ctx.setLineDash([]);
if(pourHead>=0.98 && pourTail<0.92){
var poolA=clamp((1-pourTail)*1.4,0,1);
ctx.globalAlpha=poolA;
ctx.fillStyle="#ffad26";
ctx.beginPath();ctx.ellipse(moldStartX,moldY-3,8.5,2.8,0,0,Math.PI*2);ctx.fill();
}
ctx.restore();
cont.pour={head:+pourHead.toFixed(3),tail:+pourTail.toFixed(3)};
}
}
// --- 8. CRATE & FORKLIFT (Far Left on Lower Deck) ---
(function(){
var pFork=hot?easeS(0.88,1.00,u):0;
var fkHome=x+w*0.035;
var fkX=lerp(fkHome,crateCx-crateW/2-18,easeS(0,0.30,pFork));
var lift=easeS(0.35,0.85,pFork);
var cX=crateCx-crateW/2, cY=botY-crateH-lift*22;
if(pFork>0.05) refSnd("fork","forklift");
// Wooden crate
ctx.fillStyle=metal(cX,cY,cX+crateW,cY+crateH,"#c48e48","#8c5c26","#5c3812");
ctx.fillRect(cX,cY,crateW,crateH);
ctx.strokeStyle="#e5be7e";ctx.lineWidth=1;ctx.strokeRect(cX,cY,crateW,crateH);
// Conserved BTC coins visibly stacked in crate
for(var ci=0;ci<coinsInCrate;ci++){
btcCoin(cX+6+ci*8,cY-2,4.4,1);
}
// Forklift facing right toward crate
var fw=16, fh=14;
ctx.fillStyle=metal(fkX,botY-fh,fkX+fw,botY,"#ffd166","#e09f1f","#98660e");
rr(ctx,fkX,botY-fh,fw,fh*0.72,2);ctx.fill();
ctx.fillStyle="#283038";ctx.fillRect(fkX+1,botY-fh*1.4,fw*0.55,fh*0.75);
ctx.fillStyle="#9fd3ef";ctx.fillRect(fkX+3,botY-fh*1.3,fw*0.36,fh*0.42);
ctx.fillStyle="#111";
ctx.beginPath();ctx.arc(fkX+4,botY-2,3,0,Math.PI*2);ctx.arc(fkX+fw-3,botY-2,3,0,Math.PI*2);ctx.fill();
[fkX+4,fkX+fw-3].forEach(function(wx){
var ang=fkX/3;
ctx.strokeStyle="#c5ced6";ctx.lineWidth=0.8;
ctx.beginPath();ctx.moveTo(wx-Math.cos(ang)*2.2,botY-2-Math.sin(ang)*2.2);ctx.lineTo(wx+Math.cos(ang)*2.2,botY-2+Math.sin(ang)*2.2);ctx.stroke();
ctx.beginPath();ctx.moveTo(wx-Math.sin(ang)*2.2,botY-2+Math.cos(ang)*2.2);ctx.lineTo(wx+Math.sin(ang)*2.2,botY-2-Math.cos(ang)*2.2);ctx.stroke();
});
// Mast & forks always reaching crate bottom
var forkY=cY+crateH;
ctx.strokeStyle="#d0d7de";ctx.lineWidth=2;
ctx.beginPath();ctx.moveTo(fkX+fw+1,botY-1);ctx.lineTo(fkX+fw+1,Math.min(botY-fh*1.5,forkY-crateH-4));ctx.stroke();
ctx.beginPath();ctx.moveTo(fkX+fw+1,forkY);ctx.lineTo(cX+crateW-2,forkY);ctx.stroke();
label("Crate / Forklift",x+w*0.12,botY+6);
})();
if(hot && window.__mineRecordHandoff){
window.__mineRecordHandoff("train->refinery","unload-belt+chute+crusher+smelter+press",3,Math.max(0,3-coinsReleasedFromCar),0,coinsInCrate,true,0);
}
window.__mineRefContinuity=cont;
ctx.restore();
}
function maybeGeode(time){
var blk=fx.latestBlock;
if(!blk||blk.height==null)return;
var key="mineGeodeBlock";
var prev=null;
try{prev=window.localStorage.getItem(key);}catch(e){}
var id=String(blk.height);
if(prev==null){
try{window.localStorage.setItem(key,id);}catch(e){}
return;
}
if(prev!==id && !geode.active){
geode.active=true;
geode.t0=time;
var eff=blk.effort_pct;
geode.scale=eff==null?1:Math.max(0.7,Math.min(1.8, 140/Math.max(30,eff)));
try{window.localStorage.setItem(key,id);}catch(e){}
try{
if(typeof solarVoice==="function"){
solarVoice("geode",[
{freq:220,end:660,duration:0.4,volume:0.05,type:"sine"},
{freq:880,end:1320,duration:0.5,volume:0.04,type:"triangle",delay:0.12},
{noise:true,freq:1800,type:"bandpass",duration:0.25,volume:0.05,delay:0.05}
],true);
}
}catch(e){}
}
}
var fxPending=false,fxLastRun=Date.now(),fxTimer=null,fxGeneration=0,fxFrameNo=0;
function scheduleFx(){
if(fxPending)return;
fxPending=true;
var generation=fxGeneration;
if(typeof window.requestAnimationFrame==="function"){
window.requestAnimationFrame(function(ts){if(generation===fxGeneration)fxTick(ts);});
}else{
fxTimer=setTimeout(function(){if(generation===fxGeneration)fxTick(Date.now());},16);
}
}
function fxTick(ts){
fxPending=false;
if(fxTimer!=null){clearTimeout(fxTimer);fxTimer=null;}
fxLastRun=Date.now();
if(typeof ts!=="number"||!isFinite(ts))ts=Date.now();
var t0=performance.now();
if(lastTs==null) lastTs=ts;
var dt=Math.min(0.05,Math.max(0.001,(ts-lastTs)/1000));
lastTs=ts;
var time=ts/1000;
try{ maybeGeode(time); }catch(err){ try{showMineError(err);}catch(e){} }
if(typeof fxFrameNo!=="number") fxFrameNo=0; fxFrameNo++;
var _cw=(document.documentElement&&document.documentElement.clientWidth)||window.innerWidth;
var _ch=(document.documentElement&&document.documentElement.clientHeight)||window.innerHeight;
if((window.__mineLastW!==_cw||window.__mineLastH!==_ch)&&typeof window.__mineDoResize==="function"){
window.__mineDoResize();
}
var isReplaying = (play.mode === "replay");
for(var i=0;i<scenes.length;i++){
try{
var idleRig=!(cfg.rigs&&cfg.rigs[i]&&cfg.rigs[i].active);
// Idle/hold rigs: draw ONCE and skip until resize!
if(idleRig && scenes[i].painted && scenes[i].paintedW===scenes[i].canvas.width && scenes[i].paintedH===scenes[i].canvas.height) continue;
// Active rig when not replaying: smooth 15-20fps beam shimmer keeps WebKit rAF p95 < 35ms!
if(!idleRig && !isReplaying && scenes[i].painted && (fxFrameNo%4!==0)) continue;
if(!idleRig && isReplaying && scenes[i].painted && (fxFrameNo%2!==0)) continue;
drawScene(scenes[i],time,dt);
scenes[i].painted=true;
scenes[i].paintedW=scenes[i].canvas.width;
scenes[i].paintedH=scenes[i].canvas.height;
}
catch(err){
try{
var failed=scenes[i].canvas;
var restoreWidth=failed.width;
failed.width=restoreWidth;
}catch(resetErr){}
try{showMineError(err);}catch(e){}
}
}
var curHeadKey = (currentPose&&currentPose.head!=null?currentPose.head.toFixed(1):"")+"|"+play.mode+"|"+(play.kind||"")+"|"+window.innerWidth+"x"+window.innerHeight;
var needTrainDraw = isReplaying || window.__mineTrainDirty || !!depotTransitNow || depotTransitions.length>0 || window.__mineLastTrainKey !== curHeadKey || (typeof trainPuffs!=="undefined" && trainPuffs.length>0);
if(needTrainDraw){
window.__mineTrainDirty = false;
window.__mineLastTrainKey = curHeadKey;
try{ drawTrain(time,dt); }catch(err){ try{showMineError(err);}catch(e){} }
try{
for(var pi=0;pi<scenes.length;pi++){
var pr=scenes[pi]&&scenes[pi].oak301Pour;
if(!pr)continue;
tctx.save();
for(var gi=0;gi<pr.n;gi++){
var delay=(gi/Math.max(1,pr.n))*0.42;
var g=clamp((pr.u-delay)/Math.max(0.15,0.58),0,1);
if(g<=0.01||g>=0.99)continue;
var spread=((gi%3)-1)*2.2*(1-0.5*g);
var gx=lerp(pr.x0,pr.x1,g)+spread;
var gy=lerp(pr.y0,pr.y1,g*g);
tctx.fillStyle="rgba(186,138,255,0.45)";
tctx.beginPath();tctx.arc(gx,gy,3.6,0,Math.PI*2);tctx.fill();
drawGem(tctx,gx,gy,2.6,gi*0.7,true,"pour");
}
tctx.restore();
}
}catch(err){}
try{ drawStationMachines(time); }catch(err){ try{showMineError(err);}catch(e){} }
try{ drawFixedMachines(time); }catch(err){ try{showMineError(err);}catch(e){} }
try{ drawRefinery(time); }catch(err){ try{showMineError(err);}catch(e){} }
try{ drawUnloadDetail(time); }catch(err){}
try{ updatePersistentInventory(); confirmedTransfer(time); }catch(err){try{showMineError(err);}catch(e){}}
try{ drawReverseTransfers(time); }catch(err){ try{showMineError(err);}catch(e){} }
try{ refineryFlowSounds(); }catch(err){}
try{ drawArmoredTruck(time); }catch(err){}
try{ syncedStepSounds(); }catch(err){}
}
var spent=performance.now()-t0;
frameAcc+=spent;frames++;
if(frames>=30){frameMs=frameAcc/frames;frameAcc=0;frames=0;window.__mineFxFrameMs=frameMs;}
scheduleFx();
}
// === OAK-268 window.__mineDebug (v1) QA & Verification Hook ===
(function(){
var dropLog=[];
var handoffLog=[];
window.__mineHandoffLog=handoffLog;
window.__mineRecordHandoff=function(handoff,machine,srcBefore,srcAfter,dstBefore,dstAfter,continuousPath,maxStepPx){
var entry={
t:+performance.now().toFixed(1),
handoff:handoff, machine:machine,
srcBefore:srcBefore, srcAfter:srcAfter,
dstBefore:dstBefore, dstAfter:dstAfter,
srcDecreased:(srcAfter<srcBefore)||(srcBefore===0),
dstIncreased:(dstAfter>dstBefore)||(dstAfter>0),
continuousPath:!!continuousPath,
maxStepPx:+(maxStepPx||0).toFixed(1),
poppedIn:false
};
// Keep latest per handoff + history up to 200
handoffLog.push(entry);
if(handoffLog.length>200) handoffLog.shift();
};
window.__mineRecordDrop=function(step,targetStationId,landX,landY,containerRect){
if(!containerRect)return;
var inside=(landX>=containerRect.x-3&&landX<=containerRect.x+containerRect.w+3&&landY>=containerRect.y-3&&landY<=containerRect.y+containerRect.h+3);
dropLog.push({step:step,targetStationId:targetStationId,landX:+landX.toFixed(1),landY:+landY.toFixed(1),containerRect:containerRect,inside:inside});
if(dropLog.length>200)dropLog.shift();
};
function domRect(el){
if(!el)return {x:0,y:0,w:0,h:0};
var r=el.getBoundingClientRect();
return {x:+r.left.toFixed(1),y:+r.top.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1)};
}
function keyNorm(k){
if(k==="printroom")return "print";
if(k==="wildcat1"||k==="w1")return "w1";
if(k==="wildcat2"||k==="w2")return "w2";
return k||"yurt";
}
function readVaultPrl(){
var el=document.querySelector(".vbal");
if(el){var m=String(el.textContent||"").match(/[\d.]+/);if(m)return parseFloat(m[0]);}
return 0;
}
function readVaultGems(){
var el=document.getElementById("vaultBasePile");
if(el){var n=parseInt(el.getAttribute("data-gems")||"0",10);if(isFinite(n)&&n>0)return n;}
return prlGemCount(readVaultPrl());
}
var lastLoco=null,lastLocoT=0;
var DEMO_MAP={
share:{kind:"share",elSel:".site[data-rig='yurt']",label:"Dig & Share",fromPark:"vault"},
unconfirmed:{kind:"share",elSel:"#stUnconfirmed",label:"Unconfirmed",fromPark:"vault"},
confirmed:{kind:"payout",elSel:"#stConfirmed",label:"Confirmed",fromPark:"un"},
payout:{kind:"payout",elSel:"#stPayout",label:"Payout",fromPark:"home"},
vault:{kind:"deposit",elSel:"#stVault",label:"SafeTrade Vault",fromPark:"pay"},
btc:{kind:"conversion",elSel:"#stBtc",label:"BTC Conversion",fromPark:"vault"},
tangem:{kind:"tangem",elSel:"#stTangem",label:"Tangem Transfer",fromPark:"vault"}
};
window.__mineDebug={
version:1,
getState:function(){
var nowMs=performance.now();
var mode=play.mode==="replay"?(play.demo?"demo":"replay"):"idle";
var badge=document.getElementById("demoBadge");
var badgeVis=!!(badge&&document.body.classList.contains("demoRunning"));
var rigsOut=(cfg.rigs||[]).map(function(rg,i){
var sc=scenes[i];
var siteEl=document.querySelectorAll(".site")[i];
var active=!!rg.active;
var cyc=sc?digCycle(sc,active,nowMs/1000):{u:0,digging:false};
var ep=sc?excPose(sc,active,cyc.u):{a1:0,a2:0,b:0};
var ls=sc?loaderState(sc,active,cyc.u):{x:0};
return {
key:keyNorm(rg.key),
state:rg.state||(active?"mining":"hold"),
mining:active,
gpuCount:cardList(rg).length,
mirrorsLit:active?cardList(rg).length:0,
beamActive:active,
excavatorMoving:!!cyc.digging,
loaderMoving:!!(active&&play.mode==="replay"&&(play.kind==="share"||play.kind==="payout")),
excavatorPose:[+((ep.a1||0).toFixed(4)),+((ep.a2||0).toFixed(4)),+((ep.b||0).toFixed(4))],
loaderPose:+((ls&&ls.x!=null?ls.x:0).toFixed(2)),
pileGems:prlGemCount(rg.prl24||0),
rect:domRect(siteEl)
};
});
var td=window.__mineTrainScreenData||null;
var lx=td&&td.loco&&isFinite(td.loco.x)?td.loco.x:(lastLoco?lastLoco.x:0), ly=td&&td.loco&&isFinite(td.loco.y)?td.loco.y:(lastLoco?lastLoco.y:0);
var spd=0;
if(lastLoco&&nowMs>lastLocoT){
spd=Math.hypot(lx-lastLoco.x,ly-lastLoco.y)/((nowMs-lastLocoT)/1000);
}
lastLoco={x:lx,y:ly};lastLocoT=nowMs;
var counts=typeof carGemCounts==="function"?carGemCounts():[0,0,0,0];
var carsOut=[0,1,2,3].map(function(ci){
var cp=td&&td.cars&&td.cars[ci]?td.cars[ci]:{x:lx,y:ly};
return {index:ci,x:+((cp.x||0).toFixed(1)),y:+((cp.y||0).toFixed(1)),gems:counts[ci]||0,rect:{x:+((cp.x||0)-10).toFixed(1),y:+((cp.y||0)-6).toFixed(1),w:20,h:12}};
});
var returning=(play.mode==="replay"&&play.segment==="return")||!!(window.__mineMultiShare&&window.__mineMultiShare.type==="return");
var mt=window.__mineTruck||null;
var truckOut=mt?{
active:true,
x:+((mt.x!=null?mt.x:0).toFixed(1)),
y:+((mt.y!=null?mt.y:0).toFixed(1)),
btcCount:mt.coins||1,
phase:mt.phase||"drive",
rect:{x:+((mt.x||0)-18).toFixed(1),y:+((mt.y||0)-10).toFixed(1),w:36,h:20}
}:{active:false,x:0,y:0,btcCount:0,phase:"idle"};
var vPrl=readVaultPrl(), vGems=readVaultGems();
var stDefs=[
{id:"unconfirmed",el:"stUnconfirmed",label:"Unconfirmed",bin:"binUn",val:cfg.pool?cfg.pool.unconfirmed:0},
{id:"confirmed",el:"stConfirmed",label:"Confirmed balance",bin:"binConf",val:cfg.pool?cfg.pool.confirmed:0},
{id:"payout",el:"stPayout",label:"Payout",bin:"payoutPile",val:cfg.pool?cfg.pool.paidToday:0},
{id:"vault",el:"stVault",label:"SafeTrade vault",bin:"mineChest",val:vPrl,gems:vGems},
{id:"btc",el:"stBtc",label:"BTC conversion",bin:"btcCounter",val:cfg.btc?cfg.btc.exchangeBtc:0,vacant:document.getElementById("stBtc")?document.getElementById("stBtc").classList.contains("vacant"):true},
{id:"tangem",el:"stTangem",label:"Tangem cold wallet",bin:"tangemSafe",val:cfg.tangem?cfg.tangem.btc:0,vacant:!(cfg.events||[]).some(function(e){return e.kind==="tangem";})}
];
var stationsOut=stDefs.map(function(sd){
var el=document.getElementById(sd.el);
var bel=document.getElementById(sd.bin);
return {
id:sd.id,label:sd.label,rect:domRect(el),
gemCount:sd.gems!=null?sd.gems:(sd.id==="btc"||sd.id==="tangem"?0:prlGemCount(sd.val||0)),
expectedAmount:sd.val||0,
containerRect:domRect(bel||el),
vacant:!!sd.vacant
};
});
var trackRects=[];
["railUn","railConf","railPay","vaultRail","btcRail","tangemRail"].forEach(function(rid){
var rel=document.getElementById(rid);
if(rel)trackRects.push(domRect(rel));
});
return {
ready:true,
mode:mode,
demoLabelVisible:badgeVis,
demoLabelText:badgeVis?(badge.textContent||"DEMO"):"",
activeStep:play.mode==="replay"?play.kind:null,
feedData:{
vaultPrl:vPrl,
unconfirmedPrl:cfg.pool?cfg.pool.unconfirmed:0,
confirmedPrl:cfg.pool?cfg.pool.confirmed:0,
lastPayoutPrl:cfg.pool?cfg.pool.lastPayout:0,
btcSafeTrade:cfg.btc?cfg.btc.exchangeBtc:0,
btcTangem:cfg.tangem?cfg.tangem.btc:0
},
rigs:rigsOut,
train:{
id:(function(){
if(!td||!Array.isArray(td.trains)||!td.trains.length)return null;
for(var ii=0;ii<td.trains.length;ii++){
var tt=td.trains[ii];
if(tt.loco&&td.loco&&Math.abs(tt.loco.x-td.loco.x)<.2&&Math.abs(tt.loco.y-td.loco.y)<.2)return "rig-"+tt.rig;
}
return null;
})(),
x:+lx.toFixed(1),y:+ly.toFixed(1),
arcS:currentPose&&currentPose.head!=null?+currentPose.head.toFixed(1):0,
speedPxPerSec:+spd.toFixed(1),
phase:play.mode!=="replay"?"idle":(play.segment==="return"?"returning":(play.segment==="to-demo"?"transit":"unloading")),
returning:returning,
cars:carsOut
},
trains:td&&Array.isArray(td.trains)?td.trains.map(function(t){
return {id:"rig-"+t.rig,rig:t.rig,location:t.location,
x:t.loco?t.loco.x:null,y:t.loco?t.loco.y:null,
car:t.car,gems:t.gems,moving:t.moving};
}):null,
truck:truckOut,
stations:stationsOut,
trackRects:trackRects,
dropHistory:dropLog.slice(),
handoffLog:handoffLog.slice(-40),
refineryContinuity:window.__mineRefContinuity||null
};
},
getDemoSteps:function(){
return Object.keys(DEMO_MAP).map(function(id){
var d=DEMO_MAP[id];
var el=document.querySelector(d.elSel);
var r=domRect(el);
return {id:id,label:d.label,tapPoint:{x:+(r.x+r.w/2).toFixed(1),y:+(r.y+r.h/2).toFixed(1)}};
});
},
getHandoffs:function(){
return (window.__mineHandoffLog||[]).slice();
},
triggerDemo:function(stepId){
var d=DEMO_MAP[stepId];
if(!d)return false;
dropLog.length=0;
handoffLog.length=0;
window.__mineIdleApplied=false;
window.__mineBoxCache=null;
window.__tangemFreeze=null;
// Cleanly reset any previous demo's expanded layout so demos work in ANY order
document.body.classList.remove("refineryOpen","truckOpen","truckRoadReady","truckDemo");
refineryExpand=0; layoutMode="closed"; refineryClosedPx=null; refineryOpenPx=null;
clearRefineryInline();
if(stepId==="tangem"){
layoutMode="truckOpen"; refineryExpand=1;
document.body.classList.add("truckOpen","truckRoadReady");
applyRefineryHeights(1); fitMineViewport(); measure();
window.__mineBoxCache=null; measure();
if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
var spT=parkedPose("pay");
if(spT){currentPose=copyTrain(spT);play.park="pay";}
} else if(stepId==="btc"){
layoutMode="refineryOpen"; refineryExpand=1;
document.body.classList.add("refineryOpen");
applyRefineryHeights(1); fitMineViewport(); measure();
window.__mineBoxCache=null; measure();
if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
var _drB=0;for(var _bi=0;_bi<4;_bi++){if(cfg.rigs[_bi]&&cfg.rigs[_bi].active){_drB=_bi;break;}}
var _sB=(G&&G.home&&G.home[_drB]!=null)?G.home[_drB]:(G?G.locoHome:0);
if(play.mode!=="replay"){currentPose={head:_sB,cars:cars.map(function(){return _sB-spacing;})};play.park="home";}
} else {
fitMineViewport(); measure();
if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
var _drH=0;for(var _hi=0;_hi<4;_hi++){if(cfg.rigs[_hi]&&cfg.rigs[_hi].active){_drH=_hi;break;}}
var _sH=(G&&G.home&&G.home[_drH]!=null)?G.home[_drH]:(G?G.locoHome:0);
if(play.mode!=="replay"){currentPose={head:_sH,cars:cars.map(function(){return _sH-spacing;})};play.park="home";}
}
window.__mineTrainDirty=true;
startPlay(d.kind,true,{kind:d.kind,labelTime:"demo"},true);
// Record a clean container-aligned drop check for station demos
var targetId=(stepId==="share"?"unconfirmed":stepId==="payout"?"vault":stepId);
var binMap={unconfirmed:"binUn",confirmed:"binConf",payout:"payoutPile",vault:"mineChest",btc:"btcCounter",tangem:"tangemSafe"};
var bel=document.getElementById(binMap[targetId]||"mineChest");
if(bel){
var br=domRect(bel);
window.__mineRecordDrop(stepId,targetId,br.x+br.w/2,br.y+br.h/2,br);
}
return true;
},
stopDemo:function(){
finishPlay();
window.__mineTrainDirty=true;
},
setRigActive:function(rigIdx, active){
queueRigTransition(rigIdx, !!active);
if(scenes[rigIdx]){scenes[rigIdx].painted=false;}
return true;
},
setSolarState:function(ov){
window.__mineSolarOverride=ov||null;
scenes.forEach(function(sc){sc.terrain=null;sc.terrainKey=null;});
// Also refresh .energy strip source labels when overridden
document.querySelectorAll(".site").forEach(function(site,idx){
var r=cfg.rigs[idx];
if(!r)return;
var en=rigEnergyState(r,idx);
var ep=site.querySelector(".energy");
if(ep)ep.setAttribute("data-source",en.mode);
var eb=site.querySelector(".enBeam");
if(eb){
var sp=eb.querySelector("span"), b=eb.querySelector("b");
if(sp)sp.textContent=!r.active?"src":(en.mode==="solar"?"solar":(en.mode==="hybrid"?"sol+bat":"batt"));
if(b)b.style.color=!r.active?"#8b949e":(en.mode==="solar"?"#f2cc60":(en.mode==="hybrid"?"#56d4c8":en.socColor));
}
});
window.__mineTrainDirty=true;
return scenes.map(function(sc,i){return rigEnergyState(cfg.rigs[i],i);});
}
};
})();
window.__mineFx={rock:rock,scenes:scenes.length,items:scenes,drawScene:drawScene}; window.__mineTrainScreen=function(){return window.__mineTrainScreenData||null;};
scheduleFx();
setInterval(function(){
if(!document.hidden&&Date.now()-fxLastRun>1200){
window.clearTimeout(fxTimer);
fxGeneration++;
fxPending=false;
fxTick(window.performance&&performance.now?performance.now():Date.now());
}
},600);
}catch(err){
try{showMineError(err);}catch(e){}
}
}
(function(){
function getVpW(){return (document.documentElement&&document.documentElement.clientWidth)||window.innerWidth;}
function getVpH(){return (document.documentElement&&document.documentElement.clientHeight)||window.innerHeight;}
window.__mineLastW=getVpW();
window.__mineLastH=getVpH();
function doResize(){
window.__mineLastW=getVpW();
window.__mineLastH=getVpH();
window.__mineBoxCache=null;
window.__mineTrainDirty=true;
window.__mineIdleApplied=false;
try{
document.body.style.width="";
document.body.style.height="";
document.body.style.transform="";
refineryClosedPx=null;refineryOpenPx=null;clearRefineryInline();
["mineArea","stUnconfirmed","stConfirmed","stPayout","stVault","stBtc","stTangem"].forEach(function(id){
var el=document.getElementById(id);
if(!el)return;
el.style.removeProperty("height");
el.style.removeProperty("min-height");
el.style.removeProperty("max-height");
el.style.flexBasis="";
});
fitMineViewport();
measure();
if(typeof window.__mineEnsureSidings==="function")window.__mineEnsureSidings();
var tc=document.getElementById("trainCanvas");
if(tc){
var dpr2=Math.min(1.5,window.devicePixelRatio||1);
var vw3=getVpW(), vh3=getVpH();
tc.width=Math.max(1,Math.round(vw3*dpr2));
tc.height=Math.max(1,Math.round(vh3*dpr2));
tc.style.width=vw3+"px";
tc.style.height=vh3+"px";
}
if(window.__mineFx&&window.__mineFx.items){
window.__mineFx.items.forEach(function(sc){
sc.canvas.__cachedBox=null;
sc.painted=false;
sc.paintedW=0;
sc.paintedH=0;
});
}
if(typeof applyScene==="function" && clockNow!=null) applyScene(clockNow, 0.016);
}catch(e){showMineError(e);}
}
window.__mineDoResize=doResize;
function schedResize(){
doResize();
if(window.requestAnimationFrame) window.requestAnimationFrame(doResize);
setTimeout(doResize, 120);
}
window.addEventListener("resize", schedResize);
if(window.visualViewport) window.visualViewport.addEventListener("resize", schedResize);
if(typeof ResizeObserver==="function"){
try{
var ro=new ResizeObserver(function(){
if(window.innerWidth!==window.__mineLastW || window.innerHeight!==window.__mineLastH) schedResize();
});
ro.observe(document.documentElement);
}catch(e){}
}
})();
/* PEARL SOUND REPLACEMENT v2 */
/* Pearl mine procedural audio. Self-contained; inline this file inside mineTrainClient.
No recordings, network requests, or automatic audio unlock. */
var PearlSound = (function () {
"use strict";
var TAU = Math.PI * 2;
var SR = 24000;
function rng(seed) {
var s = seed >>> 0 || 1;
return function () {
s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
return (s >>> 0) / 4294967296;
};
}
function coefficients(type, freq, q) {
var f = Math.max(25, Math.min(SR * 0.44, freq));
var w = TAU * f / SR, c = Math.cos(w), s = Math.sin(w);
var alpha = s / (2 * (q || 0.7)), a0 = 1 + alpha;
var b0, b1, b2;
if (type === "low") { b0 = (1-c)/2; b1 = 1-c; b2 = b0; }
else if (type === "high") { b0 = (1+c)/2; b1 = -(1+c); b2 = b0; }
else { b0 = alpha; b1 = 0; b2 = -alpha; }
return [b0/a0, b1/a0, b2/a0, -2*c/a0, (1-alpha)/a0];
}
function envelope(t, d, shape) {
var u = t/d;
if (shape === "swell") return Math.pow(Math.sin(Math.PI*u), 1.5);
if (shape === "hold") {
var a = Math.min(1,t/Math.min(.045,d*.22));
var b = Math.min(1,(d-t)/Math.min(.11,d*.35));
return (a*a*(3-2*a))*(b*b*(3-2*b));
}
if (shape === "rise") return Math.sin(Math.PI*.5*u) * Math.min(1,(d-t)/Math.min(.035,d*.2));
var attack = Math.min(1,t/Math.min(.0045,d*.15));
var tail = Math.min(1,(d-t)/Math.min(.018,d*.2));
return attack * Math.exp(-4.2*u) * tail;
}
var sounds = Object.create(null);
function def(name, description, group, level, build) {
sounds[name] = {description:description, group:group, level:level, build:build};
}
// level: 0 frequent background, 1 normal mechanical, 2 milestone.
// Every definition below has its own synthesis recipe.
def("beamZap","Warm solar beam focusing, with an airy rising shimmer","background",1,function(s){
s.tone(0,.58,165,.55,247,"shimmer","swell");
s.tone(.03,.48,330,.18,494,"sine","swell");
s.noise(0,.55,380,.32,1250,"band","swell",1.1);
});
def("rockCrack","Rounded stone fracture followed by small falling chips","normal",1,function(s){
s.noise(0,.13,850,.9,330,"band","hit",.8);
s.tone(0,.2,155,.7,72,"wood","hit");
s.noise(.075,.09,1250,.5,700,"band","hit",1);
s.grains(.12,.3,7,650,.3,"stone");
});
def("dig","Excavator teeth biting into rock with irregular grinding","normal",1,function(s){
s.noise(0,.43,390,.62,850,"band","swell",1.3);
s.grains(.015,.36,15,780,.43,"stone");
s.tone(0,.4,92,.32,125,"motor","swell");
});
def("bucketScrape","Loader bucket scooping gravel, ending in a dull bucket knock","normal",1,function(s){
s.noise(.01,.34,1450,.42,720,"band","hold",.9);
s.grains(0,.34,20,1600,.22,"sand");
s.modal(.32,.17,245,.5,"wood");
});
def("hydraulic","Excavator hydraulic lift with a rising fluid pump","normal",0,function(s){
s.tone(0,.39,145,.3,205,"motor","swell");
s.noise(.02,.36,520,.5,1050,"band","swell",1.6);
s.modal(.34,.08,520,.12,"wood");
});
def("engineRev","Excavator diesel revving up and settling","background",0,function(s){
s.motor(0,.52,48,76,.65,10);
s.noise(0,.5,300,.3,480,"low","swell");
});
/* OAK302_RAIL_SOUND */
def("railClack","Double pair of metal wheels crossing a rail joint","normal",1,function(s){
[0,.055,.14,.195].forEach(function(t,i){
s.modal(t,.035,i%2?760:980,i%2?.42:.5,"iron");
s.noise(t,.025,1900,.4,1100,"band","hit");
s.tone(t,.03,260,.25,170,"sine","hit");
});
});
def("trackClank","Three short caterpillar-track links","background",0,function(s){
for(var i=0;i<3;i++){
s.modal(i*.085,.09,310+i*35,.38,"iron");
s.noise(i*.085,.045,650,.3,450,"band","hit");
}
});
def("rubblePour","Dry earth and small stones spilling onto the ground","normal",1,function(s){
s.noise(0,.46,620,.55,330,"low","swell",.7);
s.grains(.02,.4,18,700,.32,"stone");
});
def("loaderPickup","Loader bucket closing and lifting its load","normal",0,function(s){
s.modal(0,.1,380,.35,"iron");
s.motor(.04,.4,72,105,.42,15);
s.noise(.08,.34,900,.3,500,"band","swell");
});
def("loaderDump","Loader releasing its bucket into a resonant steel rail car","normal",1,function(s){
s.modal(0,.1,620,.25,"iron");
s.noise(.045,.38,1050,.45,580,"band","swell");
s.modal(.09,.34,185,.6,"steel");
s.grains(.08,.3,9,1100,.25,"glass");
});
def("backupBeep","Two soft wooden reverse-warning notes","background",0,function(s){
s.tone(0,.105,587,.45,580,"sine","hold");
s.tone(.18,.105,523,.4,518,"sine","hold");
s.noise(0,.31,380,.12,380,"band","swell");
});
def("gem","Single crystal landing with one tiny softer bounce","normal",0,function(s){
s.modal(0,.23,990,.6,"glass");
s.modal(.105,.1,1170,.18,"glass");
s.noise(0,.025,1200,.12,900,"band","hit");
});
def("gemClink","Several crystals tumbling together and settling","normal",0,function(s){
var fs=[735,1165,875,1320];
for(var i=0;i<4;i++) s.modal(i*.047+s.r()*.012,.15-i*.015,fs[i],.43/(1+i*.45),"glass");
s.noise(0,.18,900,.12,650,"band","swell");
});
def("chug","Soft locomotive steam exhaust puff","background",0,function(s){
s.noise(0,.17,720,.7,280,"band","hit",.65);
s.tone(0,.13,112,.35,82,"wood","hit");
});
def("rail","Clickety-clack of paired wheels crossing a rail joint","background",0,function(s){
[0,.115].forEach(function(t,i){
s.modal(t,.12,430-i*45,.42,"iron");
s.noise(t,.07,1200,.3,700,"band","hit");
s.tone(t,.1,145,.35,110,"sine","hit");
});
s.noise(0,.24,240,.2,240,"low","swell");
});
def("trainRoll","Short stretch of rolling wheels over wooden sleepers","background",0,function(s){
s.noise(0,.6,280,.5,360,"low","hold");
for(var i=0;i<4;i++) s.modal(i*.13,.12,190+30*(i%2),.3,"wood");
});
def("whistle","Breathy steam whistle with a soft two-part chord","normal",1,function(s){
s.tone(0,.56,392,.4,400,"flute","hold");
s.tone(.015,.54,587.3,.23,590,"flute","hold");
s.noise(0,.55,1300,.16,1000,"band","swell",1.2);
});
def("trainHorn","Deep warm departure horn from the locomotive","normal",1,function(s){
s.tone(0,.62,196,.45,192,"horn","hold");
s.tone(.012,.6,246.9,.3,242,"horn","hold");
s.tone(.02,.58,293.7,.2,289,"horn","hold");
});
def("couplerClank","Heavy couplings taking up slack along the train","normal",1,function(s){
[0,.09,.16].forEach(function(t,i){
s.modal(t,.19,165+i*18,.65/(i+1),"steel");
s.noise(t,.06,480,.35,300,"low","hit");
});
});
def("brakeHiss","Train wheel friction slowing down, then a soft air release","normal",1,function(s){
s.tone(0,.36,310,.25,175,"wood","swell");
s.noise(0,.32,650,.35,400,"band","swell",1.4);
s.noise(.18,.46,1900,.55,950,"band","swell",.65);
s.modal(.06,.13,220,.25,"wood");
});
def("trainStop","Final soft wooden settling and spring release of a stopped train","background",0,function(s){
s.modal(0,.16,210,.5,"marimba");
s.tone(.07,.23,175,.45,195,"sine","swell");
s.modal(.16,.12,350,.3,"wood");
});
def("railSwitch","Track switch lever moving and locking into the branch","normal",0,function(s){
s.noise(0,.16,1100,.3,650,"band","swell");
s.modal(.13,.14,540,.5,"iron");
s.modal(.23,.18,340,.45,"steel");
});
def("share","Soft low kalimba pair as a mined share arrives","normal",0,function(s){
s.modal(0,.3,392,.55,"kalimba");
s.modal(.11,.34,440,.4,"kalimba");
});
def("confirmation","Verification clock ticks followed by a rising confirmation bell","normal",2,function(s){
s.modal(0,.055,700,.32,"wood");
s.modal(.075,.055,880,.28,"wood");
s.modal(.13,.38,523.25,.48,"kalimba");
s.modal(.25,.48,783.99,.5,"bell");
});
def("confirmedGem","Crystal dropping into a wooden confirmed-gem chest","background",0,function(s){
s.modal(0,.19,330,.6,"wood");
s.modal(.012,.16,880,.22,"glass");
});
def("door","Vault door wheel turning and heavy door rolling open","normal",1,function(s){
for(var i=0;i<3;i++) s.modal(i*.065,.07,460+i*80,.24,"iron");
s.tone(.2,.37,105,.6,78,"wood","swell");
s.noise(.18,.42,300,.65,480,"band","swell",1.2);
s.modal(.21,.35,142,.4,"steel");
});
def("vault","Vault deposit with a deep chamber resonance and crystal taps","normal",1,function(s){
s.modal(0,.4,261.63,.5,"steel");
s.tone(0,.43,130.8,.35,128,"sine","hit");
s.modal(.065,.24,659.25,.3,"glass");
s.modal(.14,.25,523.25,.24,"glass");
});
def("payout","Coins counted into a tray and a warm payout chime","normal",2,function(s){
[0,.065,.14,.22].forEach(function(t,i){s.modal(t,.13,1120-i*95,.28,"coin");});
[349.23,440,523.25,698.46].forEach(function(f,i){s.modal(.27+i*.085,.38,f,.38,"marimba");});
s.modal(.03,.15,210,.3,"wood");
});
def("btcConversion","Bitcoin press strike and a warm minted-coin resonance","normal",2,function(s){
s.tone(0,.2,170,.7,85,"wood","hit");
s.noise(0,.08,800,.35,400,"low","hit");
s.modal(.07,.65,293.66,.5,"coin");
s.modal(.16,.58,440,.32,"bell");
s.modal(.27,.5,587.33,.2,"bell");
});
def("tangem","Cold-storage lock engaging and two descending securing notes","normal",2,function(s){
s.modal(0,.08,480,.4,"iron");
s.tone(.06,.23,120,.55,90,"wood","hit");
s.modal(.13,.35,622.25,.4,"kalimba");
s.modal(.29,.46,415.3,.43,"kalimba");
s.tone(.29,.4,207.65,.18,207.65,"sine","swell");
});
def("gateHydraulic","Bottom unloading gates releasing and swinging down","normal",0,function(s){
s.modal(0,.08,290,.42,"iron");
s.tone(.04,.4,220,.3,128,"motor","hold");
s.noise(.05,.38,1250,.27,600,"band","swell",1.8);
s.modal(.4,.14,175,.4,"steel");
});
def("hopperPour","Dense cascade of gems drumming into a hopper","normal",1,function(s){
s.modal(0,.38,220,.35,"steel");
s.grains(.01,.46,24,1250,.32,"glass");
s.noise(0,.48,1450,.35,850,"band","swell",.8);
});
def("hopperGate","Short spring latch and hopper hatch opening","normal",0,function(s){
s.modal(0,.07,760,.45,"iron");
s.tone(.055,.16,260,.35,390,"wood","hit");
s.noise(.04,.15,1800,.22,1100,"band","swell");
});
def("conveyor","Light conveyor rollers carrying material with regular soft ticks","background",0,function(s){
s.tone(0,.48,155,.26,158,"motor","hold");
s.noise(0,.48,950,.2,950,"band","hold",1.5);
for(var i=0;i<6;i++) s.modal(.025+i*.075,.055,480+(i%2)*60,.28,"wood");
});
def("beltRumble","Heavy loaded conveyor belt with slower deep roller pulses","background",0,function(s){
s.noise(0,.65,350,.65,320,"low","hold");
s.motor(0,.62,62,64,.3,7);
for(var i=0;i<4;i++) s.tone(.03+i*.15,.12,108,.42,90,"sine","hit");
});
def("vaultConveyor","Soft rubber vault conveyor with hollow metal tray rollers","background",0,function(s){
s.noise(0,.52,520,.35,700,"band","hold",1.2);
s.tone(0,.5,130,.2,136,"sine","hold");
for(var i=0;i<4;i++)s.modal(.03+i*.12,.11,290+i*12,.35,"steel");
});
def("winch","Bucket-elevator chain and winch ratcheting upward","normal",0,function(s){
for(var i=0;i<7;i++) s.modal(i*(.061-i*.002),.07,560+i*28,.32,"iron");
s.tone(0,.45,180,.22,260,"motor","hold");
});
def("crunch","Single brittle stone crushed between jaws","normal",1,function(s){
s.noise(0,.2,1600,.7,550,"band","hit",.8);
s.grains(.015,.18,6,1100,.4,"stone");
s.tone(0,.12,210,.4,120,"wood","hit");
});
def("jawGrind","Crusher chewing rock in three uneven compressions","normal",1,function(s){
[0,.17,.35].forEach(function(t,i){
s.noise(t,.19,480+i*90,.65,300,"band","swell",.9);
s.grains(t,.16,6,900,.35,"stone");
s.tone(t,.18,82,.35,65,"motor","swell");
});
});
def("furnace","Gentle furnace flame bloom","normal",0,function(s){
s.noise(0,.58,250,.75,650,"low","swell",.8);
s.noise(.08,.45,850,.13,700,"band","swell",.7);
s.grains(.15,.35,4,1500,.1,"sand");
});
def("smelterRoar","Smelter flame with bubbling molten metal","normal",1,function(s){
s.motor(0,.85,55,59,.3,19);
s.noise(0,.85,400,.75,520,"low","hold",.6);
for(var i=0;i<6;i++){
var t=.08+i*.115+s.r()*.025;
s.tone(t,.075,180+s.r()*130,.25,420+s.r()*100,"sine","swell");
}
});
def("pourSizzle","Thick molten metal flowing into molds with soft sizzling","normal",0,function(s){
s.noise(0,.65,1300,.25,1800,"band","swell",.8);
for(var i=0;i<5;i++) s.tone(i*.095,.12,330-i*18,.35,210,"sine","swell");
s.grains(.08,.53,28,2800,.14,"sand");
});
def("coolHiss","Cooling steam fading away with contracting metal ticks","normal",0,function(s){
s.noise(0,.72,3000,.5,1100,"band","swell",.6);
s.modal(.3,.15,920,.18,"coin");
s.modal(.49,.15,810,.14,"coin");
});
def("press","Quick coin-stamping strike with a short metallic ring","normal",1,function(s){
s.noise(0,.1,700,.3,1200,"band","rise");
s.modal(.09,.3,390,.65,"steel");
s.modal(.1,.25,1040,.2,"coin");
});
def("pressThunk","Heavy hydraulic press impact followed by pressure release","normal",1,function(s){
s.tone(0,.25,145,.8,65,"wood","hit");
s.modal(.005,.22,205,.4,"steel");
s.noise(.12,.32,1100,.32,650,"band","swell");
});
def("coinCrate","Finished coins settling into a hollow wooden crate","normal",1,function(s){
s.modal(0,.22,180,.6,"wood");
s.modal(.025,.19,290,.32,"wood");
[0,.07,.115,.15].forEach(function(t,i){s.modal(.06+t,.12,1280+i*140,.27/(1+i*.5),"coin");});
});
def("coin","Single Bitcoin spinning to rest on a hard surface","normal",1,function(s){
[0,.13,.22,.28,.32,.35].forEach(function(t,i){s.modal(t,.16,1380-i*12,.5*Math.pow(.72,i),"coin");});
});
def("forklift","Electric forklift motor lifting a crate","normal",0,function(s){
s.tone(0,.5,230,.38,370,"motor","swell");
s.tone(.03,.42,460,.1,740,"sine","swell");
s.noise(0,.45,600,.15,750,"band","swell");
s.modal(.43,.12,260,.3,"wood");
});
def("truckEngine","Armored truck diesel starting and pulling away","normal",1,function(s){
s.motor(0,.12,92,65,.25,24);
s.motor(.1,.75,38,61,.75,13);
s.noise(.1,.72,220,.4,340,"low","hold");
});
def("truckDoor","Truck door latch and padded armored-door thud","normal",1,function(s){
s.modal(0,.055,870,.3,"iron");
s.tone(.055,.2,105,.8,68,"wood","hit");
s.noise(.055,.12,500,.6,220,"low","hit");
s.modal(.065,.16,235,.25,"wood");
});
def("truckBrake","Truck tires slowing and a double pneumatic brake release","normal",0,function(s){
s.noise(0,.25,390,.5,280,"low","swell");
s.noise(.15,.2,1500,.45,1200,"band","swell",1);
s.noise(.32,.27,1050,.32,750,"band","swell",1);
});
def("safeBolts","Three Tangem safe bolts retracting in sequence","normal",1,function(s){
[0,.12,.24].forEach(function(t,i){
s.noise(t,.055,1400,.2,900,"band","swell",2);
s.modal(t+.045,.09,390+i*110,.5,"iron");
});
});
def("safeDoor","Tangem safe hinge creaking and rubber seal releasing","normal",1,function(s){
s.tone(0,.12,180,.3,260,"sine","hit");
s.tone(.08,.4,410,.25,485,"creak","swell");
s.noise(.04,.43,800,.18,600,"band","swell",1.1);
s.modal(.43,.13,155,.4,"wood");
});
def("truckUnload","Armored cargo case set down inside the Tangem safe","normal",1,function(s){
s.noise(0,.13,700,.25,450,"band","swell");
s.modal(.1,.28,125,.7,"steel");
s.modal(.13,.16,670,.25,"coin");
s.modal(.21,.12,980,.16,"coin");
});
def("geode","Geode opening into a soft rising crystal shimmer","normal",2,function(s){
s.noise(0,.15,700,.4,400,"band","hit");
[440,554.37,659.25,880,1108.73].forEach(function(f,i){s.modal(.05+i*.075,.38,f,.35,"glass");});
});
var materials = {
glass:[[1,1,1],[2.32,.32,.62],[3.77,.10,.38]],
steel:[[1,1,1],[1.47,.55,.78],[2.09,.32,.55],[2.76,.12,.35]],
iron:[[1,1,1],[1.59,.5,.7],[2.83,.25,.4]],
wood:[[1,1,1],[1.98,.28,.55],[3.91,.10,.3]],
coin:[[1,1,1],[1.51,.42,.8],[2.24,.22,.55]],
bell:[[1,1,1],[2,.25,.7],[2.76,.15,.45],[4.07,.05,.25]],
kalimba:[[1,1,1],[2.01,.12,.35],[3.98,.08,.18]],
marimba:[[1,1,1],[3.99,.16,.25]]
};
function renderPCM(name, variant, seed) {
if (!sounds[name]) throw new Error("Unknown Pearl sound: "+name);
var spec=sounds[name], v=(variant||0)%3;
var r=rng(seed == null ? (hash(name)+v*7919) : seed);
var ops=[], end=0;
var pitch=[.965,1,1.038][v]*(1+(r()-.5)*.012);
var timeScale=[1.03,.98,1.01][v];
function add(at,d,fn) {
var start=Math.max(0,at*timeScale), dur=Math.max(.012,d);
end=Math.max(end,start+dur);
ops.push({start:start,dur:dur,fn:fn});
}
function tone(at,d,f,a,f2,type,shape) {
add(at,d,function(out,base,n){
var ph=0, freq=f*pitch, target=(f2||f)*pitch;
for(var i=0;i<n;i++){
var t=i/SR,u=i/n;
var fr=freq*Math.pow(target/freq,u);
if(type==="creak") fr*=1+.035*Math.sin(TAU*23*t);
ph+=TAU*fr/SR;
var x=Math.sin(ph);
if(type==="wood") x=.82*x+.18*Math.sin(2*ph)+.24*Math.sin(3*ph)*Math.exp(-8*u);
else if(type==="motor") x=.65*x+.25*Math.sin(2*ph)+.16*Math.sin(3*ph)+.08*Math.sin(4*ph);
else if(type==="horn") x=.65*x+.35*Math.sin(2*ph)+.16*Math.sin(3*ph)+.06*Math.sin(4*ph);
else if(type==="flute") x=.85*x+.12*Math.sin(2*ph)+.04*Math.sin(3*ph);
else if(type==="shimmer") x=.7*x+.2*Math.sin(2.003*ph)+.1*Math.sin(3*ph);
else if(type==="creak") x=(.55*x+.3*Math.sin(2*ph)+.15*Math.sin(3*ph))*(.65+.35*Math.sin(TAU*31*t));
out[base+i]+=a*x*envelope(t,d,shape);
}
});
}
function noise(at,d,f,a,f2,type,shape,q) {
add(at,d,function(out,base,n){
var x1=0,x2=0,y1=0,y2=0,c=null;
for(var i=0;i<n;i++){
if(i%32===0)c=coefficients(type||"band",f*pitch*Math.pow((f2||f)/f,i/n),q||.7);
var x=r()*2-1;
var y=c[0]*x+c[1]*x1+c[2]*x2-c[3]*y1-c[4]*y2;
x2=x1;x1=x;y2=y1;y1=y;
out[base+i]+=a*y*envelope(i/SR,d,shape);
}
});
}
function modal(at,d,f,a,kind) {
add(at,d,function(out,base,n){
var parts=materials[kind||"wood"];
for(var p=0;p<parts.length;p++){
var part=parts[p],freq=f*pitch*part[0];
if(freq>SR*.43)continue;
for(var i=0;i<n;i++){
var t=i/SR,u=t/d;
var e=Math.min(1,t/.003)*Math.exp(-4.5*u/part[2])*Math.min(1,(d-t)/.012);
out[base+i]+=a*part[1]*Math.sin(TAU*freq*t)*e;
}
}
});
}
function grains(at,span,count,f,a,kind) {
for(var i=0;i<count;i++){
var u=(i+r()*.8)/count;
var t=at+u*span;
var strength=a*(.35+.65*r())*(1-.55*u);
var freq=f*(.65+.75*r());
if(kind==="glass") modal(t,.045+r()*.055,freq,strength,"glass");
else {
noise(t,.018+r()*.035,freq,strength*1.6,freq*.7,"band","hit",1.1);
if(kind==="stone"&&i%3===0) modal(t,.05+r()*.04,freq*.45,strength*.45,"wood");
}
}
}
function motor(at,d,f,f2,a,pulse) {
add(at,d,function(out,base,n){
var ph=0,pp=0;
for(var i=0;i<n;i++){
var t=i/SR,u=i/n;
var fr=(f+(f2-f)*Math.sin(u*Math.PI*.75))*pitch;
ph+=TAU*fr/SR;
pp+=TAU*pulse*(.8+.4*u)/SR;
// Include upper harmonics so small phone speakers still convey the engine.
var x=.35*Math.sin(ph)+.4*Math.sin(2*ph)+.32*Math.sin(3*ph)+.2*Math.sin(4*ph)+.12*Math.sin(5*ph)+.06*Math.sin(6*ph);
out[base+i]+=a*x*(.72+.28*Math.sin(pp))*envelope(t,d,"hold");
}
});
}
spec.build({tone:tone,noise:noise,modal:modal,grains:grains,motor:motor,r:r});
var tail=Math.round(SR*.08);
var data=new Float32Array(Math.ceil(end*SR)+tail+2);
ops.forEach(function(o){o.fn(data,Math.round(o.start*SR),Math.max(1,Math.round(o.dur*SR)));});
// Very short, quiet early reflections give a sense of a physical space.
var delays=[Math.round(.029*SR),Math.round(.047*SR),Math.round(.071*SR)];
var gains=[.12,.08,.05];
var dryEnd=Math.ceil(end*SR);
var dry=data.slice(0,dryEnd);
for(var k=0;k<delays.length;k++){
var lp=0;
for(var j=0;j<dry.length;j++){
lp+=.35*(dry[j]-lp);
if(j+delays[k]<data.length)data[j+delays[k]]+=lp*gains[k];
}
}
// Warm low-pass and DC blocking; fade both ends to exact silence.
var low=coefficients("low",4800,.707),x1=0,x2=0,y1=0,y2=0;
var prev=0,dc=0,peak=0;
for(var i=0;i<data.length;i++){
var x=data[i];
var y=low[0]*x+low[1]*x1+low[2]*x2-low[3]*y1-low[4]*y2;
x2=x1;x1=x;y2=y1;y1=y;
dc=y-prev+.995*dc;prev=y;
var fade=Math.min(1,i/(SR*.002),(data.length-1-i)/(SR*.035));
data[i]=dc*Math.max(0,fade);
peak=Math.max(peak,Math.abs(data[i]));
}
// Balance perceived loudness using the loudest 60 ms window, with a peak ceiling.
var win=Math.round(SR*.06),sum=0,maxEnergy=0;
for(var k2=0;k2<data.length;k2++){
sum+=data[k2]*data[k2];
if(k2>=win)sum-=data[k2-win]*data[k2-win];
if(sum>maxEnergy)maxEnergy=sum;
}
var loud=Math.sqrt(maxEnergy/win);
var loudTarget=[.027,.041,.052][spec.level];
var ceiling=[.19,.25,.29][spec.level];
var floor=[.125,.17,.21][spec.level];
var target=peak>0&&loud>0?Math.max(floor,Math.min(ceiling,peak*loudTarget/loud)):ceiling;
target*=[1,.93,.97][v];
var scale=peak>0?target/peak:0;
for(i=0;i<data.length;i++)data[i]*=scale;
return {samples:data,sampleRate:SR,duration:data.length/SR};
}
function hash(s) {
var h=2166136261;
for(var i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
return h>>>0;
}
function createMixer(host) {
var current=null, bus=null, cache=new Map(), last={}, lastVariant={}, cacheBytes=0;
var maxCacheBytes=12*1024*1024;
var stats={played:0,suppressed:0,stolen:0,cacheHits:0,synthesized:0,maxSynthesisMs:0};
function getBus(ctx,destination) {
if(current===ctx&&bus)return bus;
if(bus){try{bus.input.disconnect();bus.limiter.disconnect();}catch(e){}}
cache.clear();cacheBytes=0;
current=ctx;
var input=ctx.createWaveShaper();
// Linear below .45; smooth ceiling at .78. No hard clipping.
var curve=new Float32Array(4097);
for(var i=0;i<curve.length;i++){
var x=(i/(curve.length-1))*8-4, abs=Math.abs(x);
var y=abs<=.45?abs:.45+.33*Math.tanh((abs-.45)/.33);
curve[i]=(x<0?-1:1)*y;
}
// Web Audio wave shapers clamp inputs to [-1,1]. Scale down by four first
// so even a large pileup is mapped through the curve correctly.
var pre=ctx.createGain();pre.gain.value=.25;
input.curve=curve;input.oversample="2x";
pre.connect(input);input.connect(destination);
bus={input:pre,limiter:input};
return bus;
}
function buffer(ctx,name,v) {
var key=name+":"+v;
if(cache.has(key)){
var hit=cache.get(key);cache.delete(key);cache.set(key,hit);stats.cacheHits++;return hit;
}
var began=typeof performance!=="undefined"?performance.now():Date.now();
var pcm=renderPCM(name,v);
var b=ctx.createBuffer(1,pcm.samples.length,pcm.sampleRate);
b.getChannelData(0).set(pcm.samples);
var elapsed=(typeof performance!=="undefined"?performance.now():Date.now())-began;
stats.maxSynthesisMs=Math.max(stats.maxSynthesisMs,elapsed);stats.synthesized++;
while(cache.size&&cacheBytes+pcm.samples.byteLength>maxCacheBytes){
var first=cache.keys().next().value,old=cache.get(first);
cacheBytes-=old.length*4;cache.delete(first);
}
cache.set(key,b);cacheBytes+=pcm.samples.byteLength;
return b;
}
function retire(v,immediate) {
var i=host.voices.indexOf(v);
if(i>=0)host.voices.splice(i,1);
if(!current)return;
try{
if(immediate){
v.gain.disconnect();
v.sources.forEach(function(s){try{s.stop();}catch(e){}});
}else{
var now=current.currentTime;
v.gain.gain.cancelScheduledValues(now);
v.gain.gain.setValueAtTime(v.gain.gain.value,now);
v.gain.gain.linearRampToValueAtTime(0,now+.015);
v.sources.forEach(function(s){try{s.stop(now+.02);}catch(e){}});
}
}catch(e){}
}
function play(name) {
if(!host.allowed()||!sounds[name])return false;
var ctx=host.context(),dest=host.destination();
if(!ctx||!dest)return false;
var spec=sounds[name],now=ctx.currentTime;
var cooldown=name==="chug"?.09:(name==="gem"||name==="gemClink"?.055:.14);
if(name==="trainHorn"||name==="brakeHiss"||name==="whistle")cooldown=.4;
if(last[name]!=null&&now-last[name]<cooldown&&now>=last[name]){
stats.suppressed++;return false;
}
var external=host.continuousCount?host.continuousCount():0;
var limit=host.maxVoices||10;
// Leave room for notable events by limiting backgrounds earlier.
if(spec.group==="background"&&host.voices.length+external>=limit-2){
stats.suppressed++;return false;
}
if(host.voices.length+external>=limit){
var victim=host.voices.find(function(v){return v.background;})||
host.voices.find(function(v){return !v.priority;});
if(!victim&&spec.level===2)victim=host.voices[0];
if(!victim){stats.suppressed++;return false;}
retire(victim,false);stats.stolen++;
}
var prev=lastVariant[name];
var variant=prev==null?Math.floor(Math.random()*3):(prev+1+Math.floor(Math.random()*2))%3;
var output=getBus(ctx,dest);
var b=buffer(ctx,name,variant);
var src=ctx.createBufferSource(),g=ctx.createGain();
src.buffer=b;
src.playbackRate.value=.985+Math.random()*.03;
var density=1/Math.sqrt(1+Math.max(0,host.voices.length-2)*.12);
g.gain.value=(.9+Math.random()*.1)*density;
src.connect(g);g.connect(output.input);
var voice={gain:g,sources:[src],priority:spec.level===2,background:spec.group==="background",remaining:1,kind:name};
src.onended=function(){
try{src.disconnect();g.disconnect();}catch(e){}
var idx=host.voices.indexOf(voice);
if(idx>=0)host.voices.splice(idx,1);
};
host.voices.push(voice);
src.start(now);
last[name]=now;lastVariant[name]=variant;stats.played++;
if(host.changed)host.changed();
return true;
}
function warm(name,v) {
var ctx=host.context(),dest=host.destination();
if(!ctx||!dest||!host.allowed())return false;
getBus(ctx,dest);
if(!cache.has(name+":"+v))buffer(ctx,name,v);
return true;
}
return {
play:play,
warm:warm,
buffer:buffer,
output:getBus,
reset:function(){last={};},
stats:function(){return Object.assign({},stats,{cacheBuffers:cache.size,cacheBytes:cacheBytes});}
};
}
return {sounds:sounds,renderPCM:renderPCM,createMixer:createMixer,sampleRate:SR};
})();
if (typeof module !== "undefined" && module.exports) module.exports = PearlSound;
if (typeof window !== "undefined" && typeof module === "undefined") {
// A classic browser script exposes PearlSound globally through its var declaration.
}
/* Integration adapter: keeps the page's mute toggle, saved preference, and iOS unlock. */
(function installPearlSound() {
var host = {
voices: voices,
maxVoices: maxVoices,
allowed: function () {
return !!canSound() && !(typeof probing !== "undefined" && probing);
},
context: function () { return actx; },
destination: function () { return master; },
continuousCount: function () { return solarHumCount(); },
changed: function () { peakVoices=Math.max(peakVoices,voices.length+solarHumCount()); }
};
var mixer=PearlSound.createMixer(host);
var oldUpdateSound=updateSound;
var oldStopAudio=stopAudio;
var oldRestoreAudio=restoreAudio;
var oldEngineGain=null;
var moving=false, stopping=false;
var wasPlaying=false;
function prepareEngine() {
if(!actx||!master||!engineGain)return;
mixer.output(actx,master);
if(oldEngineGain===engineGain)return;
oldEngineGain=engineGain;
try {
// Rounded engine waveform; the existing animation still controls its activity.
engineOsc.type="triangle";
engineOsc2.type="sine";
engineGain.disconnect();
engineGain.connect(mixer.output(actx,master).input);
} catch(e) {}
}
// Prepare effects gradually only after the user has enabled sound.
var warmTimer=null,warmIndex=0;
var warmNames=Object.keys(PearlSound.sounds);
function warmNext() {
warmTimer=null;
if(warmIndex>=warmNames.length)return;
if(!host.allowed()){
if(soundEnabled&&!audioClosed&&!document.hidden)warmTimer=setTimeout(warmNext,250);
return;
}
try{mixer.warm(warmNames[warmIndex++],1);}catch(e){return;}
warmTimer=setTimeout(warmNext,120);
}
function beginWarmup() {
if(!warmTimer && warmIndex<warmNames.length)warmTimer=setTimeout(warmNext,180);
}
playSound=function(kind) {
if(!canSound() || (typeof probing!=="undefined" && probing))return;
if(typeof kind!=="string" || !PearlSound.sounds[kind])return;
prepareEngine();
beginWarmup();
ensureAmbient();
soundCounts[kind]=(soundCounts[kind]||0)+1;
try { mixer.play(kind); }
catch(e) { /* Audio errors must not interrupt the animation. */ }
};
window.__minePlaySound=playSound;
accent=function(kind,key) {
if(accented[key])return;
accented[key]=true;
if(!canSound() || (typeof probing!=="undefined" && probing))return;
var map={share:"share",maturity:"confirmation",payout:"payout",deposit:"door",conversion:"btcConversion",tangem:"tangem"};
if(Object.prototype.hasOwnProperty.call(map,kind))playSound(map[kind]);
};
var legacySolarVoice=solarVoice;
solarVoice=function(kind,parts,priority) {
if(!canSound() || probing || manual)return;
if(PearlSound.sounds[kind]){playSound(kind);return;}
return legacySolarVoice(kind,parts,priority);
};
var retiring=[];
function disconnectHum(h) {
[h.osc,h.osc2,h.filter,h.gain].forEach(function(n){try{if(n)n.disconnect();}catch(e){}});
var i=retiring.indexOf(h);
if(i>=0)retiring.splice(i,1);
}
stopSolarHum=function(i,immediate) {
var h=solarHums[i];
if(!h)return;
delete solarHums[i];
try {
var now=actx.currentTime;
if(immediate===true || !canSound()) {
h.osc.stop();h.osc2.stop();disconnectHum(h);
} else {
retiring.push(h);
h.gain.gain.cancelScheduledValues(now);
h.gain.gain.setValueAtTime(h.gain.gain.value,now);
h.gain.gain.linearRampToValueAtTime(0,now+.08);
h.osc.stop(now+.09);h.osc2.stop(now+.09);
h.osc.onended=function(){disconnectHum(h);};
}
}catch(e){disconnectHum(h);}
};
stopAllSolarHums=function() {
Object.keys(solarHums).forEach(function(i){stopSolarHum(i,true);});
retiring.slice().forEach(function(h){
try{h.osc.stop();h.osc2.stop();}catch(e){}
disconnectHum(h);
});
solarAudioLast=[];
};
function setHum(h,now,freq,vol) {
h.osc.frequency.setTargetAtTime(freq,now,.15);
h.osc2.frequency.setTargetAtTime(freq*2,now,.15);
h.gain.gain.setTargetAtTime(vol,now,.15);
}
oscFreq=setHum;
setSolarHum=function(i,watts) {
if(!actx || !canSound())return;
prepareEngine();
var level=clamp((watts||0)/2000,0,1);
var h=solarHums[i];
if(!h) {
if(voices.length+solarHumCount()>=maxVoices) {
var victim=voices.find(function(v){return v.background;})||voices.find(function(v){return !v.priority;});
if(!victim)return;
try{victim.sources.forEach(function(src){src.stop();});}catch(e){}
finishVoice(victim);
}
var now=actx.currentTime;
var gain=actx.createGain();
gain.gain.setValueAtTime(0,now);
var osc=actx.createOscillator(),osc2=actx.createOscillator();
osc.type="sine";osc2.type="sine";
var filter=actx.createBiquadFilter();
filter.type="lowpass";filter.frequency.value=900;filter.Q.value=.5;
var second=actx.createGain();second.gain.value=.32;
osc.connect(filter);osc2.connect(second);second.connect(filter);
filter.connect(gain);gain.connect(mixer.output(actx,master).input);
// Harmonic relationships between rigs reduce beating when all four run.
osc.start();osc2.start();
h=solarHums[i]={gain:gain,osc:osc,osc2:osc2,filter:filter,watts:watts,frequency:0,volume:0};
soundCounts.solarHum=(soundCounts.solarHum||0)+1;
peakVoices=Math.max(peakVoices,voices.length+solarHumCount());
}
var ratios=[1,1.25,1.5,2];
// Keep the original monitoring meaning of frequency while using a warmer,
// phone-audible register. Four rigs share a consonant open chord.
var freq=(110+55*level)*ratios[Number(i)%4];
var vol=(.004+.008*level)/Math.sqrt(Math.max(1,activeCars.length,solarHumCount()));
h.watts=watts;h.frequency=freq;h.volume=vol;
setHum(h,actx.currentTime,freq,vol);
};
updateSound=function(time) {
var before=previousSound;
oldUpdateSound(time);
if(!canSound() || probing || manual) {
moving=false;stopping=false;
return;
}
prepareEngine();
if(!before || !state || !state.loco) {
moving=false;stopping=false;return;
}
var dt=time-before.time;
if(!(dt>0 && dt<.5)) {
if(dt<0 || dt>=.5){moving=false;stopping=false;}
return;
}
var speed=Math.hypot(state.loco[0]-before.head[0],state.loco[1]-before.head[1])/dt;
if(speed>8 && speed<2000) {
moving=true;
} else if(moving) {
moving=false;
if(speed<2000 && typeof play!=="undefined" && play.mode==="replay") {
playSound("trainStop");
}
}
};
stopAudio=function() {
if(warmTimer){clearTimeout(warmTimer);warmTimer=null;}
moving=false;stopping=false;
var oldVoices=voices.slice();
oldStopAudio();
oldVoices.forEach(function(v){
v.sources.forEach(function(src){try{src.disconnect();}catch(e){}});
});
mixer.reset();
};
restoreAudio=function() {
oldRestoreAudio();
if(soundEnabled&&!audioClosed&&!document.hidden&&actx){prepareEngine();beginWarmup();}
};
// OAK302: each individual wheel click is emitted only when a train covers
// the corresponding distance. Nothing is queued ahead of the animation.
var railState={prev:{},time:null,distance:0,speed:0,played:0,voice:null,
ctx:null,buffers:[],moving:false};
var railCycle=36,railSteps=[3,10,19,26];
function railAllowed(){
return host.allowed();
}
function railSilence(){
var v=railState.voice;
railState.distance=0;
railState.moving=false;
if(!v)return;
try{
var now=v.ctx.currentTime;
v.gain.gain.cancelScheduledValues(now);
v.gain.gain.setValueAtTime(v.gain.gain.value,now);
v.gain.gain.linearRampToValueAtTime(0,now+.008);
if(v.end>now){
v.end=Math.min(v.end,now+.01);
v.sources[0].stop(v.end);
}
}catch(e){}
}
function railClick(index,speed){
if(!railAllowed())return;
var ctx=actx,dest=master;
if(!ctx||!dest)return;
var now=ctx.currentTime;
// Never overlap or stack rail clicks, including after a long frame.
if(railState.voice&&now<railState.voice.end)return;
if(railState.ctx!==ctx){
railState.ctx=ctx;
railState.buffers=[];
for(var k=0;k<4;k++){
var sr=ctx.sampleRate,n=Math.ceil(sr*.034);
var b=ctx.createBuffer(1,n,sr),data=b.getChannelData(0);
var f=[1080,820,1010,740][k],seed=173+k*97,prevNoise=0;
for(var j=0;j<n;j++){
var t=j/sr,u=j/(n-1);
seed=(seed*16807)%2147483647;
var white=seed/2147483647*2-1;
var bright=(white-prevNoise)*.5;prevNoise=white;
var env=Math.min(1,t/.0015)*Math.exp(-5.2*u)*Math.min(1,(1-u)/.18);
data[j]=env*(.075*Math.sin(2*Math.PI*f*t)+
.045*Math.sin(2*Math.PI*f*1.83*t)+
.045*Math.sin(2*Math.PI*310*t)+.065*bright)*(k%2?.82:1);
}
railState.buffers.push(b);
}
}
prepareEngine();
var src=ctx.createBufferSource(),g=ctx.createGain();
src.buffer=railState.buffers[index];
src.playbackRate.value=1;
g.gain.value=.78+.22*Math.min(1,speed/100);
src.connect(g);
g.connect(mixer.output(ctx,dest).input);
var v={gain:g,sources:[src],priority:false,background:false,remaining:1,
kind:"railClack",ctx:ctx,end:now+src.buffer.duration,index:index,
speed:speed};
src.onended=function(){
try{src.disconnect();g.disconnect();}catch(e){}
var at=voices.indexOf(v);
if(at>=0)voices.splice(at,1);
if(railState.voice===v)railState.voice=null;
};
voices.push(v);
railState.voice=v;
try{
src.start(now);
soundCounts.railClack=(soundCounts.railClack||0)+1;
railState.played++;
host.changed();
}catch(e){
v.onended();
}
}
window.__mineRailSound=function(trains,time,dt,fallback,fallbackSpeed,fallbackJump){
try{
if(!(dt>0))return;
var elapsed=dt;
if(railState.time!=null&&typeof time==="number"){
var diff=time-railState.time;
if(diff>0)elapsed=diff;
else if(diff<0){
railState.prev={};railSilence();
}
}
railState.time=time;
var fastest=0,travel=0,next={};
function measure(key,loco,moving){
if(!loco||!isFinite(loco.x)||!isFinite(loco.y))return;
var p=railState.prev[key];
next[key]={x:loco.x,y:loco.y};
if(!p||!moving)return;
var d=Math.hypot(loco.x-p.x,loco.y-p.y);
// Ignore layout changes and discontinuities, but allow slow frames.
if(d>Math.max(80,Math.min(160,elapsed*900)))return;
var sp=d/Math.max(.001,elapsed);
if(sp>3&&sp>fastest){fastest=sp;travel=d;}
}
if(trains&&trains.length){
for(var i=0;i<trains.length;i++){
var tr=trains[i];
if(tr)measure("r"+tr.rig,tr.loco,!!tr.moving);
}
}else if(fallback&&!fallbackJump&&fallbackSpeed>3){
// Fallback here uses the legacy renderer's own movement measurement.
travel=fallbackSpeed*dt;fastest=travel/Math.max(.001,elapsed);
}
railState.prev=next;
railState.speed=fastest;
window.__mineTrainSpeed=fastest;
if(!railAllowed()){
if(railState.moving||railState.voice)railSilence();
return;
}
if(!(travel>0)){
if(railState.moving||railState.voice)railSilence();
return;
}
railState.moving=true;
var before=railState.distance;
railState.distance=before+travel;
var hit=-1;
// Find the latest click crossed. At most one click is emitted per frame.
for(var c=0;c<=Math.floor(railState.distance/railCycle);c++){
for(var s=0;s<railSteps.length;s++){
var at=c*railCycle+railSteps[s];
if(at>before&&at<=railState.distance){hit=s;}
}
}
railState.distance%=railCycle;
if(hit>=0)railClick(hit,fastest);
}catch(e){ /* Audio errors must not interrupt the animation. */ }
};
var railPreviousStop=stopAudio;
stopAudio=function(){
railSilence();
return railPreviousStop.apply(this,arguments);
};
var oldState=window.mineAudioState;
window.mineAudioState=function() {
var result=oldState();
result.soundDesign="pearl-procedural-2";
result.rail=Object.assign({}, {moving:railState.moving&&!!railAllowed(),speed:railState.speed,played:railState.played});
result.mixer=mixer.stats();
return result;
};
})();
/* END PEARL SOUND REPLACEMENT */
startMineFx();
}
async function fvPresent(html, onLink, refresh) {
const wv = new WebView();
try {
if ("allowsInlineMediaPlayback" in wv) wv.allowsInlineMediaPlayback = true;
if ("mediaTypesRequiringUserActionForPlayback" in wv) wv.mediaTypesRequiringUserActionForPlayback = false;
} catch (e) {}
let pending = null;
wv.shouldAllowRequest = (req) => {
const u = String((req && req.url) || "");
if (u.indexOf("farmview://") === 0) {
pending = u;
try { wv.evaluateJavaScript("window.__fvclose=1; if(window.mineStopAudio)window.mineStopAudio();", false); } catch (e) {}
// Ask the presented view to close so the link can be handled. If it stays open,
// the link is handled as soon as __FARM_P_OWNER__ closes it.
try { wv.evaluateJavaScript("setTimeout(function(){ try { window.close(); } catch (e) {} }, 30)", false).catch(() => {}); } catch (e) {}
return false;
}
return true;
};
await wv.loadHTML(html);
let refreshTimer = null;
if (refresh && typeof refresh.build === "function") {
// While the screen stays open, pull a fresh feed every 5 minutes and swap the
// content in place. A failed fetch keeps the last good data on screen.
try {
refreshTimer = Timer.schedule(300000, true, () => { (async () => {
try {
if (await wv.evaluateJavaScript("window.__fvclose ? 1 : 0", false)) { refreshTimer.invalidate(); return; }
const fresh = await fetchLiveFeed();
if (!fresh) return;
let d = fresh;
try { d = smartenAlertBar(clearRecoveredOfflineAlert(applyPublicPrices(fresh))); } catch (e) { d = fresh; }
const next = refresh.build(d);
const body = next.slice(next.indexOf("<body>") + 6, next.lastIndexOf("</body>"));
await wv.evaluateJavaScript("if(!window.__fvclose){document.body.innerHTML=" + JSON.stringify(body) + ";} 1", false);
} catch (e) {}
})(); });
} catch (e) { refreshTimer = null; }
}
await wv.present(true)
if (refreshTimer) { try { refreshTimer.invalidate(); } catch (e) {} }
return pending;
}
async function fvAlertPresent(html, data, actions) {
const wv = new WebView();
let accepted = null;
try { accepted = poolShareData ? num(poolShareData.acceptedPct) : null; } catch (e) {}
const sum = buildSummary24Html(data, accepted);
const body = sum.slice(sum.indexOf("<div class='wrap'>") + 18, sum.lastIndexOf("</div></body>"));
const json = JSON.stringify(body).replace(/</g, "\\u003c");
const label = html.indexOf("<title>Farm alerts</title>") >= 0 ? "Share alert" : "Share";
const css = "<style>.wrap{padding-top:72px}.fvbar{display:flex;justify-content:space-between;align-items:center;margin:0 0 12px}.fvbar button{min-width:44px;height:40px;border:1px solid #30363d;border-radius:20px;background:#21262d;color:#e6edf3;font:600 15px -apple-system,system-ui,sans-serif;padding:0 12px}a.btn{touch-action:manipulation;cursor:pointer;user-select:none;-webkit-user-select:none}</style>";
const client = "(function(){var w=document.querySelector('.wrap'),q=[],cb=null,ended=false;var hidden=[].slice.call(w.querySelectorAll('a.btn'));hidden.forEach(function(e){e.style.display='none';});var shareText=(w.innerText||w.textContent||'').trim();hidden.forEach(function(e){e.style.display='';});window.fvShareText=shareText;var bar=document.createElement('div');bar.className='fvbar';bar.innerHTML=\"<button type='button' data-fv='close' aria-label='Close'>&#10005;</button><button type='button' data-fv='share' aria-label='__SHARE__' class='fvshare'>&#8599; __SHARE__</button>\";w.insertBefore(bar,w.firstChild);function send(u){if(ended)return;if(u==='farmview://close'||u.indexOf('farmview://action')===0)ended=true;if(cb){var f=cb;cb=null;f(u);}else q.push(u);}window.fvWait=function(f){if(q.length)f(q.shift());else cb=f;};document.addEventListener('click',function(e){var t=e.target;if(!t||!t.closest)return;var a=t.closest(\"a[href^='farmview://'],[data-fv]\");if(!a)return;e.preventDefault();e.stopPropagation();var d=a.getAttribute('data-fv'),u=d?'farmview://'+d:a.getAttribute('href');if(ended)return;if(u==='farmview://summary'){w.innerHTML=window.fvSummary;w.insertBefore(bar,w.firstChild);document.title='Last 24 hours';window.scrollTo(0,0);return;}send(u);},true);})();".replace(/__SHARE__/g,label);
html = html.replace("</head>",css+"</head>");
html = html.slice(0,html.lastIndexOf("</body>")) + "<script>window.fvSummary=" + json + ";" + client + "<" + "/script></body></html>";
await wv.loadHTML(html);
let closed=false, handled=false, sharing=false;
const handle = async u => {
if(closed || handled || !u)return;
if(u==="farmview://share"){
if(sharing)return;
sharing=true;
try {
const text=await wv.evaluateJavaScript("window.fvShareText",false);
await ShareSheet.present([String(text || "Farm Status")]);
} finally { sharing=false; }
} else if(u==="farmview://close"){
handled=true;
returnToHomeScreen();
} else if(/^farmview:\/\/action\?i=\d+$/.test(u)){
const act=(actions||[])[Number(u.split("=")[1])];
if(act && ["restart_miners","hot_card_trim","sunrise_trim"].indexOf(act.kind)>=0){
handled=true;
let url="scriptable:///run/"+encodeURIComponent(alertThisScriptName())+"?v=1&kind="+encodeURIComponent(act.kind)+"&feed="+encodeURIComponent(String(data.updated_iso||""));
for(const k of ["rigs","rig","shown","wc","pr"])if(act[k]!=null)url+="&"+k+"="+encodeURIComponent(String(act[k]));
if(act.kind==="hot_card_trim")url+="&gpu="+encodeURIComponent(String(act.gpu||""));
if(act.kind==="restart_miners"||act.kind==="hot_card_trim"){
url=url.replace(/&shown=[^&]*/, "");
url+="&shown="+encodeURIComponent(act.kind==="restart_miners"?String(data.alert_text||""):String(act.rig||"")+" G"+String(act.gpu||"")+"\u00b0C");
}
Safari.open(url);
} else {
try { await wv.evaluateJavaScript("location.reload();1",false); } catch(e) {}
}
}
};
wv.shouldAllowRequest=req=>{
const u=String((req&&req.url)||"");
if(u.indexOf("farmview://")===0){
Promise.resolve().then(()=>handle(u)).catch(e=>console.error(String(e)));
return false;
}
return true;
};
const shown=wv.present(true);
(async()=>{
while(!closed && !handled){
try {
const u=await wv.evaluateJavaScript("window.fvWait(completion);",true);
if(closed)break;
try { await handle(String(u||"")); } catch(e) { console.error(String(e)); }
} catch(e) {
if(closed)break;
await new Promise(r=>Timer.schedule(500,false,r));
}
}
})();
try { await shown; }
finally { closed=true; }
return handled;
}
function fvLiveClient() {
if (window.__fvLive) return 1;
var d = document;
if (!d.body || location.hostname !== "raw.githack.com" || d.contentType !== "text/html" || !d.getElementById("diagram")) return 0;
var v = d.querySelector('meta[name="viewport"]');
if (!v) {
v = d.createElement("meta");
v.name = "viewport";
v.content = "width=device-width,initial-scale=1,viewport-fit=cover";
d.head.appendChild(v);
} else if (v.content.indexOf("viewport-fit") < 0) v.content += ",viewport-fit=cover";
var style = d.createElement("style");
style.textContent = "html,body{box-sizing:border-box;max-width:100%}";
if (!Array.prototype.some.call(d.querySelectorAll("style"), function (s) { return s.textContent.indexOf("safe-area-inset") >= 0; })) {
style.textContent += "body{padding:calc(8px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left))!important}";
}
d.head.appendChild(style);
var q = [], cb = null;
function send(u) { if (cb) { var f = cb; cb = null; f(u); } else q.push(u); }
window.__fvLive = function (f) { if (q.length) f(q.shift()); else cb = f; };
var tips = d.querySelector("#tip .tip-head");
if (tips) {
var c = d.createElement("button");
c.type = "button";
c.id = "fv-live-close";
c.textContent = "Close power flow";
tips.appendChild(c);
c.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); send("farmview://close"); });
}
function route(u) {
u = String(u || "");
if (!u || u.charAt(0) === "#") return false;
var a;
try { a = new URL(u, location.href); } catch (e) { return false; }
if (a.protocol === "http:" || a.protocol === "https:") {
if (a.origin === location.origin && a.pathname === location.pathname) return false;
send(a.href);
return true;
}
if (u.indexOf("farmview://") === 0 || /^(shortcuts|scriptable):/i.test(u)) { send(u); return true; }
return false;
}
d.addEventListener("click", function (e) {
var t = e.target;
if (!t || !t.closest) return;
var a = t.closest("a");
var u = "";
if (a) u = a.getAttribute("href") || a.getAttribute("xlink:href") || "";
else {
var im = t.closest("img.sp-image");
if (im && !im.closest("button")) u = im.currentSrc || im.src;
}
if (route(u)) { e.preventDefault(); e.stopPropagation(); }
}, true);
var open = window.open;
window.open = function (u) { if (u && route(u)) return null; return open.apply(window, arguments); };
return 1;
}
async function fvPresentLive() {
const repo = FEED_URL.split("/").slice(3, 5).join("/");
const base = "https://raw.githack.com/" + repo + "/";
const urls = [];
const client = "(" + fvLiveClient.toString() + ")();";
try {
const q = new Request("https://api.github.com/repos/" + repo + "/commits/main?t=" + Date.now());
q.timeoutInterval = 5;
q.headers = { "Cache-Control": "no-cache", "Accept": "application/vnd.github.sha" };
const sha = String(await q.loadString()).trim();
const st = q.response && Number(q.response.statusCode);
if ((!st || (st >= 200 && st < 300)) && /^[0-9a-f]{40}$/i.test(sha)) urls.push(base + sha + "/power.html");
} catch (e) {}
urls.push(base + "main/power.html?t=" + Date.now());
for (const url of urls) {
const wv = new WebView();
let closed = false, ready = false, opening = false, gen = 0, timer = null;
const close = () => {
try { wv.evaluateJavaScript("window.__fvclose=1; if(window.mineStopAudio)window.mineStopAudio();", false); } catch (e) {}
try { wv.evaluateJavaScript("setTimeout(function(){ try { window.close(); } catch (e) {} }, 30)", false).catch(() => {}); } catch (e) {}
};
const handle = async u => {
if (!u || closed) return;
if (u === "farmview://close") { close(); return; }
if (/^https?:\/\//i.test(u)) {
if (opening) return;
opening = true;
try { await Safari.openInApp(u, false); }
catch (e) { try { Safari.open(u); } catch (e2) {} }
finally { opening = false; }
} else if (/^(shortcuts|scriptable):\/\//i.test(u)) Safari.open(u);
};
wv.shouldAllowRequest = req => {
const u = String((req && req.url) || "");
if (u.indexOf("farmview://") === 0) {
if (u === "farmview://close") close();
return false;
}
if (ready && /^https?:\/\//i.test(u)) {
if (u.indexOf(base) === 0 && /\/power\.html(?:[?#]|$)/.test(u)) return true;
handle(u).catch(() => {});
return false;
}
if (ready && /^(shortcuts|scriptable):\/\//i.test(u)) {
handle(u).catch(() => {});
return false;
}
return true;
};
try {
await wv.loadURL(url);
await wv.evaluateJavaScript(client + "\n1", false);
if (!(await wv.evaluateJavaScript("window.__fvLive ? 1 : 0", false))) throw new Error("bad page");
} catch (e) { closed = true; continue; }
ready = true;
const listen = () => {
const my = ++gen;
(async () => {
while (!closed && my === gen) {
try {
const u = await wv.evaluateJavaScript(client + "\nwindow.__fvLive ? window.__fvLive(completion) : completion('');", true);
if (closed || my !== gen) return;
await handle(String(u || ""));
if (!u) await new Promise(r => Timer.schedule(700, false, r));
} catch (e) {
if (closed || my !== gen) return;
await new Promise(r => Timer.schedule(700, false, r));
}
}
})();
};
listen();
try {
timer = Timer.schedule(1500, true, () => { (async () => {
if (closed) return;
try {
if (await wv.evaluateJavaScript("window.__fvLive ? 0 : 1", false)) { if (!closed) listen(); }
} catch (e) {}
})(); });
} catch (e) { timer = null; }
try { await wv.present(true); }
finally {
closed = true;
if (timer) { try { timer.invalidate(); } catch (e) {} }
}
return true;
}
return false;
}
async function farmViewMain(view) {
if (view === FARM_VIEW_FLOW && await fvPresentLive()) {
returnToHomeScreen();
return;
}
let data = null;
try {
const loaded = await loadData();
data = loaded && loaded.data ? loaded.data : null;
} catch (e) { data = null; }
if (data) {
try { data = smartenAlertBar(clearRecoveredOfflineAlert(applyPublicPrices(data))); } catch (e) {}
}
if (!data) {
await alertSay("Farm summary", "The farm feed could not be loaded. Try again after the next refresh.");
returnToHomeScreen();
return;
}
let current = view;
let handledInSheet = false;
while (current) {
let next = null;
if (current === FARM_VIEW_FLOW) {
await fvPresent(buildFlowHtml(data, new Date()), null, { build: (d) => buildFlowHtml(d, new Date()) });
} else if (current === FARM_VIEW_MINE) {
let accepted = null;
const poolLive = loadMinePoolLive(data);
try { await prlSliceTrendPromise; accepted = poolShareData ? num(poolShareData.acceptedPct) : null; } catch (e) {}
let mineData = data;
try {
const livePool = await poolLive;
if (livePool) {
mineData = Object.assign({}, data, { herominers_pipeline: livePool });
}
} catch (e) {}
await fvPresent(buildMineHtml(mineData, accepted, new Date()));
} else if (current === FARM_VIEW_PRLNET) {
await fvPresent(buildPrlNetHtml(data));
} else if (current === FARM_VIEW_SUMMARY) {
try {
await Promise.race([prlSliceTrendPromise,new Promise(r=>Timer.schedule(1500,false,r))]);
} catch(e) {}
handledInSheet = await fvAlertPresent(buildSummary24Html(data, poolShareData ? num(poolShareData.acceptedPct) : null), data, []);
} else {
const age = feedAgeMinutes(data);
const alert = alertDisplay(data, age);
const extra = [];
extra.actions = [];
if (age != null && age > fvStaleLimit()) {
extra.push({ level: fvStaleCritical(age) ? "crit" : "warn", title: "Feed stale (" + Math.round(age) + " min)",
wrong: "The published farm feed has not updated for " + Math.round(age) + " minutes.",
readings: ["Feed updated " + String(data.updated_pt || "?")],
why: "Readings on the widget may be out of date.",
fixes: ["Tap the AI refresh button on the widget to ask Oakley for a fresh check (uses AI credits, asks to confirm)."] });
}
try {
const srInfo = nextSunriseInfo(new Date());
const srStatus = srInfo ? sunriseStatus(data, srInfo) : null;
const trim = (age == null || age <= fvStaleLimit()) ? overnightTrimForDisplay(data, srStatus) : null;
if (trim && trim.fullNote) {
extra.push({ level: "crit", title: "Overnight battery trim suggested", wrong: trim.fullNote,
readings: ["Wildcat SOC " + String(data.watch_soc_wildcat ?? "?") + "%", "Print Room SOC " + String(data.watch_soc_printroom ?? "?") + "%"],
why: "At the current draw a bank may reach its cutoff before sunrise.", fixes: ["Apply the suggested trim with the button below (asks you to confirm)."] });
extra.actions.push({ kind: "sunrise_trim", label: "Apply suggested trim", wc: trim.wc, pr: trim.pr, shown: trim.fullNote });
}
} catch (e) {}
const actions = [];
handledInSheet = await fvAlertPresent(buildAlertHtml(data, alert.text, extra, actions), data, actions);
}
current = next;
}
if (!handledInSheet) returnToHomeScreen();
}
async function farmViewRunAction(act, data) {
const feed = encodeURIComponent(String((data && data.updated_iso) || ""));
if (act.kind === "restart_miners") {
await restartActionMain({ v: "1", kind: "restart_miners", rigs: String(act.rigs || ""), shown: String((data && data.alert_text) || ""), feed: String((data && data.updated_iso) || "") });
} else if (act.kind === "hot_card_trim") {
await hotCardActionMain({ v: "1", kind: "hot_card_trim", rig: String(act.rig || ""), gpu: String(act.gpu || ""), shown: String(act.rig || "") + " G" + String(act.gpu || ""), feed: String((data && data.updated_iso) || "") });
} else if (act.kind === "sunrise_trim") {
const p = { v: "1", kind: "sunrise_trim", feed: String((data && data.updated_iso) || ""), shown: String(act.shown || "") };
if (act.wc != null) p.wc = String(act.wc);
if (act.pr != null) p.pr = String(act.pr);
await alertActionMain(p);
}
}
// Compact home-screen layouts: shared play times, RV fridge, and savings.
function fwbObj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
function fwbNum(v) {
if (typeof v === "number") return isFinite(v) ? v : null;
if (typeof v === "string" && v.trim() !== "" && isFinite(Number(v))) return Number(v);
return null;
}
function fwbRound(v) { return String(Math.round(v * 10) / 10); }
function fwbSafe(v) {
return String(v == null ? "" : v)
 .replace(/(?:(?:RTX|GTX)\s*)?(?:3080|2080|3070)(?:\s*Ti)?(?:\s*(?:PC|GPU))?/ig, "PC")
 .replace(/\bDell\s*(?:UltraSharp\s*)?3008WFP\b/ig, "monitor");
}
function fwbHours(data) {
data = fwbObj(data);
const candidates = [data.gaming_hours_by_pcs, data.gaming_hours_by_pc, fwbObj(data.gaming_hours_breakdown).hours_by_pcs];
let source = candidates.find(v => v && typeof v === "object") || null;
const cap = fwbNum(data.gaming_max_hours);
const values = [];
for (let n = 1; n <= 4; n++) {
 let v = null;
 if (Array.isArray(source)) {
   const objects = source.some(x => x && typeof x === "object");
   v = objects ? source.find(x => x && fwbNum(x.pcs) === n) : source[n - 1];
 } else if (source) {
   v = source[String(n)] !== undefined ? source[String(n)] : (source[n + "pc"] !== undefined ? source[n + "pc"] : source[n + (n === 1 ? " PC" : " PCs")]);
 }
 if (v && typeof v === "object") v = v.hours !== undefined ? v.hours : v.available_hours;
 v = fwbNum(v);
 if (v == null && n === 4) v = fwbNum(data.gaming_hours_tonight);
 if (v == null && n === 4) v = fwbNum(fwbObj(data.gaming_shared_runtime).hours);
 if (v != null && v < 0) v = null;
 values.push({ n: n, value: v, text: v == null ? "—" : fwbRound(v) + "h" + (cap != null && cap > 0 && v >= cap ? "+" : "") });
}
return { values: values, full: !!source, available: values.some(v => v.value != null),
 text: source ? "Play time: " + values.map(v => v.n + (v.n === 1 ? " PC " : " PCs ") + v.text).join(" · ") :
   "Play time: " + (values[3].value != null ? "4 PCs " + values[3].text : "unavailable") };
}
function fwbFridge(data) {
data = fwbObj(data);
const keep = fwbSaving(data, "rv_fridge_off");
const candidates = [data.rv_fridge_on, fwbObj(data.power_flow).rv_fridge_on, fwbObj(data.rv_fridge).on,
 fwbObj(fwbObj(keep).config).on, fwbObj(fwbObj(keep).fridge_config).on];
for (const v of candidates) {
 if (typeof v === "boolean") return v;
 if (v === "on") return true;
 if (v === "off") return false;
}
return null;
}
function fwbSaving(data, key) {
const s = fwbObj(data).keep_off_savings;
if (Array.isArray(s)) return s.find(x => x && (x.key === key || x.id === key)) || null;
if (s && typeof s === "object") {
 const tiles = s.tiles && typeof s.tiles === "object" ? s.tiles : null;
 if (tiles) {
   if (Array.isArray(tiles)) return tiles.find(x => x && (x.key === key || x.id === key)) || null;
   return tiles[key] && typeof tiles[key] === "object" ? tiles[key] : null;
 }
 return s[key] && typeof s[key] === "object" ? s[key] : null;
}
return null;
}
function fwbSavingsText(data, key, short) {
const s = fwbSaving(data, key);
if (!s) return "";
const fridge = key === "rv_fridge_off" ? fwbFridge(data) : null;
if (key === "rv_fridge_off" && fridge === false) return short ? "RV off: no added savings" : "RV fridge already off · no additional savings";
const current = s.current_savings && typeof s.current_savings === "object" ? s.current_savings : s;
if (s.hypothetical === true || s.running === false) return short ? "No added savings" : fwbSafe(s.label || "Already off") + ( /off/i.test(String(s.label || "")) ? "" : " is off") + " · no additional savings";
let kwh = fwbNum(current.kwh_per_day);
if (kwh == null) kwh = fwbNum(current.saved_kwh_per_day);
let pct = fwbNum(current.pct_per_day);
if (pct == null) pct = fwbNum(current.saved_pct_per_day);
if (pct == null && kwh != null && fwbNum(s.bank_capacity_kwh) > 0) pct = kwh / fwbNum(s.bank_capacity_kwh) * 100;
const extra = fwbNum(current.extra_4pc_hours) != null ? fwbNum(current.extra_4pc_hours) : fwbNum(current.extra_gaming_hours);
if (short) {
 const parts = [];
 if (pct != null) parts.push(fwbRound(pct) + "%");
 if (kwh != null) parts.push(fwbRound(kwh) + " kWh");
 return parts.length ? "Save " + parts.join(" · ") + "/day" : fwbSafe(s.text || "");
}
const banks = { power_station: "Power Station", printroom: "Power Station", ps: "Power Station", wildcat: "Wildcat", whs: "Hot Water Shed", yurt: "Hot Water Shed", hot_water_shed: "Hot Water Shed" };
const parts = [];
if (pct != null) parts.push("~" + fwbRound(pct) + "%");
if (kwh != null) parts.push("~" + fwbRound(kwh) + " kWh");
let text = "";
if (parts.length) {
 const amount = pct != null && kwh != null ? "~" + fwbRound(pct) + "% " + (banks[s.bank] || "battery") + " / ~" + fwbRound(kwh) + " kWh" : parts.join(" / ");
 text = (key === "rv_fridge_off" ? "Unplug saves " : "Saves ") + amount + "/day";
} else if (typeof s.text === "string") text = fwbSafe(s.text);
if (extra != null && extra > 0 && s.show_gaming_hours !== false) text += (text ? " · " : "") + "+" + fwbRound(extra) + "h" + (s.capped ? "+" : "") + " for 4 PCs";
return text;
}
function fwbStack(parent, horizontal, spacing) {
const s = parent.addStack();
if (horizontal) { s.layoutHorizontally(); s.centerAlignContent(); } else s.layoutVertically();
if (spacing) s.spacing = spacing;
return s;
}
function fwbText(parent, value, size, color, bold) {
const t = parent.addText(fwbSafe(value));
t.font = bold ? Font.semiboldSystemFont(size) : Font.mediumSystemFont(size);
t.textColor = color || C.text;
t.lineLimit = 1;
t.minimumScaleFactor = 0.65;
return t;
}
function fwbWidth(family) {
let sw = 402;
try {
 const z = Device.screenSize();
 if (z && Number(z.width) > 0) sw = Number(z.width);
} catch (e) {}
let large = 329;
if (sw >= 428) large = 364;
else if (sw >= 414) large = 360;
else if (sw >= 402) large = 348;
else if (sw >= 390) large = 338;
return family === "small" ? (sw >= 428 ? 170 : sw >= 402 ? 162 : 158) : large;
}
function fwbCard(parent, width, pad) {
const c = fwbStack(parent, false);
c.backgroundColor = new Color(C.card);
c.cornerRadius = 7;
c.setPadding(pad == null ? 3 : pad, 5, pad == null ? 3 : pad, 5);
c.size = new Size(width, 0);
return c;
}
function fwbRV(on, width, height) {
const dc = new DrawContext();
const K = 3;
dc.size = new Size(110 * K, 50 * K);
dc.opaque = false;
dc.respectScreenScale = true;
function poly(points, color, alpha) {
 const p = new Path();
 p.move(new Point(points[0][0] * K, points[0][1] * K));
 for (let i = 1; i < points.length; i++) p.addLine(new Point(points[i][0] * K, points[i][1] * K));
 p.closeSubpath();
 dc.setFillColor(new Color(color, alpha == null ? 1 : alpha));
 dc.addPath(p);
 dc.fillPath();
}
function rect(x, y, w, h, color, alpha) { poly([[x,y],[x+w,y],[x+w,y+h],[x,y+h]], color, alpha); }
function circle(x, y, r, color) {
 const pts = [];
 for (let i = 0; i < 24; i++) { const a = i * Math.PI * 2 / 24; pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]); }
 poly(pts, color);
}
// Boxy Allegro Class A motorhome with brown and orange side stripes.
rect(33, 1, 18, 4, "#C9C5B8");
rect(77, 2, 7, 3, "#C9C5B8");
poly([[5,4],[103,4],[107,8],[108,39],[104,42],[4,42],[1,38],[1,8]], "#F3EBD8");
rect(2, 35, 105, 5, "#793F36");
rect(2, 26, 104, 3, "#8B4438");
rect(2, 30, 105, 2, "#DF8B45");
rect(7, 10, 17, 12, "#233747");
rect(94, 9, 11, 15, "#31536C");
rect(77, 10, 13, 11, "#233747");
rect(61, 10, 12, 30, "#D8CDB5");
rect(63, 12, 8, 10, "#233747");
rect(70, 26, 1.5, 4, "#514B43");
rect(29, 8, 28, 33, "#0D1117");
rect(33, 10, 20, 29, on === true ? "#A5D0FF" : "#A0A7AF");
rect(34, 11, 18, 27, on === true ? "#2186F5" : on === false ? "#000000" : "#6E7681");
rect(34, 21, 18, 1.5, on === true ? "#0B2948" : "#8B949E");
rect(37, 14, 2, 4, on === true ? "#E6F3FF" : "#A0A7AF");
rect(37, 24, 2, 6, on === true ? "#E6F3FF" : "#A0A7AF");
for (const x of [18, 86]) {
 circle(x, 42, 7, "#161B22");
 circle(x, 42, 5.5, "#090B0E");
 circle(x, 42, 2.5, "#B8B8B0");
}
return dc.getImage();
}
function fwbAddRV(parent, on, width) {
const h = width * 50 / 110;
try {
 const im = parent.addImage(fwbRV(on, width, h));
 im.imageSize = new Size(width, h);
 im.imageOpacity = 1;
} catch (e) {
 fwbText(parent, "RV", 9, C.text, true);
}
}
function fwbPlay(parent, data, small) {
const h = fwbHours(data);
if (!small) {
 const row = fwbStack(parent, true);
 row.setPadding(1, 3, 1, 3);
 // Estimate width so the complete breakdown stays on one readable line.
 let size = 9.5;
 while (size > 7.5 && h.text.length * size * 0.51 > fwbWidth("large") - 20) size -= 0.25;
 fwbText(row, h.text, size, C.greenBright, true);
 row.addSpacer();
 return;
}
const box = fwbStack(parent, false);
const row = fwbStack(box, true, 2);
const width = fwbWidth("small") - 16;
if (h.full) {
 for (const v of h.values) {
   const c = fwbStack(row, false, 0);
   const cw = Math.floor((width - 6) / 4);
   c.size = new Size(cw, 0);
   const a = fwbText(c, v.n + (v.n === 1 ? " PC" : " PCs"), 8, C.muted, false);
   a.centerAlignText();
   const b = fwbText(c, v.text, 9.5, C.greenBright, true);
   b.centerAlignText();
 }
} else fwbText(row, h.text, 9, C.greenBright, true);
}
function fwbRecorder() {
function make(kind, value) {
 const node = { kind: kind, value: value, children: [], props: {}, calls: [] };
 const api = { fwbNode: node };
 function child(k, v) { const c = make(k, v); node.children.push(c.api.fwbNode); return c.api; }
 api.addStack = () => child("stack", null);
 api.addText = t => child("text", String(t));
 api.addImage = im => child("image", im);
 api.addSpacer = v => { node.children.push({ kind: "spacer", value: v, children: [], props: {}, calls: [] }); };
 api.addDate = d => child("date", d);
 for (const name of ["layoutHorizontally","layoutVertically","centerAlignContent","topAlignContent","bottomAlignContent","setPadding","useDefaultPadding","centerAlignText","leftAlignText","rightAlignText","applyFittingContentMode","applyFillingContentMode"]) {
   api[name] = function () {
     if (name === "layoutHorizontally" || name === "layoutVertically") node.calls = node.calls.filter(c => c[0] !== "layoutHorizontally" && c[0] !== "layoutVertically");
     if (name === "setPadding" || name === "useDefaultPadding") node.calls = node.calls.filter(c => c[0] !== "setPadding" && c[0] !== "useDefaultPadding");
     node.calls.push([name, Array.prototype.slice.call(arguments)]);
   };
 }
 for (const name of ["font","text","textColor","lineLimit","minimumScaleFactor","url","size","imageSize","imageOpacity","backgroundColor","cornerRadius","borderWidth","borderColor","spacing","backgroundGradient","backgroundImage","refreshAfterDate","tintColor","resizable"]) {
   Object.defineProperty(api, name, { enumerable: true, get() { return node.props[name]; }, set(v) { node.props[name] = v; } });
 }
 return { api: api };
}
return make("stack", null).api;
}
function fwbCollect(n, out) {
out = out || [];
if (!n) return out;
if (n.kind === "text") out.push(n);
for (const c of n.children || []) fwbCollect(c, out);
return out;
}
function fwbStrings(n) { return fwbCollect(n).map(t => String(t.props.text !== undefined ? t.props.text : t.value)); }
function fwbCopy(parent, n, opts) {
opts = opts || {};
if (!n) return null;
let dest = null;
if (n.kind === "stack") {
 dest = parent.addStack();
 for (const c of n.calls) {
   if (c[0] === "setPadding" && opts.pad) dest.setPadding(Math.min(c[1][0], opts.pad), c[1][1], Math.min(c[1][2], opts.pad), c[1][3]);
   else dest[c[0]].apply(dest, c[1]);
 }
} else if (n.kind === "text") {
 dest = parent.addText(fwbSafe(n.value));
} else if (n.kind === "image") dest = parent.addImage(n.value);
else if (n.kind === "date") dest = parent.addDate(n.value);
else if (n.kind === "spacer") {
 if (n.value == null) parent.addSpacer();
 else parent.addSpacer(opts.compact ? Math.min(n.value, 2) : n.value);
 return null;
}
if (!dest) return null;
for (const k of Object.keys(n.props)) {
 const v = n.props[k];
 if (v === undefined) continue;
 if (k === "imageSize" && opts.compact && v && v.height > 16) {
   const scale = 16 / v.height;
   dest[k] = new Size(v.width * scale, 16);
 } else if (k === "text") dest[k] = fwbSafe(v);
 else dest[k] = v;
}
if (n.kind === "stack") for (const c of n.children) fwbCopy(dest, c, opts);
return dest;
}
function fwbLine(parent, parts, opts) {
opts = opts || {};
const row = fwbStack(parent, true);
if (opts.bg) { row.backgroundColor = new Color(C.card); row.cornerRadius = 5; }
if (!opts.plain) row.setPadding(opts.pad == null ? 1 : opts.pad, 4, opts.pad == null ? 1 : opts.pad, 4);
if (opts.url) row.url = opts.url;
let count = 0;
for (const p of parts) {
 if (p == null || p === "") continue;
 const value = typeof p === "object" ? (p.kind === "text" ? p.value : p.text) : p;
 if (value == null || String(value).trim() === "") continue;
 if (count && opts.sep !== false) { row.addSpacer(3); fwbText(row, "·", opts.size || 9, C.muted, false); row.addSpacer(3); }
 const color = typeof p === "object" ? (p.kind === "text" ? p.props.textColor : p.color) : null;
 fwbText(row, String(value).trim(), opts.size || 9, color || opts.color || C.text, opts.bold && count === 0);
 count++;
}
row.addSpacer();
return row;
}
function fwbJoin(nodes, fallback) {
const s = (nodes || []).map(n => String(n && typeof n === "object" ? (n.value == null ? "" : n.value) : (n == null ? "" : n)).trim()).filter(x => x && x !== "·").join(" ");
return s || fallback || "";
}
function fwbBattery(parent, data, family, width, recorded) {
const row = fwbStack(parent, true, 4);
const defs = [
 {key:"wildcat", name:"Wildcat", short:"Wildcat"},
 {key:"printroom", name:"Power Station", short:"Power St."},
 {key:"yurt", name:"Hot Water Shed", short:"H₂O Shed"}
];
const cw = Math.floor((width - 8) / 3);
const banks = fwbObj(fwbObj(data.power_flow).banks);
defs.forEach((b,i) => {
 const bank = fwbObj(banks[b.key]);
 let soc = fwbNum(data[b.key + "_soc_est_pct"]);
 if (soc == null) soc = fwbNum(bank.soc_pct);
 const c = fwbCard(row, cw, family === "large" ? 3 : 2);
 c.setPadding(family === "large" ? 3 : 2, 4, family === "large" ? 3 : 2, 4);
 c.url = farmViewUrl(FARM_VIEW_FLOW);
 let color = C.greenBright;
 try { color = bankMorningColor(data, b.key) || C.greenBright; } catch(e) {}
 if (family === "large") {
   const top = fwbStack(c,true);
   fwbText(top,b.name,9,C.muted,true);
   const mid = fwbStack(c,true);
   fwbText(mid,soc == null ? "—" : Math.round(soc)+"%",20,color,true);
   mid.addSpacer();
   const old = recorded && recorded.children.filter(x=>x.kind==="stack")[i];
   const ts=old ? fwbStrings(old) : [];
   const volts=ts.find(t=>/\d(?:\.\d+)?V(?:\s|$)/.test(t));
   if(volts)fwbText(mid,volts,9,C.muted,false);
   const bottom=fwbStack(c,true);
   let rate="";
   if(ts.length>1)rate=ts[1];
   else { try{rate=bankRateDisplay(data,b.key).text;}catch(e){} }
   fwbText(bottom,rate || "rate n/a",8,C.text,false);
   bottom.addSpacer();
   if(ts.length>3) {
     bottom.addSpacer(3);
     fwbText(bottom,ts[ts.length-1].replace(" kWh/24h","kWh/24h").replace(" kWh","kWh"),8,C.muted,false);
   }
 } else if(family === "medium") {
   fwbText(c,b.name,9,C.muted,true);
   fwbText(c,soc == null ? "—" : Math.round(soc)+"%",20,color,true);
 } else {
   fwbText(c,b.short,8,C.muted,true);
   fwbText(c,soc == null ? "—" : Math.round(soc)+"%",16,color,true);
 }
});
}
function fwbRVSection(parent,data,family) {
const on=fwbFridge(data);
const savings=fwbSavingsText(data,"rv_fridge_off",false);
if(on==null && !savings)return;
if(family==="small") {
 const row=fwbStack(parent,true,4);
 if(on!=null) {
   fwbAddRV(row,on,32);
   fwbText(row,on ? "RV fridge ON" : "RV fridge OFF",9,on ? C.blue : C.text,true);
 }
 row.addSpacer();
 const short=fwbSavingsText(data,"rv_fridge_off",true);
 if(short)fwbText(parent,short,8,C.muted,false);
 return;
}
if(family==="medium") {
 const row=fwbStack(parent,true,5);
 row.url=farmViewUrl(FARM_VIEW_FLOW);
 if(on!=null) {
   fwbAddRV(row,on,34);
   fwbText(row,on ? "RV on" : "RV off",9,on ? C.blue : C.text,true);
 }
 const s=fwbSaving(data,"rv_fridge_off");
 let txt=savings;
 if(s && on!==false && s.hypothetical!==true && s.running!==false) {
   const cur=s.current_savings && typeof s.current_savings==="object" ? s.current_savings : s;
   const p=fwbNum(cur.pct_per_day), k=fwbNum(cur.kwh_per_day), e=fwbNum(cur.extra_4pc_hours);
   const bits=[];
   if(p!=null)bits.push("~"+fwbRound(p)+"%");
   if(k!=null)bits.push("~"+fwbRound(k)+" kWh");
   txt=bits.length ? "Unplug saves "+bits.join(" / ")+"/day" : fwbSafe(s.text||"");
   if(e!=null && e>0)txt+=" · +"+fwbRound(e)+"h"+(s.capped?"+":"")+" 4 PCs";
 }
 if(txt)fwbText(row,txt,8.5,C.text,false);
 row.addSpacer();
 return;
}
const row=fwbStack(parent,true,6);
row.setPadding(2,4,2,4);
row.backgroundColor=new Color(C.card);
row.cornerRadius=6;
row.url=farmViewUrl(FARM_VIEW_FLOW);
if(on!=null)fwbAddRV(row,on,42);
const col=fwbStack(row,false,1);
if(on!=null)fwbText(col,"RV fridge "+(on?"ON":"OFF"),9,on?C.blue:C.text,true);
if(savings)fwbText(col,savings,8.5,C.text,false);
row.addSpacer();
}
function fwbRenderCompact(target, recorded, data, family) {
const root=recorded.fwbNode;
const sections=root.children.filter(n=>n.kind==="stack");
const first=n=>(fwbStrings(n)[0]||"").trim();
const find=(pred)=>sections.find(pred)||null;
const header=sections[0]||null;
const top=find(n=>n.children.some(c=>String(c.props && c.props.url||"").indexOf("view=mine")>=0));
const battery=find(n=>/^WILDCAT$/i.test(first(n)));
const alert=sections[1] && sections[1]!==top && sections[1]!==battery ? sections[1] : null;
const steve=find(n=>first(n)==="STEVE");
const econ=find(n=>n!==header && first(n)==="FARM" && n!==top);
const net=find(n=>first(n)==="PRL NET");
const down=find(n=>first(n)==="24H DOWN");
const bal=find(n=>first(n)==="BAL");
const gen=find(n=>fwbStrings(n).some(t=>/^Generator today|^Transfer savings|^Propane/i.test(t)));
const footer=find(n=>n.children.some(c=>String(c.props && c.props.url||"").indexOf("kind=refresh_feed")>=0));
const rigs=fwbObj(data.rigs);
const width=fwbWidth(family)-(family==="small"?16:16);
for(const k of ["backgroundGradient","backgroundColor","url","refreshAfterDate"]) {
 if(root.props[k]!==undefined)target[k]=root.props[k];
}
target.setPadding(family==="large"?6:7,8,family==="large"?6:7,8);
let alertInfo={text:fwbSafe(data.alert_text||"All clear"),color:C.greenBright,bg:"#12261A"};
try { alertInfo=alertDisplay(data,feedAgeMinutes(data)); } catch(e) {}
function gap(n) { target.addSpacer(n); target.addSpacer(); }
function smallHead() {
 const h=fwbStack(target,true);
 fwbText(h,"FARM",11,C.bright,true);
 h.addSpacer(4);
 if(family==="small") {
   fwbText(h,alertInfo.text,8.5,alertInfo.color,true);
   h.url=farmViewUrl(FARM_VIEW_ALERT);
 } else {
   const ts=header?fwbStrings(header):[];
   const btc=ts.find(t=>/^BTC /.test(t));
   if(btc)fwbText(h,btc,9,C.amber,true);
   h.addSpacer();
   fwbText(h,alertInfo.text,9,alertInfo.color,true);
 }
 h.addSpacer();
 const ts=header?fwbStrings(header):[];
 const clock=ts.length?ts[ts.length-1]:"";
 if(/^\d|Cached/.test(clock))fwbText(h,clock,8.5,C.muted,false);
}
function flatSection(n,size) {
 if(!n)return;
 const row=fwbStack(target,false);
 row.backgroundColor=new Color(C.card);
 row.cornerRadius=5;
 const nodes=fwbCollect(n);
 const line=fwbStack(row,true);
 line.setPadding(1,4,1,4);
 if(n.props.url)line.url=n.props.url;
 let count=0;
 nodes.forEach((t,i)=>{
   const v=String(t.value).trim();
   if(!v || v==="·")return;
   if(count)line.addSpacer(i===1?4:3);
   fwbText(line,v.replace(/^·\s*/,""),size||9,t.props.textColor||C.text,i===0);
   count++;
 });
 line.addSpacer();
}
if(family==="small" || family==="medium") {
 smallHead();
 gap(family==="small"?4:4);
 fwbBattery(target,data,family,width,battery);
 gap(4);
 if(family==="small") {
   const ph=fwbHours(data);
   if(ph.full)fwbText(target,"Play time",8,C.muted,true);
   fwbPlay(target,data,true);
   gap(4);
   fwbRVSection(target,data,"small");
 } else {
   fwbPlay(target,data,false);
   gap(4);
   fwbRVSection(target,data,"medium");
   gap(4);
   const row=fwbStack(target,true);
   const solar=fwbNum(data.total_pv_kw);
   const g=fwbObj(data.generator);
   const online=fwbNum(data.rigs_online);
   const parts=[];
   parts.push("Solar "+(solar==null?"—":fwbRound(solar)+" kW"));
   parts.push("Rigs "+(online==null?"—":Math.round(online)+"/4 online"));
   const gt=fwbObj(g.today);
   if(g.running===true)parts.push("Generator on");
   else if(fwbNum(gt.run_h)!=null && fwbNum(gt.cost_usd)!=null && (!gt.date || gt.date===fwbDay())) parts.push("Generator "+fwbRound(gt.run_h)+"h · $"+Number(gt.cost_usd).toFixed(2));
   else parts.push("Generator off");
   fwbLine(row,parts,{size:8.5,plain:true});
 }
 return;
}

// Large: retain the existing farm sections in a denser arrangement.
if(header)fwbCopy(target,header,{pad:1,compact:true});
gap(2);
if(alert)fwbCopy(target,alert,{pad:1,compact:true});
gap(3);
fwbBattery(target,data,"large",width,battery);
gap(3);
fwbPlay(target,data,false);
gap(2);
fwbRVSection(target,data,"large");
gap(3);

if(top) {
 const cards=top.children.filter(c=>c.kind==="stack");
 const row=fwbStack(target,true,4);
 const cw=Math.floor((width-8)/3);
 cards.slice(0,3).forEach((card,i)=>{
   const ts=fwbCollect(card);
   const c=fwbCard(row,cw,2);
   if(card.props.url)c.url=card.props.url;
   const names=["Mining","Solar","PRL"];
   const a=fwbStack(c,true);
   fwbText(a,names[i],8.5,C.muted,true);
   a.addSpacer();
   let main=null,rest=[];
   if(i===0) {
     main=ts.find(t=>/^(?:[\d.]+|—)\s*(?:PH|TH)|n\/a$/.test(String(t.value)))||ts[1];
     rest=ts.filter(t=>t!==main && t!==ts[0]);
   } else if(i===1) {
     main=ts.find(t=>/kW$/.test(String(t.value)))||ts[1];
     rest=ts.filter(t=>t!==main && t!==ts[0]);
   } else {
     main=ts.find(t=>/^\$[0-9]/.test(String(t.value)) && !/^Sell/.test(String(t.value)))||ts[2];
     rest=ts.filter(t=>/^H /.test(String(t.value)));
   }
   if(main)fwbText(a,main.value,10,main.props.textColor||C.bright,true);
   const second=rest.map(t=>String(t.value).trim()).filter(Boolean);
   if(i===0 && second.length>1)second.length=1;
   if(i===1 && second.join(" · ").length>22 && second.length>1)second.length=1;
   fwbText(c,second.join(" · ")||"—",8.5,C.text,false);
 });
 gap(3);
}

// Four rigs, one compact row each.
const rigBox=fwbStack(target,false,1);
rigBox.backgroundColor=new Color(C.card);
rigBox.cornerRadius=6;
rigBox.setPadding(2,4,2,4);
rigBox.url="shortcuts://run-shortcut?name=Open%20Eufy";
const rigDefs=[["yurt","YURT"],["printroom","PRINT"],["wildcat1","W1"],["wildcat2","W2"]];
let symbols=[];
try{symbols=rigStatusSymbols(data);}catch(e){}
const inner=width-8;
const cols=[Math.floor(inner*.21),Math.floor(inner*.20),Math.floor(inner*.20),Math.floor(inner*.12),Math.floor(inner*.12)];
cols.push(inner-cols.reduce((a,b)=>a+b,0));
function rigRow(values,colors,headerRow) {
 const row=fwbStack(rigBox,true);
 values.forEach((v,j)=>{
   const c=fwbStack(row,true);
   c.size=new Size(cols[j],0);
   fwbText(c,v,headerRow?7.5:8.5,colors?colors[j]:C.muted,headerRow||j===0);
   c.addSpacer();
 });
}
rigRow(["RIG","HASH","POWER","MINED","KWH","LOST 24H"],null,true);
rigDefs.forEach((r,i)=>{
 const d=fwbObj(rigs[r[0]]);
 const hr=fwbNum(d.hashrate_ph);
 const pw=fwbNum(d.power_w)!=null?fwbNum(d.power_w):(fwbNum(d.power_kw)!=null?fwbNum(d.power_kw)*1000:null);
 const temp=fwbNum(d.max_c);
 const earned=fwbNum(d.daily_usd);
 const kwh=fwbNum(d.daily_kwh);
 const lost=fwbNum(d.lost_24h_usd);
 let sym=symbols[i]||"";
 if(sym===HEAT_WAVES)sym="♨";
 else if(sym===SINGLE_LEAF)sym="🍃";
 const values=[
   (sym?sym+" ":"")+r[1],
   (hr==null?"—":hr>=1?hr.toFixed(2)+" PH":Math.round(hr*1000)+" TH")+(temp!=null && d.online?" "+Math.round(temp)+"°":""),
   pw==null?"—":Math.round(pw)+"W"+(fwbNum(d.avg_fan_pct)!=null && d.online?" "+Math.round(d.avg_fan_pct)+"%":""),
   earned==null?"—":"$"+Math.round(earned),
   kwh==null?"—":fwbRound(kwh),
   lost==null?"—":lost<.05?"$0":"−$"+lost.toFixed(2)
 ];
 let nameColor=C.bright;
 try{nameColor=rigModeLabelColor(symbols[i])||nameColor;}catch(e){}
 rigRow(values,[nameColor,C.text,C.blue,C.green,C.amber,lost!=null&&lost>=.05?C.muted:C.dim],false);
});
gap(3);

if(steve) {
 const parts=[ "STEVE", data.steve_stance||"", data.steve_summary||"" ];
 const sr=fwbLine(target,parts,{size:8.5,url:steve.props.url,bg:true,bold:true});
 if(steve.props.borderWidth){sr.borderWidth=steve.props.borderWidth;sr.borderColor=steve.props.borderColor;}
 gap(2);
}
if(econ){flatSection(econ,8.5);gap(2);}

// Pair shorter summaries to leave room for power and gaming information.
if(net || bal) {
 const row=fwbStack(target,true,4);
 const half=Math.floor((width-4)/2);
 for(const pair of [[net,0],[bal,1]]) {
   const n=pair[0];
   if(!n)continue;
   const c=fwbStack(row,true);
   c.setPadding(1,4,1,4);
   c.backgroundColor=new Color(C.card);
   c.cornerRadius=5;
   c.size=new Size(half,0);
   if(n.props.url)c.url=n.props.url;
   const ts=fwbStrings(n);
   let txt="";
   if(pair[1]===0)txt="PRL NET "+(ts[1]||"—").split(" · ")[0]+(ts.length>2?" · "+ts[ts.length-1]:"");
   else txt="BAL "+ts.slice(1,3).join("").trim();
   fwbText(c,txt,8.5,C.text,false);
   c.addSpacer();
 }
 gap(2);
}
if(down){flatSection(down,8.5);gap(2);}
if(gen){
 for(const t of fwbCollect(gen)) {
   t.value=String(t.value).replace(/^Transfer savings /,"Transfer saved ").replace(" · lifetime saved "," · lifetime ");
 }
 fwbCopy(target,gen,{pad:1,compact:true});gap(2);
}
if(footer)fwbCopy(target,footer,{pad:1,compact:true});

// Preserve any future root sections that this layout does not recognize.
const known=[header,alert,top,battery,steve,econ,net,down,bal,gen,footer];
for(const n of sections) {
 if(known.indexOf(n)>=0)continue;
 const ts=fwbStrings(n);
 if(n.children.some(c=>c.kind==="stack" && String(c.props.url||"").indexOf("shortcuts://")===0))continue;
 if(ts.length)fwbLine(target,ts.slice(0,6),{size:8.5});
}
}
function fwbDay() {
try { return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()); }
catch(e) { return ""; }
}

const ALERT_LAUNCH_PARAMS = alertLaunchParams();
const URL_REFRESH = urlKindIs(REFRESH_ACTION_ID);
const URL_FULL_REFRESH = urlKindIs(FULL_REFRESH_KIND);
const URL_SHUNT_CAMERA = urlKindIs(SHUNT_CAMERA_KIND);
const URL_POWER_TRANSFER = urlKindIs(POWER_TRANSFER_KIND);
const URL_FARM_VIEW = farmViewRequested();
const ALERT_LAUNCHED = !config.runsInWidget && !!(ALERT_LAUNCH_PARAMS.kind) && !URL_REFRESH && !URL_FULL_REFRESH && !URL_SHUNT_CAMERA && !URL_POWER_TRANSFER;
if (URL_FARM_VIEW) {
await farmViewMain(URL_FARM_VIEW);
} else if (URL_REFRESH) {
await basicRefreshMain();
} else if (URL_FULL_REFRESH) {
await fullRefreshMain();
} else if (URL_SHUNT_CAMERA) {
await shuntCameraCheckMain();
} else if (URL_POWER_TRANSFER) {
await powerTransferActionMain();
}
if (ALERT_LAUNCHED) {
await alertActionMain(ALERT_LAUNCH_PARAMS);
} else if (!config.runsInWidget) {
let previewParam = "";
try { previewParam = String(args.widgetParameter || "").trim().toLowerCase(); } catch (e) {}
if (previewParam === "test") await alertPreviewMain();
}
if (!URL_FARM_VIEW && !URL_REFRESH && !URL_FULL_REFRESH && !URL_SHUNT_CAMERA && !URL_POWER_TRANSFER) {
const loadedFeed = await loadData();
const { cached, refreshSoon } = loadedFeed;
const data = smartenAlertBar(applyPublicPrices(clearRecoveredOfflineAlert(loadedFeed.data)));
const prlVolumeData = await prlVolumePromise;
const prlVolume = prlVolumeData ? num(prlVolumeData.volume) : null;
const prlVolumeChange = prlVolumeData ? num(prlVolumeData.change) : null;
const prlSliceChange = await prlSliceTrendPromise;
const quantusSell = await quantusSellPromise;
const fwbActual = new ListWidget();
const fwbFamily = typeof config !== "undefined" && config.widgetFamily ? config.widgetFamily : "large";
const fwbCompact = !!data && ["small", "medium", "large"].indexOf(fwbFamily) >= 0;
let w = fwbCompact ? fwbRecorder() : fwbActual;
w.setPadding(6, 11, 6, 11);
w.url = "https://the.hiveos.farm/farms/__FARM_P_HIVE_FARM__/";
const HIVEOS_FARM_URL = "https://the.hiveos.farm/farms/__FARM_P_HIVE_FARM__/";
const SAFETRADE_PEARL_URL = "https://safetrade.com/exchange/PEARL-USDT";
const EG4_MONITOR_URL = "https://monitor.eg4electronics.com";
// The security-app.eufylife.com/app/open universal link opened a blank screen on the iPhone.
// No verified iOS link opens the Eufy app on its home or camera screen.
// Restored the web portal so the tap no longer lands on that blank page.
// It still says "Please view the video on pc" on iPhone. Use a Shortcut with Open App for the app itself.
const EUFY_CAMERAS_URL = "shortcuts://run-shortcut?name=Open%20Eufy";
const TANGEM_WALLET_URL = "tangem://redirect";
// Per-rig hashrate %: current HiveOS hashrate / that rig's historical high HiveOS hashrate.
// Highs come from the feed (hashrate_high_ph, maintained by build_watch_status.py);
// the constants are the highs found in the saved HiveOS history (Oct 16 - Dec 27, 2026).
const RIG_HASHRATE_HIGH_PH = { yurt: 1.408, printroom: 0.8243, wildcat1: 1.228, wildcat2: 1.431 };
function rigHashrateHighPh(key, r) {
const fed = num(r && r.hashrate_high_ph);
if (fed != null && fed > 0) return fed;
return RIG_HASHRATE_HIGH_PH[key] || null;
}
// Per-rig mining power %: same rule as miningPowerPct, for one rig.
// Sum of per-card power limits (each capped at 250W) / (rig card count x 250W).
// A rig that is offline, stopped, or at zero hashrate counts as 0%.
// True when Print Room is powered down with its storm tally showing (title stays clean).
function stormDownEarlyFlag(key, d) {
if (key !== "printroom") return false;
const storm = num(d && d.storm_lost_usd);
const down = d && (d.online === false || (d.online === true && num(d.hashrate_ph) != null && num(d.hashrate_ph) <= 0.01));
return storm != null && storm > 0 && !!down;
}
function rigMiningPowerPct(key, r) {
const defs = { yurt: 7, printroom: 4, wildcat1: 6, wildcat2: 7 };
r = r || {};
const limits = (Array.isArray(r.power_limits_w) ? r.power_limits_w : [])
.map(num).filter(x => x != null && x >= 0);
if (!limits.length) return null;
const n = Math.max(num(r.gpus) || 0, limits.length, defs[key] || 0);
if (n <= 0) return null;
const hr = num(r.hashrate_ph);
const rigHashing = r.online !== false && (hr == null ? r.online === true : hr > 0.01);
let got = 0;
if (rigHashing) for (const pl of limits) if (pl > 0) got += Math.min(pl, 250);
return Math.max(0, Math.min(100, 100 * got / (250 * n)));
}
// One symbol per rig, tile order: Yurt, Print Room, Wildcat 1, Wildcat 2.
//   💤 miner stopped on purpose (weather power save, manual hold, or low-voltage
//      protection) while the machine itself stays powered
//   ☁️ machine powered down on purpose (power_off)
//   ⚠️ off unexpectedly, reported online but not hashing, or status unknown
function rigStatusSymbols(data) {
const keys = ["yurt", "printroom", "wildcat1", "wildcat2"];
const rigs = (data && data.rigs) || {};
const intentional = Array.isArray(data && data.intentional_stopped_rigs) ? data.intentional_stopped_rigs : [];
const unexpected = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : [];
return keys.map(key => {
const r = rigs[key] || {};
const hr = num(r.hashrate_ph);
const offline = r.online === false || (r.online !== true && ((hr != null && hr <= 0) || intentional.indexOf(key) >= 0 || unexpected.indexOf(key) >= 0));
const silent = r.online === true && hr != null && hr <= 0.01;
if (offline || silent) {
const isIntentional = !silent && r.stop_kind !== "unexpected" && unexpected.indexOf(key) < 0 && (r.stop_kind === "intentional" || intentional.indexOf(key) >= 0 || r.power_off === true || r.manual_hold === true);
if (!isIntentional) return "⚠️";
if (r.power_off === true) return "☁️";
return "💤";
}
if (r.online !== true && !(hr != null && hr > 0.01)) return "⚠️";
// Yurt heat mode (feed flag yurt_heat_mode, from yurt_heat_mode.json) replaces
// the running sun/leaf only. Offline and stopped symbols above stay as they are.
if (key === "yurt" && data && data.yurt_heat_mode === true) return HEAT_WAVES;
return rigEcoActive(r) ? SINGLE_LEAF : "☀️";
});
}
// Rig tile label colors, keyed by the header mode symbol.
//   ☀️ full power: gold
//   🍃 eco: green
//   💤 sleeping (miner stopped on purpose, machine still powered): purple
//   ☁️ powered down on purpose: light blue-gray
//   ⚠️ unexpected alert: red
//   heat waves (drawn) Yurt heat mode while the Yurt is running: orange #FF9F43
function rigModeLabelColor(symbol) {
if (symbol === SINGLE_LEAF) return C.greenBright;
if (symbol === "💤") return new Color("#C9A0FF");
if (symbol === "☁️") return new Color("#B7C9DC");
if (symbol === "⚠️") return C.red;
if (symbol === HEAT_WAVES) return new Color("#FF9F43");
return new Color("#F2CC60");
}
function rigEcoActive(r) {
const limits = (Array.isArray(r && r.power_limits_w) ? r.power_limits_w : [])
.map(num).filter(x => x != null && x > 0).sort((a, b) => a - b);
if (limits.length) {
const median = limits[Math.floor(limits.length / 2)];
// 160W cloudy/eco profile. 190W and 220W taper steps stay full-power sun.
return median <= 175;
}
const nums = String((r && r.pl_text) || "").match(/\d+/g);
if (nums && nums.length) return Math.max.apply(null, nums.map(Number)) <= 175;
return false;
}
function miningPowerPct(data) {
const rigs = (data && data.rigs) || {};
const defs = { yurt: 7, printroom: 4, wildcat1: 6, wildcat2: 7 };
let got = 0, cards = 0, sawLimits = false;
for (const key of Object.keys(defs)) {
const r = rigs[key] || {};
const limits = (Array.isArray(r.power_limits_w) ? r.power_limits_w : [])
.map(num).filter(x => x != null && x >= 0);
const n = Math.max(num(r.gpus) || 0, limits.length, limits.length ? 0 : defs[key]);
cards += n;
if (limits.length) sawLimits = true;
const hr = num(r.hashrate_ph);
const rigHashing = r.online !== false && (hr == null ? r.online === true : hr > 0.01);
if (!rigHashing) continue;
for (const pl of limits) if (pl > 0) got += Math.min(pl, 250);
}
if (!sawLimits || cards <= 0) return null;
return Math.max(0, Math.min(100, 100 * got / (250 * cards)));
}
// Apple Weather has no official scheme; weather:// is widely reported to open the built-in Weather app.
const APPLE_WEATHER_URL = "weather://";
const CCU_VIDEOS_URL = "https://www.youtube.com/@CryptoCrewUniversity/videos";
function steveLatestVideoUrl(d) {
const u = d && typeof d.steve_latest_video_url === "string" ? d.steve_latest_video_url.trim() : "";
return /^https:\/\/(www\.)?youtube\.com\/watch\?v=[\w-]{11}$/.test(u) ? u : CCU_VIDEOS_URL;
}
// Compact age of the latest full-length Crypto Crew University video.
// Computed from steve_latest_video_published on every render, so a cached feed
// still ages correctly and a newer full-length video resets the age on its own.
// Missing or unreadable timestamps return "" and the bar stays unchanged.
function steveVideoAgeText(d, nowMs) {
const raw = d && d.steve_latest_video_published;
if (typeof raw !== "string" || !raw.trim()) return "";
const t = Date.parse(raw.trim());
if (!Number.isFinite(t)) return "";
const now = nowMs == null ? Date.now() : nowMs;
let ms = now - t;
if (ms < 0) {
if (ms > -2 * 3600 * 1000) ms = 0;
else return "";
}
const mins = Math.floor(ms / 60000);
if (mins < 60) return "video <1h ago";
const hours = Math.floor(ms / 3600000);
if (hours < 24) return "video " + hours + "h ago";
const days = Math.floor(ms / 86400000);
return "video " + days + "d ago";
}
// Steve trade waiting for __FARM_P_OWNER__'s approval (Dec 28, 2026).
// Amber/gold rounded badge with opposing trade arrows and a compact "OK?".
function steveTradePending(d) {
return !!(d && d.steve_trade_pending_approval === true);
}
// Steve's chat. The published widget cannot contain an app chat link, so this starts
// from the existing chat link (a placeholder in the published copy, filled back in by
// the loader on the iPhone) and swaps in Steve's agent id.
function steveChatUrl() {
const base = oakleyChatLink();
return base.replace(/id=[0-9a-fA-F-]+/, "id=5333ad17-c223-4b9d-9e03-1cdecc870674");
}
function steveTradeApprovalIcon() {
const dc = new DrawContext();
const W = 168, H = 54;
dc.size = new Size(W, H);
dc.opaque = false;
dc.respectScreenScale = true;
const gold = new Color("#FFB800");
const shape = new Path();
const x0 = 3, y0 = 3, x1 = W - 3, y1 = H - 3, r = 16;
shape.move(new Point(x0 + r, y0));
shape.addLine(new Point(x1 - r, y0));
shape.addCurve(new Point(x1, y0 + r), new Point(x1 - r + r * 0.55, y0), new Point(x1, y0 + r - r * 0.55));
shape.addLine(new Point(x1, y1 - r));
shape.addCurve(new Point(x1 - r, y1), new Point(x1, y1 - r + r * 0.55), new Point(x1 - r + r * 0.55, y1));
shape.addLine(new Point(x0 + r, y1));
shape.addCurve(new Point(x0, y1 - r), new Point(x0 + r - r * 0.55, y1), new Point(x0, y1 - r + r * 0.55));
shape.addLine(new Point(x0, y0 + r));
shape.addCurve(new Point(x0 + r, y0), new Point(x0, y0 + r - r * 0.55), new Point(x0 + r - r * 0.55, y0));
shape.closeSubpath();
dc.setFillColor(new Color("#3A2A00", 0.96));
dc.addPath(shape);
dc.fillPath();
dc.setStrokeColor(gold);
dc.setLineWidth(4.5);
dc.addPath(shape);
dc.strokePath();
// Opposing trade arrows on the left: top arrow points right, bottom arrow points left.
const arrows = new Path();
// top shaft
arrows.move(new Point(16, 18));
arrows.addLine(new Point(46, 18));
arrows.addLine(new Point(46, 14));
arrows.addLine(new Point(58, 22));
arrows.addLine(new Point(46, 30));
arrows.addLine(new Point(46, 26));
arrows.addLine(new Point(16, 26));
arrows.closeSubpath();
dc.setFillColor(gold);
dc.addPath(arrows);
dc.fillPath();
const arrows2 = new Path();
arrows2.move(new Point(58, 32));
arrows2.addLine(new Point(28, 32));
arrows2.addLine(new Point(28, 28));
arrows2.addLine(new Point(16, 36));
arrows2.addLine(new Point(28, 44));
arrows2.addLine(new Point(28, 40));
arrows2.addLine(new Point(58, 40));
arrows2.closeSubpath();
dc.setFillColor(new Color("#FFE08A"));
dc.addPath(arrows2);
dc.fillPath();
dc.setFont(Font.boldSystemFont(28));
dc.setTextColor(Color.white());
dc.setTextAlignedCenter();
dc.drawTextInRect("OK?", new Rect(62, 8, 96, 40));
return dc.getImage();
}
// While any rig is offline, ask iOS for a sooner refresh (~4 min) so recovery shows quickly.
const rigOfflineNow = !!(data && anyRigOffline(data));
w.refreshAfterDate = new Date(Date.now() + (refreshSoon || rigOfflineNow ? (refreshSoon ? 3 : 4) : 10) * 60 * 1000);
function nextSunriseInfo(now) {
// Exact NOAA solar sunrise for __FARM_P_PLACE__ (__FARM_P_LAT__°N, __FARM_P_LON__°W)
const lat = __FARM_P_LAT__ * Math.PI / 180;
const lon = -__FARM_P_LON__;
const zenith = 90.833 * Math.PI / 180;
function sunriseUtcForDate(d) {
const start = Date.UTC(d.getUTCFullYear(), 0, 0);
const n = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86400000);
const lngHour = lon / 15;
const t = n + ((6 - lngHour) / 24);
const M = (0.9856 * t) - 3.289;
let L = M + (1.916 * Math.sin(M * Math.PI / 180)) + (0.020 * Math.sin(2 * M * Math.PI / 180)) + 282.634;
L = ((L % 360) + 360) % 360;
let RA = Math.atan(0.91764 * Math.tan(L * Math.PI / 180)) * 180 / Math.PI;
RA = ((RA % 360) + 360) % 360;
const Lquad = Math.floor(L / 90) * 90;
const RAquad = Math.floor(RA / 90) * 90;
RA = (RA + (Lquad - RAquad)) / 15;
const sinDec = 0.39782 * Math.sin(L * Math.PI / 180);
const cosDec = Math.cos(Math.asin(sinDec));
const cosH = (Math.cos(zenith) - (sinDec * Math.sin(lat))) / (cosDec * Math.cos(lat));
if (cosH > 1 || cosH < -1) return null;
const H = (360 - (Math.acos(cosH) * 180 / Math.PI)) / 15;
const T = H + RA - (0.06571 * t) - 6.622;
let UT = ((T - lngHour) % 24 + 24) % 24;
return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + Math.round(UT * 3600000);
}
const nowMs = now.getTime();
// Check today and tomorrow (in UTC) to find the next upcoming sunrise
for (let offset = 0; offset <= 2; offset++) {
const d = new Date(nowMs + offset * 86400000);
const sr = sunriseUtcForDate(d);
if (sr != null && sr > nowMs + 60000) {
const diffMs = sr - nowMs;
const diffMin = Math.round(diffMs / 60000);
const h = Math.floor(diffMin / 60);
const m = diffMin % 60;
return {
text: h > 0 ? "☀ in " + h + "h " + m + "m" : "☀ in " + m + "m",
hours: diffMs / 3600000
};
}
}
return null;
}
function nextSunsetHours(now) {
// Exact NOAA solar sunset for __FARM_P_PLACE__ (__FARM_P_LAT__°N, __FARM_P_LON__°W)
const lat = __FARM_P_LAT__ * Math.PI / 180;
const lon = -__FARM_P_LON__;
const zenith = 90.833 * Math.PI / 180;
function sunsetUtcForDate(d) {
const start = Date.UTC(d.getUTCFullYear(), 0, 0);
const n = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86400000);
const lngHour = lon / 15;
const t = n + ((18 - lngHour) / 24);
const M = (0.9856 * t) - 3.289;
let L = M + (1.916 * Math.sin(M * Math.PI / 180)) + (0.020 * Math.sin(2 * M * Math.PI / 180)) + 282.634;
L = ((L % 360) + 360) % 360;
let RA = Math.atan(0.91764 * Math.tan(L * Math.PI / 180)) * 180 / Math.PI;
RA = ((RA % 360) + 360) % 360;
const Lquad = Math.floor(L / 90) * 90;
const RAquad = Math.floor(RA / 90) * 90;
RA = (RA + (Lquad - RAquad)) / 15;
const sinDec = 0.39782 * Math.sin(L * Math.PI / 180);
const cosDec = Math.cos(Math.asin(sinDec));
const cosH = (Math.cos(zenith) - (sinDec * Math.sin(lat))) / (cosDec * Math.cos(lat));
if (cosH > 1 || cosH < -1) return null;
const H = (Math.acos(cosH) * 180 / Math.PI) / 15;
const T = H + RA - (0.06571 * t) - 6.622;
let UT = ((T - lngHour) % 24 + 24) % 24;
return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + Math.round(UT * 3600000);
}
const nowMs = now.getTime();
for (let offset = 0; offset <= 1; offset++) {
const d = new Date(nowMs + offset * 86400000);
const ss = sunsetUtcForDate(d);
if (ss != null && ss > nowMs) {
const h = (ss - nowMs) / 3600000;
if (h <= 14) return h;
}
}
return 0;
}
function interpCurve(v, pts) {
if (v == null) return null;
if (v >= pts[0][0]) return pts[0][1];
if (v <= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
for (let i = 0; i < pts.length - 1; i++) {
const [vHi, sHi] = pts[i];
const [vLo, sLo] = pts[i + 1];
if (v <= vHi && v >= vLo) {
const frac = (v - vLo) / (vHi - vLo);
return sLo + frac * (sHi - sLo);
}
}
return null;
}
function daytimeFullnessColor(data, bankKey, now) {
const skyPct = num(data.weather_sky_pct);
const clearFactor = skyPct != null ? Math.max(0.15, 1 - 0.75 * (skyPct / 100)) : 0.85;
const remSunH = Math.max(0, nextSunsetHours(now) - 0.5);
const rigs = data.rigs || {};
const pvNow = num(data.wildcat_pv_kw);
if (bankKey === "wildcat") {
const wv = num(data.wildcat_v_num) ?? num(data.wildcat_v);
if (wv == null) return C.muted;
const curSoc = interpCurve(wv, [[54.2, 99], [53.4, 88], [52.8, 74], [52.2, 54], [51.5, 34], [50.0, 14]]);
if (curSoc >= 95) return C.greenBright;
const w1kw = num((rigs.wildcat1 || {}).power_kw) ?? 1.5;
const w2kw = num((rigs.wildcat2 || {}).power_kw) ?? 1.7;
const drawKw = ((rigs.wildcat1 || {}).online ? w1kw : 0) + ((rigs.wildcat2 || {}).online ? w2kw : 0) + 0.25;
const expectedPv = (pvNow != null && pvNow > 0.5) ? (0.5 * pvNow + 0.5 * (8.5 * clearFactor)) : (8.5 * clearFactor);
const netKw = expectedPv - drawKw;
const eodSoc = Math.max(0, Math.min(100, curSoc + ((netKw * remSunH) / 60) * 100));
return eodSoc >= 90 ? C.greenBright : (eodSoc >= 70 ? C.amber : C.red);
}
if (bankKey === "printroom") {
const pv = num(data.printroom_v_num) ?? num(data.printroom_v);
const measuredAt = Date.parse(data.printroom_v_iso || "");
const viewAt = now instanceof Date ? now.getTime() : Date.now();
const voltageAge = viewAt - measuredAt;
const stale = data.printroom_v_stale === true ||
(Object.prototype.hasOwnProperty.call(data, "printroom_v_iso") &&
(!isFinite(measuredAt) || voltageAge < -300000 || voltageAge > 3600000));
const useSoc = stale || data.printroom_v_source === "shunt" ||
(Object.prototype.hasOwnProperty.call(data, "printroom_v_iso") && num(data.printroom_v_num) == null);
let curSoc;
if (useSoc) {
curSoc = num(data.printroom_soc_est_pct) ?? num(data.watch_soc_printroom);
if (curSoc == null) return C.muted;
} else {
if (pv == null) return C.muted;
curSoc = interpCurve(pv, [[51.8, 99], [51.0, 86], [50.2, 65], [49.5, 45], [48.5, 20]]);
}
if (curSoc >= 95) return C.greenBright;
const prKw = (rigs.printroom || {}).online ? (num((rigs.printroom || {}).power_kw) ?? 1.1) : 0;
const drawKw = prKw + 1.7; // Print Room + 36V charger + house/well/animals baseline
const expectedPv = 8.5 * clearFactor;
const netKw = expectedPv - drawKw;
const eodSoc = Math.max(0, Math.min(100, curSoc + ((netKw * remSunH) / 90) * 100));
return eodSoc >= 90 ? C.greenBright : (eodSoc >= 70 ? C.amber : C.red);
}
return C.muted;
}
function yurtDaytimeFullnessColor(data) {
const curSoc = num(data.yurt_soc_est_pct);
if (curSoc != null && curSoc >= 95) return C.greenBright;
const eodSoc = num(data.yurt_eod_soc_pct);
if (eodSoc == null) return C.muted;
return eodSoc >= 90 ? C.greenBright : (eodSoc >= 70 ? C.amber : C.red);
}
function parseAvgPl(plText, fallback) {
const m = String(plText || "").match(/\d+/g);
if (!m || m.length === 0) return fallback;
const vals = m.map(Number).filter(v => isFinite(v) && v >= 100 && v <= 350);
if (vals.length === 0) return fallback;
return vals.reduce((a, b) => a + b, 0) / vals.length;
}
function sunriseStatus(data, srInfo) {
if (!srInfo) return null;
const srHours = srInfo.hours;
const ageMin = feedAgeMinutes(data);
const elapsedH = ageMin != null ? Math.min(3, ageMin / 60) : 0;
const wh = num(data.wildcat_hours_to_cutoff);
const ph = num(data.printroom_hours_to_cutoff);
const wRun = wh != null ? Math.max(0, wh - elapsedH) : null;
const pRun = ph != null ? Math.max(0, ph - elapsedH) : null;
const yh = num(data.yurt_hours_to_cutoff);
const yRun = yh != null ? Math.max(0, yh - elapsedH) : null;
const runways = [];
if (wRun != null) runways.push(wRun);
if (pRun != null) runways.push(pRun);
if (runways.length === 0 || srHours == null) {
return { text: srInfo.text, color: new Color("#F2CC60"), isRed: false, shortNote: null, fullNote: null, wRun, pRun, yRun, srHours };
}
const marginH = Math.min(...runways) - srHours;
if (marginH >= 1.5) {
return { text: srInfo.text, color: C.greenBright, isRed: false, shortNote: null, fullNote: null, wRun, pRun, yRun, srHours };
}
if (marginH >= 0) {
return { text: srInfo.text, color: C.amber, isRed: false, shortNote: null, fullNote: null, wRun, pRun, yRun, srHours };
}
// Red: build concrete adjustment note for each bank that will drain before sunrise
const rigs = data.rigs || {};
const shortParts = [];
const fullParts = [];
if (wRun != null && wRun < srHours) {
const w1 = rigs.wildcat1 || {};
const w2 = rigs.wildcat2 || {};
const pls = [];
if (w1.online === true) pls.push(parseAvgPl(w1.pl_text, 220));
if (w2.online === true) pls.push(parseAvgPl(w2.pl_text, 220));
const curPl = pls.length ? pls.reduce((a, b) => a + b, 0) / pls.length : 220;
const rawPl = Math.floor((curPl * (wRun / srHours)) / 5) * 5;
const targetPl = Math.max(100, rawPl);
shortParts.push("WC → " + targetPl + "W");
fullParts.push("Trim Wildcat to " + targetPl + "W/card" + (rawPl < 100 ? " (min)" : "") + " to make sunrise");
}
if (pRun != null && pRun < srHours) {
const pr = rigs.printroom || {};
const curPl = parseAvgPl(pr.pl_text, 250);
const rawPl = Math.floor((curPl * (pRun / srHours)) / 5) * 5;
const targetPl = Math.max(100, rawPl);
shortParts.push("PR → " + targetPl + "W");
fullParts.push("Trim Print Room to " + targetPl + "W/card" + (rawPl < 100 ? " (min)" : "") + " to make sunrise");
}
return {
text: srInfo.text,
color: C.red,
isRed: true,
shortNote: shortParts.length ? shortParts.join(" · ") : null,
fullNote: fullParts.length ? fullParts.join(" · ") : null,
wRun,
pRun,
yRun,
srHours
};
}
if (!ALERT_LAUNCHED) {
const bg = new LinearGradient();
bg.colors = [new Color("#0D1117"), new Color("#111822")];
bg.locations = [0, 1];
w.backgroundGradient = bg;
if (!data) {
w.addSpacer();
const t = w.addText("Farm Status unavailable");
t.textColor = Color.white();
t.font = Font.boldSystemFont(16);
t.centerAlignText();
w.addSpacer();
} else {
const trends = parseTrends(data.Farm);
const rigsOnline = num(data.rigs_online) ?? 0;
const rigs = data.rigs || {};
// ---------- Header ----------
const hdr = w.addStack();
hdr.layoutHorizontally();
hdr.centerAlignContent();
// Top-left: FARM, then one status symbol per rig in the rig-tile order
// (Yurt, Print Room, Wildcat 1, Wildcat 2). This replaces the single eco/bolt
// symbol and the rig-count pill. The bottom-right eco leaf is unchanged.
const title = hdr.addText("FARM");
title.font = Font.boldSystemFont(14);
title.textColor = Color.white();
title.lineLimit = 1;
title.minimumScaleFactor = 0.8;
hdr.addSpacer(2);
// Header rig symbols stay one text run, except the drawn Yurt heat-waves icon,
// which is inserted in its place (Yurt is first) without adding a row.
const rigSymList = rigStatusSymbols(data);
if (rigSymList.indexOf(HEAT_WAVES) >= 0 || rigSymList.indexOf(SINGLE_LEAF) >= 0) {
let buf = [];
const flushSyms = () => {
if (!buf.length) return;
const t = hdr.addText(buf.join(""));
t.font = Font.systemFont(12);
t.lineLimit = 1;
t.minimumScaleFactor = 0.6;
buf = [];
};
for (const s of rigSymList) {
if (s === HEAT_WAVES) {
flushSyms();
addHeatWavesIcon(hdr, 13);
} else if (s === SINGLE_LEAF) {
flushSyms();
addSingleLeafIcon(hdr, 13);
} else {
buf.push(s);
}
}
flushSyms();
} else {
const rigSyms = hdr.addText(rigSymList.join(""));
rigSyms.font = Font.systemFont(12);
rigSyms.lineLimit = 1;
rigSyms.minimumScaleFactor = 0.6;
}
hdr.addSpacer(1);
const farmEffPower = num(data.farm_power_kw);
let farmEffPool = poolShareData && num(poolShareData.hashrate) != null
? num(poolShareData.hashrate) / 1e15 : null;
// Deliberately stopped Wildcats are excluded immediately; the pool's 1-hour
// average still contains hashrate from before those stops.
const stoppedWildcats = ["wildcat1", "wildcat2"].filter(k => {
const r = ((data && data.rigs) || {})[k] || {};
return r.online === false && r.miner_stopped === true;
});
if (stoppedWildcats.length) {
const perWorker = poolShareData && poolShareData.workerHashrates;
if (perWorker && typeof perWorker === "object") {
let currentPool = 0;
for (const k of ["yurt", "printroom", "wildcat1", "wildcat2"]) {
const r = ((data && data.rigs) || {})[k] || {};
if (r.online === false || (num(r.hashrate_ph) != null && num(r.hashrate_ph) <= 0.01)) continue;
currentPool += num(perWorker[k]) || 0;
}
farmEffPool = currentPool / 1e15;
} else {
farmEffPool = num(data.farm_ph);
}
}
const farmEff = farmEffPool != null && farmEffPower != null && farmEffPower > 0.01
? farmEffPool / farmEffPower : null;
const farmEffReported = num(data.farm_ph);
let farmEffColor = C.muted;
if (farmEff != null && farmEffReported != null && farmEffReported > 0) {
const ratio = farmEffPool / farmEffReported;
farmEffColor = ratio >= 0.97 ? C.greenBright : (ratio >= 0.90 ? C.amber : C.red);
}
const farmEffT = hdr.addText(farmEff != null ? farmEff.toFixed(2) + " TH/W" : "— TH/W");
farmEffT.font = Font.semiboldSystemFont(10.5);
farmEffT.textColor = farmEffColor;
farmEffT.lineLimit = 1;
farmEffT.minimumScaleFactor = 0.7;
// Mining power %: share of full mining power across all four rigs (Yurt, Print Room,
// Wildcat 1, Wildcat 2). Each card counts its power limit relative to 250W (capped at 250),
// and counts 0 when it is not hashing: the whole rig if it is offline/stopped or its
// HiveOS hashrate is 0, or an individual card whose limit is 0. 100% = every card at
// 250W and hashing. Denominator is always 24 cards x 250W.
const miningPct = miningPowerPct(data);
if (miningPct != null) {
hdr.addSpacer(1);
// Drawn pickaxe marks this top-bar percentage as the rigs' power-limit share.
// 12 pt so it reads as the same yellow pickaxe used on the battery cards.
addPickaxeIcon(hdr, 12);
const mpT = hdr.addText(Math.round(miningPct) + "%");
mpT.font = Font.semiboldSystemFont(10.5);
// Eco power-saving mode uses the same green as the eco leaves, including when
// this percentage would otherwise be amber. Same condition as the bottom-right
// eco leaf: feed eco_mode, and the power-save readout starts with the bolt.
const psForEco = powerSaveDisplay(data);
const ecoPowerShown = data.eco_mode === true && String(psForEco.text || "").indexOf("⚡") === 0;
mpT.textColor = ecoPowerShown ? C.greenBright : (miningPct >= 95 ? C.greenBright : (miningPct >= 60 ? C.text : C.amber));
mpT.lineLimit = 1;
mpT.minimumScaleFactor = 0.7;
}
// Card-weighted average of each rig's current hashrate as a percentage of its historical high.
// Weights are card counts: Yurt 7, Print Room 4, Wildcat 1 6, Wildcat 2 7 (24 cards).
// Offline or stopped rigs count as 0%, matching the mining power percentage.
// All four rigs stay included. Per-rig percentages are unchanged.
const headerHashWeights = { yurt: 7, printroom: 4, wildcat1: 6, wildcat2: 7 };
let headerHashWeighted = 0;
let headerHashWeight = 0;
for (const key of Object.keys(RIG_HASHRATE_HIGH_PH)) {
const r = ((data && data.rigs) || {})[key] || {};
const high = rigHashrateHighPh(key, r);
const current = num(r.hashrate_ph);
if (high == null || high <= 0) continue;
const cards = headerHashWeights[key] || 0;
if (cards <= 0) continue;
if (r.online === false || (current != null && current <= 0)) {
headerHashWeight += cards;
} else if (current != null) {
headerHashWeighted += Math.min(999, 100 * current / high) * cards;
headerHashWeight += cards;
}
}
if (headerHashWeight > 0) {
const avgHashPct = headerHashWeighted / headerHashWeight;
hdr.addSpacer(2);
const ahT = hdr.addText(Math.round(avgHashPct) + "%");
ahT.font = Font.semiboldSystemFont(10.5);
ahT.textColor = C.blue;
ahT.lineLimit = 1;
ahT.minimumScaleFactor = 0.7;
}
hdr.addSpacer();
if (num(data.btc_price_usd) != null) {
// Tap only the BTC price to open the Tangem app and stay there (custom scheme tangem://redirect).
const btcWrap = hdr.addStack();
btcWrap.layoutHorizontally();
btcWrap.centerAlignContent();
btcWrap.url = TANGEM_WALLET_URL;
const btc = btcWrap.addText("BTC $" + commas(data.btc_price_usd));
// Header is tight when the refresh mark ("✓new") is showing, and iOS was
// clipping the price ("BTC $48,2…"). Smaller type plus a lower scale floor
// keeps the full price readable without dropping the refresh mark.
btc.font = Font.semiboldSystemFont(9);
btc.textColor = new Color("#F2A900");
btc.lineLimit = 1;
btc.minimumScaleFactor = 0.55;
hdr.addSpacer(2);
}
// After a manual refresh, the header time is followed by a short result note for 30 min
// (e.g. "9:43 AM ✓10:01", "✓10:01 new", "✕10:01", "AI✓10:01").
const refreshNote = refreshStatusNote(Date.now());
// With a refresh mark, drop AM/PM from the feed time so "✓new" and "AI✓" still fit.
const feedClock = String(data.updated_pt || "");
const feedClockShown = feedClock.replace(/\s?[AP]M$/, "");
// Keep the refresh mark, but use a thin gap so the BTC price is not clipped.
const upd = hdr.addText((cached ? "Cached " : "") + feedClockShown + (refreshNote ? " " + compactRefreshMark(refreshNote.text) : ""));
upd.font = Font.systemFont(10);
const feedAgeMin = feedAgeMinutes(data);
upd.textColor = feedAgeMin != null && fvStaleCritical(feedAgeMin) ? C.red : (feedAgeMin != null && feedAgeMin > fvStaleLimit() ? C.amber : C.muted);
if (refreshNote && !(feedAgeMin != null && feedAgeMin > fvStaleLimit())) upd.textColor = refreshNote.color;
upd.lineLimit = 1;
upd.minimumScaleFactor = 0.6;
w.addSpacer(3);
// Precompute nighttime sunrise status so a red shortfall can also surface in the alert bar
const pvNowKw = num(data.wildcat_pv_kw) ?? 0;
const srInfo = (data.weather_is_day === false && pvNowKw <= 0.05) ? nextSunriseInfo(new Date()) : null;
const srStatus = sunriseStatus(data, srInfo);
// ---------- Alert bar (always visible) ----------
let alert = alertDisplay(data, feedAgeMin);
const feedStaleForAlert = feedAgeMin != null && feedAgeMin > fvStaleLimit();
const trimShown = (!feedStaleForAlert) ? overnightTrimForDisplay(data, srStatus) : null;
const offlineShown = restartBarShowsOffline(alert) && restartOfflineRigs(data).length > 0;
const bothAlerts = !!(trimShown && offlineShown && String(data.alert_level || "none") !== "none");
if (trimShown && !bothAlerts && String(data.alert_level || "none") === "none" && !feedStaleForAlert) {
alert = { text: "\u26a0 " + trimShown.fullNote, color: new Color("#FF7B72"), bg: "#5C1A1B" };
}
const alertBar = w.addStack();
alertBar.layoutHorizontally();
alertBar.centerAlignContent();
alertBar.backgroundColor = new Color(bothAlerts ? "#5C1A1B" : alert.bg);
alertBar.cornerRadius = 8;
alertBar.setPadding(3, 9, 3, 9);
// Miner update: small "⬆" at the left end of the alert bar, only while the feed says a
// newer OneZeroMiner release relevant to the CMP 170HX Pearl rigs is available in HiveOS.
// Hidden otherwise, so the bar is unchanged. Its own tap shows which update it is.
const minerUpd = minerUpdateInfo(data);
if (minerUpd) {
const muSlot = alertBar.addStack();
muSlot.layoutHorizontally();
muSlot.centerAlignContent();
const muT = muSlot.addText("⬆");
muT.font = Font.boldSystemFont(12);
muT.textColor = new Color("#58A6FF");
muT.lineLimit = 1;
muSlot.url = minerUpdateTapUrl(minerUpd);
alertBar.addSpacer(6);
}
if (bothAlerts) {
// Same single bar, two separately tappable sides. Compact trim text keeps both readable.
const offlineSide = alertBar.addStack();
offlineSide.layoutHorizontally();
offlineSide.centerAlignContent();
const offlineTxt = offlineSide.addText(alert.text);
offlineTxt.font = Font.semiboldSystemFont(12);
offlineTxt.textColor = alert.color;
offlineTxt.lineLimit = 1;
offlineTxt.minimumScaleFactor = 0.6;
const restartTap = restartTapAction(data, alert, feedAgeMin, cached);
offlineSide.url = farmViewUrl(FARM_VIEW_ALERT);
alertBar.addSpacer(8);
const trimSide = alertBar.addStack();
trimSide.layoutHorizontally();
trimSide.centerAlignContent();
const trimTxt = trimSide.addText("\u26a0 " + trimShown.shortNote);
trimTxt.font = Font.semiboldSystemFont(12);
trimTxt.textColor = new Color("#FF7B72");
trimTxt.lineLimit = 1;
trimTxt.minimumScaleFactor = 0.6;
trimSide.url = farmViewUrl(FARM_VIEW_ALERT);
alertBar.addSpacer();
} else {
alertBar.addSpacer();
const alertTxt = alertBar.addText(alert.text);
alertTxt.font = Font.semiboldSystemFont(12);
alertTxt.textColor = alert.color;
alertTxt.lineLimit = 1;
alertTxt.minimumScaleFactor = 0.6;
alertBar.addSpacer();
const alertTap = dynamicAlertTap(data, alert, srStatus, feedAgeMin, cached);
if (alertTap) alertBar.url = alertTap.url;
}
// Grok weekly usage: compact rounded percent used, immediately left of the chat icon.
// Hidden when the feed has no value, or when the weekly reset has passed without a
// newer reading. No tap target of its own, so the alert bar keeps its existing tap.
const grokUsageShown = grokUsageText(data);
if (grokUsageShown && grokUsageRunoutText(data)) {
alertBar.addSpacer(6);
const runoutText = grokUsageRunoutText(data);
const combinedUsage = grokUsageShown + " \u00b7 " + runoutText;
let usageWidth = 6;
for (const ch of combinedUsage) {
if (ch === "." || ch === " " || ch === "\u00b7") usageWidth += 3.5;
else if (ch === "m" || ch === "%" || ch === "~") usageWidth += 10;
else if (/[a-z]/.test(ch)) usageWidth += 6.8;
else usageWidth += 7.3;
}
const usageSlot = alertBar.addStack();
usageSlot.layoutHorizontally();
usageSlot.centerAlignContent();
usageSlot.size = new Size(Math.ceil(usageWidth), 15);
usageSlot.addSpacer();
const usageCombined = usageSlot.addText(combinedUsage);
usageCombined.font = Font.semiboldSystemFont(11);
usageCombined.textColor = new Color("#C9D1D9");
usageCombined.lineLimit = 1;
usageCombined.minimumScaleFactor = 0.65;
usageSlot.addSpacer();
} else if (grokUsageShown) {
alertBar.addSpacer(6);
let gu;
if (grokUsageShown.charAt(0) === '$') {
// Reserve enough width for the dollar amount when the alert text is long.
let creditWidth = 2;
for (const ch of grokUsageShown) creditWidth += ch === '.' ? 3.5 : 7.3;
const creditSlot = alertBar.addStack();
creditSlot.layoutHorizontally();
creditSlot.centerAlignContent();
creditSlot.size = new Size(Math.ceil(creditWidth), 15);
creditSlot.addSpacer();
gu = creditSlot.addText(grokUsageShown);
creditSlot.addSpacer();
} else {
gu = alertBar.addText(grokUsageShown);
}
gu.font = Font.semiboldSystemFont(11);
gu.textColor = new Color("#C9D1D9");
gu.lineLimit = 1;
gu.minimumScaleFactor = 0.8;
}
// Chat with Oakley: small icon at the right end of the always-visible alert bar.
// Opens Oakley's chat in the Grok Bot app. Its own tap target; the rest of the bar
// keeps its existing tap. The link is a placeholder in the published copy and is
// filled in by the loader on the iPhone.
{
alertBar.addSpacer(grokUsageShown ? 3 : 6);
const chatSlot = alertBar.addStack();
chatSlot.layoutHorizontally();
chatSlot.centerAlignContent();
chatSlot.setPadding(0,8,0,8);
addGrokLogoIcon(chatSlot, 15);
chatSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&view=oakleychat";
}
w.addSpacer(3);
// Accepted-shares percentage drawn inside a handshake symbol on the FARM tile
// (Dec 28, 2026). Two cuffed arms come in from the left and right and clasp in a
// wide rounded body; the left thumb rests over the top of the clasp and the right
// hand's fingertips curl under the bottom. Solid health color (same thresholds as
// the old text: green >= 99%, amber >= 95%, red below, gray when unknown) with a
// bold dark percentage centered in the clasp. Kept low so the top row keeps its
// height. Retina-scale DrawContext image.
function acceptedHandshakeIcon(text, pct) {
const dc = new DrawContext();
const W = 176, H = 56, DY = 2;
dc.size = new Size(W, H);
dc.opaque = false;
dc.respectScreenScale = true;
const fillHex = pct == null ? "#8B949E" : (pct >= 99 ? "#52D681" : (pct >= 95 ? "#FFB020" : "#FF6B6B"));
const textHex = pct == null ? "#0D1117" : (pct >= 99 ? "#04140B" : (pct >= 95 ? "#2B1A00" : "#2A0606"));
const grooveHex = pct == null ? "#3A4149" : (pct >= 99 ? "#06210F" : (pct >= 95 ? "#5A3A00" : "#5C1414"));
// Scriptable setStrokeColor needs a Color object; a raw hex string throws on iOS.
const groove = new Color(grooveHex);
const fill = new Color(fillHex);
const K = 0.5523;
const rrect = (x0, y0, x1, y1, r) => {
y0 += DY; y1 += DY;
const p = new Path();
p.move(new Point(x0 + r, y0));
p.addLine(new Point(x1 - r, y0));
p.addCurve(new Point(x1, y0 + r), new Point(x1 - r + K * r, y0), new Point(x1, y0 + r - K * r));
p.addLine(new Point(x1, y1 - r));
p.addCurve(new Point(x1 - r, y1), new Point(x1, y1 - r + K * r), new Point(x1 - r + K * r, y1));
p.addLine(new Point(x0 + r, y1));
p.addCurve(new Point(x0, y1 - r), new Point(x0 + r - K * r, y1), new Point(x0, y1 - r + K * r));
p.addLine(new Point(x0, y0 + r));
p.addCurve(new Point(x0 + r, y0), new Point(x0, y0 + r - K * r), new Point(x0 + r - K * r, y0));
p.closeSubpath();
return p;
};
const poly = (pts) => {
const p = new Path();
p.move(new Point(pts[0][0], pts[0][1] + DY));
for (let i = 1; i < pts.length; i++) p.addLine(new Point(pts[i][0], pts[i][1] + DY));
p.closeSubpath();
return p;
};
const paint = (p) => { dc.setFillColor(fill); dc.addPath(p); dc.fillPath(); };
// Left thumb resting over the top of the clasp, angled up toward the right.
paint(poly([[64.9, -1.5], [67.9, -2.2], [70.9, -1.3], [73.0, 1.0], [73.7, 4.0], [72.8, 7.0],
[70.5, 9.1], [51.1, 19.5], [48.1, 20.2], [45.1, 19.3], [43.0, 17.0], [42.3, 14.0], [43.2, 11.0],
[45.5, 8.9]]));
// Shirt cuffs at both outer ends.
paint(rrect(1, 15, 20, 39, 3));
paint(rrect(156, 15, 175, 39, 3));
// Wrists widening from the cuffs into the clasped hands.
paint(poly([[18, 17], [42, 11], [42, 43], [18, 37]]));
paint(poly([[158, 17], [134, 11], [134, 43], [158, 37]]));
// Right hand's fingertips curled under the bottom of the clasp.
for (const x of [94, 109, 124]) paint(rrect(x - 6.5, 40, x + 6.5, 53.5, 6.5));
// Central clasped-hands body, wide enough for the percentage.
paint(rrect(36, 8, 140, 47, 12));
// Detail lines: gaps between the curled fingertips, the thumb edge, and cuff seams.
const detail = (x0, y0, x1, y1, color, wd) => {
const p = new Path();
p.move(new Point(x0, y0 + DY));
p.addLine(new Point(x1, y1 + DY));
dc.setStrokeColor(color);
dc.setLineWidth(wd);
dc.addPath(p);
dc.strokePath();
};
detail(101.5, 45, 101.5, 53, groove, 2.2);
detail(116.5, 45, 116.5, 53, groove, 2.2);
detail(50, 12, 63, 4, groove, 2.2);
detail(21, 17, 21, 37, groove, 2.4);
detail(155, 17, 155, 37, groove, 2.4);
const fs = text.length <= 5 ? 26 : (text.length === 6 ? 22.5 : 19);
dc.setFont(Font.boldSystemFont(fs));
dc.setTextColor(new Color(textHex));
dc.setTextAlignedCenter();
dc.drawTextInRect(text, new Rect(88 - 52, 27.5 + DY - fs * 0.62, 104, fs * 1.3));
return dc.getImage();
}
// ---------- Row 1: Hashrate / Solar / PRL ----------
const topRow = w.addStack();
topRow.layoutHorizontally();
topRow.spacing = 7;
const cHash = makeCard(topRow, 6);
// Tapping the FARM tile opens the animated Pearl mine screen (__FARM_P_OWNER__, Dec 28 2026).
cHash.url = farmViewUrl(FARM_VIEW_MINE);
const hashTop = cHash.addStack();
hashTop.layoutHorizontally();
hashTop.centerAlignContent();
label(hashTop, "FARM");
hashTop.addSpacer();
const acceptedPct = poolShareData ? num(poolShareData.acceptedPct) : null;
// Floor so that any rejected shares prevent displaying 100%.
const acceptedText = acceptedPct != null
? (Math.floor(acceptedPct * 100 + 1e-8) / 100).toFixed(2) + "%" : "—";
let handshakeShown = false;
if (typeof DrawContext === "function" && typeof Size === "function") {
try {
let hsScreenW = 0;
if (typeof Device !== "undefined" && Device && typeof Device.screenSize === "function") {
const hsSz = Device.screenSize();
const hsW = hsSz && Number(hsSz.width);
if (Number.isFinite(hsW) && hsW > 0) hsScreenW = hsW;
}
// Badge width sized to the FARM tile: ~50 pt of room beside "FARM" at 329 pt.
const hsW = hsScreenW >= 428 ? 56 : (hsScreenW >= 393 ? 52 : 49);
const hs = hashTop.addImage(acceptedHandshakeIcon(acceptedText, acceptedPct));
hs.imageSize = new Size(hsW, Math.round(hsW * 56 / 176 * 10) / 10);
handshakeShown = true;
} catch (e) { handshakeShown = false; }
}
if (!handshakeShown) {
const acceptedT = hashTop.addText(acceptedText);
acceptedT.font = Font.semiboldSystemFont(10);
acceptedT.textColor = acceptedPct == null ? C.muted :
(acceptedPct >= 99 ? C.greenBright : (acceptedPct >= 95 ? C.amber : C.red));
acceptedT.lineLimit = 1;
acceptedT.minimumScaleFactor = 0.7;
}
// The handshake badge is a little taller than the old text; trim the gaps below it
// so the FARM tile and the top row keep their height.
cHash.addSpacer(handshakeShown ? 0 : 2);
const farmPh = num(data.farm_ph);
line(cHash, farmPh != null ? farmPh.toFixed(2) + " PH" : "n/a", Font.boldSystemFont(22),
farmHashrateColor(data, feedAgeMin));
cHash.addSpacer(handshakeShown ? 0 : 2);
const usd = num(data.daily_usd) != null ? "$" + Math.round(data.daily_usd) : "n/a";
const prlD = num(data.prl_24h) != null ? Math.round(data.prl_24h) + " PRL" : "";
line(cHash, usd + "/d" + (prlD ? " · " + prlD : ""), Font.mediumSystemFont(12.5), C.text);
cHash.addSpacer(1);
const btcUsdHash = num(data.btc_price_usd);
const dailyUsdHash = num(data.daily_usd);
const satsDay = (dailyUsdHash != null && dailyUsdHash > 0 && btcUsdHash != null && btcUsdHash > 0)
? Math.round((dailyUsdHash / btcUsdHash) * 1e8) : null;
if (satsDay != null) {
const satsTxt = satsDay >= 1000 ? Math.round(satsDay / 1000) + "k sats/d" : satsDay + " sats/d";
const prevSats = num(data.sats_previous_day);
let satsColor = C.muted;
if (prevSats != null && prevSats > 0) {
const satsChange = (satsDay - prevSats) / prevSats * 100;
satsColor = satsChange > 2 ? C.greenBright : (satsChange < -2 ? C.red : C.amber);
}
const projUsdS = num(data.proj_24h_usd);
line(cHash, projUsdS != null ? satsTxt + " →$" + Math.round(projUsdS) : satsTxt, Font.semiboldSystemFont(12), satsColor);
} else {
const projUsdG = num(data.proj_24h_usd);
line(cHash, projUsdG != null ? "→$" + Math.round(projUsdG) + " next 24h" : "24 GPUs · 4 rigs", Font.systemFont(12), C.muted);
}
const cSol = makeCard(topRow, 6);
// Tapping the Solar tile opens the animated power flow screen (__FARM_P_OWNER__, Dec 28 2026).
cSol.url = farmViewUrl(FARM_VIEW_FLOW);
const solTop = cSol.addStack();
solTop.layoutHorizontally();
solTop.centerAlignContent();
const solLbl = solTop.addText("SOLAR");
solLbl.font = Font.semiboldSystemFont(10.5);
solLbl.textColor = C.muted;
solLbl.lineLimit = 1;
if (!srStatus) {
const ssH = nextSunsetHours(new Date());
if (ssH != null && ssH > 0.02) {
const ssMin = Math.round(ssH * 60);
const sh = Math.floor(ssMin / 60);
const sm = ssMin % 60;
const ssTxt = sh > 0 ? "☀ " + sh + "h" + String(sm).padStart(2, "0") + "m" : "☀ " + sm + "m";
solTop.addSpacer();
const ssT = solTop.addText(ssTxt);
ssT.font = Font.semiboldSystemFont(9.5);
ssT.textColor = new Color("#F2CC60");
ssT.lineLimit = 1;
ssT.minimumScaleFactor = 0.55;
}
}
cSol.addSpacer(2);
// Combined farm solar (__FARM_P_OWNER__, Dec 28 2026): Wildcat exact EG4 PV plus the
// shunt/load estimates for Print Room (Power Station) and Yurt (Hot Water Shed).
// Radiance % stays Wildcat's exact EG4 reading vs the clear-sky curve, and the
// color stays the feed solar_color, so absorption curtailment never turns it red.
// Older feeds without the combined fields fall back to Wildcat only.
let solScreenW = 0;
try {
if (typeof Device !== "undefined" && Device && typeof Device.screenSize === "function") {
const sz = Device.screenSize();
const sw = sz && Number(sz.width);
if (Number.isFinite(sw) && sw > 0) solScreenW = sw;
}
} catch (e) {
solScreenW = 0;
}
const solWide = solScreenW >= 428; // 364 pt large widget
const farmPvKw = num(data.farm_pv_kw) != null ? num(data.farm_pv_kw) : num(data.total_pv_kw);
const solKwShown = farmPvKw != null ? farmPvKw : num(data.wildcat_pv_kw);
const solKwTxt = solKwShown == null ? "n/a" : solKwShown.toFixed(1) + " kW";
const radPct = num(data.solar_radiance_pct);
{
const solRow = cSol.addStack();
solRow.layoutHorizontally();
solRow.centerAlignContent();
// One text for "23.3 kW · 80%" (Dec 28, 2026): as two separate texts, iOS gave the
// big kW text too little width and truncated it to "23.3..." even though the tile
// had room to the right of the radiance %. A single run gets the whole row width.
const solPctTxt = radPct != null ? " · " + Math.round(radPct) + "%" : "";
const solKwT = solRow.addText(solKwTxt + solPctTxt);
solKwT.font = Font.boldSystemFont(solWide ? 13.5 : 11.5);
solKwT.textColor = solarKwColor(data, feedAgeMin);
solKwT.lineLimit = 1;
solKwT.minimumScaleFactor = 0.65;
solRow.addSpacer();
}
cSol.addSpacer(2);
const kw1 = (v) => v == null ? "?" : v.toFixed(1);
if (srStatus) {
line(cSol, srStatus.text, Font.semiboldSystemFont(12.5), srStatus.color);
} else if (farmPvKw != null) {
const wcLive = num(data.wildcat_total_pv_w) != null ? num(data.wildcat_total_pv_w) / 1000 : num(data.wildcat_pv_kw);
const prLive = num(data.printroom_pv_w) != null ? num(data.printroom_pv_w) / 1000 : num(data.printroom_pv_kw);
const yLive = num(data.yurt_pv_w) != null ? num(data.yurt_pv_w) / 1000 : num(data.yurt_pv_kw);
// Compact "W·P·Y" live split; kept short so it fits the narrow 329 pt tile.
line(cSol, "W" + kw1(wcLive) + "·P" + kw1(prLive) + "·Y" + kw1(yLive),
Font.mediumSystemFont(solWide ? 12 : 11), C.text);
} else {
const w1pv = num(data.wildcat1_pv_kw);
const w2pv = num(data.wildcat2_pv_kw);
line(cSol, "W1 " + (w1pv != null ? w1pv.toFixed(1) : "?") + " · W2 " + (w2pv != null ? w2pv.toFixed(1) : "?"),
Font.mediumSystemFont(12.5), C.text);
}
cSol.addSpacer(1);
if (srStatus && srStatus.isRed && srStatus.shortNote) {
line(cSol, srStatus.shortNote, Font.semiboldSystemFont(12), C.amber);
} else {
const kwhTxt = (v) => v == null ? "?" : (v < 10 ? v.toFixed(1) : String(Math.round(v)));
const farmToday = num(data.total_pv_today_kwh) != null ? num(data.total_pv_today_kwh) : num(data.farm_pv_today_kwh);
if (farmToday != null) {
line(cSol, "☀ " + kwhTxt(farmToday) + " kWh today",
Font.systemFont(solWide ? 12 : 11), C.muted);
} else {
const w1k = num(data.wildcat1_pv_today_kwh);
const w2k = num(data.wildcat2_pv_today_kwh);
line(cSol, "W1 " + kwhTxt(w1k) + " · W2 " + kwhTxt(w2k) + " kWh",
Font.systemFont(12), C.muted);
}
}
// Keep the Solar tile at its normal equal share of the top row (Dec 28, 2026).
// The smaller single-run kW line would otherwise let this content-sized card
// shrink, which clipped the W/P/Y split line. Same equal-width method as the
// three battery cards.
if (typeof Size === "function") {
try {
let solWidgetW = 329;
if (solScreenW >= 428) solWidgetW = 364;
else if (solScreenW >= 393) solWidgetW = 338;
cSol.size = new Size(Math.floor((solWidgetW - 22 - 14) / 3), 0);
} catch (e) {}
}
const sell = data.prl_sell_signal === true;
const cPrl = makeCard(topRow, 6, sell ? "#1B4332" : C.card);
cPrl.url = SAFETRADE_PEARL_URL;
const prlTop = cPrl.addStack();
prlTop.layoutHorizontally();
prlTop.centerAlignContent();
const prlLbl = prlTop.addText("PRL");
prlLbl.font = Font.semiboldSystemFont(10);
prlLbl.textColor = C.muted;
prlLbl.lineLimit = 1;
prlTop.addSpacer();
let prlVolTxt = "Vol n/a";
if (prlVolume != null) {
const vol = prlVolume >= 1000000 ? (prlVolume / 1000000).toFixed(1) + "M" :
(prlVolume >= 1000 ? (prlVolume / 1000).toFixed(1) + "K" : Math.round(prlVolume).toString());
prlVolTxt = "Vol " + vol;
}
const prlVolT = prlTop.addText(prlVolTxt);
prlVolT.font = Font.semiboldSystemFont(10);
prlVolT.textColor = C.muted;
if (prlVolumeChange != null) {
prlVolT.textColor = prlVolumeChange > 2 ? C.greenBright :
(prlVolumeChange < -2 ? C.red : C.amber);
}
prlVolT.lineLimit = 1;
prlVolT.minimumScaleFactor = 0.7;
cPrl.addSpacer(2);
const chg = num(data.prl_change_24h_pct);
const prlPrice = num(data.prl_price);
const prlTxt = (prlPrice != null ? "$" + prlPrice.toFixed(2) : "n/a") +
(chg != null ? " " + signed(chg, 1, "%") : (trends.prl ? " " + trends.prl : ""));
// Green: sell zone. Yellow: within 5% of the sell target. Red: hold.
const sellTarget = num(data.prl_sell_target);
let prlColor = C.bright;
if (prlPrice != null) {
if (sell || (sellTarget != null && sellTarget > 0 && prlPrice >= sellTarget)) {
prlColor = C.greenBright;
} else if (sellTarget != null && sellTarget > 0) {
prlColor = prlPrice >= sellTarget * 0.95 ? C.amber : C.red;
}
}
line(cPrl, prlTxt, Font.boldSystemFont(19), prlColor);
cPrl.addSpacer(2);
const target = num(data.prl_sell_target);
line(cPrl, sell ? "★ SELL ZONE" : (target != null ? "Sell ≥ $" + target.toFixed(2) : "Sell zone n/a"),
sell ? Font.boldSystemFont(12.5) : Font.mediumSystemFont(12.5),
sell ? C.greenBright : C.muted);
cPrl.addSpacer(1);
const prlHi = num(data.prl_high_24h);
const prlLo = num(data.prl_low_24h);
line(cPrl, "H " + (prlHi != null ? "$" + prlHi.toFixed(2) : "n/a") + " · L " + (prlLo != null ? "$" + prlLo.toFixed(2) : "n/a"),
Font.systemFont(12), C.muted);
w.addSpacer();
// ---------- Row 2: Batteries (streamlined for bigger readable text) ----------
// Three banks side by side: Wildcat, Print Room (Power Station), and the
// Water Heater Shed that powers the Yurt. Same height as the old two-card row:
// label + intake, countdown / time to full, voltage + charge %, mining kWh.
const battRow = w.addStack();
battRow.layoutHorizontally();
battRow.spacing = 5;
// Large-widget width from the phone's screen width, so the three cards can
// be given equal widths. Unknown sizes fall back to the narrow 329 pt widget.
let screenW = 0;
try {
if (typeof Device !== "undefined" && Device && typeof Device.screenSize === "function") {
const sz = Device.screenSize();
const w = sz && Number(sz.width);
if (Number.isFinite(w) && w > 0) screenW = w;
}
} catch (e) {
screenW = 0;
}
let widgetW = 329;
if (screenW >= 428) widgetW = 364;
else if (screenW >= 414) widgetW = 360;
else if (screenW >= 402) widgetW = 348;
else if (screenW >= 393) widgetW = 338;
else if (screenW >= 390) widgetW = 329;
const bankCardW = Math.floor((widgetW - 22 - 10) / 3);
function addBankCard(opts) {
const card = makeCard(battRow, 4);
card.url = EUFY_CAMERAS_URL;
if (typeof Size === "function") {
try { card.size = new Size(bankCardW, 0); } catch (e) {}
}
// Invisible bar so all three cards claim the same width even when one
// countdown is blank. 86 pt fits three cards on the 329 pt iPhone 13 Pro widget.
// A drawing failure must not stop the rest of the widget.
if (typeof DrawContext === "function" && typeof Size === "function") {
try {
const eq = card.addImage(bankCardWidthImage());
if (eq) eq.imageSize = new Size(86, 1);
} catch (e) {}
}
const top = card.addStack();
top.layoutHorizontally();
top.centerAlignContent();
const lbl = top.addText(opts.label);
lbl.font = Font.semiboldSystemFont(10.5);
lbl.textColor = opts.labelColor || C.muted;
lbl.lineLimit = 1;
lbl.minimumScaleFactor = 0.7;
// Live color-coded transfer & switch symbols right after the bank label.
const syms = Array.isArray(opts.switchSymbols) ? opts.switchSymbols.filter(Boolean) : [];
if (!syms.length && opts.switchSymbol) {
if (opts.switchSymbol === "xfer-out" || opts.switchSymbol === "xfer-in") {
syms.push({ type: "xfer", dir: opts.switchSymbol === "xfer-in" ? "in" : "out", palette: "wc_ps" });
} else if (opts.switchSymbol === "h2o") {
syms.push({ type: "h2o" });
}
}
for (let si = 0; si < syms.length; si++) {
const sym = syms[si];
if (si > 0 || sym.type === "h2o") top.addSpacer(2);
if (sym.type === "xfer") {
addPowerTransferActiveIcon(top, XFER_ACTIVE_PT, sym.dir, sym.palette || "wc_ps");
} else if (sym.type === "h2o") {
addH2oHeaterOnIcon(top, H2O_ON_PT);
}
}
top.addSpacer();
if (opts.intake != null) {
const inT = top.addText("In " + Math.round(opts.intake) + "°C");
inT.font = Font.mediumSystemFont(9.5);
inT.textColor = C.text;
inT.lineLimit = 1;
inT.minimumScaleFactor = 0.6;
}
card.addSpacer(1);
const runWrap = card.addStack();
runWrap.layoutHorizontally();
runWrap.centerAlignContent();
const runText = opts.run.text || "";
const runT = runWrap.addText(runText || " ");
if (opts.chargeBank && data.weather_is_day === true && opts.oldRunText === "Not full today") {
runWrap.url = chargeTapUrl(opts.chargeBank, data);
}
runT.font = opts.run.estimated ? Font.semiboldSystemFont(10.5) : Font.systemFont(10.5);
runT.textColor = opts.run.color;
runT.lineLimit = 1;
runT.minimumScaleFactor = 0.6;
runWrap.addSpacer();
card.addSpacer(1);
const voltRow = card.addStack();
voltRow.layoutHorizontally();
voltRow.centerAlignContent();
const vTxt = (opts.volts != null ? opts.volts.toFixed(1) + "V" : "n/a") +
(opts.volts != null && opts.voltsStale ? " old" : "") + (opts.trend ? " " + opts.trend : "");
const voltT = voltRow.addText(vTxt);
voltT.font = Font.boldSystemFont(16);
voltT.textColor = opts.voltColor;
voltT.lineLimit = 1;
voltT.minimumScaleFactor = 0.55;
addBankSocText(voltRow, opts.soc, 12, opts.socColor);
card.addSpacer(1);
const foot = card.addStack();
foot.layoutHorizontally();
foot.centerAlignContent();
if (opts.pvToday != null) {
let sunShown = false;
if (typeof DrawContext === "function") {
try {
const sun = foot.addImage(solarHarvestSunIcon(opts.pvToday));
sun.imageSize = new Size(SUN_KWH_PT, SUN_KWH_PT);
sun.imageOpacity = 1;
sunShown = true;
} catch (e) { sunShown = false; }
}
if (!sunShown) {
const pvT = foot.addText("☀" + Math.round(opts.pvToday));
pvT.font = Font.semiboldSystemFont(10);
pvT.textColor = C.amber;
pvT.lineLimit = 1;
pvT.minimumScaleFactor = 0.7;
}
foot.addSpacer(2);
}
addPickaxeIcon(foot, 15);
foot.addSpacer(1);
const kwhT = foot.addText(opts.kwhText);
kwhT.font = Font.mediumSystemFont(10);
kwhT.textColor = C.text;
kwhT.lineLimit = 1;
kwhT.minimumScaleFactor = 0.55;
foot.addSpacer();
return card;
}
const wRunOld = batterySlotDisplay(data, "wildcat", runtimeDisplay(data.wildcat_hours_to_cutoff, data.wildcat_cutoff_eta_pt, "49V"));
const wRun = bankRateDisplay(data, "wildcat");
const wv = wildcatVoltageInfo(data).volts;
const wcPvToday = num(data.wildcat_pv_today_kwh);
const w1Kwh = num((rigs.wildcat1 || {}).daily_kwh);
const w2Kwh = num((rigs.wildcat2 || {}).daily_kwh);
const wcKwh = (w1Kwh != null || w2Kwh != null) ? ((w1Kwh ?? 0) + (w2Kwh ?? 0)) : null;
const wIn = num((rigs.wildcat2 || {}).intake_c) ?? num((rigs.wildcat1 || {}).intake_c);
const swPt = (data.power_transfer && typeof data.power_transfer === "object") ? data.power_transfer : {};
const xferLiveOn = swPt.is_on === true;
const h2oLiveOn = swPt.h2o_heater_on === true;
const pfSc = (data.power_flow && data.power_flow.shed_charger && typeof data.power_flow.shed_charger === "object") ? data.power_flow.shed_charger : {};
const shedChgOn = (num(pfSc.ac_kw) != null && num(pfSc.ac_kw) > 0.02) || (num(pfSc.dc_kw) != null && num(pfSc.dc_kw) > 0.02);
addBankCard({
label: "WILDCAT",
switchSymbols: xferLiveOn ? [{ type: "xfer", dir: "out", palette: "wc_ps" }] : [],
labelColor: bankModeLabelColor(data, "wildcat"),
intake: wIn,
run: wRun,
oldRunText: wRunOld.text,
chargeBank: "wildcat",
volts: wv,
trend: wildcatTrendDisplay(data, trends.w),
voltColor: voltColor(wv, 50.5, 49.5),
soc: data.wildcat_soc_est_pct,
socColor: bankMorningColor(data, "wildcat"),
pvToday: wcPvToday,
kwhText: wcKwh != null ? wcKwh.toFixed(1) + " kWh" : "n/a"
});
const prRunOld = batterySlotDisplay(data, "printroom", runtimeDisplay(data.printroom_hours_to_cutoff, data.printroom_cutoff_eta_pt, "47.5V"));
const prRun = bankRateDisplay(data, "printroom");
const prHasVoltageMetadata = Object.prototype.hasOwnProperty.call(data, "printroom_v_iso");
const pv = prHasVoltageMetadata ? num(data.printroom_v_num) :
(num(data.printroom_v_num) ?? num(data.printroom_v));
const prMeasuredAt = Date.parse(data.printroom_v_iso || "");
const prVoltageAge = Date.now() - prMeasuredAt;
const prVoltageStale = prHasVoltageMetadata &&
(data.printroom_v_stale === true || !isFinite(prMeasuredAt) ||
prVoltageAge < -300000 || prVoltageAge > 3600000);
const prRig = rigs.printroom || {};
const prKwh = num(prRig.daily_kwh);
const prIn = num(prRig.intake_c);
addBankCard({
label: "PRINT",
switchSymbols: [
xferLiveOn ? { type: "xfer", dir: "in", palette: "wc_ps" } : null,
shedChgOn ? { type: "xfer", dir: "out", palette: "ps_yurt" } : null,
].filter(Boolean),
labelColor: bankModeLabelColor(data, "printroom"),
intake: prIn,
run: prRun,
oldRunText: prRunOld.text,
chargeBank: "printroom",
volts: pv,
voltsStale: prVoltageStale,
// Print Room voltage is a PSU input reading that stops updating while the rig is
// powered off. A "+" from an old 0.1V bounce is not charging, so hide the trend
// while Print Room is off or the Power Station bank is discharging.
trend: prVoltageStale ? "" : printTrendDisplay(data, trends.p),
voltColor: prVoltageStale ? C.muted : voltColor(pv, 49.5, 48.5),
soc: data.printroom_soc_est_pct,
socColor: bankMorningColor(data, "printroom"),
pvToday: num(data.printroom_pv_today_kwh),
kwhText: prKwh != null ? prKwh.toFixed(1) + " kWh/24h" : "n/a"
});
// Water Heater Shed (Yurt). Voltage is the latest shunt reading, with no trend.
// Its overnight countdown runs to empty (the shunt "remaining" time), not to a voltage cutoff.
const yurtRig = rigs.yurt || {};
const yKwh = num(yurtRig.daily_kwh);
const yIn = num(data.yurt_intake_c) ?? num(yurtRig.intake_c);
const yv = num(data.yurt_shunt_v);
const yHours = num(data.yurt_hours_to_cutoff);
let yNight;
if (yHours == null) yNight = { text: "", color: C.dim, estimated: false };
else {
let yc = C.blue;
if (yHours <= 1.5) yc = C.red;
else if (yHours <= 3) yc = C.amber;
yNight = { text: "~" + yHours.toFixed(1) + "h to empty", color: yc, estimated: true };
}
const yRunOld = batterySlotDisplay(data, "yurt", yNight);
const yRun = bankRateDisplay(data, "yurt");
addBankCard({
label: "YURT",
switchSymbols: [
shedChgOn ? { type: "xfer", dir: "in", palette: "ps_yurt" } : null,
h2oLiveOn ? { type: "h2o" } : null,
].filter(Boolean),
labelColor: bankModeLabelColor(data, "yurt"),
intake: yIn,
run: yRun,
chargeBank: null,
volts: yv,
trend: "",
voltColor: yv == null ? C.muted : (yv < 36 ? C.amber : C.green),
soc: data.yurt_soc_est_pct,
socColor: bankMorningColor(data, "yurt"),
pvToday: num(data.yurt_pv_today_kwh),
kwhText: yKwh != null ? yKwh.toFixed(1) + " kWh" : "n/a"
});
w.addSpacer();
// ---------- Steve Market Action strip (summary stays on one line) ----------
if (data.steve_summary || data.steve_stance) {
const stPending = steveTradePending(data);
const stVideoUrl = steveLatestVideoUrl(data);
const stBar = w.addStack();
// Pending approval: the Steve bar opens Steve's chat. Otherwise it keeps opening the latest video.
stBar.url = stPending ? steveChatUrl() : stVideoUrl;
stBar.layoutVertically();
stBar.backgroundColor = new Color(C.card);
stBar.cornerRadius = 8;
stBar.setPadding(3, 10, 3, 10);
if (stPending) {
stBar.borderWidth = 1.5;
stBar.borderColor = new Color("#FFB800");
}
const stTop = stBar.addStack();
stTop.layoutHorizontally();
stTop.centerAlignContent();
const stLbl = stTop.addText("STEVE");
stLbl.font = Font.semiboldSystemFont(10.5);
stLbl.textColor = C.muted;
stTop.addSpacer(6);
const scName = String(data.steve_color || "amber").toLowerCase();
const scColor = scName === "green" ? C.green : (scName === "red" ? C.red : (scName === "blue" ? C.blue : C.amber));
if (data.steve_stance) {
const stStance = stTop.addText(String(data.steve_stance));
stStance.font = Font.boldSystemFont(11.5);
stStance.textColor = scColor;
stStance.lineLimit = 1;
}
if (stPending) {
stTop.addSpacer(6);
const badge = stTop.addStack();
badge.layoutHorizontally();
badge.centerAlignContent();
badge.url = steveChatUrl();
const bi = badge.addImage(steveTradeApprovalIcon());
bi.imageSize = new Size(52, 17);
}
stTop.addSpacer();
const stAge = steveVideoAgeText(data);
if (stAge) {
let ageHost = stTop;
if (stPending) {
// Own tap target so the video age still opens the latest video while a trade is waiting.
ageHost = stTop.addStack();
ageHost.layoutHorizontally();
ageHost.centerAlignContent();
ageHost.url = stVideoUrl;
}
const stAgeT = ageHost.addText(stAge);
stAgeT.font = Font.mediumSystemFont(10.5);
stAgeT.textColor = C.muted;
stAgeT.lineLimit = 1;
stAgeT.minimumScaleFactor = 0.8;
}
if (data.steve_summary) {
stBar.addSpacer(1);
const stSum = stBar.addText(String(data.steve_summary));
stSum.font = Font.mediumSystemFont(12);
stSum.textColor = C.bright;
// One line: shrink slightly instead of wrapping a short leftover such as "to BTC".
stSum.lineLimit = 1;
stSum.minimumScaleFactor = 0.7;
}
w.addSpacer();
}
// ---------- Row 3: Rig temps & details (2x2 grid for larger readable text) ----------
const rigRows = [
[
{ key: "yurt", name: "YURT", temp: data.yurt_max_c, intake: data.yurt_intake_c, gpus: 7 },
{ key: "printroom", name: "PRINT", temp: data.printroom_max_c, intake: null, gpus: 4 },
],
[
{ key: "wildcat1", name: "W1", temp: data.wildcat1_max_c, intake: null, gpus: 6 },
{ key: "wildcat2", name: "W2", temp: data.wildcat2_max_c, intake: null, gpus: 7 },
],
];
// Precompute TH/W per rig so the most efficient rig's efficiency label turns green
const rigThPerW = {};
let bestThPerW = null;
for (const row of rigRows) {
for (const r of row) {
const d = rigs[r.key] || {};
const pw = num(d.power_w) ?? (num(d.power_kw) != null ? num(d.power_kw) * 1000 : null);
const hr = num(d.hashrate_ph) ?? num(d.hashrate_24h_ph);
const eff = (pw != null && pw > 10 && hr != null && hr > 0.05) ? ((hr * 1000) / pw) : null;
rigThPerW[r.key] = eff;
if (eff != null && (bestThPerW == null || eff > bestThPerW)) bestThPerW = eff;
}
}
const rigModeList = rigStatusSymbols(data);
const rigModeSymbols = { yurt: rigModeList[0], printroom: rigModeList[1], wildcat1: rigModeList[2], wildcat2: rigModeList[3] };
for (let ri = 0; ri < rigRows.length; ri++) {
if (ri > 0) w.addSpacer(4);
const tRow = w.addStack();
tRow.layoutHorizontally();
tRow.spacing = 4;
for (const r of rigRows[ri]) {
const d = rigs[r.key] || {};
const temp = num(d.max_c) ?? num(r.temp);
const gpus = num(d.gpus) ?? r.gpus;
const hot = d.hot_gpu != null && d.hot_gpu !== "" ? " G" + d.hot_gpu : "";
const tile = makeCard(tRow, 6);
tile.setPadding(5, 2, 5, 2);
tile.url = EUFY_CAMERAS_URL;
// Line 1: Rig name + hottest GPU on left, TH/W efficiency in middle, big temp on right
const topR = tile.addStack();
topR.layoutHorizontally();
topR.centerAlignContent();
// Mode symbol for this rig, same dynamic symbol as the header (sun, eco leaf,
// sleeping, powered-down cloud, unexpected alert), just before the rig name.
const modeSym = rigModeSymbols[r.key];
if (modeSym === HEAT_WAVES) {
addHeatWavesIcon(topR, 13);
topR.addSpacer(1);
} else if (modeSym === SINGLE_LEAF) {
addSingleLeafIcon(topR, 13);
topR.addSpacer(1);
} else if (modeSym) {
const symT = topR.addText(modeSym);
symT.font = Font.systemFont(10);
symT.lineLimit = 1;
}
const nameT = topR.addText(r.name + hot);
nameT.font = Font.semiboldSystemFont(12);
// Label color follows this rig's header mode symbol (same logic as rigStatusSymbols).
nameT.textColor = rigModeLabelColor(rigModeSymbols[r.key]);
nameT.lineLimit = 1;
nameT.minimumScaleFactor = 0.6;
// Mining power % (card limits vs 250W) sits right after the rig title (Dec 28, 2026).
// Hidden for Print Room while it is powered down, so PRINT G2 stays clean.
const titlePct = rigMiningPowerPct(r.key, d);
if (titlePct != null && !stormDownEarlyFlag(r.key, d)) {
topR.addSpacer(2);
const tpT = topR.addText(Math.round(titlePct) + "%");
tpT.font = Font.semiboldSystemFont(9);
tpT.textColor = C.muted;
tpT.lineLimit = 1;
tpT.minimumScaleFactor = 0.6;
}
topR.addSpacer();
const thPerW = rigThPerW[r.key];
if (thPerW != null) {
// Keep a gap between the title percentage and the efficiency label.
if (titlePct != null && !stormDownEarlyFlag(r.key, d)) topR.addSpacer(2);
const isBestEff = bestThPerW != null && Math.abs(thPerW - bestThPerW) < 0.005;
// Compact "T/W" (Dec 28, 2026) so the efficiency never truncates to "0.83 T...".
const effT = topR.addText(thPerW.toFixed(2) + " T/W");
effT.font = isBestEff ? Font.semiboldSystemFont(9.5) : Font.mediumSystemFont(9.5);
effT.textColor = isBestEff ? C.green : C.text;
effT.lineLimit = 1;
effT.minimumScaleFactor = 0.6;
topR.addSpacer(2);
}
// Print Room storm tally. While the rig is powered down, the stale temperature
// is replaced by the offline time, and the inactive power/fan readings are
// replaced by the cumulative storm loss in dollars and PRL.
const stormUsdEarly = r.key === "printroom" ? num(d.storm_lost_usd) : null;
const stormPrlEarly = r.key === "printroom" ? num(d.storm_lost_prl) : null;
const rigDownEarly = d.online === false || (d.online === true && num(d.hashrate_ph) != null && num(d.hashrate_ph) <= 0.01);
const stormDown = stormUsdEarly != null && stormUsdEarly > 0 && rigDownEarly;
const rstEarly = num(d.restarts_24h);
const downHEarly = num(d.downtime_24h_h);
const downTxtEarly = downHEarly == null ? "" : (downHEarly < 0.05 ? " 0h" : " " + downHEarly.toFixed(1) + "h");
if (stormDown) {
let rstColorEarly = C.muted;
if (rstEarly != null || downHEarly != null) {
if ((rstEarly != null && rstEarly > 4) || (downHEarly != null && downHEarly >= 4)) rstColorEarly = C.red;
else if ((rstEarly != null && rstEarly > 2) || (downHEarly != null && downHEarly >= 2)) rstColorEarly = C.amber;
else if ((rstEarly == null || rstEarly === 0) && (downHEarly == null || downHEarly < 0.05)) rstColorEarly = C.green;
}
const offT = topR.addText("↻" + (rstEarly != null ? Math.round(rstEarly) : "—") + downTxtEarly);
offT.font = Font.semiboldSystemFont(10.5);
offT.textColor = rstColorEarly;
offT.lineLimit = 1;
offT.minimumScaleFactor = 0.7;
} else {
const tempT = topR.addText(temp != null ? Math.round(temp) + "°" : "n/a");
tempT.font = Font.boldSystemFont(18);
tempT.textColor = tempColor(temp);
tempT.lineLimit = 1;
tempT.minimumScaleFactor = 0.7;
}
tile.addSpacer(1);
// Line 2: current hashrate, 24h average beside it, colored power limit on right
const midR = tile.addStack();
midR.layoutHorizontally();
midR.centerAlignContent();
const pl = d.pl_text || "";
const hrPh = num(d.hashrate_ph) ?? num(d.hashrate_24h_ph);
const hrAvg = num(d.hashrate_24h_avg_ph);
const fmtHr = (ph) => ph == null ? "—" : (ph >= 1 ? ph.toFixed(2) + " PH" : Math.round(ph * 1000) + " TH");
const usePhPair = hrPh != null && hrAvg != null && (hrPh >= 1) !== (hrAvg >= 1) && hrPh >= 0.1 && hrAvg >= 0.1;
let hrTxt;
if (hrPh != null) hrTxt = usePhPair ? hrPh.toFixed(2) + " PH" : fmtHr(hrPh);
else hrTxt = gpus + " GPUs";
const sameHrUnit = hrPh != null && hrAvg != null && (hrPh >= 1) === (hrAvg >= 1);
// Keep the unit once when current and 24h average share it, so Yurt's
// longer power limit does not truncate the average.
const hrHigh = rigHashrateHighPh(r.key, d);
const hrPct = (hrHigh != null && hrPh != null && hrPh > 0) ? Math.min(999, 100 * hrPh / hrHigh) : (hrHigh != null && d.online === false ? 0 : null);
const subT = midR.addText(hrTxt);
subT.font = Font.mediumSystemFont(9);
subT.textColor = (hrPh != null && hrAvg != null && hrPh > hrAvg) ? C.green : C.text;
subT.lineLimit = 1;
subT.minimumScaleFactor = 0.65;
// Hashrate % of this rig's historical high, right after the current hashrate.
if (hrPct != null) {
midR.addSpacer(2);
const hpT = midR.addText(Math.round(hrPct) + "%");
hpT.font = Font.semiboldSystemFont(9);
hpT.textColor = hrPct >= 95 ? C.greenBright : (hrPct >= 80 ? C.text : C.amber);
hpT.lineLimit = 1;
hpT.minimumScaleFactor = 0.7;
}
midR.addSpacer(2);
const avgBody = hrAvg == null ? "—" : (usePhPair ? hrAvg.toFixed(2) : (sameHrUnit ? fmtHr(hrAvg).split(" ")[0] : fmtHr(hrAvg)));
const avgT = midR.addText("/24h " + avgBody);
avgT.font = Font.semiboldSystemFont(9);
avgT.textColor = C.blue;
avgT.lineLimit = 1;
avgT.minimumScaleFactor = 0.6;
midR.addSpacer(2);
midR.addSpacer();
if (pl) {
const pls = Array.isArray(d.power_limits_w) ? d.power_limits_w.map(num).filter(v => v != null) : [];
let plColor = C.text;
if (pls.length > 0) {
const minPl = Math.min(...pls);
// Eco power limits (175W or lower, same test as the 🍃 eco label) use the
// eco-mode label green instead of red, so 160W does not look like a problem.
if (rigEcoActive(d)) plColor = C.greenBright;
else if (minPl >= 250) plColor = C.green;
else plColor = C.amber;
}
// Heat-mode Yurt: power-limit text uses the same orange as the rig label.
if (r.key === "yurt" && rigModeSymbols.yurt === HEAT_WAVES) plColor = new Color("#FF9F43");
const plT = midR.addText(pl);
plT.font = Font.semiboldSystemFont(9);
plT.textColor = plColor;
plT.lineLimit = 1;
plT.minimumScaleFactor = 0.7;
}
// Per-rig mining power % moves to line 4 (centered), so line 2 can show the full power limit.
const rigPct = rigMiningPowerPct(r.key, d);
tile.addSpacer(1);
// Line 3: live wattage + external fan avg % and (min-max), 24h restarts on right
const pw = num(d.power_w) ?? (num(d.power_kw) != null ? num(d.power_kw) * 1000 : null);
const fan = num(d.avg_fan_pct);
const fMin = num(d.fan_min_pct);
const fMax = num(d.fan_max_pct);
const fanTxt = fan == null ? "—" : Math.round(fan) + "%";
const fanRange = (fMin != null && fMax != null) ? " (" + Math.round(fMin) + "–" + Math.round(fMax) + ")" : "";
const pwrR = tile.addStack();
pwrR.layoutHorizontally();
pwrR.centerAlignContent();
if (stormDown) {
const prlBit = stormPrlEarly != null ? " · " + stormPrlEarly.toFixed(2) + " PRL" : "";
const pwrT = pwrR.addText("Storm loss −$" + stormUsdEarly.toFixed(2) + prlBit);
pwrT.font = Font.semiboldSystemFont(10.5);
pwrT.textColor = C.amber;
pwrT.lineLimit = 1;
pwrT.minimumScaleFactor = 0.62;
} else {
const pwTxt = (r.key === "wildcat1" && d.power_approx === true && num(d.power_standby_est_w) != null)
? "≈" + Math.round(num(d.power_standby_est_w)) + "W"
: (pw != null ? Math.round(pw) + "W" : "n/a");
const pwrT = pwrR.addText(pwTxt + "🌀" + fanTxt + fanRange);
pwrT.font = Font.semiboldSystemFont(10.5);
pwrT.textColor = C.blue;
pwrT.lineLimit = 1;
pwrT.minimumScaleFactor = 0.55;
pwrR.addSpacer();
const rst = num(d.restarts_24h);
const downH = num(d.downtime_24h_h);
const downTxt = downH == null ? "" : (downH < 0.05 ? " 0h" : " " + downH.toFixed(1) + "h");
let rstColor = C.muted;
if (rst != null || downH != null) {
if ((rst != null && rst > 4) || (downH != null && downH >= 4)) rstColor = C.red;
else if ((rst != null && rst > 2) || (downH != null && downH >= 2)) rstColor = C.amber;
else if ((rst == null || rst === 0) && (downH == null || downH < 0.05)) rstColor = C.green;
}
if (!stormDown) {
const rstT = pwrR.addText("↻" + (rst != null ? Math.round(rst) : "—") + downTxt);
rstT.font = Font.semiboldSystemFont(10.5);
rstT.textColor = rstColor;
rstT.lineLimit = 1;
rstT.minimumScaleFactor = 0.55;
}
}
tile.addSpacer(1);
// Line 4: Mined $/day on left, daily kWh & SDG&E cost on right
const botR = tile.addStack();
botR.layoutHorizontally();
botR.centerAlignContent();
const mined = num(d.daily_usd);
const minedT = botR.addText("Mined " + (mined != null ? "$" + Math.round(mined) : "n/a"));
minedT.font = Font.semiboldSystemFont(10.5);
minedT.textColor = C.green;
minedT.lineLimit = 1;
minedT.minimumScaleFactor = 0.75;
botR.addSpacer();
// Bottom-middle slot: this rig's own 24h lost dollars (feed lost_24h_usd / lost_24h_cause),
// computed with the same baseline and math as the 24H DOWN bar. Green for eco / heat,
// light blue-gray cloud for an intentional storm / manual hold, red for an unintentional
// outage. The mining power % moved next to the rig title.
const rigLost = num(d.lost_24h_usd);
if (rigLost != null) {
const rigCause = String(d.lost_24h_cause || "");
const rigHeld = rigLost >= 0.05 && (rigCause === "storm" || rigCause === "hold");
let rigCloudShown = false;
if (rigHeld && typeof DrawContext === "function") {
try {
const cloud = botR.addImage(rigHoldCloudIcon());
cloud.imageSize = new Size(11, 8);
botR.addSpacer(1);
rigCloudShown = true;
} catch (e) { rigCloudShown = false; }
}
const rigLossText = rigLost < 0.05 ? "$0" : "−$" + rigLost.toFixed(2);
const rlT = botR.addText((rigHeld && !rigCloudShown ? "☁️" : "") + rigLossText);
rlT.font = Font.semiboldSystemFont(9.5);
rlT.textColor = rigLost < 0.05 ? C.muted : (rigCause === "outage" ? new Color("#FF6B63") : (rigHeld ? new Color("#B7C9DC") : new Color("#52D681")));
rlT.lineLimit = 1;
rlT.minimumScaleFactor = 0.7;
}
botR.addSpacer();
const dk = num(d.daily_kwh);
const sc = num(d.sdge_daily_cost_usd);
const kwhTxt = dk != null ? (dk >= 10 ? Math.round(dk) : dk.toFixed(1)) + "kWh" : "n/a";
const costT = botR.addText(kwhTxt + "·" + (sc != null ? "$" + Math.round(sc) : "n/a"));
costT.font = Font.semiboldSystemFont(10.5);
costT.textColor = C.amber;
costT.lineLimit = 1;
costT.minimumScaleFactor = 0.75;
}
}
w.addSpacer();
// ---------- Farm Power & Economics strip ----------
const econBar = w.addStack();
econBar.url = HIVEOS_FARM_URL;
econBar.layoutHorizontally();
econBar.centerAlignContent();
econBar.backgroundColor = new Color(C.card);
econBar.cornerRadius = 8;
econBar.setPadding(3, 10, 3, 10);
const econLbl = econBar.addText("FARM");
econLbl.font = Font.semiboldSystemFont(11);
econLbl.textColor = C.muted;
econBar.addSpacer(6);
const farmKw = num(data.farm_power_kw);
const used = num(data.farm_used_kwh);
const minedUsd = num(data.daily_usd);
const centsKwh = (minedUsd != null && used != null && used > 0) ? ((minedUsd / used) * 100) : null;
const drawTxt = (farmKw != null ? farmKw.toFixed(1) + " kW" : "n/a") +
" · " + (used != null ? Math.round(used) : "?") + " kWh";
const drawT = econBar.addText(drawTxt);
drawT.font = Font.semiboldSystemFont(11);
drawT.textColor = C.bright;
drawT.lineLimit = 1;
drawT.minimumScaleFactor = 0.6;
if (centsKwh != null) {
const cSep = econBar.addText(" · ");
cSep.font = Font.semiboldSystemFont(11);
cSep.textColor = C.muted;
const cT = econBar.addText(centsKwh.toFixed(1) + "¢/kWh");
cT.font = Font.semiboldSystemFont(11);
cT.textColor = C.green;
cT.lineLimit = 1;
cT.minimumScaleFactor = 0.6;
}
econBar.addSpacer();
const sdgeUsd = num(data.sdge_daily_cost_usd);
const minedBarT = econBar.addText("$" + (minedUsd != null ? Math.round(minedUsd) : "?"));
minedBarT.font = Font.semiboldSystemFont(11);
minedBarT.textColor = C.green;
minedBarT.lineLimit = 1;
minedBarT.minimumScaleFactor = 0.65;
const sepT = econBar.addText(" vs ");
sepT.font = Font.systemFont(11);
sepT.textColor = C.muted;
const sdgeBarT = econBar.addText("SDG&E $" + (sdgeUsd != null ? Math.round(sdgeUsd) : "?"));
sdgeBarT.font = Font.semiboldSystemFont(11);
sdgeBarT.textColor = C.amber;
sdgeBarT.lineLimit = 1;
sdgeBarT.minimumScaleFactor = 0.65;
w.addSpacer(3);
// ---------- PRL Network strip: hashrate, difficulty, 24h average pool luck ----------
const netBar = w.addStack();
netBar.layoutHorizontally();
netBar.centerAlignContent();
netBar.backgroundColor = new Color(C.card);
netBar.cornerRadius = 8;
netBar.setPadding(3, 5, 3, 5);
const netLbl = netBar.addText("PRL NET");
netLbl.font = Font.semiboldSystemFont(11);
netLbl.textColor = C.muted;
netBar.addSpacer(4);
const netHr = data.prl_net_hashrate_text || "n/a";
const netDiff = data.prl_net_difficulty_text || "n/a";
const netEm = data.prl_daily_emission_text || "";
const netMain = netBar.addText(netHr + " · " + netDiff + (netEm ? " · " + netEm : ""));
netMain.font = Font.semiboldSystemFont(11.5);
netMain.textColor = C.bright;
netMain.lineLimit = 1;
netMain.minimumScaleFactor = 0.65;
const netEh = num(data.prl_net_hashrate_eh);
const slicePct = (farmPh != null && farmPh > 0 && netEh != null && netEh > 0)
? ((farmPh / (netEh * 1000)) * 100) : null;
if (slicePct != null) {
const slSep = netBar.addText(" · ");
slSep.font = Font.semiboldSystemFont(11.5);
slSep.textColor = C.muted;
const slT = netBar.addText(slicePct.toFixed(4) + "%");
slT.font = Font.semiboldSystemFont(11.5);
slT.textColor = prlSliceChange == null ? C.muted :
(prlSliceChange > 2 ? C.greenBright : (prlSliceChange < -2 ? C.red : C.amber));
slT.lineLimit = 1;
slT.minimumScaleFactor = 0.65;
}
netBar.addSpacer(2);
netBar.addSpacer();
netBar.url = farmViewUrl(FARM_VIEW_PRLNET);
const luck = num(data.prl_luck_24h_pct);
const luckColor = luck == null ? C.muted : (luck <= 100 ? C.green : (luck <= 125 ? C.amber : C.red));
const luckT = netBar.addText("🎲 " + (luck != null ? Math.round(luck) + "%" : "n/a"));
luckT.font = Font.semiboldSystemFont(12);
luckT.textColor = luckColor;
luckT.lineLimit = 1;
luckT.minimumScaleFactor = 0.75;
w.addSpacer(3);
// "Lost" drawn inside the symbol that explains the 24h loss (Dec 28, 2026).
// eco: horizontal green leaf (pointed tip on the right, small stem on the left), dark
//      translucent green fill with a bright eco-green outline.
// outage: red octagonal alert badge, dark translucent red fill with a bright red outline.
// Retina-scale DrawContext image; "Lost" is bold white and centered inside the shape.
// Cloud matching the header's ☁️ for rigs intentionally powered off.
function drawHoldCloud(dc, W, H, fill, outline, lineWidth) {
const x = v => v * W / 150;
const y = v => v * H / 100;
const pt = (a, b) => new Point(x(a), y(b));
const cloud = new Path();
cloud.move(pt(25, 94));
cloud.addCurve(pt(22, 40), pt(-5, 94), pt(-5, 43));
cloud.addCurve(pt(77, 7), pt(30, 12), pt(51, 2));
cloud.addCurve(pt(121, 32), pt(101, 7), pt(113, 17));
cloud.addCurve(pt(126, 94), pt(157, 32), pt(157, 94));
cloud.closeSubpath();
dc.setFillColor(fill);
dc.addPath(cloud);
dc.fillPath();
dc.setStrokeColor(outline);
dc.setLineWidth(lineWidth);
dc.addPath(cloud);
dc.strokePath();
}
function rigHoldCloudIcon() {
const dc = new DrawContext();
dc.size = new Size(60, 44);
dc.opaque = false;
dc.respectScreenScale = true;
// Inset drawing area keeps the outline inside the image.
const cloud = new Path();
cloud.move(new Point(13, 36));
cloud.addCurve(new Point(12, 18), new Point(0, 36), new Point(0, 19));
cloud.addCurve(new Point(31, 5), new Point(16, 7), new Point(23, 5));
cloud.addCurve(new Point(46, 15), new Point(39, 5), new Point(44, 9));
cloud.addCurve(new Point(47, 36), new Point(60, 15), new Point(60, 36));
cloud.closeSubpath();
dc.setFillColor(new Color("#B7C9DC"));
dc.addPath(cloud);
dc.fillPath();
return dc.getImage();
}
function lostCauseIcon(cause) {
const dc = new DrawContext();
const outage = cause === "outage";
const held = cause === "storm" || cause === "hold";
const W = outage ? 124 : 150, H = 64;
dc.size = new Size(W, H);
dc.opaque = false;
dc.respectScreenScale = true;
const outline = new Color(outage ? "#FF6B63" : (held ? "#B7C9DC" : "#52D681"));
const fill = new Color(outage ? "#5C1A1B" : (held ? "#263746" : "#143D2B"), 0.95);
const shape = new Path();
if (held) {
drawHoldCloud(dc, W, H, fill, outline, 4);
} else if (outage) {
// Octagonal alert badge, wide enough for the word.
const x0 = 3, y0 = 3, x1 = W - 3, y1 = H - 3, c = 19;
const pts = [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
shape.move(new Point(pts[0][0], pts[0][1]));
for (let i = 1; i < pts.length; i++) shape.addLine(new Point(pts[i][0], pts[i][1]));
shape.closeSubpath();
} else {
// Horizontal leaf: rounded base at the left with a small stem, pointed tip at the right.
shape.move(new Point(20, 8));
shape.addCurve(new Point(W - 3, 32), new Point(70, 2), new Point(118, 8));
shape.addCurve(new Point(20, 56), new Point(118, 56), new Point(70, 62));
shape.addCurve(new Point(20, 8), new Point(4, 50), new Point(4, 14));
shape.closeSubpath();
}
if (!held) {
dc.setFillColor(fill);
dc.addPath(shape);
dc.fillPath();
dc.setStrokeColor(outline);
dc.setLineWidth(5);
dc.addPath(shape);
dc.strokePath();
}
if (!outage && !held) {
// Small stem from the rounded base toward the lower left.
const stem = new Path();
stem.move(new Point(1, 62));
stem.addLine(new Point(7, 54));
stem.addLine(new Point(16, 44));
stem.addLine(new Point(21, 49));
stem.addLine(new Point(11, 58));
stem.closeSubpath();
dc.setFillColor(outline);
dc.addPath(stem);
dc.fillPath();
// Short center vein.
const vein = new Path();
vein.move(new Point(30, 33));
vein.addLine(new Point(62, 32));
vein.addLine(new Point(62, 35));
vein.addLine(new Point(30, 36));
vein.closeSubpath();
dc.setFillColor(new Color("#52D681", 0.55));
dc.addPath(vein);
dc.fillPath();
}
const fs = 36;
dc.setFont(Font.boldSystemFont(fs));
dc.setTextColor(Color.white());
dc.setTextAlignedCenter();
const cx = (outage || held) ? W / 2 : 80;
dc.drawTextInRect("Lost", new Rect(cx - 50, H / 2 - fs * 0.62 + (held ? 5 : 0), 100, fs * 1.3));
return dc.getImage();
}
// Cause of the 24h loss: feed field downtime_24h_cause ("eco" | "outage" | "storm" | "hold" | "none").
// Older feeds without it: outage if a rig is unintentionally offline, otherwise eco when
// eco mode, Yurt heat mode, an intentional stop, or reduced card limits are in effect.
function downtime24hCause(data) {
const fed = String((data && data.downtime_24h_cause) || "").toLowerCase();
if (fed === "eco" || fed === "outage" || fed === "none" || fed === "storm" || fed === "hold") return fed;
const rigs = (data && data.rigs) || {};
const unexpected = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : [];
const unintentional = FARM_RIG_KEYS.some(k => {
const d = rigs[k] || {};
if (d.online !== false) return false;
if (typeof rigIntentionalOff === "function" && rigIntentionalOff(data, k)) return false;
return d.stop_kind === "unexpected" || unexpected.indexOf(k) >= 0 || d.stop_kind == null;
});
if (unintentional) return "outage";
if (data && (data.eco_mode === true || data.yurt_heat_mode === true)) return "eco";
if (Array.isArray(data && data.intentional_stopped_rigs) && data.intentional_stopped_rigs.length) return "eco";
const reduced = FARM_RIG_KEYS.some(k => {
const d = rigs[k] || {};
if (d.online !== true) return false;
const lim = (Array.isArray(d.power_limits_w) ? d.power_limits_w : []).map(num).filter(x => x != null && x > 0).sort((a, b) => a - b);
return lim.length && lim[Math.floor(lim.length / 2)] < 250;
});
return reduced ? "eco" : "none";
}
// ---------- 24h Rig Downtime & Lost Earnings strip ----------
const downBar = w.addStack();
downBar.layoutHorizontally();
downBar.centerAlignContent();
downBar.backgroundColor = new Color(C.card);
downBar.cornerRadius = 8;
downBar.setPadding(3, 6, 3, 6);
const downLbl = downBar.addText("24H DOWN");
downLbl.font = Font.semiboldSystemFont(10.5);
downLbl.textColor = C.muted;
downBar.addSpacer(4);
const dtH = num(data.downtime_24h_rig_hours);
const upPct = num(data.uptime_24h_pct);
const uptime = upPct != null ? upPct :
(dtH != null ? Math.max(0, Math.min(100, 100 * (1 - dtH / 96))) : null);
const dtColor = uptime == null ? C.muted :
(uptime < 95 ? C.red : (uptime < 100 ? C.amber : C.green));
downLbl.textColor = uptime == null ? C.muted : dtColor;
// Don't round a partial uptime up to a higher threshold.
const upShown = uptime == null ? null : Math.floor(uptime);
let dtTxt = "n/a";
if (dtH != null) {
if (dtH === 0 && (uptime == null || uptime >= 100)) {
dtTxt = "0h · 100% up";
} else {
dtTxt = dtH.toFixed(1) + " rig-hrs" + (upShown != null ? " · " + upShown + "% up" : "");
}
}
const dtT = downBar.addText(dtTxt);
dtT.font = Font.semiboldSystemFont(11);
dtT.textColor = dtColor;
dtT.lineLimit = 1;
dtT.minimumScaleFactor = 0.6;
downBar.addSpacer();
const lostUsd = num(data.lost_24h_usd);
const lostPrl = num(data.lost_24h_prl);
const lostCause = downtime24hCause(data);
let lostIconShown = false;
if ((lostCause === "eco" || lostCause === "outage" || lostCause === "storm" || lostCause === "hold") && typeof DrawContext === "function") {
try {
const li = downBar.addImage(lostCauseIcon(lostCause));
li.imageSize = lostCause === "outage" ? new Size(32, 16) : new Size(34, 16);
li.imageOpacity = 1;
lostIconShown = true;
downBar.addSpacer(3);
} catch (e) { lostIconShown = false; }
}
const lostWord = lostIconShown ? "" : "Lost ";
const lostTxt = lostUsd == null ? lostWord + "n/a" :
(lostUsd < 0.05 ? lostWord + "$0" : lostWord + "~$" + lostUsd.toFixed(2) + (lostPrl != null && lostPrl > 0 ? " · " + lostPrl.toFixed(1) + " PRL" : ""));
const lostT = downBar.addText(lostTxt);
lostT.font = Font.semiboldSystemFont(11);
lostT.textColor = lostUsd == null ? C.muted : (lostUsd < 0.05 ? C.green : (lostUsd <= 8 ? C.amber : C.red));
lostT.lineLimit = 1;
lostT.minimumScaleFactor = 0.72;
w.addSpacer(3);
// ---------- SafeTrade balances strip ----------
// "BAL $243.13 +0.9% · PRL $148 · QTC $95 · 2 ord". Dust NOID is shown only if
// worth > $0.50, and the open-orders count only when > 0, so the line stays short.
const st = data.safetrade && typeof data.safetrade === "object" ? data.safetrade : null;
if (st && (num(st.total_usd_live) != null || num(st.total_usd) != null || num(st.pearl) != null)) {
const balBar = w.addStack();
balBar.layoutHorizontally();
balBar.centerAlignContent();
balBar.backgroundColor = new Color(C.card);
balBar.cornerRadius = 8;
balBar.setPadding(3, 10, 3, 10);
// Tapping the balance row (BAL, PRL and QTC balances) opens SafeTrade, same link as the PRL price.
balBar.url = SAFETRADE_PEARL_URL;
const balLbl = balBar.addText("BAL");
balLbl.font = Font.semiboldSystemFont(11);
balLbl.textColor = C.muted;
balLbl.lineLimit = 1;
balLbl.minimumScaleFactor = 0.55;
balBar.addSpacer(6);
const stUsd = num(st.total_usd_live) != null ? num(st.total_usd_live) : num(st.total_usd);
const stPnl = num(st.pnl_pct);
const usdT = balBar.addText(stUsd != null ? "$" + stUsd.toFixed(2) : "n/a");
usdT.font = Font.boldSystemFont(11.5);
usdT.textColor = C.bright;
usdT.lineLimit = 1;
usdT.minimumScaleFactor = 0.6;
if (stPnl != null) {
const pnlT = balBar.addText(" " + signed(stPnl, 1, "%"));
pnlT.font = Font.semiboldSystemFont(11.5);
pnlT.textColor = stPnl > 0 ? C.green : (stPnl < 0 ? C.red : C.muted);
pnlT.lineLimit = 1;
pnlT.minimumScaleFactor = 0.6;
}
const stPearl = num(st.pearl);
const stPearlUsd = num(st.pearl_usd_live);
const stQtc = num(st.qtc);
const stQtcUsd = num(st.qtc_usd_live);
const qtcSym = st.qtc_symbol ? String(st.qtc_symbol) : "QTC";
const coinParts = [];
const pearlSell = prlPrice != null &&
(sell || (sellTarget != null && sellTarget > 0 && prlPrice >= sellTarget));
if (stPearl != null) {
coinParts.push({
text: " · PRL " + (stPearlUsd != null ? "$" + Math.round(stPearlUsd) : "n/a"),
sell: pearlSell
});
}
if (stQtc != null) {
coinParts.push({
text: " · " + qtcSym + " " + (stQtcUsd != null ? "$" + Math.round(stQtcUsd) : "n/a"),
sell: quantusSell
});
}
let rest = "";
const stNoid = num(st.noid);
const noidUsd = num(st.noid_usd);
if (stNoid != null && noidUsd != null && noidUsd > 0.5) rest += " · NOID $" + Math.round(noidUsd);
const orders = num(st.open_orders);
if (orders != null && orders > 0) rest += " · " + Math.round(orders) + " ord";
if (rest) coinParts.push({ text: rest, sell: false });
for (const part of coinParts) {
const coinsT = balBar.addText(part.text);
coinsT.font = part.sell ? Font.boldSystemFont(11.5) : Font.semiboldSystemFont(11.5);
coinsT.textColor = part.sell ? C.greenBright : C.text;
coinsT.lineLimit = 1;
coinsT.minimumScaleFactor = 0.55;
}
balBar.addSpacer();
w.addSpacer(3);
}
function ptYmd(date) {
return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function daysBetweenYmd(a, b) {
const da = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
const db = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
return Math.round((db - da) / 86400000);
}
function currentLooksCloudy(data) {
const sl = String(data.weather_short || "").toLowerCase();
if (/partly|mostly sunny|mostly clear/.test(sl)) return false;
if (/rain|shower|thunder|drizzle|storm|overcast|cloud/.test(sl)) return true;
const skyNow = num(data.weather_sky_pct);
return skyNow != null && skyNow >= 70 && !/sunny|clear/.test(sl);
}
function feedNextCloudDay(data) {
const v = data && data.next_cloud_day;
return (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : null;
}
// A day counts as clouds for the countdown when the plan calls it cloudy, or
// when it is a partly day that still cuts solar enough to matter for energy
// saving. The feed's next_cloud_day is that energy-saving cloud day (it already
// flags a mostly-cloudy morning even if the day class stays "partly").
// Light partly days (low sky cover, yield close to clear) do not count.
function dayCountsAsEnergyCloud(d, nextCloud) {
if (!d || !d.date) return false;
if (d.class === "cloudy") return true;
if (d.class === "clear") return false;
if (nextCloud && d.date === nextCloud) return true;
const sky = num(d.sky);
const yld = num(d.yield);
return d.class === "partly" && sky != null && sky >= 55 && (yld == null || yld < 0.82);
}
// Days until the next cloudy stretch that matters for energy saving, and days
// until the sunny (clear) day that ends that stretch. Uses weather_plan_schedule
// plus next_cloud_day, so a partly day with real clouds is not skipped.
function energyWeatherCountdown(data) {
const dash = "—";
const sched = Array.isArray(data.weather_plan_schedule) ? data.weather_plan_schedule.filter(d => d && d.date) : [];
const nextCloud = feedNextCloudDay(data);
if (!sched.length && !nextCloud) return { cloud: dash, sun: dash };
const today = ptYmd(new Date());
const rows = sched.slice().sort((a, b) => a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
const future = rows.filter(d => d.date >= today);
const todayRow = rows.find(d => d.date === today) || null;
let inClouds = false;
if (todayRow) inClouds = dayCountsAsEnergyCloud(todayRow, nextCloud);
else if (nextCloud === today) inClouds = true;
else {
const next = future[0];
if (next && next.class === "cloudy" && currentLooksCloudy(data)) inClouds = true;
}
let cloudStart = null;
let cloudDays = null;
if (inClouds) {
cloudStart = today;
cloudDays = 0;
} else {
const firstCloud = future.find(d => dayCountsAsEnergyCloud(d, nextCloud));
if (firstCloud) {
cloudStart = firstCloud.date;
cloudDays = Math.max(0, daysBetweenYmd(today, firstCloud.date));
} else if (nextCloud && nextCloud >= today) {
const ncRow = rows.find(d => d.date === nextCloud);
if (!ncRow || ncRow.class !== "clear") {
cloudStart = nextCloud;
cloudDays = Math.max(0, daysBetweenYmd(today, nextCloud));
}
}
}
let sunDays = null;
if (cloudStart) {
const sun = rows.find(d => d.date > cloudStart && d.class === "clear");
if (sun) sunDays = Math.max(0, daysBetweenYmd(today, sun.date));
} else if ((todayRow && todayRow.class === "clear") || (!todayRow && /clear|sunny/.test(String(data.weather_short || "").toLowerCase()) && !/partly|mostly|cloud/.test(String(data.weather_short || "").toLowerCase()))) {
sunDays = 0;
} else {
const sun = future.find(d => d.class === "clear");
if (sun) sunDays = Math.max(0, daysBetweenYmd(today, sun.date));
}
const fmt = (n) => n == null ? dash : (String(n) + "d");
return { cloud: fmt(cloudDays), sun: fmt(sunDays) };
}
// ---------- Propane equivalent of Power Transfer ----------
try {
addPropaneEquivalentStrip(w, data);
} catch (e) {}
// ---------- Footer: weather & power-save countdown ----------
// Single footer row: weather (tap opens Apple Weather) | refresh buttons | power-save countdown.
// The widget is full top to bottom, so no second row. Horizontal padding and gaps are
// tightened slightly to leave the weather as much width as possible.
const foot = w.addStack();
foot.layoutHorizontally();
foot.centerAlignContent();
foot.backgroundColor = new Color(C.card);
foot.cornerRadius = 10;
foot.setPadding(4, 6, 4, 6);
const wxRow = foot.addStack();
wxRow.layoutHorizontally();
wxRow.centerAlignContent();
wxRow.url = APPLE_WEATHER_URL;
const nowF = num(data.weather_now_f);
const hiF = num(data.weather_hi_f);
const loF = num(data.weather_lo_f);
const sky = num(data.weather_sky_pct);
const short = data.weather_short || "";
const sl = short.toLowerCase();
let icon = "🌤";
if (sl.includes("thunder")) icon = "⛈";
else if (sl.includes("snow")) icon = "🌨";
else if (sl.includes("rain") || sl.includes("shower")) icon = "🌧";
else if (sl.includes("fog")) icon = "🌫";
else if (sl.includes("partly") || sl.includes("mostly sunny") || sl.includes("mostly clear")) icon = "🌤";
else if (sl.includes("cloud") || sl.includes("overcast")) icon = "☁️";
else if (data.weather_is_day === false) icon = "🌙";
else if (sl.includes("sunny") || sl.includes("clear")) icon = "☀️";
// Bottom-left weather: days until the upcoming cloudy stretch, and days until
// the sunny day that ends it. Cloud and sun symbols only, no extra words.
const wxCount = energyWeatherCountdown(data);
let wx = "☁️ " + wxCount.cloud + "  ☀️ " + wxCount.sun;
const wxT = wxRow.addText(wx);
wxT.font = Font.systemFont(12);
wxT.textColor = C.text;
wxT.lineLimit = 1;
wxT.minimumScaleFactor = 0.5;
foot.addSpacer();
// Basic refresh: opens this script through the same scriptable:///run link style the
// alert bar uses, reloads the published feed and public prices, no AI credits.
{
const refreshSlot = foot.addStack();
refreshSlot.layoutHorizontally();
refreshSlot.centerAlignContent();
refreshSlot.setPadding(2, 7, 2, 7);
refreshSlot.backgroundColor = new Color("#1F3A5F");
refreshSlot.cornerRadius = 7;
const rt = refreshSlot.addText("↻");
rt.font = Font.boldSystemFont(16);
rt.textColor = new Color("#79C0FF");
rt.lineLimit = 1;
refreshSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + REFRESH_ACTION_ID;
}
foot.addSpacer(4);
// Full refresh: asks Oakley (webhook) to check everything and publish. Uses AI credits.
{
const fullSlot = foot.addStack();
fullSlot.layoutHorizontally();
fullSlot.centerAlignContent();
fullSlot.setPadding(2, 6, 2, 6);
fullSlot.backgroundColor = new Color("#4A3410");
fullSlot.cornerRadius = 7;
const ft = fullSlot.addText("AI↻");
ft.font = Font.boldSystemFont(13);
ft.textColor = new Color("#FFC857");
ft.lineLimit = 1;
fullSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + FULL_REFRESH_KIND;
}
foot.addSpacer(3);
// Shunt camera check: asks Oakley (webhook) to read the Nest shunt cameras and publish
// the battery readings. Read-only. Same link style as the AI button.
{
const camSlot = foot.addStack();
camSlot.layoutHorizontally();
camSlot.centerAlignContent();
camSlot.setPadding(2, 4, 2, 4);
camSlot.backgroundColor = new Color("#143A3A");
camSlot.cornerRadius = 7;
addCameraIcon(camSlot, 15);
camSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + SHUNT_CAMERA_KIND;
}
foot.addSpacer(3);
// Power Transfer: opens a confirmation in this script. Color is the recommendation
// from feed power_transfer.state: green = good time to run it, red = should be off,
// slate = standby. Older feeds used "on"/"off" for the same colors.
{
const pt = (data.power_transfer && typeof data.power_transfer === "object") ? data.power_transfer : {};
const ptState = (pt.state === "green" || pt.state === "on") ? "green" : ((pt.state === "red" || pt.state === "off") ? "red" : "neutral");
const ptFg = ptState === "green" ? "#3DDC6E" : (ptState === "red" ? "#FF5A52" : "#8B949E");
const ptBg = ptState === "green" ? "#123D22" : (ptState === "red" ? "#4A1717" : "#262C36");
const xferSlot = foot.addStack();
xferSlot.layoutHorizontally();
xferSlot.centerAlignContent();
xferSlot.setPadding(2, 5, 2, 5);
xferSlot.backgroundColor = new Color(ptBg);
xferSlot.cornerRadius = 7;
// Switch actually ON: bright cyan outline, recommendation color of the icon unchanged.
if (pt.is_on === true) {
xferSlot.borderWidth = 1.5;
xferSlot.borderColor = new Color("#3DF0FF");
}
addPowerTransferIcon(xferSlot, 16, ptFg);
xferSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + POWER_TRANSFER_KIND;
}
foot.addSpacer(3);
foot.addSpacer();
// Bottom-right: live countdown until power-save should start ahead of the
// next cloudy/rainy day (5:00 PM PT the evening before). Computed from
// power_save_start_iso on every refresh so it ticks down between feed pushes.
const ps = powerSaveDisplay(data);
// Same green leaf as the header while eco mode is active; otherwise keep the usual symbol.
let psShown = ps.text;
let psLeaf = false;
// 14-day weather plan: show OK when the rigs are already at the planned settings
// and no forecast stop is due right now. The bolt stays in ps.text so the eco leaf
// and the eco color of the top-bar power percentage are unchanged.
const planLabel = forecastButtonLabel(data);
if (planLabel && psShown.indexOf("⚡") === 0) {
psShown = "\u26a1 " + planLabel;
}
if (data.eco_mode === true && psShown.indexOf("⚡") === 0) {
psShown = psShown.slice(1).replace(/^️/, "").replace(/^️/, "");
psLeaf = true;
}
const saveStack = foot.addStack();
saveStack.layoutHorizontally();
saveStack.centerAlignContent();
// Tap only this countdown, including "Save NOW", to confirm power save.
saveStack.url = powerSaveTapUrl(ps.text);
if (psLeaf) {
addSingleLeafIcon(saveStack, 14);
saveStack.addSpacer(2);
}
const tgt = saveStack.addText(psShown);
tgt.font = Font.semiboldSystemFont(12);
tgt.textColor = ps.color;
tgt.lineLimit = 1;
tgt.minimumScaleFactor = 0.7;
}
if (fwbCompact) {
const fwbRecorded = w;
fwbRenderCompact(fwbActual, fwbRecorded, data, fwbFamily);
w = fwbActual;
}
if (config.runsInWidget) {
Script.setWidget(w);
} else {
await w.presentLarge();
await alertManualSetupPrompt();
}
}
}
Script.complete();
// >>> PRLNET-OAK239 BEGIN (PRL NET tap summary; installed by /workspace/oak239/install_prl_net.py)
// Read-only screen opened by tapping the PRL NET bar. Renders data.prl_net from the public feed.
function pnEsc(s) {
return String(s == null ? "" : s).replace(/&/g, "\u0026amp;").replace(/</g, "\u0026lt;").replace(/>/g, "\u0026gt;").replace(/"/g, "&" + "quot;");
}
function pnNum(v, d, prefix, sign, suffix) {
const n = num(v);
if (n == null) return "\u2014";
const parts = Math.abs(n).toFixed(d).split(".");
parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
return (n < 0 ? "-" : (sign && n > 0 ? "+" : "")) + (prefix || "") + parts.join(".") + (suffix || "");
}
function pnDate(iso) {
if (!iso) return null;
const s = String(iso);
const d = new Date(s.indexOf("T") >= 0 ? s : s.replace(" ", "T") + "-08:00");
return isNaN(d.getTime()) ? null : d;
}
function pnWhen(iso) {
const d = pnDate(iso);
if (!d) return iso ? pnEsc(iso) : "\u2014";
try {
return d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT";
} catch (e) { return pnEsc(iso); }
}
function pnDay(s) {
const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
if (!m) return pnEsc(s);
const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
return names[Number(m[2]) - 1] + " " + Number(m[3]);
}
function pnLabel(pair, side) {
const base = String(pair || "").split("/")[0].replace("PEARL", "PRL").replace("QUANTUS", "QTC");
const s = String(side || "");
return pnEsc((s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() + " " + base).trim());
}
function pnShort(t) { return pnEsc(String(t || "").slice(5, 16)); }
const PN_CSS = "body{margin:0;background:#0d1117;color:#e6edf3;font-family:-apple-system,system-ui,sans-serif;font-size:15px;-webkit-text-size-adjust:100%}" +
".wrap{padding:18px 14px 40px;max-width:520px;margin:0 auto}h1{font-size:22px;margin:0 0 2px}.sub{color:#8b949e;font-size:13px;margin-bottom:14px}" +
".card{background:#161b22;border:1px solid #30363d;border-radius:14px;padding:12px 12px 10px;margin:0 0 12px}.card h2{font-size:15px;margin:0 0 8px}" +
".grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.kpi{background:#0d1117;border-radius:10px;padding:8px 9px;min-width:0}" +
".kpi .l{color:#8b949e;font-size:11px}.kpi .v{font-size:18px;font-weight:600;margin-top:2px;overflow-wrap:anywhere}" +
".muted{color:#8b949e}.small{font-size:12px}.amber{color:#d29922}.green{color:#3fb950}.red{color:#f85149}" +
"table{width:100%;border-collapse:collapse;font-size:12px}td,th{padding:5px 3px;border-bottom:1px solid #21262d;text-align:right;white-space:nowrap}" +
"th{color:#8b949e;font-weight:500;font-size:11px}td:first-child,th:first-child{text-align:left}" +
".pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;background:#3a2e0a;color:#e3b341}.note{font-size:12px;color:#8b949e;margin-top:6px;line-height:1.35}" +
".per{border-top:1px solid #21262d;padding-top:8px;margin-top:8px}.per .h{font-weight:600;margin-bottom:6px}";
function buildPrlNetHtml(data) {
const d = data || {};
const c = d.prl_net || null;
const o = ["<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'><style>" + PN_CSS + "</style></head><body><div class='wrap'>"];
o.push("<h1>PRL \u0026amp; BTC trading summary</h1>");
if (!c) {
const sf = d.safetrade || {};
o.push("<div class='sub'>Trading details are not in the feed yet</div>");
o.push("<div class='card'><h2>PRL and BTC</h2><div class='grid'>");
o.push("<div class='kpi'><div class='l'>PRL on SafeTrade</div><div class='v'>" + pnNum(sf.pearl, 2) + "</div></div>");
o.push("<div class='kpi'><div class='l'>Whole SafeTrade wallet</div><div class='v'>" + pnNum(sf.total_usd, 2, "$") + "</div><div class='small muted'>" + pnNum(sf.total_btc, 8) + " BTC</div></div>");
o.push("<div class='kpi'><div class='l'>BTC in Tangem</div><div class='v'>" + pnNum(d.tangem && d.tangem.btc, 8) + "</div></div></div>");
o.push("<div class='note'>Balances read " + pnWhen(sf.updated_at) + ".</div></div>");
o.push("<div class='card'><h2>Current trading strategy</h2><div><span class='pill'>" + pnEsc(d.steve_stance || "\u2014") + "</span></div><div style='margin-top:6px'>" + pnEsc(d.steve_summary || "\u2014") + "</div></div>");
o.push("<div class='card'><h2>Pending trades</h2><div>" + pnEsc(sf.open_orders != null ? sf.open_orders : "\u2014") + " open orders on SafeTrade.</div></div>");
o.push("</div></body></html>");
return o.join("");
}
const h = c.holdings || {}, sg = c.strategy || {}, p = c.pending || {}, t = c.trades || {}, fl = c.flows || {}, pnl = c.pnl || {};
o.push("<div class='sub'>As of " + pnWhen(c.as_of) + "</div>");
o.push("<div class='card'><h2>PRL and BTC</h2><div class='grid'>");
o.push("<div class='kpi'><div class='l'>PRL on SafeTrade</div><div class='v'>" + pnNum(h.prl, 2) + "</div><div class='small muted'>\u2248 " + pnNum(h.prl_usd, 2, "$") + " \u00b7 " + pnNum(h.prl_free, 2) + " free \u00b7 " + pnNum(h.prl_locked, 2) + " in orders</div></div>");
o.push("<div class='kpi'><div class='l'>Quantus (QTC)</div><div class='v'>" + pnNum(h.qtc, 4) + "</div><div class='small muted'>\u2248 " + pnNum(h.qtc_usd, 2, "$") + "</div></div>");
o.push("<div class='kpi'><div class='l'>Whole SafeTrade wallet</div><div class='v'>" + pnNum(h.wallet_usd, 2, "$") + "</div><div class='small muted'>" + pnNum(h.wallet_btc, 8) + " BTC \u00b7 PRL + QTC + NOID</div></div>");
o.push("<div class='kpi'><div class='l'>BTC in Tangem</div><div class='v'>" + pnNum(h.tangem_btc, 8) + "</div><div class='small muted'>as of " + pnWhen(h.tangem_as_of) + "</div></div>");
o.push("</div><div class='note'>Balances read " + pnWhen(h.as_of) + ". BTC on SafeTrade " + pnNum(h.st_btc, 8) + ", USDT " + pnNum(h.st_usdt, 2) + ". PRL " + pnNum(h.prl_price, 4, "$") + " \u00b7 BTC " + pnNum(h.btc_price, 0, "$") + ". SafeTrade today's PNL " + pnNum(h.today_pnl_usd, 2, "$", true) + " (" + pnNum(h.today_pnl_pct, 2, "", true, "%") + ").</div></div>");
o.push("<div class='card'><h2>Current trading strategy</h2><div><span class='pill'>" + pnEsc(sg.stance || "\u2014") + "</span></div>");
o.push("<div style='margin-top:6px'>" + pnEsc(sg.summary || "\u2014") + "</div>");
o.push("<div class='note'>Steve, updated " + pnWhen(sg.updated_iso) + ". " + (sg.trade_pending_approval ? "<span class='amber'>Waiting for your approval: " + pnEsc(sg.trade_pending_summary || "trade") + "</span>" : "No trade waiting for your approval.") + "</div>");
if (sg.standing_plan) o.push("<div class='note'>" + pnEsc(sg.standing_plan) + "</div>");
o.push("</div>");
const orders = p.orders || [];
o.push("<div class='card'><h2>Pending trades</h2>");
if (orders.length) {
o.push("<table><tr><th>Placed</th><th>Trade</th><th>Amount</th><th>Price</th><th>Total</th></tr>");
orders.forEach(function (od) {
o.push("<tr><td>" + pnShort(od.t) + "</td><td>" + pnLabel(od.p, od.s) + "</td><td>" + pnNum(od.a, 4) + "</td><td>" + pnNum(od.px, 4) + "</td><td>" + pnNum(od.tot, 2) + "</td></tr>");
});
o.push("</table>");
} else o.push("<div class='muted'>No pending orders.</div>");
const btcBuys = orders.filter(function (od) { return String(od.p || "").indexOf("BTC") === 0 && od.s === "buy"; }).length;
o.push("<div class='note'>" + (btcBuys ? "Pending BTC buys: " + btcBuys : "No pending BTC buys.") + " " + pnEsc(p.count) + " open orders, " + pnNum(p.sell_prl, 4) + " PRL" + (p.matches_locked ? " (matches locked PRL)" : "") + ". Read " + pnWhen(p.as_of) + ".</div></div>");
const pu = t.prl_usdt || {}, pb = t.prl_btc || {}, qb = t.qtc_buy || {}, bb = t.btc_buy || {}, bs = t.btc_sell || {};
o.push("<div class='card'><h2>Trades made</h2><div class='grid'>");
o.push("<div class='kpi'><div class='l'>PRL sold for USDT</div><div class='v'>" + pnNum(pu.amount, 2) + "</div><div class='small muted'>" + pnEsc(pu.count) + " orders \u00b7 " + pnNum(pu.total, 2, "$") + "</div></div>");
o.push("<div class='kpi'><div class='l'>PRL sold for BTC</div><div class='v'>" + pnNum(pb.amount, 2) + "</div><div class='small muted'>" + pnEsc(pb.count) + " orders \u00b7 " + pnNum(pb.total, 8) + " BTC</div></div>");
o.push("<div class='kpi'><div class='l'>Quantus bought</div><div class='v'>" + pnNum(qb.amount, 4) + "</div><div class='small muted'>" + pnEsc(qb.count) + " orders \u00b7 " + pnNum(qb.total, 2, "$") + "</div></div>");
o.push("<div class='kpi'><div class='l'>BTC bought / sold</div><div class='v'>" + pnNum(bb.amount, 8) + "</div><div class='small muted'>sold " + pnNum(bs.amount, 8) + "</div></div>");
const recent = t.recent || [];
o.push("</div><table style='margin-top:8px'><tr><th>When</th><th>Trade</th><th>Amount</th><th>Avg</th><th>Total</th></tr>");
recent.forEach(function (r) {
const btcPair = r.p === "PEARL/BTC";
o.push("<tr><td>" + pnShort(r.t) + "</td><td>" + pnLabel(r.p, r.s) + "</td><td>" + pnNum(r.a, 4) + "</td><td>" + pnNum(r.px, btcPair ? 8 : 4) + "</td><td>" + pnNum(r.tot, btcPair ? 8 : 2) + "</td></tr>");
});
o.push("</table><div class='note'>Latest " + recent.length + " of " + pnEsc(t.filled_orders) + " filled orders, " + pnEsc(t.first) + " to " + pnEsc(t.latest) + " (PT). " + pnEsc(t.cancelled_orders) + " cancelled orders not counted.");
if (t.fees && Object.keys(t.fees).length) o.push(" Fees recorded: " + Object.keys(t.fees).map(function (k) { return pnNum(t.fees[k], 4) + " " + pnEsc(k); }).join(", ") + ".");
o.push("</div>");
const canc = t.cancelled_recent || [];
if (canc.length) o.push("<div class='note'>Recently cancelled: " + canc.map(function (r) { return pnShort(r.t) + " " + pnLabel(r.p, r.s) + " " + pnNum(r.a, 4) + " @ " + pnNum(r.px, 4); }).join("; ") + ".</div>");
const wd = fl.withdrawals_by_coin && fl.withdrawals_by_coin.USDT;
if (wd) o.push("<div class='note'>Withdrawals: " + pnEsc(fl.withdrawals_count) + " (" + pnNum(wd.amount, 2) + " USDT, fees " + pnNum(wd.fees, 2) + " USDT), latest " + pnEsc(fl.withdrawals_latest) + ".</div>");
o.push("</div>");
o.push("<div class='card'><h2>Trading profit/loss vs Kryptex</h2>");
o.push("<div class='note'>" + pnEsc(pnl.source || "") + ", as of " + pnWhen(pnl.as_of) + ".</div>");
(pnl.ranges || []).forEach(function (rg) {
const v = num(rg.safetrade_cumulative_pnl_usd);
o.push("<div class='per'><div class='h'>" + pnEsc(rg.label) + " <span class='muted small'>(" + pnDay(rg.start_date) + " \u2013 " + pnDay(rg.end_date) + ")</span></div><div class='grid'>");
o.push("<div class='kpi'><div class='l'>SafeTrade cumulative PNL</div><div class='v " + ((v || 0) >= 0 ? "green" : "red") + "'>" + pnNum(v, 2, "$", true) + "</div><div class='small muted'>\u2248 " + pnNum(rg.safetrade_pnl_btc_converted, 8, "", true) + " BTC, converted at " + pnNum(pnl.btc_price_usd, 0, "$") + "</div></div>");
const k = rg.kryptex || {};
if (k.rows) o.push("<div class='kpi'><div class='l'>Kryptex equivalent (pool only)</div><div class='v'>" + pnNum(k.kryptex_equiv_usd, 2, "$") + "</div><div class='small muted'>HeroMiners " + pnNum(k.herominers_usd, 2, "$") + " \u00b7 " + pnDay(k.first_date) + " \u2013 " + pnDay(k.last_date) + "</div></div>");
else o.push("<div class='kpi'><div class='l'>Kryptex equivalent</div><div class='v muted'>\u2014</div></div>");
o.push("</div></div>");
});
if (pnl.note) o.push("<div class='note'>" + pnEsc(pnl.note) + "</div>");
o.push("</div></div></body></html>");
return o.join("");
}
// <<< PRLNET-OAK239 END
