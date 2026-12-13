// jev. HQ: the private side of thelonerjev.com. Checks jev.'s password and turns the stored visit notes into the
// numbers on the dashboard (thelonerjev.com/hq). The password lives only in Netlify:
// Site configuration -> Environment variables -> HQ_PASSWORD. Nobody can read the data without it.
import { getStore } from "@netlify/blobs";

const TZ = process.env.HQ_TZ || "America/Toronto";
const DAY = 864e5;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" } });

// ---------- dates in jev.'s time zone ----------
function parts(ms) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
}
const dayOf = (ms) => { const p = parts(ms); return `${p.year}-${p.month}-${p.day}`; };
const hourOf = (ms) => +parts(ms).hour;
const shift = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => { const out = []; for (let d = a; d <= b && out.length < 400; d = shift(d, 1)) out.push(d); return out; };

// ---------- password and sign-in token ----------
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const b64u = (s) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
async function hmac(pw, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode("jev-hq|" + pw), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
async function makeToken(pw) { const body = b64u(JSON.stringify({ exp: Date.now() + 30 * DAY })); return body + "." + (await hmac(pw, body)); }
async function tokenOk(pw, tok) {
  if (!tok || !tok.includes(".")) return false;
  const [body, sig] = tok.split(".");
  if (!same(sig || "", await hmac(pw, body))) return false;
  try { return JSON.parse(unb64u(body)).exp > Date.now(); } catch { return false; }
}

// ---------- reading many files at once ----------
async function pool(items, n, fn) { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })); return out; }

// ---------- what a click leads to ----------
const CATS = [
  ["Store", /myshopify\.com|shopify\.com|thelonerjev\.(store|shop)|printify|wixsite\.com|elasticstage\.com/i],
  ["Tickets", /bandsintown|ticketmaster|eventbrite|dice\.fm|seetickets|songkick|axs\.com|livenation|ra\.co|etix|showclix|universe\.com|ticketweb|eventim|fever|tixr/i],
  ["Streaming", /spotify|music\.apple|itunes\.apple|music\.youtube|soundcloud|tidal|deezer|music\.amazon|audiomack|bandcamp|boomplay|anghami|shazam/i],
  ["Socials", /instagram|tiktok|youtube\.com|youtu\.be|twitter|x\.com|facebook|threads|snapchat|discord|linkedin|twitch|reddit/i],
];
function category(k, h) {
  if (k === "contact" || /^(mailto|tel):/i.test(h)) return "Contact";
  if (!h || h.startsWith("/")) return null;
  if (k === "product") return "Store";
  if (k === "show") return "Tickets";
  for (const [name, re] of CATS) if (re.test(h)) return name;
  return "Other links";
}

// ---------- turning one day's notes into visits and totals ----------
const inc = (o, k, n = 1) => { if (k === undefined || k === null || k === "") return; o[k] = (o[k] || 0) + n; };
function emptyAgg() {
  return { v: 0, u: 0, dur: 0, durN: 0, pages: 0, bounce: 0, sg: 0, sgF: 0, hours: Array(24).fill(0), src: {}, srcAct: {}, camp: {}, ref: {}, cc: {}, cn: {}, city: {},
    dev: {}, br: {}, os: {}, land: {}, sec: {}, tr: {}, paths: {}, clk: {}, out: {}, outN: {}, items: {}, heat: {}, wl: [0, 0], outV: 0 };
}
function buildVisits(batches) {
  const by = new Map();
  for (const b of batches) {
    if (!b || !b.v) continue;
    let x = by.get(b.v);
    if (!x) by.set(b.v, (x = { v: b.v, m: null, bs: [], first: b.at, last: b.at }));
    if (b.m) x.m = b.m;
    x.bs.push(b); x.first = Math.min(x.first, b.at); x.last = Math.max(x.last, b.at);
  }
  const visits = [];
  for (const x of by.values()) {
    const seenN = new Set(), ev = [];
    x.bs.sort((a, b) => a.n - b.n).forEach((b) => { if (seenN.has(b.n)) return; seenN.add(b.n); (b.e || []).forEach((e) => ev.push(e)); });
    const m = x.m || { src: "Unknown", dev: "Unknown", br: "Unknown", os: "Unknown", cc: "", ct: "", vid: "", s: x.first };
    const secs = [], time = {}, depth = {}, clicks = [], items = [], outs = [];
    let xmax = 0, lastT = 0, sg = 0, sgF = 0, sgM = "";
    for (const e of ev) {
      const t = +e[1] || 0; lastT = Math.max(lastT, t);
      if (e[0] === "s") { if (secs[secs.length - 1] !== e[2]) secs.push(e[2]); }
      else if (e[0] === "d") { inc(time, e[2], Math.max(0, Math.min(+e[4] || 0, 3 * 3600e3))); depth[e[2]] = Math.max(depth[e[2]] || 0, Math.min(100, +e[3] || 0)); }
      else if (e[0] === "c") { const c = { t, sec: e[2], label: e[3] || "", h: e[4] || "", k: e[5] || "", fx: e[6], fy: e[7], w: +e[8] || m.vw || 0 }; c.cat = category(c.k, c.h); clicks.push(c); if (c.cat) outs.push(c); }
      else if (e[0] === "i") items.push(e[2]);
      else if (e[0] === "g") { if (+e[2]) { sg = 1; sgM = e[3] || ""; } else sgF++; }
      else if (e[0] === "x") xmax = Math.max(xmax, +e[2] || 0);
    }
    const dur = Math.min(Math.max(xmax, lastT), 3 * 3600e3);
    const real = secs.filter((s) => s !== "welcome");
    visits.push({ v: x.v, m, s: m.s || x.first, last: x.last, ev, secs, real, time, depth, clicks, items, outs, dur, sg, sgF, sgM,
      bounce: real.length <= 1 && clicks.length === 0 && dur < 10000 });
  }
  return visits.sort((a, b) => a.s - b.s);
}
function aggregate(visits) {
  const A = emptyAgg(), vids = new Set();
  for (const x of visits) {
    const m = x.m;
    A.v++; if (m.vid) vids.add(m.vid);
    A.dur += Math.min(x.dur, 1800e3); A.durN++;
    A.pages += new Set(x.real).size; if (x.bounce) A.bounce++;
    A.sg += x.sg; A.sgF += x.sgF;
    A.hours[hourOf(x.s)]++;
    inc(A.src, m.src); inc(A.dev, m.dev); inc(A.br, m.br); inc(A.os, m.os);
    if (m.u && m.u.campaign) inc(A.camp, `${m.u.campaign}${m.u.source ? " · " + m.u.source : ""}`);
    if (m.r) inc(A.ref, m.r.split("/")[0].replace(/^www\./, ""));
    if (m.cc) { inc(A.cc, m.cc); A.cn[m.cc] = m.cn || m.cc; if (m.ct) inc(A.city, `${m.ct}|${m.cc}`); }
    const cats = new Set(x.outs.map((o) => o.cat));
    const sa = A.srcAct[m.src] || (A.srcAct[m.src] = [0, 0, 0, 0, 0]);
    sa[0]++; sa[1] += x.sg; if (cats.has("Store")) sa[2]++; if (cats.has("Tickets")) sa[3]++; if (cats.has("Streaming")) sa[4]++;
    if (cats.size) A.outV++;
    if (x.secs.includes("welcome")) { A.wl[0]++; if (x.sg) A.wl[1]++; }
    inc(A.land, x.real[0] || x.secs[0] || "home");
    const vis = new Set();
    x.secs.forEach((s, i) => {
      const r = A.sec[s] || (A.sec[s] = [0, 0, 0, 0, 0, 0, 0]);
      r[0]++; if (!vis.has(s)) { vis.add(s); r[1]++; if (x.time[s]) { r[2] += x.time[s]; r[3]++; } if (x.depth[s] !== undefined) { r[4] += x.depth[s]; r[5]++; } }
      if (i > 0) inc(A.tr, `${x.secs[i - 1]}>${s}`);
    });
    const lastSec = x.secs[x.secs.length - 1]; if (lastSec && A.sec[lastSec]) A.sec[lastSec][6]++;
    const steps = x.real.slice(0, 6); const firstOut = x.outs[0];
    inc(A.paths, (steps.length ? steps : ["home"]).join(">") + (firstOut ? ">↗" + firstOut.cat : ""));
    for (const c of x.clicks) {
      inc(A.clk, `${c.sec}|${c.label}|${c.k}|${c.h}`);
      if (c.cat) { const o = A.out[c.cat] || (A.out[c.cat] = {}); inc(o, c.k === "show" || c.k === "product" ? c.label : (c.label || c.h)); inc(A.outN, c.cat); }
      if (c.k === "product") { const it = A.items[c.label] || (A.items[c.label] = [0, 0]); it[1]++; }
      if (c.fx !== null && c.fx !== undefined && c.fy !== null && c.fy !== undefined) {
        const hk = `${c.sec}|${c.w >= 1000 ? "D" : "M"}`, arr = A.heat[hk] || (A.heat[hk] = []);
        if (arr.length < 800) arr.push([+(+c.fx).toFixed(3), +(+c.fy).toFixed(3)]);
      }
    }
    new Set(x.items).forEach((nm) => { const it = A.items[nm] || (A.items[nm] = [0, 0]); it[0]++; });
  }
  A.u = vids.size;
  const top = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
  A.clk = top(A.clk, 400); A.paths = top(A.paths, 200); A.ref = top(A.ref, 100); A.city = top(A.city, 200); A.camp = top(A.camp, 100);
  return A;
}
function merge(aggs) {
  const M = emptyAgg();
  const add = (dst, src) => { for (const [k, v] of Object.entries(src || {})) dst[k] = (dst[k] || 0) + v; };
  for (const A of aggs) {
    if (!A) continue;
    for (const k of ["v", "u", "dur", "durN", "pages", "bounce", "sg", "sgF", "outV"]) M[k] += A[k] || 0;
    (A.hours || []).forEach((n, i) => (M.hours[i] += n));
    for (const k of ["src", "camp", "ref", "cc", "city", "dev", "br", "os", "land", "tr", "paths", "clk", "outN"]) add(M[k], A[k]);
    Object.assign(M.cn, A.cn);
    for (const [s, r] of Object.entries(A.srcAct || {})) { const d = M.srcAct[s] || (M.srcAct[s] = [0, 0, 0, 0, 0]); r.forEach((n, i) => (d[i] += n)); }
    for (const [s, r] of Object.entries(A.sec || {})) { const d = M.sec[s] || (M.sec[s] = [0, 0, 0, 0, 0, 0, 0]); r.forEach((n, i) => (d[i] += n)); }
    for (const [c, o] of Object.entries(A.out || {})) add(M.out[c] || (M.out[c] = {}), o);
    for (const [nm, r] of Object.entries(A.items || {})) { const d = M.items[nm] || (M.items[nm] = [0, 0]); d[0] += r[0]; d[1] += r[1]; }
    for (const [k, pts] of Object.entries(A.heat || {})) { const d = M.heat[k] || (M.heat[k] = []); for (const p of pts) { if (d.length >= 2500) break; d.push(p); } }
    if (A.wl) { M.wl[0] += A.wl[0]; M.wl[1] += A.wl[1]; }
  }
  return M;
}
// each visit as it's kept for the People pages: every step in order, how long they stayed and how far they scrolled
// on each page, and where on the page each click landed
const cut = (n) => (n === null || n === undefined || n === "" || !isFinite(+n) ? null : +(+n).toFixed(3));
function slim(x) {
  const ev = [];
  for (const e of x.ev) {
    if (ev.length >= 160) break;
    if (e[0] === "s") ev.push([e[1], "s", e[2]]);
    else if (e[0] === "d") ev.push([e[1], "d", e[2], Math.min(100, Math.max(0, Math.round(+e[3] || 0))), Math.max(0, Math.min(Math.round(+e[4] || 0), 3 * 3600e3))]);
    else if (e[0] === "c") ev.push([e[1], "c", e[2], e[3] || "", category(e[5], e[4] || "") || "", e[4] || "", e[5] || "", cut(e[6]), cut(e[7]), +e[8] || 0]);
    else if (e[0] === "i") ev.push([e[1], "i", e[2]]);
    else if (e[0] === "g") ev.push([e[1], "g", +e[2], e[3] || ""]);
    else if (e[0] === "b") ev.push([e[1], "b"]);
    else if (e[0] === "x") ev.push([e[1], "x"]);
  }
  const m = x.m;
  return { v: x.v, u: m.vid || "", s: x.s, last: x.last, d: x.dur, cc: m.cc, cn: m.cn, ct: m.ct, rg: m.rg, dev: m.dev, br: m.br, os: m.os, src: m.src, ref: m.r, camp: m.u && m.u.campaign || "",
    p: m.p || "", vw: +m.vw || 0, vh: +m.vh || 0, l: m.l || "", land: x.real[0] || x.secs[0] || "home", path: x.secs, sg: x.sg, out: [...new Set(x.outs.map((o) => o.cat))], ev };
}

// ---------- people: one person's visits on one day ----------
// a person is everyone with the same daily visitor code (same device and connection, that day). The code changes
// at midnight, so the same fan shows up as a new person the next day. Older visits without a code count alone.
const pid = (x) => (x.u ? x.u : "v" + x.v);
const bounced = (x) => (x.path || []).filter((p) => p !== "welcome").length <= 1 && !(x.ev || []).some((e) => e[1] === "c") && (x.d || 0) < 10000;
const nickname = (key) => 1000 + (parseInt(key.replace(/^v/, "").slice(0, 7), 36) % 9000);
function person(day, key, vs) {
  vs = vs.slice().sort((a, b) => a.s - b.s);
  const first = vs[0], placed = vs.find((x) => x.cc) || first;
  const pages = [], srcs = [], out = new Set(), items = new Set(), labels = new Set();
  let clicks = 0, d = 0, last = 0, sg = 0, camp = "", latest = first;
  for (const x of vs) {
    d += x.d || 0; if ((x.last || x.s) >= last) { last = x.last || x.s; latest = x; }
    if (x.sg) sg = 1; if (!camp && x.camp) camp = x.camp; if (!srcs.includes(x.src)) srcs.push(x.src);
    for (const s of x.path || []) if (s !== "welcome" && !pages.includes(s)) pages.push(s);
    (x.out || []).forEach((o) => out.add(o));
    for (const e of x.ev || []) { if (e[1] === "c") { clicks++; if (e[3]) labels.add(e[3]); } else if (e[1] === "i") items.add(e[2]); }
  }
  const lev = latest.ev || [], le = lev[lev.length - 1];
  const p = { k: `${day}.${key}`, no: nickname(key), day, n: vs.length, s: first.s, last, d, cc: placed.cc || "", cn: placed.cn || "", ct: placed.ct || "", rg: placed.rg || "",
    dev: first.dev, br: first.br, os: first.os, src: first.src, srcs, ref: first.ref || "", camp, land: first.land, pages, sg, out: [...out], clicks, items: [...items],
    bounce: vs.every(bounced), live: Date.now() - last < 180e3 && !(le && le[1] === "x") };
  // words to search by (not sent to the page)
  const kind = p.os === "iOS" ? (p.dev === "Tablet" ? "ipad" : "iphone") : p.os === "Android" ? "android " + (p.dev === "Tablet" ? "tablet" : "phone") : p.os === "macOS" ? "mac computer" : p.dev === "Desktop" ? "computer pc" : "";
  Object.defineProperty(p, "q", { enumerable: false, value: [p.no, p.ct, p.rg, p.cn, p.cc, ...srcs, p.ref, camp, p.br, p.os, p.dev, kind, ...pages, ...items, ...out, ...labels].join(" ").toLowerCase() });
  return p;
}
function peopleOf(day, visits) {
  const by = new Map();
  for (const x of visits || []) { const k = pid(x); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  return [...by].map(([k, vs]) => person(day, k, vs));
}
const DID = {
  sg: (p) => p.sg, Store: (p) => p.out.includes("Store"), Tickets: (p) => p.out.includes("Tickets"), Streaming: (p) => p.out.includes("Streaming"),
  Socials: (p) => p.out.includes("Socials"), Contact: (p) => p.out.includes("Contact"), merch: (p) => p.items.length > 0, again: (p) => p.n > 1,
  long: (p) => p.d >= 120e3, bounce: (p) => p.bounce,
};
const SORTS = { long: (a, b) => b.d - a.d, clicks: (a, b) => b.clicks - a.clicks || b.d - a.d, pages: (a, b) => b.pages.length - a.pages.length || b.d - a.d };

// ---------- reading a day ----------
async function rawBatches(store, day) {
  const { blobs } = await store.list({ prefix: `raw/${day}/` });
  const files = await pool(blobs.map((b) => b.key), 24, (k) => store.get(k, { type: "json", consistency: "strong" }));
  return { keys: blobs.map((b) => b.key), batches: files.flatMap((f) => (f && f.b) || []) };
}
// finished days are boiled down once into a small totals file and a visits file; the raw notes are then cleared
const isFinished = (day, today) => day < today && (day < shift(today, -1) || hourOf(Date.now()) >= 3);
async function dayData(store, day, today, wantVisits) {
  const finished = isFinished(day, today);
  if (finished) {
    const agg = await store.get(`agg/${day}`, { type: "json" });
    if (agg) return { agg, visits: wantVisits ? (await store.get(`vis/${day}`, { type: "json" })) || [] : null };
  }
  const { keys, batches } = await rawBatches(store, day);
  const visits = buildVisits(batches), agg = aggregate(visits), slimmed = visits.map(slim);
  if (finished) {
    // only the first dashboard to finish a day writes it (two open tabs can't overwrite each other)
    const res = await store.setJSON(`agg/${day}`, agg, { onlyIfNew: true });
    if (!res || res.modified !== false) {
      await store.setJSON(`vis/${day}`, slimmed.slice(-5000));
      await pool(keys, 12, (k) => store.delete(k));
      await store.delete(`vis/${shift(day, -400)}`).catch(() => {});
    }
  }
  return { agg, visits: slimmed, live: day === today ? visits : null };
}
// a finished day never changes, so its visits are kept in memory for a while (People pages read many days)
const kept = new Map();
async function dayVisits(store, day, today) {
  const finished = isFinished(day, today);
  if (finished && kept.has(day)) return kept.get(day);
  const vis = (await dayData(store, day, today, true)).visits || [];
  if (finished) { kept.set(day, vis); if (kept.size > 120) kept.delete(kept.keys().next().value); }
  return vis;
}
function rangeOf(url, today) {
  const r = url.searchParams.get("range") || "7";
  let from = today, to = today;
  if (/^\d+$/.test(r)) from = shift(today, -(Math.min(366, Math.max(1, +r)) - 1));
  else if (r === "yesterday") from = to = shift(today, -1);
  else if (r === "custom") { const D = /^\d{4}-\d{2}-\d{2}$/; from = url.searchParams.get("from") || ""; to = url.searchParams.get("to") || ""; if (!D.test(from) || !D.test(to) || from > to) from = to = today; }
  return { from, to, days: daysBetween(from, to > today ? today : to) };
}

export default async (req, context) => {
  const pw = process.env.HQ_PASSWORD;
  if (!pw || pw.length < 8) return json({ ok: false, setup: true, error: "Set HQ_PASSWORD (8+ characters) in Netlify, then redeploy." }, 503);
  const store = getStore("hq");

  // signing in: wrong passwords are counted, and after 8 in a row that device waits 30 minutes
  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const who = `rl/${(await sha("rl|" + (context.ip || "")).catch(() => "x")).slice(0, 16)}`;
    const rl = (await store.get(who, { type: "json", consistency: "strong" })) || { f: 0, until: 0 };
    if (rl.until > Date.now()) return json({ ok: false, error: "Too many tries. Wait a little and try again." }, 429);
    if (typeof body.password === "string" && same(await sha(body.password), await sha(pw))) {
      if (rl.f) await store.delete(who);
      return json({ ok: true, token: await makeToken(pw) });
    }
    rl.f++; if (rl.f >= 8) { rl.f = 0; rl.until = Date.now() + 30 * 60e3; }
    await store.setJSON(who, rl);
    return json({ ok: false, error: "Wrong password." }, 401);
  }

  const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!(await tokenOk(pw, tok))) return json({ ok: false, auth: true, error: "Sign in again." }, 401);

  const url = new URL(req.url);
  if (url.searchParams.get("ping")) return json({ ok: true });
  const today = dayOf(Date.now());

  // one person: every visit they made that day, step by step
  const pk = url.searchParams.get("person");
  if (pk !== null) {
    const m = /^(\d{4}-\d{2}-\d{2})\.([a-z0-9]{6,25})$/.exec(pk);
    if (!m || m[1] > today) return json({ ok: false, error: "That person isn't here." }, 404);
    const visits = (await dayVisits(store, m[1], today)).filter((x) => pid(x) === m[2]).sort((a, b) => a.s - b.s);
    if (!visits.length) return json({ ok: false, gone: true, error: "That person isn't here anymore." }, 404);
    return json({ ok: true, today, generated: Date.now(), person: person(m[1], m[2], visits), visits });
  }

  const { from, to, days } = rangeOf(url, today);

  // everyone in the time range, searched and filtered here so it works across every day
  if (url.searchParams.get("people")) {
    const all = (await pool(days, 16, async (d) => peopleOf(d, await dayVisits(store, d, today)))).flat();
    const words = (url.searchParams.get("q") || "").toLowerCase().trim().slice(0, 80).split(/\s+/).filter(Boolean);
    const src = url.searchParams.get("src") || "", dev = url.searchParams.get("dev") || "", did = DID[url.searchParams.get("do") || ""];
    const list = all.filter((p) => (!src || p.srcs.includes(src)) && (!dev || p.dev === dev) && (!did || did(p)) && words.every((w) => p.q.includes(w)));
    list.sort(SORTS[url.searchParams.get("sort")] || ((a, b) => b.last - a.last));
    const offset = Math.max(0, Math.min(1e6, parseInt(url.searchParams.get("offset"), 10) || 0));
    const limit = Math.max(1, Math.min(300, parseInt(url.searchParams.get("limit"), 10) || 50));
    const srcN = {}; all.forEach((p) => p.srcs.forEach((s) => inc(srcN, s)));
    return json({ ok: true, from, to, today, generated: Date.now(), all: all.length, count: list.length, offset, people: list.slice(offset, offset + limit),
      srcs: Object.keys(srcN).sort((a, b) => srcN[b] - srcN[a]) });
  }

  // the newest people come from the newest days only
  const results = await pool(days, 16, (d) => dayData(store, d, today, d >= shift(to, -2)));
  const total = merge(results.map((x) => x.agg));
  const series = days.map((d, i) => ({ d, v: results[i].agg.v, u: results[i].agg.u, sg: results[i].agg.sg, out: results[i].agg.outV }));
  const newest = results.flatMap((x, i) => (x.visits ? peopleOf(days[i], x.visits) : [])).sort((a, b) => b.last - a.last).slice(0, 8);
  const people = results.reduce((n, x, i) => n + (x.visits ? new Set(x.visits.map(pid)).size : x.agg.u || 0), 0);

  // who is on the site right now: a note in the last 3 minutes and not closed yet
  let live = [];
  const todayRes = results[days.indexOf(today)];
  if (todayRes && todayRes.live) {
    live = todayRes.live.filter((x) => { const le = x.ev[x.ev.length - 1]; return Date.now() - x.last < 180e3 && !(le && le[0] === "x"); })
      .map((x) => ({ k: `${today}.${x.m.vid || "v" + x.v}`, sec: x.secs[x.secs.length - 1] || "home", cc: x.m.cc, ct: x.m.ct, dev: x.m.dev, src: x.m.src }));
    live = [...new Map(live.map((x) => [x.k, x])).values()];
  }
  return json({ ok: true, tz: TZ, from, to, today, days: days.length, generated: Date.now(), total, series, hours: total.hours, newest, people, live });
};

export const config = { path: "/api/hq" };
