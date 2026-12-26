// tools/preview.mjs, asked without a socket, on the repo itself and a stand-in for the live site.
// Run: node --test tests/*.test.mjs   (Node's own test runner; nothing to install, no network)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { FOOTER_MARKER, HEADER_MARKER } from "../functions/_chrome/join.js";
import { isServed, respond } from "../tools/preview.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const NOT_SENT = "This is a local preview. Nothing was sent or saved.";

const unasked = async (url) => assert.fail("the live site was asked for " + url);
const get = (url, liveFetch = unasked) => respond({ method: "GET", url }, { root: ROOT, liveFetch });

const header = read("functions/_chrome/header.html");
const homeOnly = [...header.matchAll(/<!--home-only-->([\s\S]*?)<!--\/home-only-->/g)].map(([, inner]) => inner);

async function joinedPage(url, status = 200) {
  const answer = await get(url);
  assert.equal(answer.status, status, url);
  assert.equal(answer.headers.get("content-type"), "text/html; charset=utf-8", url);
  const text = await answer.text();
  assert.ok(!text.includes(HEADER_MARKER) && !text.includes(FOOTER_MARKER), url + " is not joined");
  assert.ok(text.includes('class="mnav"'), url + " has no header");
  return text;
}

test("the home page is joined with the home-only part in", async () => {
  const text = await joinedPage("/");
  assert.ok(homeOnly.length > 0);
  for (const part of homeOnly) assert.ok(text.includes(part));
});

test("an inner page is joined with the home-only part out", async () => {
  const text = await joinedPage("/faq");
  for (const part of homeOnly) assert.ok(!text.includes(part));
});

test("each other form of a page's address redirects to the clean one", async () => {
  const moves = {
    "/faq.html": "/faq",
    "/faq/": "/faq",
    "/index.html": "/",
    "/index": "/",
    "/pitch-deck": "/pitch-deck/",
    "/pitch-deck/index.html": "/pitch-deck/",
    "/pitch-deck/dod.html": "/pitch-deck/dod",
    "/pitch-deck/dod/": "/pitch-deck/dod",
    "/faq.html?from=a": "/faq?from=a",
  };
  for (const [from, to] of Object.entries(moves)) {
    const answer = await get(from);
    assert.equal(answer.status, 308, from);
    assert.equal(answer.headers.get("location"), to, from);
    assert.equal((await get(to)).status, 200, to);
  }
});

test("each _redirects source answers with its code", async () => {
  const lines = read("_redirects").split("\n").filter((line) => line.trim() && !line.startsWith("#"));
  assert.ok(lines.length > 0);
  for (const line of lines) {
    const [from, to, status] = line.trim().split(/\s+/);
    const answer = await get(from);
    assert.equal(answer.status, Number(status || 302), from);
    assert.equal(answer.headers.get("location"), to, from);
  }
});

test("an address with nothing behind it gets the 404 page, joined", async () => {
  await joinedPage("/no-such-page", 404);
  await joinedPage("/no-such-folder/no-such-file.pdf", 404);
});

test("the 404 page under /assets/ is not joined", async () => {
  const answer = await get("/assets/no-such-file.png");
  assert.equal(answer.status, 404);
  assert.ok((await answer.text()).includes(HEADER_MARKER));
});

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".sql": "application/sql",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};

test("each kind of file the site has goes out with its type", async () => {
  // Every file of the repo a visitor can ask for, pages apart (above).
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((file) => file && !/^(functions|tests|tools|\.(?!well-known\/))|^(_headers|_redirects|_routes\.json|wrangler\.toml)$|\.html$/.test(file));
  assert.ok(files.length > 0);
  const wrong = [];
  for (const file of files) {
    const answer = await get("/" + file);
    const type = answer.headers.get("content-type");
    const wanted = TYPES[extname(file).toLowerCase()];
    if (answer.status !== 200 || !wanted || type !== wanted) wrong.push(`${file}: ${answer.status} ${type}`);
  }
  assert.deepEqual(wrong, [], "Give each kind its type in tools/preview.mjs and here.");
});

test("any other kind of file goes out as application/octet-stream", async () => {
  const answer = await get("/tools/og-card.py");
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("content-type"), "application/octet-stream");
});

test("the /* headers of _headers are on pages, files and the 404 page", async () => {
  const [, block] = /^\/\*\n((?:[ \t]+\S.*\n)+)/m.exec(read("_headers"));
  const wanted = block.trim().split("\n").map((line) => /^\s*([^:]+):\s*(.*?)\s*$/.exec(line));
  for (const url of ["/", "/assets/site.css", "/no-such-page"]) {
    const answer = await get(url);
    for (const [, name, value] of wanted) assert.equal(answer.headers.get(name), value, `${url} ${name}`);
  }
});

test("what Cloudflare does not serve is not served", async () => {
  const urls = [
    "/functions/_middleware.js",
    "/functions/api/media/[studio].js",
    "/functions/api/media/%5Bstudio%5D.js",
    "/functions/_chrome/header.html",
    "/_headers",
    "/_redirects",
    "/_routes.json",
    "/wrangler.toml",
    "/.gitignore",
    "/.assetsignore",
    "/.git",
  ];
  for (const url of urls) {
    const answer = await get(url);
    assert.equal(answer.status, 404, url);
    assert.ok((await answer.text()).includes("Page not found."), url);
  }
  // Dotfiles in a folder: the site has none to ask for, so the rule itself is asked.
  for (const file of [".well-known/.hidden", "assets/.hidden"]) assert.equal(isServed(file), false, file);
});

test("/.well-known/security.txt is served", async () => {
  const answer = await get("/.well-known/security.txt");
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), read(".well-known/security.txt"));
});

test("an address that leaves the folder is refused, and the next one is answered", async () => {
  for (const url of ["/../README.md", "/assets/../_headers", "/%2e%2e/README.md", "/assets/..%2F_headers"]) {
    assert.equal((await get(url)).status, 400, url);
  }
  assert.equal((await get("/")).status, 200);
});

test("an address with a lone % is refused", async () => {
  for (const url of ["/%", "/faq%", "/assets/%zz.png"]) assert.equal((await get(url)).status, 400, url);
});

const answering = (status, body) => {
  const asked = [];
  const liveFetch = async (url) => {
    asked.push(url);
    return new Response(body, { status, headers: { "content-type": "application/json; charset=utf-8" } });
  };
  return { asked, liveFetch };
};

test("the live site's sample list is passed through", async () => {
  const body = JSON.stringify({ v: 4, studio: "image-studio", items: [] });
  const live = answering(200, body);
  const answer = await get("/api/media/image-studio", live.liveFetch);
  assert.deepEqual(live.asked, ["https://meraqi.ai/api/media/image-studio"]);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(await answer.text(), body);
});

test("the live site's error is passed through", async () => {
  for (const status of [404, 502]) {
    const body = JSON.stringify({ error: "Said by the live site." });
    const answer = await get("/api/media/image-studio", answering(status, body).liveFetch);
    assert.equal(answer.status, status);
    assert.equal(await answer.text(), body);
  }
});

test("a live site that cannot be reached is a 502", async () => {
  const answer = await get("/api/media/image-studio", async () => {
    throw new TypeError("fetch failed");
  });
  assert.equal(answer.status, 502);
});

test("a live site that gives no answer in 5 seconds is a 502", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let reached;
    const asked = new Promise((resolve) => (reached = resolve));
    const silent = (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        reached();
      });
    const pending = get("/api/media/image-studio", silent);
    await asked;
    mock.timers.tick(5000);
    assert.equal((await pending).status, 502);
  } finally {
    mock.timers.reset();
  }
});

test("a POST to the list or to the sign-up answers 501, and the live site is not asked", async () => {
  const live = answering(200, "{}");
  for (const url of ["/api/media/image-studio", "/api/waitlist"]) {
    const answer = await respond({ method: "POST", url }, { root: ROOT, liveFetch: live.liveFetch });
    assert.equal(answer.status, 501, url);
    assert.deepEqual(await answer.json(), { error: NOT_SENT }, url);
  }
  assert.deepEqual(live.asked, []);
});

test("every other /api/ address answers 501", async () => {
  for (const url of ["/api/waitlist", "/api/contact", "/api", "/api/media/image-studio/more"]) {
    const answer = await get(url);
    assert.equal(answer.status, 501, url);
    assert.deepEqual(await answer.json(), { error: NOT_SENT }, url);
  }
});
