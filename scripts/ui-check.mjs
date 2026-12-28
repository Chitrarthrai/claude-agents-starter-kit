// Opens pages at 4 widths in light and dark, and prints only the problems. Uses no Claude tokens itself.
// node scripts/ui-check.mjs <url> [more urls] [options]
//   --login <url>          open this sign-in or demo link first, and stay signed in (opened for real)
//   --state <file>         or use a saved Playwright sign-in
//   --dark <key=value>     localStorage setting that turns on the app's own dark theme
//   --reads-only <text>    with live data: let through requests whose address contains this text, because they only read.
//                          Leave out a first "/": write rpc/read, because Git Bash on Windows changes /rpc/read
//   --allow-host <name>    a test site you own that is not on this computer
//   --from <folder>        where Playwright is installed
// Exit: 0 no problems, 1 problems found, 2 wrong options, 3 not tested.
// Unless CLAUDE.md says "Local site uses: test data", every request that could save is faked, not sent.
// Plain page addresses (GET) are opened for real, so do not check a link that changes something just by being opened.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const WIDTHS = [390, 768, 1024, 1280];

async function loadPlaywright(from) {
  const places = [from, process.cwd()].filter(Boolean).map((p) => path.resolve(p));
  for (const e of fs.readdirSync(process.cwd(), { withFileTypes: true })) {
    if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") places.push(path.resolve(e.name));
  }
  try { places.push(path.dirname(execSync("npm root -g", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim())); } catch { /* no npm */ }
  for (const place of places) {
    for (const base of [path.join(place, "x.js"), path.join(place, "node_modules", "x.js")]) {
      for (const name of ["playwright", "@playwright/test", "playwright-core"]) {
        try {
          const mod = await import(pathToFileURL(createRequire(base).resolve(name)).href);
          const chromium = mod.chromium || mod.default?.chromium;
          if (chromium) return chromium;
        } catch { /* try the next place */ }
      }
    }
  }
  throw new Error("Playwright was not found. In your web folder run: npm install -D playwright, then: npx playwright install chromium");
}

// Same rule as state.sh: only a clear "test data" counts, anything else is LIVE.
export function usesTestData() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const answers = ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"].flatMap((f) => {
    let text = ""; try { text = fs.readFileSync(path.join(root, f), "utf8"); } catch { /* not there */ }
    return text.replace(/<!--.*?-->/g, "").replace(/[*`\r]/g, "").split("\n").map((l) => l.match(/^[\s-]*local site uses:(.*)$/i)?.[1]).filter((x) => x !== undefined);
  });
  return answers.length > 0 && answers.every((a) => /test data/i.test(a) && !/live|prod|not /i.test(a));
}

// Answers every request that could write, without sending it. Reads go through as normal.
async function fakeSaves(context, readsOnly, faked) {
  const known = (url) => readsOnly.some((t) => url.includes(t));
  const note = (method, url) => { const k = `${method} ${url.split("?")[0].slice(0, 100)}`; faked.set(k, (faked.get(k) || 0) + 1); };
  await context.route("**/*", async (route) => {
    const req = route.request(), method = req.method(), url = req.url();
    if (["GET", "HEAD", "OPTIONS"].includes(method) || known(url)) return route.fallback();
    let body = null; try { body = req.postDataJSON(); } catch { /* not JSON */ }
    // GraphQL sends reads as POST too: let it through only if every operation is clearly a query.
    const ops = Array.isArray(body) ? body : [body];
    if (method === "POST" && ops.length && ops.every((o) => typeof o?.query === "string" && /^\s*(#.*\n\s*)*(query\b|\{|fragment\b)/.test(o.query) && !/\b(mutation|subscription)\b/.test(o.query))) return route.fallback();
    note(method, url);
    const origin = (await req.allHeaders()).origin;
    return route.fulfill({
      status: 200, contentType: "application/json", body: JSON.stringify(body && typeof body === "object" ? body : {}),
      headers: origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {},
    });
  });
  // Live connections can write as well, so they open but reach nothing.
  if (!context.routeWebSocket) throw new Error("Faking saves needs Playwright 1.48 or newer. Update it, or use test data.");
  await context.routeWebSocket(/.*/, (ws) => { if (known(ws.url())) ws.connectToServer(); else note("SOCKET", ws.url()); });
}

// For throwaway test scripts: const browser = await openBrowser(); const page = await browser.newPage();
// With live data, saves are faked in every page it opens. browser.faked lists them.
export async function openBrowser({ from, readsOnly = [], ...options } = {}) {
  const chromium = await loadPlaywright(from);
  let first, browser;
  for (const extra of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try { browser = await chromium.launch({ ...options, ...extra }); break; } catch (e) { first ??= e; }
  }
  if (browser) {
    browser.faked = new Map();
    if (usesTestData()) return browser;
    const open = browser.newContext.bind(browser);
    browser.openForReal = open; // only for the sign-in link the person gave
    browser.newContext = async (o = {}) => {
      const context = await open({ ...o, serviceWorkers: "block" }); // a service worker could save behind our back
      await fakeSaves(context, readsOnly, browser.faked);
      return context;
    };
    browser.newPage = async (o) => { const c = await browser.newContext(o); const page = await c.newPage(); page.once("close", () => c.close().catch(() => {})); return page; };
    return browser;
  }
  throw new Error("No browser could be started. Run: npx playwright install chromium\n" + String(first.message).split("\n")[0]);
}

// Runs inside the page.
function inspect() {
  const out = { overflow: null, unnamed: [], small: [], contrast: [], images: [] };
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.opacity !== "0"; };
  const label = (el) => { const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 30); return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (t ? ` "${t}"` : ""); };
  const w = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > w + 1) {
    let worst = null, right = w + 1;
    for (const el of document.querySelectorAll("body *")) { const r = el.getBoundingClientRect(); if (visible(el) && r.right > right) { right = r.right; worst = el; } }
    out.overflow = `${document.documentElement.scrollWidth - w}px too wide${worst ? ", caused by " + label(worst) : ""}`;
  }
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=button]")) {
    if (!visible(el)) continue;
    const name = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || (el.labels && el.labels.length) || (el.innerText || "").trim() || el.querySelector("img[alt]:not([alt='']), svg title")
      || (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type) && (el.value || el.type !== "button"));
    if (!name) out.unnamed.push(label(el));
    const r = el.getBoundingClientRect();
    // 1px wide or high means hidden on purpose, like a "Skip to content" link that appears when focused.
    const inText = el.tagName === "A" && getComputedStyle(el).display === "inline";
    if (!inText && !["checkbox", "radio"].includes(el.type) && r.width > 1 && r.height > 1 && (r.width < 24 || r.height < 24)) out.small.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (const img of document.images) if (img.complete && !img.naturalWidth && visible(img)) out.images.push(img.getAttribute("src")?.slice(0, 80));
  const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const canvas = rgba("Canvas");
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode() && seen.size < 500) {
    const el = walker.currentNode.parentElement;
    if (!walker.currentNode.data.trim() || !el || seen.has(el) || !visible(el) || el.closest("[disabled], [aria-hidden=true], script, style, noscript")) continue;
    seen.add(el);
    let bg = null, unknown = false;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage !== "none") { unknown = true; break; }
      const c = rgba(s.backgroundColor);
      if (c[3] === 255) { bg = c; break; }
      if (c[3] > 0) { unknown = true; break; }
    }
    if (unknown) continue; // pictures, gradients and see-through colors need a human look
    bg ??= canvas;
    const s = getComputedStyle(el), fg = rgba(s.color);
    if (fg[3] < 255) continue;
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05), size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) out.contrast.push(`${label(el)} ${ratio.toFixed(1)}:1`);
  }
  return out;
}

// Some controls take several Tab presses by design: a date has day, month, year and picker.
const DATE_PRESSES = 8, EMBED_PRESSES = 30, MAX_CONTROLS = 250;

async function keyboard(page) {
  const noFocusRing = [], visited = new Set();
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" }).catch(() => {});
  const total = await page.evaluate(() => {
    const groups = new Set();
    return [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, iframe, audio[controls], video[controls], [tabindex]")].filter((e) => {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.disabled || e.tabIndex < 0 || getComputedStyle(e).visibility === "hidden") return false;
      if (e.type !== "radio" || !e.name) return true;
      const first = !groups.has(e.name); groups.add(e.name); return first; // Tab visits a radio group once
    }).length;
  });
  await page.evaluate(() => { window.__n = 0; document.activeElement?.blur?.(); });
  let stuck = "", last = -1, presses = 0, cut = false;
  for (;;) {
    if (visited.size >= MAX_CONTROLS) { cut = true; break; }
    await page.keyboard.press("Tab");
    const s = await page.evaluate(async ({ last, DATE_PRESSES, EMBED_PRESSES }) => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      const id = (el.__tab ??= ++window.__n);
      const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 30);
      const name = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (t ? ` "${t}"` : "");
      const embed = ["IFRAME", "AUDIO", "VIDEO"].includes(el.tagName) || !!el.shadowRoot || el.tagName.includes("-");
      const date = el.tagName === "INPUT" && ["date", "time", "datetime-local", "month", "week"].includes(el.type);
      const allowed = embed ? EMBED_PRESSES : date ? DATE_PRESSES : 1;
      // Still on the same control: do not touch its focus, or a date would jump back to its first part.
      if (id === last || embed) return { id, name, allowed, same: false };
      const wait = () => new Promise((r) => setTimeout(r, 40));
      const look = () => { const out = []; for (const e of [el, el.parentElement, ...el.children].filter(Boolean)) { const c = getComputedStyle(e); out.push(c.outlineStyle === "none" ? "" : c.outlineStyle + c.outlineWidth + c.outlineColor, c.boxShadow, c.borderColor, c.backgroundColor, c.textDecorationLine, c.color); } return out.join("|"); };
      await wait(); const on = look(); el.blur(); await wait(); const off = look(); el.focus({ focusVisible: true });
      return { id, name, allowed, same: on === off };
    }, { last, DATE_PRESSES, EMBED_PRESSES });
    if (!s) break;
    if (s.id === last) {
      if (++presses > s.allowed) { stuck = s.name; break; }
      continue;
    }
    if (visited.has(s.id)) break; // back at the start
    last = s.id; presses = 1;
    visited.add(s.id);
    if (s.same) noFocusRing.push(s.name);
  }
  return { total, reached: visited.size, noFocusRing, stuck, cut };
}

// Opens the sign-in or demo link once and keeps what it stored.
async function signIn(browser, link) {
  const context = await (browser.openForReal || browser.newContext.bind(browser))({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    const answer = await page.goto(link, { waitUntil: "load", timeout: 30000 });
    if (answer && answer.status() >= 400) throw new Error(`it answered ${answer.status()}`);
    await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1000);
    if (await page.locator("input[type=password]:visible").count()) throw new Error("the page still asks for a password. Use a link that signs in by itself, or --state");
    const session = await page.evaluate(() => ({ origin: location.origin, items: { ...sessionStorage } }));
    const state = await context.storageState({ indexedDB: true });
    return { state, session };
  } catch (e) { throw new Error("The sign-in link did not work: " + String(e.message).split("\n")[0].replaceAll(link, "(link)")); }
  finally { await context.close(); }
}

// This computer or a private network. Real IP addresses only, so a public name like 10.example.com does not pass.
const PRIVATE = new net.BlockList();
for (const [ip, bits] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16]]) PRIVATE.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]]) PRIVATE.addSubnet(ip, bits, "ipv6");
export function isLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const kind = net.isIP(host);
  if (kind) return host === "0.0.0.0" || PRIVATE.check(host, kind === 6 ? "ipv6" : "ipv4");
  return host === "localhost" || /\.(localhost|test|local)$/.test(host);
}

async function main() {
  const urls = [], opt = { "allow-host": [], "reads-only": [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) { urls.push(argv[i]); continue; }
    const key = argv[i].slice(2), value = argv[++i];
    if (!["state", "from", "allow-host", "login", "dark", "reads-only"].includes(key) || !value) { console.error(`Unknown or empty option --${key}`); process.exit(2); }
    // Git Bash on Windows turns "/rpc/read" into "C:/Program Files/Git/rpc/read" before this script sees it.
    if (key !== "state" && key !== "from" && /(^|=)[A-Za-z]:[\\/]/.test(value)) {
      const meant = value.replace(/(^|=)[A-Za-z]:[\\/](?:.*?[\\/])?(?:Git|msys64|msys32)[\\/]/i, "$1");
      const fix = key === "login" ? "Give the full address, starting with http"
        : key === "dark" ? "Put MSYS_NO_PATHCONV=1 in front of the command to stop that"
        : `Leave out the first "/"${meant !== value ? `: --${key} ${meant}` : ", for example: --reads-only rpc/read"}`;
      console.error(`Git Bash changed the value of --${key} to "${value}", because it has a "/" at the start. ${fix}`);
      process.exit(2);
    }
    if (Array.isArray(opt[key])) opt[key].push(value); else opt[key] = value;
  }
  if (!urls.length) { console.error("Usage: node scripts/ui-check.mjs <url> [more urls] [--login url | --state file] [--dark key=value] [--reads-only text] [--allow-host name] [--from folder]"); process.exit(2); }
  if (opt.login && opt.state) { console.error("Use --login or --state, not both."); process.exit(2); }
  const cut = opt.dark?.indexOf("=") ?? -1;
  if (opt.dark && cut < 1) { console.error("--dark needs key=value, for example --dark theme=dark"); process.exit(2); }
  const dark = opt.dark && { key: opt.dark.slice(0, cut), value: opt.dark.slice(cut + 1), origins: urls.map((u) => { try { return new URL(u).origin; } catch { return ""; } }) };
  for (const u of [...urls, ...(opt.login ? [opt.login] : [])]) {
    let host; try { host = new URL(u).hostname; } catch { console.error(`Not a full address: ${u === opt.login ? "the --login link" : u}`); process.exit(2); }
    if (!isLocalHost(host) && !opt["allow-host"].includes(host)) { console.error(`${host} is not a local address. If it is a test site you own, add --allow-host ${host}. Never use production.`); process.exit(2); }
  }
  const browser = await openBrowser({ from: opt.from, readsOnly: opt["reads-only"] });
  console.log(usesTestData() ? "Data: test data, so requests are sent for real." : "Data: LIVE (or not stated in CLAUDE.md). Every request that could save is faked, not sent.");
  let login = null;
  if (opt.login) { login = await signIn(browser, opt.login); console.log("Signed in with the link (opened for real)."); }
  fs.mkdirSync("reports/screens", { recursive: true });
  if (!fs.existsSync("reports/screens/.gitignore")) fs.writeFileSync("reports/screens/.gitignore", "*\n"); // keep screenshots out of git
  let problems = 0, opened = 0;
  for (const url of urls) {
    const found = new Map(); // problem -> where it was seen
    const add = (kind, what, where) => { const k = `${kind}: ${what}`; if (!found.has(k)) found.set(k, new Set()); found.get(k).add(where); };
    const slug = new URL(url).pathname.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
    const background = {};
    let landed = "", keys = null;
    for (const scheme of ["light", "dark"]) for (const width of WIDTHS) {
      const where = `${width} ${scheme}`;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, storageState: login?.state || opt.state });
      if (login) await context.addInitScript(({ origin, items }) => { if (location.origin === origin && !sessionStorage.length) for (const [k, v] of Object.entries(items)) sessionStorage.setItem(k, v); }, login.session);
      if (dark) await context.addInitScript(({ key, value, origins, on }) => { if (!origins.includes(location.origin)) return; if (on) localStorage.setItem(key, value); else if (localStorage.getItem(key) === value) localStorage.removeItem(key); }, { ...dark, on: scheme === "dark" });
      const page = await context.newPage();
      page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) add("console error", m.text().split("\n")[0].slice(0, 160), where); });
      page.on("pageerror", (e) => add("script crash", String(e.message).split("\n")[0].slice(0, 160), where));
      page.on("response", (r) => { if (r.status() >= 400) add("failed request", `${r.status()} ${r.url().split("?")[0].slice(0, 120)}`, where); });
      try {
        await page.goto(url, { waitUntil: "load", timeout: 30000 });
        await page.waitForTimeout(700);
        landed = page.url(); opened++;
        const r = await page.evaluate(inspect);
        if (r.overflow) add("sideways scroll", r.overflow, where);
        for (const x of r.unnamed) add("control without a name", x, where);
        if (width === 390) for (const x of r.small) add("hard to tap (under 24px)", x, where);
        for (const x of r.contrast) add("low contrast", x, where);
        for (const x of r.images) add("broken image", x, where);
        background[scheme] ??= await page.evaluate(() => getComputedStyle(document.body).backgroundColor + getComputedStyle(document.documentElement).backgroundColor + getComputedStyle(document.body).color);
        await page.screenshot({ path: `reports/screens/${slug}-${width}-${scheme}.png`, fullPage: true });
        if (width === 1280 && scheme === "light") keys = await keyboard(page);
      } catch (e) { add("page did not open", String(e.message).split("\n")[0], where); }
      await context.close();
    }
    console.log(`\n${url}${landed && landed.replace(/\/$/, "") !== url.replace(/\/$/, "") ? `  -> ended up at ${landed.split("?")[0]} (sign-in needed?)` : ""}`);
    if (background.light && background.light === background.dark) console.log(dark ? `  NOTE dark mode: --dark ${dark.key} changed nothing. Check the key and value in the app's code.` : "  NOTE dark mode: looks the same as light. If the app has its own switch, pass --dark key=value.");
    if (keys) {
      console.log(`  NOTE keyboard: Tab reached ${keys.reached} of ${keys.total} controls${keys.cut ? ", then the test stopped at its limit. Check the rest by hand" : ""}.`);
      if (keys.stuck) add("keyboard stuck on", keys.stuck, "1280 light");
      for (const x of keys.noFocusRing) add("no visible focus", x, "1280 light");
    }
    const rows = [...found]; problems += rows.length;
    for (const [what, places] of rows.slice(0, 40)) console.log(`  ${what}  [${places.size === 8 ? "everywhere" : [...places].join(", ")}]`);
    if (rows.length > 40) console.log(`  ... and ${rows.length - 40} more`);
    if (!rows.length) console.log("  No measured problems.");
    console.log(`  Screenshots: reports/screens/${slug}-<width>-<light|dark>.png`);
  }
  console.log(`\nTOTAL: ${problems} kinds of problem. Not tested here: saving, forms, menus, dialogs, text over pictures.`);
  if (browser.faked.size) {
    console.log("Faked, not sent (NOT CHECKED for real):");
    for (const [k, n] of [...browser.faked].slice(0, 15)) console.log(`  ${k}${n > 1 ? ` x${n}` : ""}`);
    if (browser.faked.size > 15) console.log(`  ... and ${browser.faked.size - 15} more`);
    console.log("  If a page looks empty because one of these only reads, run again with --reads-only <part of its address, without a first \"/\">.");
  }
  await browser.close();
  if (!opened) { console.error("NOT TESTED: no page could be opened. Is the site running?"); process.exit(3); }
  process.exitCode = problems ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("NOT TESTED: " + e.message); process.exit(3); });
}
