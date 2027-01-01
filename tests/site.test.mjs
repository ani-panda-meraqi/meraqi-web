// The site's pages: the way home on each, the header and footer markers, every address and #part, the sitemap, the
// redirects, the structured data, and each page's title, description and heading. It reads the repo's files as git
// lists them, so a new page is checked before it is committed. No network.
// Not checked: addresses a script builds, functions/_middleware.js, and how a page looks.
// Run: node --test tests/*.test.mjs   (Node 22.12 or later; nothing to install)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

test("the deletion page explains what Disconnect clears for each channel", () => {
  const { markup } = parse(read("data-deletion.html"));
  const stop = markup.split('id="stop">')[1].split("<h2")[0].replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.match(stop, /Disconnect.*stops posting.*at once/);
  assert.match(stop, /Instagram and LinkedIn[^.]*erase[^.]*active publishing records within 7 days/);
  assert.match(stop, /name, ID and access keys[^.]*links and IDs for posts/);
  assert.match(stop, /keep your captions and settings/);
  assert.match(stop, /Facebook and Threads, disconnecting does not delete data/);
  assert.doesNotMatch(stop, /This does not delete data/i);
  assert.match(markup, /For Facebook and Threads, closed records/);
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
