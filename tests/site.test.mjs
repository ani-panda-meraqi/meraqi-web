// The site's pages: the way home on each, the header and footer markers, every address and #part, the sitemap, the
// redirects, the structured data, and each page's title, description and heading. It reads the repo's files as git
// lists them, so a new page is checked before it is committed. No network.
// And the look shared with the app: the labels' color, the colors typed by hand, the header's clock (site.js run against
// a small stand-in for the page) and the dated links to the shared files.
// Not checked: addresses a script builds, functions/_middleware.js, and how a page looks.
// Run: node --test tests/*.test.mjs   (Node 22.12 or later; nothing to install)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { FOOTER_MARKER, HEADER_MARKER, MARK_MARKER, joinPage } from "../functions/_chrome/join.js";
import { cleanPath, headerBlocks, isServed, redirectRules } from "../tools/preview.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SITE = "https://meraqi.ai";
const OWN_HOSTS = new Set(["meraqi.ai", "www.meraqi.ai"]);

const read = (file) => readFileSync(join(ROOT, file), "utf8");
const listed = (...which) =>
  execFileSync("git", ["ls-files", "-z", ...which], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((file) => file && existsSync(join(ROOT, file)));
const files = listed("--cached", "--others", "--exclude-standard").filter((file) => !file.startsWith("_later/"));
const tracked = new Set(listed("--cached"));
const served = new Set(files.filter(isServed));

// Reading markup: comments are left out, and the bodies of scripts and styles are kept apart from it.
const BLOCKS = /<!--[\s\S]*?-->|(<script\b[^>]*>)([\s\S]*?)<\/script\s*>|(<style\b[^>]*>)([\s\S]*?)<\/style\s*>/gi;
const TAG = /<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTRIBUTE = /([^\s"'=/<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

const decodeEntities = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (all, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()];
    return String.fromCodePoint(name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  });

function parse(html) {
  const styles = [];
  const data = [];
  const markup = html.replace(BLOCKS, (_all, script, body, style, css) => {
    if (script) {
      if (/\btype\s*=\s*["']?application\/ld\+json/i.test(script)) data.push(body);
      return script + "</script>";
    }
    if (style) {
      styles.push(css);
      return style + "</style>";
    }
    return "";
  });
  const tags = [...markup.matchAll(TAG)].map(([, name, rest]) => {
    const attributes = {};
    for (const [, key, double, single, bare] of rest.matchAll(ATTRIBUTE)) {
      attributes[key.toLowerCase()] = decodeEntities(double ?? single ?? bare ?? "");
    }
    return { name: name.toLowerCase(), attributes };
  });
  return { markup, styles, data, tags };
}

const cssAddresses = (css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']*))\s*\)/gi)].map(
    ([, double, single, bare]) => double ?? single ?? bare,
  );

function addresses({ tags, styles }) {
  const found = styles.flatMap(cssAddresses);
  for (const { name, attributes } of tags) {
    for (const key of ["href", "xlink:href", "src", "poster"]) {
      if (key in attributes) found.push(attributes[key]);
    }
    if (attributes.srcset && !attributes.srcset.trim().startsWith("data:")) {
      found.push(...attributes.srcset.split(",").map((one) => one.trim().split(/\s+/)[0]));
    }
    if (name === "meta" && /^(og|twitter):image$/.test(attributes.property ?? attributes.name)) found.push(attributes.content ?? "");
    if (attributes.style) found.push(...cssAddresses(attributes.style));
  }
  return found.map((address) => address.trim()).filter((address) => address && address !== "#");
}

const chrome = ["header.html", "footer.html", "mark.html"].map((name) => {
  const file = "functions/_chrome/" + name;
  return { file, text: read(file) };
});
const [header, footer, mark] = chrome.map((part) => part.text);

const pages = files
  .filter((file) => file.endsWith(".html") && !/^(functions|tests|tools)\//.test(file))
  .map((file) => {
    const raw = read(file);
    const path = cleanPath(file);
    return { file, path, raw: parse(raw), joined: parse(joinPage(raw, header, footer, path, mark)) };
  });
const byAddress = new Map(pages.map((page) => [page.path, page]));
const rules = redirectRules(read("_redirects"));
const functions = files
  .filter((file) => /^functions\/(?:[^_/][^/]*\/)*[^_/][^/]*\.js$/.test(file))
  .map((file) => {
    const path = file.slice("functions".length, -".js".length).replace(/\/index$/, "");
    const pattern = path.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\[[^\]/]+\]/g, "[^/]+");
    return { file, pattern: new RegExp(`^${pattern}$`) };
  });

const unescaped = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// What an address path of the site leads to, redirects followed. Null when it leads nowhere.
function lead(path, hops = 0) {
  const rule = rules.find((r) => r.from === path);
  if (rule) {
    const to = new URL(rule.to, SITE);
    if (!OWN_HOSTS.has(to.hostname)) return {};
    return hops < 5 ? lead(to.pathname, hops + 1) : null;
  }
  const page = byAddress.get(path) ?? byAddress.get(path + "/");
  if (page) return { file: page.file, page };
  const file = unescaped(path).slice(1);
  if (served.has(file)) return { file, page: pages.find((p) => p.file === file) };
  const answering = functions.find((one) => one.pattern.test(path));
  return answering ? { file: answering.file } : null;
}

// The address as a URL when it is on the site's own host, read from where it is written; null for any other.
function onSite(address, from) {
  let url;
  try {
    url = new URL(address, SITE + from);
  } catch {
    return { bad: true };
  }
  return /^https?:$/.test(url.protocol) && OWN_HOSTS.has(url.hostname) ? url : null;
}

// Why an address path is not good to link to, or null when it is.
function wrong(path) {
  const target = lead(path);
  if (!target) return "leads nowhere (no file, page, function or _redirects source)";
  if (target.file && !tracked.has(target.file)) return `leads to ${target.file}, which git does not track yet`;
  return null;
}

// Every address written on every page (the header, footer and mark joined in) and in every stylesheet, each with the
// file that holds it.
function* everyAddress() {
  const inChrome = chrome.map((part) => ({ file: part.file, found: new Set(addresses(parse(part.text))) }));
  for (const page of pages) {
    const own = new Set(addresses(page.raw));
    for (const address of addresses(page.joined)) {
      const holder = own.has(address) ? page : (inChrome.find((part) => part.found.has(address)) ?? page);
      yield { file: holder.file, address, from: page.path };
    }
  }
  for (const file of served) {
    if (!file.endsWith(".css")) continue;
    for (const address of cssAddresses(read(file))) {
      if (address && address !== "#") yield { file, address, from: "/" + file };
    }
  }
}

// Fails once with every offender. `looked` is how many things the check read: a check that found nothing to read has
// proved nothing, so it fails too.
function none(offenders, fix, looked) {
  assert.ok(looked > 0, "This check found nothing to look at, so what it reads has changed. " + fix);
  const all = [...new Set(offenders)];
  if (all.length) assert.fail(`${fix}\n${all.join("\n")}`);
}

const count = (text, part) => text.split(part).length - 1;
const holding = (tags, attribute) => tags.filter((tag) => attribute in tag.attributes);

test("every page has exactly one way home", () => {
  const offenders = [];
  for (const { file, raw } of pages) {
    const chromed = holding(raw.tags, "data-site-chrome");
    const headers = chromed.filter((tag) => tag.name === "header").length;
    const footers = chromed.filter((tag) => tag.name === "footer").length;
    const marks = holding(raw.tags, "data-site-mark").length;
    const own = raw.tags.filter(
      ({ name, attributes }) => name === "a" && attributes.href === "/" && attributes["aria-label"] === "Meraqi home",
    ).length;
    const found = `${headers} header, ${footers} footer, ${marks} mark, ${own} own link`;
    const ways = ["1,1,0,0", "0,0,1,0", "0,0,0,1"];
    if (!ways.includes(String([headers, footers, marks, own])) || chromed.length !== headers + footers) {
      offenders.push(`${file}: ${found}`);
    }
  }
  none(offenders, 'Give each page one header and one footer marker, or one mark, or one link to / named "Meraqi home".', pages.length);
});

test("every header, footer and mark marker is written exactly as join.js has it", () => {
  const offenders = [];
  for (const { file, raw } of pages) {
    const written = count(raw.markup, HEADER_MARKER) + count(raw.markup, FOOTER_MARKER);
    if (holding(raw.tags, "data-site-chrome").length !== written) {
      offenders.push(`${file}: a data-site-chrome element is not ${HEADER_MARKER} or ${FOOTER_MARKER}`);
    }
    if (holding(raw.tags, "data-site-mark").length !== count(raw.markup, MARK_MARKER)) {
      offenders.push(`${file}: a data-site-mark element is not ${MARK_MARKER}`);
    }
  }
  none(offenders, "Write each marker exactly as functions/_chrome/join.js has it.", pages.length);
});

test("no marker is left once a page is joined", () => {
  const offenders = [];
  for (const { file, joined } of pages) {
    for (const attribute of ["data-site-chrome", "data-site-mark"]) {
      if (holding(joined.tags, attribute).length) offenders.push(`${file}: a ${attribute} element is left`);
    }
  }
  none(offenders, "Keep one of each marker on a page, outside comments and scripts.", pages.length);
});

test("the home-only part of the header is on / and on no other path", () => {
  const parts = [...header.matchAll(/<!--home-only-->([\s\S]*?)<!--\/home-only-->/g)].map(([, inner]) => inner);
  const offenders = [];
  for (const { file, path, joined } of pages) {
    for (const part of parts) {
      const there = joined.markup.includes(part);
      if (there !== (path === "/")) offenders.push(`${file}: ${there ? "holds" : "lacks"} ${part.trim()}`);
    }
  }
  none(offenders, "Only the home page shows what header.html holds between the home-only comments.", parts.length);
});

test("every address on the site leads somewhere", () => {
  const offenders = [];
  let looked = 0;
  for (const { file, address, from } of everyAddress()) {
    const url = onSite(address, from);
    if (!url) continue;
    looked += 1;
    const why = url.bad ? "is not an address" : wrong(url.pathname);
    if (why) offenders.push(`${file}: ${address} ${why}`);
  }
  none(offenders, "Correct the address, or add (and git add) what it names.", looked);
});

test("every #part names an id on that page", () => {
  const offenders = [];
  let looked = 0;
  for (const { file, address, from } of everyAddress()) {
    const url = onSite(address, from);
    if (!url || url.bad || url.hash.length < 2) continue;
    const page = lead(url.pathname)?.page;
    if (!page) continue;
    looked += 1;
    const part = unescaped(url.hash.slice(1));
    if (!page.joined.tags.some((tag) => tag.attributes.id === part)) {
      offenders.push(`${file}: ${address} names no id on ${page.file}`);
    }
  }
  none(offenders, "Correct the #part, or give that id to an element of the page.", looked);
});

test("the sitemap names only pages that exist, and no redirect", () => {
  const xml = read("sitemap.xml").replace(/<!--[\s\S]*?-->/g, "");
  const offenders = [];
  const entries = [...xml.matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)];
  for (const [, address] of entries) {
    const url = onSite(address, "/");
    if (!url || url.bad) offenders.push(`sitemap.xml: ${address} is not on the site`);
    else if (rules.some((r) => r.from === url.pathname)) offenders.push(`sitemap.xml: ${address} is a redirect`);
    else if (!byAddress.has(url.pathname)) offenders.push(`sitemap.xml: ${address} is no page's clean address`);
    else if (!tracked.has(byAddress.get(url.pathname).file)) {
      offenders.push(`sitemap.xml: ${address} leads to a page git does not track yet`);
    }
  }
  none(offenders, "Name each page by its clean address, or take the entry out.", entries.length);
});

test("the deletion page and its sitemap entry show the same update date", () => {
  const entry = read("sitemap.xml").split("</url>").find((url) => url.includes(`<loc>${SITE}/data-deletion</loc>`));
  const date = entry?.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/)?.[1];
  assert.ok(date);
  assert.ok(read("data-deletion.html").includes(`<time datetime="${date}">`));
});

test("every _redirects target exists", () => {
  const offenders = [];
  for (const { from, to } of rules) {
    const url = onSite(to, "/");
    if (!url) continue;
    const why = url.bad ? "is not an address" : wrong(url.pathname);
    if (why) offenders.push(`_redirects: ${from} goes to ${to}, which ${why}`);
  }
  none(offenders, "Point each redirect at something the site has.", rules.length);
});

test("every page's structured data parses as JSON", () => {
  const offenders = [];
  let looked = 0;
  for (const { file, raw } of pages) {
    for (const text of raw.data) {
      looked += 1;
      try {
        JSON.parse(text);
      } catch (error) {
        offenders.push(`${file}: application/ld+json does not parse (${error.message})`);
      }
    }
  }
  none(offenders, "Correct the JSON in the script.", looked);
});

test("every preview picture a page names is the same one, and the site has it", () => {
  const named = [];
  const images = (value) => {
    if (Array.isArray(value)) value.forEach(images);
    else if (value && typeof value === "object") {
      for (const [key, one] of Object.entries(value)) {
        if (key === "image") named.push([current, typeof one === "string" ? one : one?.url]);
        else images(one);
      }
    }
  };
  let current = "";
  for (const { file, raw } of pages) {
    current = file;
    for (const { name, attributes } of raw.tags) {
      if (name === "meta" && /^(og|twitter):image$/.test(attributes.property ?? attributes.name)) {
        named.push([file, attributes.content]);
      }
    }
    raw.data.forEach((text) => images(JSON.parse(text)));
  }
  const [, picture] = named[0] ?? [];
  const offenders = named.filter(([, one]) => one !== picture).map(([file, one]) => `${file} names ${one}, not ${picture}`);
  if (!served.has(String(picture).replace(SITE + "/", ""))) offenders.push(`${picture} is not in the site`);
  none(offenders, "Name the newest preview picture on every page.", named.length);
});

// An inline drawing's own <title> is not the page's.
const outsideDrawings = (markup) => markup.replace(/<svg\b[\s\S]*?<\/svg>/gi, "");

test("every page has one title", () => {
  const offenders = [];
  for (const { file, joined } of pages) {
    const titles = [...outsideDrawings(joined.markup).matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)];
    if (titles.length !== 1 || !titles[0][1].trim()) offenders.push(`${file}: ${titles.length} <title>, or an empty one`);
  }
  none(offenders, "Give each page one <title> with words in it.", pages.length);
});

test("every page search engines may list has one description and one h1", () => {
  const blocks = headerBlocks(read("_headers"));
  const matches = (pattern, path) =>
    new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(path);
  const keptOut = (path) =>
    blocks.some(
      (block) =>
        matches(block.path, path) &&
        block.headers.some(([key, value]) => key.toLowerCase() === "x-robots-tag" && /noindex/i.test(value)),
    );
  const offenders = [];
  let looked = 0;
  for (const { file, path, joined } of pages) {
    const metas = joined.tags.filter((tag) => tag.name === "meta").map((tag) => tag.attributes);
    const noindex = metas.some((m) => /^(robots|googlebot)$/i.test(m.name ?? "") && /noindex/i.test(m.content ?? ""));
    if (noindex || keptOut(path)) continue;
    looked += 1;
    const descriptions = metas.filter((m) => m.name?.toLowerCase() === "description");
    if (descriptions.length !== 1 || !descriptions[0].content?.trim()) {
      offenders.push(`${file}: ${descriptions.length} description, or an empty one`);
    }
    const headings = joined.tags.filter((tag) => tag.name === "h1").length;
    if (headings !== 1) offenders.push(`${file}: ${headings} <h1>`);
  }
  none(offenders, "Give each listed page one meta description and one h1, or keep it out with noindex.", looked);
});

// Everything that the rules of a stylesheet, or of a page's styles, with exactly this selector declare.
function declared(file, selector) {
  const text = read(file);
  const css = file.endsWith(".css") ? text : parse(text).styles.join("\n");
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const found = rules.filter((rule) => rule[1].trim() === selector).map((rule) => rule[2]);
  assert.ok(found.length > 0, `${file}: no ${selector}`);
  return found.join(";");
}
const colorsOf = (file, selector) =>
  [...declared(file, selector).matchAll(/(?:^|;)\s*color\s*:\s*([^;]*)/g)].map((m) => m[1].trim());

test("labels are bright, and the footer's titles and the sample cards' labels name their own color", () => {
  assert.deepEqual(colorsOf("assets/tokens.css", ".t-label"), ["var(--type-ink)"]);
  assert.match(read("assets/tokens.css"), /--type-ink: var\(--color-ink, var\(--ink,/);
  assert.deepEqual(colorsOf("assets/site.css", ".mfoot-col h2"), ["var(--muted)"]);
  assert.deepEqual(colorsOf("index.html", ".sc-layers-h"), ["var(--on-accent)"]);
  assert.deepEqual(colorsOf("index.html", ".sc-chip"), ["var(--on-accent)"]);
  assert.deepEqual(colorsOf("index.html", ".sc-shape span"), ["var(--ink)"]);
  assert.deepEqual(colorsOf("index.html", ".sc-time"), ["#ffffff"]);
  assert.deepEqual(colorsOf("faq.html", ".jump a:hover"), ["var(--accent-ink)"]);
});

test("no color the site gave up is typed anywhere but in the one named color", () => {
  const written = files.filter((file) => !/^(tests|pitch-deck)\//.test(file) && !/\.(woff2|png|jpg|webp|ico|mp4)$/.test(file));
  const named = /--showcase-ground:\s*#0a223e;/;
  assert.match(read("assets/tokens.css"), named);
  const offenders = [];
  for (const file of written) {
    const text = file === "assets/tokens.css" ? read(file).replace(named, "") : read(file);
    for (const [found] of text.matchAll(/(?:#|%23)(?:95a9bf|4a5d73|0a223e)\b/gi)) offenders.push(`${file}: ${found}`);
  }
  none(offenders, "Name the color by its token.", written.length);
});

// The header's clock: site.js against a stand-in that has the parts header.html has, at a set time, zone and in English.
function clockAt(zone, instant, run) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    let now = Date.parse(instant);
    let tick;
    const parts = new Map();
    const clock = {
      hidden: true,
      querySelector(selector) {
        if (!new RegExp(`class="(?:[^"]* )?${selector.slice(1)}(?: [^"]*)?"`).test(header)) return null;
        if (!parts.has(selector)) {
          parts.set(selector, { textContent: "", attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });
        }
        return parts.get(selector);
      },
    };
    const context = {
      document: {
        getElementById: (id) => (id === "mnav-clock" ? clock : null),
        querySelectorAll: () => [],
        documentElement: {},
      },
      location: { hostname: "meraqi.ai" },
      Date: class extends Date {
        constructor(...given) {
          super(...(given.length ? given : [now]));
        }
      },
      Intl: {
        DateTimeFormat: function (locale, options) {
          return new Intl.DateTimeFormat(locale ?? "en-US", options);
        },
      },
      setInterval: (again) => {
        tick = again;
      },
    };
    vm.runInNewContext(read("assets/site.js"), context);
    const words = (name) => parts.get(`.mnav-clock-${name}`).textContent.replace(/\s/g, " ");
    const hand = (name) => parts.get(`.mnav-dial-${name}`).attributes.transform;
    run({
      clock,
      lines: () => [`${words("hm")} ${words("zone")}`, words("date")],
      hands: () => [hand("hour"), hand("minute")],
      later: (milliseconds) => {
        now += milliseconds;
        tick();
      },
    });
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

const turned = (hour, minute) => [`rotate(${hour} 20 20)`, `rotate(${minute} 20 20)`];

test("the clock turns its hands and writes its two lines", () => {
  const times = [
    ["America/Los_Angeles", "2026-11-06T06:21:30Z", ["10:21 PM PST", "Thu, Nov 5, 2026"], turned(310.5, 126)],
    ["America/Los_Angeles", "2026-07-04T19:45:00Z", ["12:45 PM PDT", "Sat, Jul 4, 2026"], turned(22.5, 270)],
    ["Asia/Kolkata", "2026-10-09T18:35:00Z", ["12:05 AM GMT+5:30", "Sat, Oct 10, 2026"], turned(2.5, 30)],
  ];
  for (const [zone, instant, lines, hands] of times) {
    clockAt(zone, instant, (shown) => {
      assert.equal(shown.clock.hidden, false, zone);
      assert.deepEqual(shown.lines(), lines, zone);
      assert.deepEqual(shown.hands(), hands, zone);
    });
  }
});

test("a minute later the clock's hands have moved and there is still one dial", () => {
  clockAt("America/Los_Angeles", "2026-11-06T06:21:30Z", (shown) => {
    shown.later(60000);
    assert.deepEqual(shown.hands(), turned(311, 132));
    assert.equal(shown.lines()[0], "10:22 PM PST");
  });
  assert.equal(count(header, 'class="mnav-dial"'), 1);
});

test("the dial is kept from a screen reader, the words are not, and no clock shows without a script", () => {
  const tags = parse(header).tags;
  const classed = (name) => tags.filter((tag) => (tag.attributes.class ?? "").split(/\s+/).includes(name));
  assert.equal(classed("mnav-dial")[0].attributes["aria-hidden"], "true");
  for (const name of ["mnav-clock", "mnav-clock-time", "mnav-clock-hm", "mnav-clock-zone", "mnav-clock-date"]) {
    assert.equal(classed(name).length, 1, name);
    assert.ok(!("aria-hidden" in classed(name)[0].attributes), name);
  }
  assert.ok("hidden" in classed("mnav-clock")[0].attributes);
  assert.match(declared("assets/site.css", ".mnav-clock[hidden]"), /display:none/);
});

test("a page's own title, and nothing else, wears the title face", () => {
  const offenders = [];
  let looked = 0;
  for (const { file, raw } of pages.filter((page) => !page.file.startsWith("pitch-deck/"))) {
    for (const { name, attributes } of raw.tags) {
      const roles = (attributes.class ?? "").split(/\s+/);
      const wears = roles.includes("t-hero") || roles.includes("t-h1");
      if (name === "h1") {
        looked += 1;
        if (!wears && !roles.includes("t-h2")) offenders.push(`${file}: its h1 has no title role`);
      } else if (wears) offenders.push(`${file}: a ${name} wears a page title's role`);
    }
  }
  none(offenders, "Give the h1 t-hero, t-h1 or t-h2, and every other title t-h2 or lower.", looked);
  for (const role of [".t-hero", ".t-h1,h1.t-h2"]) {
    assert.match(declared("assets/tokens.css", role), /font-family:var\(--type-title-font\)/);
  }
});

test("every page but the decks links one new copy of each shared file and one new preview picture", () => {
  const own = pages.filter((page) => !page.file.startsWith("pitch-deck/"));
  const dates = new Set();
  const pictures = new Set();
  const offenders = [];
  let looked = 0;
  for (const { file, raw } of own) {
    for (const [picture] of read(file).matchAll(/og-\d{4}-\d{2}-\d{2}[\w-]*\.png/g)) pictures.add(picture);
    for (const { name, attributes } of raw.tags) {
      const link = (attributes.href ?? attributes.src ?? "").match(/(?:tokens\.css|site\.css|site\.js|home\.js)(\?v=(.*))?$/);
      if (link) {
        looked += 1;
        if (link[2]) dates.add(link[2]);
        else offenders.push(`${file}: ${link[0]} has no date`);
      }
      if (name === "meta" && /^(og|twitter):image$/.test(attributes.property ?? attributes.name)) {
        const day = attributes.content.match(/og-(\d{4}-\d{2}-\d{2})\.png$/)?.[1];
        if (!(day >= "2026-12-30")) offenders.push(`${file}: the old picture ${attributes.content}`);
      }
    }
  }
  if (pictures.size !== 1) offenders.push(`preview pictures: ${[...pictures].join(", ")}`);
  if (dates.size !== 1 || !([...dates][0] >= "2026-12-30")) {
    offenders.push(`dates on the links: ${[...dates].join(", ")}`);
  }
  none(offenders, "Give every page the same new date on each shared file, and the new picture.", looked);
});
