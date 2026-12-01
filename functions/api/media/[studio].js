// GET /api/media/<studio>  - the home page's data for one studio: its card and its list of samples.
// Place at:  functions/api/media/[studio].js  (Cloudflare Pages Functions)
// Binding required:  env.SITE_MEDIA  ->  the showcase R2 bucket (wrangler.toml), public at media.meraqi.ai.
//
// The answer is built from the studio's folder in the bucket each time it is asked for, so a file copied in or
// deleted shows on the page, or leaves it, within about two minutes. Nothing writes a manifest.
//   - Only the five studio folders answer; any other name is a 404, so no other part of the bucket can be listed.
//   - Only pictures and videos sitting directly in the folder are listed, never a deeper key or any other file.
//   - A picture's web copy, <stem>.web.webp beside it, is named as its "web" and never listed on its own.
//   - Alt text comes from <studio>/alt.json in the same folder, a map of file name to text.
//   - The studio's card comes from <studio>/card.json, read in the same pass:
//       {"v": 1, "headline": "...", "facts": ["..."], "show": ["<file>"], "titles": {"<file>": "..."},
//        "chips": {"<file>": ["..."]}}
//     A headline is kept only if it is a string, facts only if they are a list of strings, show only for files
//     that are in the list, a title only as a string and chips only as a list of strings. Unknown keys are ignored.
//     A missing or unreadable card file gives "card": null and the list still answers.
//   - The answer is {"v": 2, "studio", "updated", "card": {"headline", "facts", "show", "chips"} | null,
//     "items": [{"file", "type", "alt", "title"?, "web"?}]}, kept in this data centre's edge cache for 60 s, so
//     R2 is read at most once a minute per studio. The cache key carries the answer's version, so an answer in an
//     older shape is never served after a change of shape.
//   - The page fetches it from its own origin, so media.meraqi.ai needs no CORS rule.
//   - Methods other than GET get an automatic 405 from Pages Functions.

const STUDIOS = new Set(["image-studio", "design-studio", "reels-studio", "animation-studio", "music-studio"]);
const VIDEO = /\.(mp4|webm|mov)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|avif)$/i;
const WEB = /\.web\.webp$/i;
const TTL = 60;
const VERSION = 2;

export async function onRequestGet(context) {
  const { request, env, params, waitUntil } = context;
  const studio = String(params.studio || "");
  if (!STUDIOS.has(studio)) return json({ error: "Not found." }, 404);

  const cache = caches.default;
  const key = new Request(new URL(request.url).origin + "/api/media/" + studio + "?v" + VERSION);
  const hit = await cache.match(key);
  if (hit) return hit;

  let res;
  try {
    res = json(await manifest(env.SITE_MEDIA, studio), 200);
  } catch {
    // R2 unreachable: the page shows the studio's line drawing.
    return json({ error: "Media unavailable." }, 502);
  }
  waitUntil(cache.put(key, res.clone()));
  return res;
}

async function manifest(bucket, studio) {
  const prefix = studio + "/";
  const names = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor });
    for (const o of page.objects) names.push(o.key.slice(prefix.length));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const alt = await readJson(bucket, prefix + "alt.json");
  const raw = await readJson(bucket, prefix + "card.json");
  const altMap = isObject(alt) ? alt : {};

  const have = new Set(names);
  const items = [];
  for (const name of names.sort()) {
    if (name.includes("/") || WEB.test(name) || !(VIDEO.test(name) || IMAGE.test(name))) continue;
    const item = {
      file: name,
      type: VIDEO.test(name) ? "video" : "image",
      alt: typeof altMap[name] === "string" ? altMap[name] : "",
    };
    const web = name.replace(/\.[^.]+$/, "") + ".web.webp";
    if (item.type === "image" && have.has(web)) item.web = web;
    items.push(item);
  }

  const present = new Set(items.map((i) => i.file));
  const card = cardFrom(raw, present);
  if (card) {
    for (const item of items) {
      const title = card.titles[item.file];
      if (typeof title === "string" && title !== "") item.title = title;
    }
  }
  return {
    v: VERSION,
    studio,
    updated: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    card: card && { headline: card.headline, facts: card.facts, show: card.show, chips: card.chips },
    items,
  };
}

// The card file's contents, cleaned: anything of the wrong type is dropped. Null when there is no usable card file.
function cardFrom(raw, present) {
  if (!isObject(raw)) return null;
  const headline = typeof raw.headline === "string" ? raw.headline : "";
  const facts = isStrings(raw.facts) ? raw.facts : [];
  const show = Array.isArray(raw.show) ? raw.show.filter((f) => typeof f === "string" && present.has(f)) : [];
  const titles = {};
  if (isObject(raw.titles)) {
    for (const [file, title] of Object.entries(raw.titles)) {
      if (present.has(file) && typeof title === "string") titles[file] = title;
    }
  }
  const chips = {};
  if (isObject(raw.chips)) {
    for (const [file, list] of Object.entries(raw.chips)) {
      if (present.has(file) && isStrings(list)) chips[file] = list;
    }
  }
  return { headline, facts, show, titles, chips };
}

async function readJson(bucket, key) {
  const obj = await bucket.get(key);
  if (!obj) return null;
  try {
    return await obj.json();
  } catch {
    return null;
  }
}

function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isStrings(v) {
  return Array.isArray(v) && v.every((s) => typeof s === "string");
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${TTL}` : "no-store",
    },
  });
}
