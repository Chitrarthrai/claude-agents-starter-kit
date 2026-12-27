// Opens pages at 4 widths in light and dark, and prints only the problems. Uses no Claude tokens itself.
// node scripts/ui-check.mjs <url> [more urls] [--state login.json] [--from web] [--allow-host test.example.com]
// Needs Playwright in the project, one folder down, or installed globally.
import fs from "node:fs";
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

// For throwaway test scripts: const browser = await openBrowser();
export async function openBrowser({ from, ...options } = {}) {
  const chromium = await loadPlaywright(from);
  let first;
  for (const extra of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try { return await chromium.launch({ ...options, ...extra }); } catch (e) { first ??= e; }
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
    const inText = el.tagName === "A" && getComputedStyle(el).display === "inline";
    if (!inText && !["checkbox", "radio"].includes(el.type) && (r.width < 24 || r.height < 24)) out.small.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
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

async function keyboard(page) {
  const noFocusRing = [], visited = new Set();
  const total = await page.evaluate(() => [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, [tabindex]")]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && !e.disabled && e.tabIndex >= 0 && getComputedStyle(e).visibility !== "hidden"; }).length);
  await page.evaluate(() => { window.__n = 0; document.activeElement?.blur?.(); });
  let stuck = "", last = -1;
  for (let i = 0; i < Math.min(total + 2, 60); i++) {
    await page.keyboard.press("Tab");
    const s = await page.evaluate(async () => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement || el.tagName === "IFRAME") return null;
      const id = (el.__tab ??= ++window.__n);
      const settle = () => new Promise((r) => setTimeout(r, 220));
      const look = () => { const out = []; for (const e of [el, el.parentElement, ...el.children].filter(Boolean)) { const c = getComputedStyle(e); out.push(c.outlineStyle === "none" ? "" : c.outlineStyle + c.outlineWidth + c.outlineColor, c.boxShadow, c.borderColor, c.backgroundColor, c.textDecorationLine, c.color); } return out.join("|"); };
      await settle(); const on = look(); el.blur(); await settle(); const off = look(); el.focus({ focusVisible: true });
      const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 30);
      return { id, same: on === off, name: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (t ? ` "${t}"` : "") };
    });
    if (!s) break;
    if (s.id === last) { stuck = s.name; break; }
    last = s.id;
    if (visited.has(s.id)) break;
    visited.add(s.id);
    if (s.same) noFocusRing.push(s.name);
  }
  return { total, reached: visited.size, noFocusRing, stuck };
}

async function main() {
  const urls = [], opt = { "allow-host": [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) { urls.push(argv[i]); continue; }
    const key = argv[i].slice(2), value = argv[++i];
    if (!["state", "from", "allow-host"].includes(key) || !value) { console.error(`Unknown or empty option --${key}`); process.exit(2); }
    if (key === "allow-host") opt[key].push(value); else opt[key] = value;
  }
  if (!urls.length) { console.error("Usage: node scripts/ui-check.mjs <url> [more urls] [--state login.json] [--from web] [--allow-host name]"); process.exit(2); }
  for (const u of urls) {
    let host; try { host = new URL(u).hostname; } catch { console.error(`Not a full address: ${u}`); process.exit(2); }
    const local = /^(localhost|127\.0\.0\.1|\[::1\]|10\..*|192\.168\..*|.*\.(localhost|test|local))$/.test(host);
    if (!local && !opt["allow-host"].includes(host)) { console.error(`${host} is not a local address. If it is a test site you own, add --allow-host ${host}. Never use production.`); process.exit(2); }
  }
  const browser = await openBrowser({ from: opt.from });
  fs.mkdirSync("reports/screens", { recursive: true });
  let problems = 0;
  for (const url of urls) {
    const found = new Map(); // problem -> where it was seen
    const add = (kind, what, where) => { const k = `${kind}: ${what}`; if (!found.has(k)) found.set(k, new Set()); found.get(k).add(where); };
    const slug = new URL(url).pathname.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
    const background = {};
    let landed = "", keys = null;
    for (const scheme of ["light", "dark"]) for (const width of WIDTHS) {
      const where = `${width} ${scheme}`;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, storageState: opt.state });
      const page = await context.newPage();
      page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) add("console error", m.text().split("\n")[0].slice(0, 160), where); });
      page.on("pageerror", (e) => add("script crash", String(e.message).split("\n")[0].slice(0, 160), where));
      page.on("response", (r) => { if (r.status() >= 400) add("failed request", `${r.status()} ${r.url().split("?")[0].slice(0, 120)}`, where); });
      try {
        await page.goto(url, { waitUntil: "load", timeout: 30000 });
        await page.waitForTimeout(700);
        landed = page.url();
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
    if (background.light && background.light === background.dark) console.log("  NOTE dark mode: looks the same as light. Not supported, or it uses the app's own switch: test that by hand.");
    if (keys) {
      console.log(`  NOTE keyboard: Tab reached ${keys.reached} of ${keys.total} controls.`);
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
  await browser.close();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("NOT TESTED: " + e.message); process.exit(3); });
}
