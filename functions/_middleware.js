// _middleware.js - puts the site's header and footer into every HTML page as it is served.
//
// The header and footer live in functions/_chrome/header.html and footer.html, imported here as text. Each page holds an
// empty <header data-site-chrome> and <footer data-site-chrome> where they go; HTMLRewriter replaces those two elements
// with the source (join.js does the same on strings). The pitch-deck pages hold one <span data-site-mark> instead, for
// the small Meraqi mark in mark.html. Search engines and visitors get the complete page and no page script builds it.
//   - Only GET and HEAD answers that are text/html are rewritten: a page's 200 or 404, and the 404 page at any other
//     non-API path (a broken link to /old.pdf gets it too). Everything else (redirects, /api/* answers, files) is
//     returned as the next handler gave it. _routes.json keeps assets and the redirect sources off this function.
//   - A page is fetched whole and unconditionally (conditional and range headers removed). Its ETag becomes
//     W/"<its etag>-<fingerprint of the header, the footer, the mark and the joining rules>", so a change to any reaches
//     visitors who already hold the page, and a match on the new ETag is answered 304 here. A 404 carries no ETag.
//   - A failure before the page streams returns the page untouched. The three handlers each replace their marker with a
//     string built beforehand, so nothing can fail once streaming has started.

import header from "./_chrome/header.html";
import footer from "./_chrome/footer.html";
import mark from "./_chrome/mark.html";
import { chromeHash, footerFor, headerFor, isApiPath, isPagePath, markFor } from "./_chrome/join.js";

const FINGERPRINT = chromeHash(header, footer, mark);
const NOT_FOR_A_PAGE = ["if-none-match", "if-modified-since", "range", "if-range"];

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  if ((request.method !== "GET" && request.method !== "HEAD") || isApiPath(url.pathname)) return context.next();

  context.passThroughOnException();
  try {
    const page = isPagePath(url.pathname);
    let res;
    if (page) {
      const plain = new Headers(request.headers);
      for (const name of NOT_FOR_A_PAGE) plain.delete(name);
      res = await context.next(new Request(request, { headers: plain }));
    } else {
      res = await context.next();
    }

    const type = res.headers.get("content-type") || "";
    const joinable = type.startsWith("text/html") && (res.status === 404 || (page && res.status === 200));
    if (!joinable) return res;

    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.delete("last-modified");
    if (res.status === 404) {
      headers.delete("etag");
    } else {
      const etag = res.headers.get("etag");
      if (etag) {
        const own = `W/"${etag.replace(/^W\//, "").replace(/"/g, "")}-${FINGERPRINT}"`;
        headers.set("etag", own);
        const wanted = (request.headers.get("if-none-match") || "").split(",").map((v) => v.trim());
        if (wanted.includes(own)) return new Response(null, { status: 304, headers });
      }
    }

    if (request.method === "HEAD" || !res.body) {
      return new Response(null, { status: res.status, statusText: res.statusText, headers });
    }
    const head = headerFor(header, url.pathname);
    const foot = footerFor(footer);
    const small = markFor(mark);
    const body = new HTMLRewriter()
      .on("header[data-site-chrome]", { element(el) { el.replace(head, { html: true }); } })
      .on("footer[data-site-chrome]", { element(el) { el.replace(foot, { html: true }); } })
      .on("span[data-site-mark]", { element(el) { el.replace(small, { html: true }); } })
      .transform(new Response(res.body, { status: res.status, headers: res.headers })).body;
    return new Response(body, { status: res.status, statusText: res.statusText, headers });
  } catch {
    return context.next();
  }
}
