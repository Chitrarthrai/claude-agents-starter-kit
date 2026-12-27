// Used by check.sh. "plan" lists what to run for JavaScript projects; "audit" sorts dependency problems.
import fs from "node:fs";
import path from "node:path";

const [mode, ...args] = process.argv.slice(2);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

if (mode === "plan") {
  const ignore = (args[0] || "").split(/\s+/).filter(Boolean).map((s) => s.replace(/^\.\/|\/+$/g, ""));
  const always = new Set(["node_modules", ".git", "reports", "build", "dist", "out", ".next", "vendor"]);
  const projects = [];
  const walk = (dir, depth) => {
    if (fs.existsSync(path.join(dir, "package.json"))) projects.push(dir);
    if (depth === 0) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || always.has(e.name) || e.name.startsWith(".")) continue;
      const rel = path.posix.join(dir, e.name);
      if (ignore.includes(e.name) || ignore.includes(rel)) continue;
      walk(rel, depth - 1);
    }
  };
  walk(".", 4);

  const root = readJson("package.json");
  const globs = [];
  if (root?.workspaces) globs.push(...(Array.isArray(root.workspaces) ? root.workspaces : root.workspaces.packages || []));
  if (fs.existsSync("pnpm-workspace.yaml")) {
    let inPackages = false;
    for (const line of fs.readFileSync("pnpm-workspace.yaml", "utf8").split(/\r?\n/)) {
      if (/^packages\s*:/.test(line)) inPackages = true;
      else if (/^[^\s#-]/.test(line)) inPackages = false;
      const m = inPackages && line.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*(#.*)?$/);
      if (m) globs.push(m[1]);
    }
  }
  const toRegex = (g) => new RegExp("^" + g.replace(/^!?(\.\/)?/, "").replace(/\/+$/, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
  const isMember = (d) => d !== "." && globs.some((g) => !g.startsWith("!") && toRegex(g).test(d))
    && !globs.some((g) => g.startsWith("!") && toRegex(g).test(d));

  // Full text of a root script, following "npm run other" references.
  const expand = (name, seen = new Set()) => {
    const text = root?.scripts?.[name];
    if (!text || seen.has(name)) return "";
    seen.add(name);
    let all = text;
    for (const other of Object.keys(root.scripts)) {
      const o = other.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (other !== name && new RegExp(`(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?${o}(?![\\w:-])`).test(text)) all += " && " + expand(other, seen);
    }
    return all;
  };
  const isStub = (s) => !s || /no test specified/.test(s);
  // Does the root script already run this project?
  const covered = (d, name) => {
    if (d === "." || isStub(root?.scripts?.[name])) return false;
    const text = expand(name);
    const named = [...text.matchAll(/(?:--workspace[= ]|\s-w[= ]|--filter[= ]|\s-F[= ]|--prefix[= ]|--cwd[= ]|--dir[= ]|\s-C\s+|\bcd\s+|\bworkspace\s+)["']?([^\s"';&]+)/g)]
      .map((m) => m[1].replace(/^\.\//, "").replace(/\/+$/, ""));
    const pkgName = readJson(path.join(d, "package.json"))?.name;
    if (named.some((n) => n === d || n === pkgName || n === path.posix.basename(d) || (n.includes("*") && toRegex(n).test(d)))) return true;
    // A root script that names no project is taken to cover every workspace member.
    return isMember(d) && named.length === 0;
  };
  const hasFile = (d, f) => fs.existsSync(path.join(d, f));
  const pmOf = (d) => {
    for (const at of isMember(d) ? ["."] : [d, "."]) {
      if (hasFile(at, "pnpm-lock.yaml")) return "pnpm";
      if (hasFile(at, "yarn.lock")) return "yarn";
      if (hasFile(at, "bun.lockb") || hasFile(at, "bun.lock")) return "bun";
      if (hasFile(at, "package-lock.json")) return "npm";
    }
    return "npm";
  };
  const say = (...f) => console.log(f.join("|"));
  for (const d of projects) {
    const pkg = readJson(path.join(d, "package.json"));
    const label = d === "." ? "root" : d.replace(/[/ ]/g, "-");
    if (!pkg) { say("SKIP", label, "package.json is not valid JSON"); continue; }
    const s = pkg.scripts || {};
    const pm = pmOf(d);
    const hasDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
    const inPlace = (at) => hasFile(at, "node_modules") || hasFile(at, ".pnp.cjs");
    const installed = !hasDeps || inPlace(d) || (isMember(d) && inPlace("."));
    if (!installed) say("SKIP", label, `dependencies not installed: run ${pm} install`);
    else for (const [kind, name] of [["CHECK", "lint"], ["CHECK", "typecheck"], ["CHECK", "test"], ["BUILD", "build"]]) {
      if (isStub(s[name])) {
        if (name === "test" && !(d === "." && globs.length)) say("SKIP", `${label}-test`, "no test script");
        continue;
      }
      if (covered(d, name)) say("NOTE", `${label}-${name}`, `already run by the root ${name} script`);
      else say(kind, `${label}-${name}`, d, pm, name);
    }
    if (hasDeps || (d === "." && globs.length)) {
      const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"].some((f) => hasFile(d, f));
      if (lock) say("AUDIT", label, d, pm);
      else if (!isMember(d)) say("SKIP", `${label}-dependencies`, "no lock file, so versions cannot be checked");
    }
  }
}

if (mode === "audit") {
  // args: production report, full report. Exit 3 = could not check.
  const names = (f) => {
    const j = readJson(f);
    if (!j || j.error || !(j.vulnerabilities || j.advisories)) return null;
    const bad = new Map();
    const add = (n, sev) => { if (sev === "critical" || (sev === "high" && !bad.has(n))) bad.set(n, sev); };
    for (const [n, v] of Object.entries(j.vulnerabilities || {})) add(n, v.severity);
    for (const v of Object.values(j.advisories || {})) add(v.module_name || v.name, v.severity);
    return bad;
  };
  const users = names(args[0]), all = names(args[1]);
  if (!users || !all) process.exit(3);
  const tools = new Map([...all].filter(([n]) => !users.has(n)));
  const list = (m) => [...m].slice(0, 8).map(([n, s]) => `${n} (${s})`).join(", ") + (m.size > 8 ? `, and ${m.size - 8} more` : "");
  console.log(users.size ? `FAIL|${list(users)}` : "PASS|");
  console.log(tools.size ? `WARN|${list(tools)}` : "PASS|");
}
