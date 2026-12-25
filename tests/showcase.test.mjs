// The home page's sample list, functions/api/media/[studio].js, with staff's Take down (meraqi #1114).
// Run: node --test tests/showcase.test.mjs   (Node's own test runner; nothing to install, no network)
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { onRequestGet } from "../functions/api/media/[studio].js";

let kept;
beforeEach(() => {
  kept = new Map();
  globalThis.caches = {
    default: {
      match: async (key) => kept.get(key.url)?.clone(),
      put: async (key, answer) => void kept.set(key.url, answer),
    },
  };
});

// A folder of the bucket: a JSON file's text by its name, null for a picture or a video.
const bucket = (folder, files) => ({
  list: async ({ prefix }) => ({ objects: Object.keys(files).map((name) => ({ key: folder + "/" + name })), truncated: false }),
  get: async (key) => {
    const text = files[key.slice(folder.length + 1)];
    return typeof text === "string" ? { json: async () => JSON.parse(text) } : null;
  },
});

async function ask(folder, site) {
  const waiting = [];
  const answer = await onRequestGet({
    request: new Request("https://meraqi.ai/api/media/" + folder),
    env: { SITE_MEDIA: site },
    params: { studio: folder },
    waitUntil: (work) => waiting.push(work),
  });
  await Promise.all(waiting);
  return answer;
}

const card = {
  v: 1,
  headline: "Pictures",
  facts: ["Four choices"],
  show: ["showcase-02.png", "showcase-01.png"],
  titles: { "showcase-01.png": "Harbour", "showcase-02.png": "Lantern" },
  chips: { "showcase-01.png": ["Photo"], "showcase-02.png": ["Night"] },
};
const pictures = {
  "alt.json": JSON.stringify({ "showcase-01.png": "A harbour at dawn", "showcase-02.png": "A paper lantern" }),
  "showcase-01.png": null,
  "showcase-01.web.webp": null,
  "showcase-02.png": null,
  "showcase-02.web.webp": null,
};
// The card as the staff page leaves it after Take down on the second picture: out of "show", and kept in "hidden" with
// the place Put back returns it to.
const oneDown = { ...card, show: ["showcase-01.png"], hidden: { "showcase-02.png": { index: 0, remaining: ["showcase-01.png"] } } };
const bothDown = { ...oneDown, show: [], hidden: { ...oneDown.hidden, "showcase-01.png": { index: 0, remaining: [] } } };

test("lists the samples and the card as before when nothing is taken down", async () => {
  const answer = await ask("image-studio", bucket("image-studio", { ...pictures, "card.json": JSON.stringify(card) }));
  assert.equal(answer.status, 200);
  const { updated, ...said } = await answer.json();
  assert.ok(Date.parse(updated));
  assert.deepEqual(said, {
    v: 3,
    studio: "image-studio",
    card: { headline: card.headline, facts: card.facts, show: card.show, chips: card.chips },
    items: [
      { file: "showcase-01.png", type: "image", alt: "A harbour at dawn", web: "showcase-01.web.webp", title: "Harbour" },
      { file: "showcase-02.png", type: "image", alt: "A paper lantern", web: "showcase-02.web.webp", title: "Lantern" },
    ],
  });
});

test("a sample taken down is nowhere in the answer, and Put back returns it", async () => {
  const answer = await ask("image-studio", bucket("image-studio", { ...pictures, "card.json": JSON.stringify(oneDown) }));
  const text = await answer.text();
  assert.ok(!text.includes("showcase-02"));
  const said = JSON.parse(text);
  assert.deepEqual(said.items.map((item) => item.file), ["showcase-01.png"]);
  assert.deepEqual(said.card.show, ["showcase-01.png"]);
  assert.deepEqual(said.card.chips, { "showcase-01.png": ["Photo"] });

  kept.clear(); // the minute in the edge cache is over
  const back = { ...card, hidden: {} };
  const again = await (await ask("image-studio", bucket("image-studio", { ...pictures, "card.json": JSON.stringify(back) }))).json();
  assert.deepEqual(again.items.map((item) => item.file), ["showcase-01.png", "showcase-02.png"]);
  assert.deepEqual(again.card.show, card.show);
});

test("a studio whose every sample is taken down keeps its card and lists nothing", async () => {
  const said = await (await ask("image-studio", bucket("image-studio", { ...pictures, "card.json": JSON.stringify(bothDown) }))).json();
  assert.deepEqual(said.items, []);
  assert.deepEqual(said.card, { headline: "Pictures", facts: ["Four choices"], show: [], chips: {} });
});

test("a video's poster and a picture's web copy are never samples", async () => {
  const files = { "showcase-video-01.mp4": null, "showcase-video-01.poster.webp": null, "showcase-02.web.webp": null };
  const said = await (await ask("reels-studio", bucket("reels-studio", files))).json();
  assert.deepEqual(said.items, [{ file: "showcase-video-01.mp4", type: "video", alt: "" }]);
});

test("a folder with no card file hides nothing", async () => {
  const said = await (await ask("image-studio", bucket("image-studio", pictures))).json();
  assert.equal(said.card, null);
  assert.equal(said.items.length, 2);
});

test("lists nothing, and keeps no answer, while the bucket cannot give the card file", async () => {
  const site = bucket("image-studio", pictures);
  const get = site.get;
  site.get = async (key) => {
    if (key.endsWith("card.json")) throw new Error("The bucket did not answer.");
    return get(key);
  };
  const answer = await ask("image-studio", site);
  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.deepEqual(await answer.json(), { error: "Media unavailable." });
  assert.equal(kept.size, 0);
});

test("lists nothing when the bucket stops answering while the card file is read", async () => {
  const site = bucket("image-studio", pictures);
  const get = site.get;
  const lost = { json: () => Promise.reject(new Error("The bucket stopped answering.")) };
  site.get = async (key) => (key.endsWith("card.json") ? lost : get(key));
  const answer = await ask("image-studio", site);
  assert.equal(answer.status, 502);
  assert.deepEqual(await answer.json(), { error: "Media unavailable." });
  assert.equal(kept.size, 0);
});
