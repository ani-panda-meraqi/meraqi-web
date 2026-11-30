// join.js - how the site's header and footer are put into a page. Plain string functions with no imports, so the
// Pages middleware (functions/_middleware.js) and the tests that check it run the same code.
//
// Every page holds two empty marker elements where its header and footer go, exactly as written below. The header and
// the footer each live in one file beside this one (header.html, footer.html). A part of the header that only the home
// page shows is written between <!--home-only--> and <!--/home-only-->; on any other path it is left out.
// The pitch-deck pages carry no header or footer; each holds one marker for the small Meraqi mark (mark.html) that links
// home, placed where it covers nothing.

export const HEADER_MARKER = "<header data-site-chrome></header>";
export const FOOTER_MARKER = "<footer data-site-chrome></footer>";
export const MARK_MARKER = "<span data-site-mark></span>";

// Raise this whenever the joining rules in this file change: it goes into the pages' ETag, so pages already cached
// are fetched again.
export const JOIN_VERSION = "1";

const HOME_ONLY = /<!--home-only-->([\s\S]*?)<!--\/home-only-->/g;

// The header for a request path: the home-only parts kept on "/" and left out everywhere else.
export function headerFor(header, pathname) {
  return header.replace(HOME_ONLY, (_all, inner) => (pathname === "/" ? inner : "")).trimEnd();
}

export function footerFor(footer) {
  return footer.trimEnd();
}

export function markFor(mark) {
  return mark.trimEnd();
}

// A page's HTML with its markers replaced by the header, the footer and the mark.
export function joinPage(html, header, footer, pathname, mark = "") {
  return html
    .replace(HEADER_MARKER, () => headerFor(header, pathname))
    .replace(FOOTER_MARKER, () => footerFor(footer))
    .replace(MARK_MARKER, () => markFor(mark));
}

// A short fingerprint of the header, the footer, the mark and the joining rules, for a page's ETag: it changes when any
// does.
export function chromeHash(header, footer, mark = "") {
  let h = 0x811c9dc5;
  const text = JOIN_VERSION + "\u0000" + header + "\u0000" + footer + "\u0000" + mark;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function isApiPath(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/");
}

// True for a request path that can be an HTML page: not an API route and not a file with an extension other than .html.
export function isPagePath(pathname) {
  if (isApiPath(pathname)) return false;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !last.includes(".") || /\.html$/i.test(last);
}
