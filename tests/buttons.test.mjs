// The site's main button: the one rule that draws it, and the two forms whose button waits for an answer. The forms'
// own scripts run against a small stand-in for the page, and fetch is a stub, so nothing is sent.
// Not checked: how a button looks (the blend, the spinner, the focus ring).
// Run: node --test tests/*.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const pages = execFileSync("git", ["ls-files", "-z", "*.html", "functions/_chrome/*.html"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((file) => file && !file.startsWith("_later/") && !file.startsWith("pitch-deck/") && !file.startsWith("tools/"));

class Thing {
  constructor(more = {}) {
    this.attributes = new Map();
    this.listeners = {};
    this.classes = new Set();
    this.textContent = "";
    this.value = "";
    this.focused = 0;
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
    Object.assign(this, more);
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  append(...parts) { this.textContent += parts.map((part) => (typeof part === "string" ? part : part.textContent)).join(""); }
  focus() { this.focused += 1; }
  submit() { return this.listeners.submit({ preventDefault() {} }); }
}

// An answer the test gives when it chooses, so the button can be read while the form waits.
function held() {
  const calls = [];
  const fetch = (url) => new Promise((resolve, reject) => calls.push({ url, resolve, reject }));
  return { calls, fetch };
}
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const isBusy = (button) =>
  button.getAttribute("aria-busy") === "true" && button.getAttribute("aria-disabled") === "true" && button.disabled !== true;
const isReady = (button) => button.getAttribute("aria-busy") === null && button.getAttribute("aria-disabled") === null;

function contactForm() {
  const button = new Thing({ textContent: "Send message" });
  const message = new Thing();
  const fields = {
    "f-name": new Thing({ value: "A visitor" }),
    "f-email": new Thing({ value: "visitor@example.com" }),
    "f-topic": new Thing({ value: "general" }),
    "f-message": new Thing({ value: "Hello." }),
    "f-hp": new Thing(),
  };
  const form = new Thing({ querySelector: (what) => (what === ".form-msg" ? message : button) });
  const document = { getElementById: (id) => (id === "contact-form" ? form : fields[id]) };
  const { calls, fetch } = held();
  const script = [...read("contact.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("contact-form"));
  vm.runInNewContext(script, { document, fetch });
  return { button, message, form, fields, calls };
}

function betaForm({ withStatus = true } = {}) {
  const button = new Thing({ textContent: "Join the beta" });
  const input = new Thing({ value: "visitor@example.com" });
  const status = new Thing();
  status.classes.add("capture-status");
  const form = new Thing({
    querySelector: (what) => (what === "button" ? button : input),
    nextElementSibling: withStatus ? status : null,
    hp: { value: "" },
  });
  const document = {
    querySelectorAll: () => [form],
    createElement: (tag) => new Thing(tag === "template" ? { content: { firstChild: new Thing() } } : {}),
  };
  const { calls, fetch } = held();
  vm.runInNewContext(read("assets/beta-form.js"), { document, fetch });
  return { button, input, status, form, calls };
}

test("Send message is busy until the answer, and a second press sends nothing", async () => {
  const { button, form, calls } = contactForm();
  form.submit();
  assert.ok(isBusy(button));
  form.submit();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/contact");
  calls[0].resolve(answer(200, { saved: true }));
  await settled();
  assert.match(form.innerHTML, /Thank you/);
});

test("Send message can be pressed again after a refusal and after a lost connection", async () => {
  for (const end of [(call) => call.resolve(answer(500, { error: "Not now." })), (call) => call.reject(new Error("offline"))]) {
    const { button, message, form, calls } = contactForm();
    form.submit();
    assert.ok(isBusy(button));
    end(calls[0]);
    await settled();
    assert.ok(isReady(button));
    assert.ok(message.classes.has("err"));
    form.submit();
    assert.equal(calls.length, 2);
  }
});

test("Send message stays ready when the message is empty", () => {
  const { button, message, form, fields, calls } = contactForm();
  fields["f-message"].value = "";
  form.submit();
  assert.ok(isReady(button));
  assert.ok(message.classes.has("err"));
  assert.equal(calls.length, 0);
});

test("Join the beta on the band is busy until the answer, and a second press sends nothing", async () => {
  const { button, input, status, form, calls } = betaForm();
  const sent = form.submit();
  assert.ok(isBusy(button));
  assert.equal(button.textContent, "Adding you...");
  assert.equal(input.readOnly, true);
  form.submit();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/waitlist");
  calls[0].resolve(answer(200, { saved: true }));
  await sent;
  assert.equal(button.getAttribute("aria-busy"), null);
  assert.equal(form.hidden, true);
  assert.equal(status.focused, 1);
});

test("Join the beta on the band can be pressed again after a refusal and after a lost connection", async () => {
  for (const end of [(call) => call.resolve(answer(500, { error: "Not now." })), (call) => call.reject(new Error("offline"))]) {
    const { button, input, status, form, calls } = betaForm();
    const sent = form.submit();
    assert.ok(isBusy(button));
    end(calls[0]);
    await sent;
    assert.ok(isReady(button));
    assert.equal(button.textContent, "Join the beta");
    assert.equal(input.readOnly, false);
    assert.equal(input.focused, 1);
    assert.ok(status.classes.has("err"));
    form.submit();
    assert.equal(calls.length, 2);
  }
});

test("a sign-up form with no status line stops spinning when it is done, and stays done", async () => {
  const { button, form, calls } = betaForm({ withStatus: false });
  const sent = form.submit();
  calls[0].resolve(answer(200, { saved: true }));
  await sent;
  assert.equal(button.getAttribute("aria-busy"), null);
  assert.match(button.textContent, /on the list/);
  form.submit();
  assert.equal(calls.length, 1);
});

test("every main button takes its look from the one rule", () => {
  const sheet = read("assets/site.css");
  assert.equal([...sheet.matchAll(/^\.btn-main\{/gm)].length, 1);
  const wearing = pages.filter((page) => /class="[^"]*\bbtn-main\b[^"]*"/.test(read(page)));
  assert.deepEqual(wearing.sort(), ["404.html", "contact.html", "faq.html", "functions/_chrome/header.html", "index.html"]);
  for (const page of pages) {
    const markup = read(page);
    for (const [tag] of markup.matchAll(/<(?:a|button)\b[^>]*\bbtn-(?:main|band)\b[^>]*>/g)) assert.doesNotMatch(tag, /\sstyle=/, page);
    const styles = [...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
    assert.doesNotMatch(styles, /\.btn-(?:main|band)\b/, page);
    // A button's other classes give it a size and a place. A fill on one of them would cover the blend.
    const others = new Set();
    for (const [, names] of markup.matchAll(/class="([^"]*\bbtn-(?:main|band)\b[^"]*)"/g))
      for (const name of names.split(/\s+/)) if (!/^btn-(?:main|band)$/.test(name)) others.add(name);
    const rules = [...`${styles}\n${sheet}`.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    for (const [, selector, body] of rules)
      for (const part of selector.split(",")) {
        const last = part.trim().split(/[\s>+~]+/).pop().replace(/:not\([^)]*\)/g, "");
        if ([...last.matchAll(/\.([\w-]+)/g)].some(([, name]) => others.has(name))) assert.doesNotMatch(body, /(?:^|;)\s*background(?:-color|-image)?\s*:/, `${page}: ${part.trim()}`);
      }
  }
});

test("every page that loads the button's files names one version of each", () => {
  for (const file of ["assets/tokens.css", "assets/site.css", "assets/beta-form.js"]) {
    const versions = new Set();
    for (const page of pages) for (const m of read(page).matchAll(new RegExp(`${file.replace(".", "\\.")}\\?v=([^"]+)"`, "g"))) versions.add(m[1]);
    assert.equal(versions.size, 1, file);
  }
});

// Every button with words, and the email field that shares a frame with one.
const ONE_HEIGHT = [".btn-main", ".btn-band", ".mnav-cta", ".mnav-login", ".sc-try", ".sc-hear", ".pause", ".jump-link", "#beta-email"];

test("one rule and its touch rule give every button with words its height, and no page gives one its own", () => {
  const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const sheet = bare(read("assets/site.css"));
  const mouse = [...sheet.matchAll(/^([^@{}\n][^{}\n]*)\{[^{}\n]*\bmin-height:40px[^{}\n]*\}/gm)];
  const touch = [...sheet.matchAll(/^@media\(pointer:coarse\)\{([^{}\n]+)\{min-height:44px\}\}/gm)];
  assert.equal(mouse.length, 1);
  assert.equal(touch.length, 1);
  for (const [, list] of [mouse[0], touch[0]]) assert.deepEqual(list.split(",").sort(), [...ONE_HEIGHT].sort());
  assert.match(mouse[0][0], /display:inline-flex;align-items:center;justify-content:center/);

  // A height of its own: any height, or room above or below the words.
  const ownHeight = (declarations) =>
    declarations.split(";").some((declaration) => {
      const [property, value = ""] = declaration.split(":").map((part) => part.trim());
      if (/^(?:(?:min|max)-)?(?:height|block-size)$|^padding-(?:top|bottom|block)/.test(property)) return true;
      if (property !== "padding") return false;
      const [top, , bottom = top] = value.replace(/\s*!important$/, "").split(/\s+/);
      return top !== "0" || bottom !== "0";
    });
  // Each name one of these buttons carries, page by page, so a rule on any of them is read: its classes and its id.
  const namesOn = new Map();
  for (const page of pages) {
    const names = new Set();
    for (const [tag] of read(page).matchAll(/<(?:a|button|input)\b[^>]*>/g)) {
      const own = (tag.match(/\sclass="([^"]*)"/)?.[1] ?? "").split(/\s+/).filter(Boolean).map((name) => `.${name}`);
      const id = tag.match(/\sid="([^"]*)"/)?.[1];
      if (id) own.push(`#${id}`);
      if (!own.some((name) => ONE_HEIGHT.includes(name))) continue;
      own.forEach((name) => names.add(name));
      assert.ok(!ownHeight(tag.match(/\sstyle="([^"]*)"/)?.[1] ?? ""), `${page}: ${tag}`);
    }
    namesOn.set(page, names);
  }
  // The header is on every page, and the shared stylesheets reach every page's buttons.
  const header = namesOn.get("functions/_chrome/header.html");
  const all = new Set([...ONE_HEIGHT, ...[...namesOn.values()].flatMap((names) => [...names])]);
  assert.ok(header.size > 0);
  for (const file of ["assets/site.css", "assets/tokens.css", "assets/beta-form.css", ...pages]) {
    const text = read(file);
    const sheet = file.endsWith(".css");
    const css = sheet ? text : [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
    // The sample card's sound button is written by the home page's script, so its own class is always read.
    const names = sheet ? all : new Set([...ONE_HEIGHT, ...header, ...namesOn.get(file)]);
    for (const [, selector, body] of bare(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const parts = selector.trim().split(",");
      if (parts.length === ONE_HEIGHT.length && /\bmin-height:4[04]px/.test(body)) continue;
      for (const part of parts) {
        const last = part.trim().split(/[\s>+~]+/).pop().replace(/:not\([^)]*\)/g, "");
        if (last.includes("::")) continue;
        if ((last.match(/[.#][\w-]+/g) ?? []).some((name) => names.has(name))) assert.ok(!ownHeight(body), `${file}: ${part.trim()}`);
      }
    }
  }
});
