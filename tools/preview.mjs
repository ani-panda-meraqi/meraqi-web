// A look at your working copy before you push it.
//
//   node tools/preview.mjs [port]          then open http://127.0.0.1:8791
//
// Preview of your working copy, not meraqi.ai. Sample lists come from the live site, so changes under
// functions/api/media do not show. The middleware does not run. Sign-up is off: nothing is sent or saved.
// Only the /* block of _headers is applied.
//
// It serves this folder the way Cloudflare Pages serves it: clean addresses, _redirects, the 404 page, and each page
// joined with the header, the footer and the mark by the site's own joinPage. It listens on this machine only, needs no
// key and installs nothing. _redirects sources are matched as written, with no splats or placeholders.
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isApiPath, joinPage } from "../functions/_chrome/join.js";

const LIVE = "https://meraqi.ai";
const NOT_SENT = "This is a local preview. Nothing was sent or saved.";
const WAIT = 5000;
const NOT_SERVED = new Set(["_headers", "_redirects", "_routes.json", "wrangler.toml"]);
const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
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

// The address a page file is served at: x.html at /x, and a folder's index.html at the folder's own address.
export function cleanPath(file) {
  return "/" + file.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "");
}

// Whether a file of the repo, named from its root, is served to a visitor.
export function isServed(file) {
  const parts = file.split("/");
  if (parts[0] === "functions" || NOT_SERVED.has(file)) return false;
  return parts.every((part, at) => !part.startsWith(".") || (at === 0 && part === ".well-known"));
}

export function redirectRules(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split(/\s+/))
    .map(([from, to, status]) => ({ from, to, status: Number(status || 302) }));
}

export function headerBlocks(text) {
  const blocks = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\S/.test(line)) {
      blocks.push({ path: line.trim(), headers: [] });
      continue;
    }
    const colon = line.indexOf(":");
    if (colon > 0) blocks.at(-1)?.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return blocks;
}

// The answer to one request. "url" is the address as the request line has it: it is read as text, since new URL() would
// resolve "/../" before it could be seen.
export async function respond({ method, url }, { root, liveFetch = fetch }) {
  const cut = url.indexOf("?");
  const path = cut < 0 ? url : url.slice(0, cut);
  const query = cut < 0 ? "" : url.slice(cut);
  const name = decoded(path);
  if (name === null) return said(400, "This preview does not serve that address.");

  if (isApiPath(name)) {
    if (method === "GET" && /^\/api\/media\/[^/]+$/.test(path)) return fromLive(path, liveFetch);
    return said(501, NOT_SENT);
  }
  if (method !== "GET" && method !== "HEAD") return said(501, NOT_SENT);

  const answer = await fromFolder(root, path, name, query);
  const blocks = headerBlocks(await readFile(join(root, "_headers"), "utf8"));
  for (const block of blocks.filter((b) => b.path === "/*")) {
    for (const [key, value] of block.headers) answer.headers.set(key, value);
  }
  return answer;
}

// The path with its percent codes read, or null for one that is malformed or could leave the folder.
function decoded(path) {
  let name;
  try {
    name = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!name.startsWith("/") || name.includes("//") || name.includes("\\") || name.includes("\0")) return null;
  return name.split("/").some((part) => part === "." || part === "..") ? null : name;
}

async function fromFolder(root, path, name, query) {
  const rules = redirectRules(await readFile(join(root, "_redirects"), "utf8"));
  const rule = rules.find((r) => r.from === path);
  if (rule) return redirect(rule.status, rule.to);

  const file = name.slice(1);
  const isFile = async (f) => {
    try {
      return (await stat(join(root, f))).isFile();
    } catch {
      return false;
    }
  };
  const moved = (to) => redirect(308, encodeURI(to) + query);
  const notFound = () => serve(root, "404.html", name, 404);

  if (!isServed(file)) return notFound();
  if (name.endsWith(".html")) return (await isFile(file)) ? moved(cleanPath(file)) : notFound();
  if (name.endsWith("/")) {
    if (await isFile(file + "index.html")) return serve(root, file + "index.html", name, 200);
    const bare = file.slice(0, -1);
    return bare && (await isFile(bare + ".html")) ? moved("/" + bare) : notFound();
  }
  if (/(^|\/)index$/.test(file) && (await isFile(file + ".html"))) return moved(cleanPath(file + ".html"));
  if (await isFile(file)) return serve(root, file, name, 200);
  if (await isFile(file + ".html")) return serve(root, file + ".html", name, 200);
  if (await isFile(file + "/index.html")) return moved(name + "/");
  return notFound();
}

async function serve(root, file, name, status) {
  const type = TYPES[extname(file).toLowerCase()] || "application/octet-stream";
  let body = await readFile(join(root, file));
  // Cloudflare keeps everything under /assets/ off the middleware, so nothing there is joined.
  if (type.startsWith("text/html") && !name.startsWith("/assets/")) {
    const chrome = (part) => readFile(join(root, "functions/_chrome", part), "utf8");
    const [header, footer, mark] = await Promise.all(["header.html", "footer.html", "mark.html"].map(chrome));
    body = joinPage(body.toString("utf8"), header, footer, name, mark);
  }
  return new Response(body, { status, headers: { "content-type": type, "cache-control": "no-store" } });
}

function redirect(status, to) {
  return new Response(null, { status, headers: { location: to } });
}

// An answer of the preview's own. The sign-up form shows the "error" it is given.
function said(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function fromLive(path, liveFetch) {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), WAIT);
  try {
    const answer = await liveFetch(LIVE + path, { signal: giveUp.signal });
    const type = answer.headers.get("content-type") || "application/octet-stream";
    return new Response(await answer.arrayBuffer(), {
      status: answer.status,
      headers: { "content-type": type, "cache-control": "no-store" },
    });
  } catch {
    return said(502, "The live site did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

function listen(root, port) {
  const server = createServer(async (request, response) => {
    request.resume();
    try {
      const answer = await respond({ method: request.method, url: request.url }, { root });
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) {
      console.error(error);
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("The preview could not answer.");
    }
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(
      "Preview of your working copy, not meraqi.ai. Sample lists come from the live site, so changes under " +
        "functions/api/media do not show. The middleware does not run. Sign-up is off: nothing is sent or saved.",
    );
    console.log(`http://127.0.0.1:${server.address().port}`);
  });
}

// Only the file run by itself opens a socket; a test imports it and calls respond.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  listen(fileURLToPath(new URL("..", import.meta.url)), Number(process.argv[2] || 8791));
}
