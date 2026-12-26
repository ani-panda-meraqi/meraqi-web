// The home page's sample list, functions/api/media/[studio].js: the card file, the studios, and what is listed.
// Samples taken down and members' approved pieces are in showcase.test.mjs.
// Run: node --test tests/*.test.mjs   (Node's own test runner; nothing to install, no network)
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

// A bucket over a map of key to text, null for a picture or a video. "pageSize" pages the listing, and "down" makes
// every call fail as in an outage.
function bucket(files, { pageSize = 1000, down = false } = {}) {
  const calls = { list: [], get: [] };
  return {
    calls,
    list: async ({ prefix, cursor }) => {
      calls.list.push(prefix);
      if (down) throw new Error("The bucket is down.");
      const keys = Object.keys(files).filter((key) => key.startsWith(prefix)).sort();
      const start = Number(cursor || 0);
      const truncated = start + pageSize < keys.length;
      return {
        objects: keys.slice(start, start + pageSize).map((key) => ({ key })),
        truncated,
        cursor: truncated ? String(start + pageSize) : undefined,
      };
    },
    get: async (key) => {
      calls.get.push(key);
      if (down) throw new Error("The bucket is down.");
      const text = files[key];
      return typeof text === "string" ? { json: async () => JSON.parse(text) } : null;
    },
  };
}

async function ask(studio, site) {
  const waiting = [];
  const answer = await onRequestGet({
    request: new Request("https://meraqi.ai/api/media/" + studio),
    env: { SITE_MEDIA: site },
    params: { studio },
    waitUntil: (work) => waiting.push(work),
  });
  await Promise.all(waiting);
  return answer;
}

const files = {
  "image-studio/": null,
  "image-studio/a.png": null,
  "image-studio/a.web.webp": null,
  "image-studio/b.png": null,
  "image-studio/clip.mp4": null,
  "image-studio/notes.txt": "text",
  "image-studio/deeper/c.png": null,
  "image-studio/alt.json": JSON.stringify({ "a.png": "A tall ship", "clip.mp4": "A clip" }),
  "design-studio/d.png": null,
};
const withCard = (text) => ({ ...files, "image-studio/card.json": text });
const names = (said) => said.items.map((item) => item.file);
const ALL = ["a.png", "b.png", "clip.mp4"];

async function refused(text) {
  const answer = await ask("image-studio", bucket(withCard(text)));
  assert.equal(answer.status, 502, text);
  assert.equal(answer.headers.get("cache-control"), "no-store", text);
  assert.deepEqual(await answer.json(), { error: "Media unavailable." }, text);
  assert.equal(kept.size, 0, text);
}

test("a missing card file gives card null and the list still answers", async () => {
  const answer = await ask("image-studio", bucket(files));
  assert.equal(answer.status, 200);
  const said = await answer.json();
  assert.equal(said.card, null);
  assert.deepEqual(names(said), ALL);
  assert.ok(said.items.every((item) => !("title" in item)));
});

test("a card file that is not JSON gives 502, kept nowhere", async () => {
  await refused("{ not json");
});

test("a card file that is not an object gives 502, kept nowhere", async () => {
  for (const text of ["[1, 2]", '"headline"', "7", "null"]) await refused(text);
});

test('a card file whose "hidden" is not a map gives 502, kept nowhere', async () => {
  for (const hidden of [["a.png"], "a.png", 1, null]) await refused(JSON.stringify({ headline: "h", hidden }));
});

test("a wrong-typed value, an empty title and an unknown key are dropped and the rest is kept", async () => {
  const card = {
    headline: 42,
    facts: ["fine", 7],
    show: "a.png",
    titles: { "a.png": 7, "b.png": "", "clip.mp4": "Kept" },
    chips: { "a.png": [1, 2], "b.png": ["Kept chip"] },
    unknown: "ignored",
  };
  const said = await (await ask("image-studio", bucket(withCard(JSON.stringify(card))))).json();
  assert.deepEqual(said.card, { headline: "", facts: [], show: [], chips: { "b.png": ["Kept chip"] } });
  const titles = Object.fromEntries(said.items.map((item) => [item.file, item.title]));
  assert.deepEqual(titles, { "a.png": undefined, "b.png": undefined, "clip.mp4": "Kept" });
  assert.ok(!("title" in said.items[0]) && !("title" in said.items[1]));
  assert.ok(!JSON.stringify(said).includes("ignored"));
});

test('"show" names only files that are in the list, in the card\'s order', async () => {
  const card = { headline: "h", facts: [], show: ["clip.mp4", "missing.png", "a.png", 5, "a.web.webp"] };
  const said = await (await ask("image-studio", bucket(withCard(JSON.stringify(card))))).json();
  assert.deepEqual(said.card.show, ["clip.mp4", "a.png"]);
});

test("an unknown studio answers 404 and nothing is listed", async () => {
  for (const name of ["deck-studio", "nope", "image-studio/..", ""]) {
    const site = bucket(files);
    const answer = await ask(name, site);
    assert.equal(answer.status, 404, name);
    assert.deepEqual(site.calls, { list: [], get: [] }, name);
  }
});

test("the five studios answer", async () => {
  for (const name of ["image-studio", "design-studio", "reels-studio", "animation-studio", "music-studio"]) {
    const answer = await ask(name, bucket(files));
    assert.equal(answer.status, 200, name);
    assert.equal((await answer.json()).studio, name);
  }
});

test("only that studio's folder is listed", async () => {
  const site = bucket(files);
  const said = await (await ask("design-studio", site)).json();
  assert.deepEqual(names(said), ["d.png"]);
  assert.deepEqual(site.calls.list, ["design-studio/"]);
  assert.ok(site.calls.get.every((key) => key.startsWith("design-studio/")));
});

test("other file types and deeper keys are never listed", async () => {
  const said = await (await ask("image-studio", bucket(files))).json();
  assert.deepEqual(names(said), ALL);
});

test("a long folder is read across pages", async () => {
  const long = {};
  for (let i = 0; i < 7; i += 1) long[`reels-studio/clip-${i}.mp4`] = null;
  const site = bucket(long, { pageSize: 3 });
  const said = await (await ask("reels-studio", site)).json();
  assert.equal(said.items.length, 7);
  assert.equal(site.calls.list.length, 3);
});

test("a bucket that is down gives 502, kept nowhere", async () => {
  const answer = await ask("image-studio", bucket(files, { down: true }));
  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.equal(kept.size, 0);
});
