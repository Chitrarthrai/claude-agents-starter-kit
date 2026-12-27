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

// Accepted risks: package | severity | reason | last day (YYYY-MM-DD)
const RANK = { low: 1, moderate: 2, high: 3, critical: 4 };
const readRisks = (file) => {
  const risks = new Map(), bad = [];
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return { risks, bad }; }
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const [name, severity, reason, until] = line.split("|").map((x) => x.trim());
    const day = /^\d{4}-\d{2}-\d{2}$/.test(until || "") ? new Date(until + "T00:00:00Z") : null;
    const realDay = day && !isNaN(day) && day.toISOString().startsWith(until);
    const why = !name ? "no package" : !RANK[severity?.toLowerCase()] ? "severity must be low, moderate, high or critical" : !reason ? "no reason" : !realDay ? "last day must be a real date like 2027-03-31" : risks.has(name) ? "package is listed twice" : "";
    if (why) bad.push(`line ${i + 1}: ${why}`);
    else risks.set(name, { severity: severity.toLowerCase(), reason, until });
  });
  return { risks, bad };
};

if (mode === "risks") {
  for (const b of readRisks(args[0]).bad) console.log(b);
}

if (mode === "audit") {
  // args: production report, full report, accepted-risks file, label. Exit 3 = could not check.
  // Returns package -> { severity, own: worst problem of its own, via: packages that cause the rest }
  const load = (f) => {
    const j = readJson(f);
    if (!j || j.error || !(j.vulnerabilities || j.advisories)) return null;
    const all = new Map();
    for (const [n, v] of Object.entries(j.vulnerabilities || {})) {
      const own = (v.via || []).filter((x) => typeof x === "object").map((x) => x.severity).sort((a, b) => RANK[b] - RANK[a])[0];
      all.set(n, { severity: v.severity, own, via: (v.via || []).filter((x) => typeof x === "string") });
    }
    for (const v of Object.values(j.advisories || {})) {
      const n = v.module_name || v.name, old = all.get(n);
      if (!old || RANK[v.severity] > RANK[old.severity]) all.set(n, { severity: v.severity, own: v.severity, via: [] });
    }
    return all;
  };
  const users = load(args[0]), all = load(args[1]);
  if (!users || !all) process.exit(3);
  const { risks } = readRisks(args[2]);
  const label = args[3];
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  const serious = (sev) => RANK[sev] >= RANK.high;

  // Why a package is not accepted ("" = accepted). A package whose only problem comes from accepted packages is accepted too.
  const refusal = (name, map, seen = new Set()) => {
    const v = map.get(name), r = risks.get(name);
    if (r) {
      if (RANK[v.severity] > RANK[r.severity]) return `accepted only as ${r.severity}`;
      if (r.until < today) return `acceptance ended ${r.until}`;
      return "";
    }
    if (serious(v.own) || !v.via.length) return "not accepted";
    seen.add(name);
    const causes = v.via.filter((c) => map.has(c) && serious(map.get(c).severity) && !seen.has(c));
    if (!causes.length) return seen.size > 1 ? "" : "not accepted";
    return causes.map((c) => refusal(c, map, seen)).find(Boolean) ? "not accepted" : "";
  };
  const report = (names, map, status, title) => {
    const open = [], accepted = [];
    for (const n of names) {
      const v = map.get(n), why = refusal(n, map), r = risks.get(n);
      if (why) open.push(`${n} (${v.severity}${why === "not accepted" ? "" : ", " + why}${!serious(v.own) && v.via.length ? ", through " + v.via.slice(0, 2).join(" and ") : ""})`);
      else accepted.push(r ? `${n} (${v.severity}) until ${r.until}: ${r.reason}` : `${n} (${v.severity}), only through accepted ${v.via.slice(0, 2).join(" and ")}`);
    }
    if (open.length) console.log(`${status} ${title}: ${open.slice(0, 8).join(", ")}${open.length > 8 ? `, and ${open.length - 8} more` : ""}`);
    else if (!accepted.length) console.log(`PASS ${title}`);
    for (const a of accepted) console.log(`ACCEPTED ${title}: ${a}`);
  };
  const seriousNames = (map) => [...map].filter(([, v]) => serious(v.severity)).map(([n]) => n);
  const reach = seriousNames(users);
  report(reach, users, "FAIL", `${label}-dependencies that reach users`);
  report(seriousNames(all).filter((n) => !reach.includes(n)), all, "WARN", `${label}-dependencies, tools only`);
}
