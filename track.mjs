// jev. HQ: receives the anonymous visit notes the website sends (sections opened, clicks, scroll, time)
// and files them in Netlify Blobs for the private dashboard at thelonerjev.com/hq.
// Privacy: no cookies; the IP address is never stored, it only goes into a one-way code that changes
// every day (so one person counts once per day); nothing anyone types into a form is ever sent here.
import { getStore } from "@netlify/blobs";

const TZ = process.env.HQ_TZ || "America/Toronto";
const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|facebookexternalhit/i;

// day "2026-12-08" and hour "18" in jev.'s time zone
function dayHour(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return [`${p.year}-${p.month}-${p.day}`, p.hour];
}

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// a random secret made once and kept in the store, so the daily visitor codes can't be reversed
async function salt(store) {
  const have = await store.get("cfg/salt", { consistency: "strong" });
  if (have) return have;
  const fresh = crypto.randomUUID() + crypto.randomUUID();
  await store.set("cfg/salt", fresh, { onlyIfNew: true });
  return (await store.get("cfg/salt", { consistency: "strong" })) || fresh;
}

function browser(ua) {
  if (/Instagram/i.test(ua)) return "Instagram app";
  if (/musical_ly|TikTok|BytedanceWebview|Bytedance/i.test(ua)) return "TikTok app";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook app";
  if (/Snapchat/i.test(ua)) return "Snapchat app";
  if (/Twitter|TwitterAndroid/i.test(ua)) return "X app";
  if (/LinkedInApp/i.test(ua)) return "LinkedIn app";
  if (/SamsungBrowser/i.test(ua)) return "Samsung Internet";
  if (/Edg\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/Firefox|FxiOS/i.test(ua)) return "Firefox";
  if (/CriOS|Chrome\//i.test(ua)) return "Chrome";
  if (/Safari/i.test(ua)) return "Safari";
  return "Other";
}
function os(ua) {
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Android/i.test(ua)) return "Android";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
  if (/Windows/i.test(ua)) return "Windows";
  if (/CrOS/i.test(ua)) return "ChromeOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Other";
}
function device(ua, m) {
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "Tablet";
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return "Phone";
  if (m && m.t && Math.min(m.sw || 0, m.sh || 0) >= 600) return "Tablet"; // iPads that say "Macintosh"
  return "Desktop";
}

// where the visit came from: the link's utm_source if it has one, then the app it was opened in, then the referring site
const SOURCES = [
  [/(^|\.)(instagram\.com|ig\.me)$/, "Instagram"], [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "X / Twitter"], [/(^|\.)(facebook\.com|fb\.me|messenger\.com)$/, "Facebook"], [/(^|\.)snapchat\.com$/, "Snapchat"],
  [/(^|\.)(linktr\.ee|linktree\.com)$/, "Linktree"], [/(^|\.)laylo\.com$/, "Laylo"], [/(^|\.)spotify\.com$/, "Spotify"], [/(^|\.)music\.apple\.com$/, "Apple Music"],
  [/(^|\.)(soundcloud\.com)$/, "SoundCloud"], [/(^|\.)reddit\.com$/, "Reddit"], [/(^|\.)discord(app)?\.com$/, "Discord"], [/(^|\.)bandsintown\.com$/, "Bandsintown"],
  [/(^|\.)songkick\.com$/, "Songkick"], [/(^|\.)linkedin\.com$|(^|\.)lnkd\.in$/, "LinkedIn"], [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)google\.[a-z.]+$/, "Google"], [/(^|\.)bing\.com$/, "Bing"], [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"], [/(^|\.)yahoo\.com$/, "Yahoo"],
  [/(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|mail\.yahoo\.com)$/, "Email"], [/(^|\.)myshopify\.com$/, "Shop (Shopify)"], [/chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai/, "AI chat"],
];
const UTM_NAMES = { ig: "Instagram", insta: "Instagram", instagram: "Instagram", tt: "TikTok", tiktok: "TikTok", yt: "YouTube", youtube: "YouTube",
  x: "X / Twitter", twitter: "X / Twitter", fb: "Facebook", facebook: "Facebook", snap: "Snapchat", snapchat: "Snapchat", linktree: "Linktree",
  laylo: "Laylo", email: "Email", newsletter: "Email", sms: "Text message", spotify: "Spotify", discord: "Discord", threads: "Threads", linkedin: "LinkedIn", qr: "QR code" };
function source(m, br) {
  const us = (m.u && m.u.source || "").toLowerCase().trim();
  if (us) return UTM_NAMES[us] || us.replace(/[^a-z0-9 ._-]/gi, "").slice(0, 30) || "Other";
  if ((m.u && /email|newsletter/i.test(m.u.medium || ""))) return "Email";
  if (br === "Instagram app") return "Instagram";
  if (br === "TikTok app") return "TikTok";
  if (br === "Facebook app") return "Facebook";
  if (br === "Snapchat app") return "Snapchat";
  if (br === "X app") return "X / Twitter";
  const host = (m.r || "").split("/")[0].toLowerCase();
  if (!host) return "Direct";
  for (const [re, name] of SOURCES) if (re.test(host)) return name;
  return host.replace(/^www\./, "").slice(0, 40);
}

const okEvent = (e) => Array.isArray(e) && typeof e[0] === "string" && e.length <= 10 && JSON.stringify(e).length < 600;

export default async (req, context) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const ua = req.headers.get("user-agent") || "";
  if (BOTS.test(ua)) return new Response(null, { status: 204 });

  let body;
  try {
    const text = await req.text();
    if (text.length > 64000) return new Response(null, { status: 413 });
    body = JSON.parse(text);
  } catch { return new Response(null, { status: 400 }); }
  if (!body || typeof body.v !== "string" || !/^[a-z0-9]{8,24}$/.test(body.v) || !Number.isInteger(body.n) || body.n < 0 || body.n > 500) return new Response(null, { status: 400 });
  const events = Array.isArray(body.e) ? body.e.filter(okEvent).slice(0, 200) : [];

  const now = Date.now();
  const store = getStore("hq");
  const batch = { v: body.v, n: body.n, at: now, e: events };

  // the first note of a visit carries where it came from: work out the source, device and place here
  let start = now;
  if (body.m && typeof body.m === "object") {
    const m = body.m, br = browser(ua), geo = context.geo || {};
    start = Number.isFinite(m.s) ? Math.min(now, Math.max(now - 6 * 3600e3, m.s)) : now;
    const [day] = dayHour(start);
    const vid = (await sha(`${await salt(store)}|${day}|${context.ip || ""}|${ua}`)).slice(0, 16);
    const str = (x, n) => (typeof x === "string" ? x.slice(0, n) : "");
    batch.m = {
      p: str(m.p, 80), r: str(m.r, 120), u: m.u && typeof m.u === "object" ? Object.fromEntries(Object.entries(m.u).slice(0, 5).map(([k, v]) => [str(k, 10), str(v, 80)])) : {},
      src: source(m, br), br, os: os(ua), dev: device(ua, m), vw: +m.vw || 0, vh: +m.vh || 0, l: str(m.l, 12),
      cc: (geo.country && geo.country.code) || "", cn: (geo.country && geo.country.name) || "", ct: geo.city || "", rg: (geo.subdivision && geo.subdivision.name) || "",
      vid, s: start,
    };
  } else if (Number.isFinite(body.s)) start = body.s;

  // every note from one visit goes to the same small file (the hour and day the visit started), so the dashboard reads few files
  const [day, hour] = dayHour(Number.isFinite(body.vs) ? Math.min(now, Math.max(now - 6 * 3600e3, body.vs)) : start);
  const shard = parseInt(body.v.slice(0, 4), 36) % 8;
  const key = `raw/${day}/${hour}/${shard}`;

  // add the note to that file without losing anyone else's note written at the same moment
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    const data = (cur && cur.data) || { b: [] };
    data.b.push(batch);
    const res = cur ? await store.setJSON(key, data, { onlyIfMatch: cur.etag }) : await store.setJSON(key, data, { onlyIfNew: true });
    if (!res || res.modified !== false) return new Response(null, { status: 204 });
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 120 * (attempt + 1)));
  }
  return new Response(null, { status: 503 });
};

export const config = { path: "/api/t" };
