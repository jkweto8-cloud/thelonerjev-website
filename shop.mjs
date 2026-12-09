// Reads the public product list of jev.'s Shopify store so the shop page on thelonerjev.com always shows
// current prices and sold-out sizes. Nothing secret is needed: it's the same list any visitor's browser can load.
// While the store is password-protected the list can't be read, and the page keeps the products built into it.
//
// Stock is checked for the visitor's own country. Shopify can sell a piece in one country and not another
// (Markets), and this function runs on a US server, so without the country every visitor would see what a
// US shopper sees. Prices stay in the store's own currency (US$), which is what the page labels them as.
const STORE = "https://rgy88y-1y.myshopify.com";
const TTL = 60 * 1000; // re-read the store at most once a minute per country

// one answer per visitor's country, so no shared CDN copy: browsers may keep it for a minute
const headers = { "Cache-Control": "private, max-age=60" };

const memo = new Map();
async function list(country) {
  const url = `${STORE}/products.json?limit=250${country ? `&country=${country}` : ""}`;
  const hit = memo.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.products;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.includes("json")) return null;
  const products = (await res.json()).products || [];
  memo.set(url, { at: Date.now(), products });
  return products;
}

export default async (req, context) => {
  const code = String(context?.geo?.country?.code || "").toUpperCase();
  const country = /^[A-Z]{2}$/.test(code) ? code : "";
  try {
    const [base, local] = await Promise.all([
      list(""), // prices in the store currency
      country ? list(country).catch(() => null) : null, // what this visitor can actually buy
    ]);
    if (!base) return Response.json({ ok: false }, { headers });
    const canBuy = local && new Map(local.flatMap((p) => (p.variants || []).map((v) => [v.id, Boolean(v.available)])));
    const products = base.map((p) => {
      const at = (p.options || []).findIndex((o) => /size/i.test(o.name));
      return {
        handle: p.handle,
        image: (p.images && p.images[0] && p.images[0].src) || null, // the WAV catalog uses Shopify's copy of each cover
        variants: (p.variants || []).map((v) => ({
          id: v.id,
          sku: v.sku || "", // music: LW1-ALL is a full project, LW1-02 its second song
          size: at >= 0 ? v[`option${at + 1}`] : v.title,
          price: Number(v.price),
          // a piece left out of the visitor's market can't be bought there either
          available: canBuy ? canBuy.get(v.id) === true : Boolean(v.available),
        })),
      };
    });
    return Response.json({ ok: true, country: country || null, products }, { headers });
  } catch {
    return Response.json({ ok: false }, { headers });
  }
};

export const config = { path: "/api/shop" };
