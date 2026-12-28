# Multi-agent starter kit

Ten review agents that only report, three commands, and free checks that use no Claude tokens. One agent runs at a time to keep usage low.

## Install
1. Commit your project first, so you can undo everything.
2. Copy these into the project's main folder: `.claude`, `.maestro`, `scripts`, `docs`, `CLAUDE.md`. Folders starting with a dot may be hidden: press Cmd+Shift+. on a Mac, or turn on hidden items in Windows Explorer. If a file already exists, merge it by hand.
3. Fill in the top of `CLAUDE.md`, **including what data your local site and phone app use** (see "Live data" below), and set `IGNORE` in `scripts/check.conf` if you have old folders to leave out.
4. Nothing to add to `.gitignore`: the folders the kit makes in `reports/` hide themselves from git.
5. Start Claude Code in that folder and type `/audit`: the command should appear in the menu. New agents usually appear within seconds. **If they or the commands are missing, close Claude Code and start it again.**

### Upgrading
Replace `.claude/agents`, `.claude/skills` and `scripts`, but keep your own `scripts/check.conf` and `scripts/accepted-risks.conf`. Add the lines "Local site uses:" and "Phone test app uses:" to your `CLAUDE.md`, and `tags: [read-only]` to phone flows that change nothing. Keep your `docs/FINDINGS.md`; the next audit adds any new columns. Add `docs/COVERAGE.md` and `.maestro`. Merge `.claude/settings.json`. Results are now in `reports/check/summary.txt`, so change that path in your `CLAUDE.md`.

### Free tools (optional, but each missing one is a gap)
| Tool | Finds | Mac | Windows | Linux |
|---|---|---|---|---|
| gitleaks | leaked keys, also in git history | `brew install gitleaks` | download from github.com/gitleaks/gitleaks/releases and add it to PATH | same as Windows |
| semgrep | risky code | `pipx install semgrep` | `pipx install semgrep` | `pipx install semgrep` |
| Playwright | web screens | `npm install -D playwright` then `npx playwright install chromium` | same | same |
| playwright-cli | lets agents click through screens (optional) | `npm install -g @playwright/cli@latest` | same | same |
| Maestro | the real Android app; needs Java 17+ and an emulator | see docs.maestro.dev | see docs.maestro.dev | see docs.maestro.dev |

Get pipx from pipx.pypa.io. On Windows, run the scripts in Git Bash or WSL. Check with `gitleaks version` and `semgrep --version`.

## Daily loop
1. `bash scripts/check.sh full` in your terminal (no Claude usage)
2. `/audit security access server/`
3. `/fix-next`
4. Read the change, commit, then `/clear`

Before going live: `/release-check`

## Audits
`/audit <area> [part] [folder, screen or changes] [deep]`

| Area | Looks for |
|---|---|
| `security` + `access`, `login`, `storage`, `server` or `app` | reaching other people's data, and one user breaking the app for everyone |
| `data` | wrong totals, rounding, time zones, repeats, numbers that differ between screens |
| `failure` | offline, double tap, half-finished saves, false success messages |
| `backend` | queries, schema, migrations, error handling |
| `ui` | 4 widths, light and dark, keyboard, forms, saves that really save |
| `android build` | Gradle, R8, manifest, signing |
| `android device` | the real release APK on an emulator |
| `slop` | dead, duplicated or fake code |
| `product` | missing or unneeded features |

- **Normal** runs one agent and reports up to 7 findings. If it finds a high one, `finding-verifier` then tries to prove it wrong.
- **deep** runs the same agent up to 3 times in a row, each time on what the last run missed. Expect roughly 3 times the usage: save it for login, access, payments and personal data.
- `/audit security` with no part picks the part you audited longest ago.
- A folder with the same name as a part needs `./`, for example `/audit security access ./server`.

`docs/FINDINGS.md` holds the problems and their proof. `docs/COVERAGE.md` holds what was not checked.

## Live data
A site on localhost can still write to your live database, and a release phone app usually does. Two lines in `CLAUDE.md` tell the audits what is safe:

```
- Local site uses: test data
- Phone test app uses: LIVE data
```

Only a clear "test data" allows real saves. Empty, unclear or unanswered means LIVE:
- **Web** (`ui`, `failure`): every request that could save gets a made-up answer and is never sent. Real saves are listed under NOT CHECKED.
- **Phone** (`android device`): saves cannot be faked from outside the app, so only flows tagged `read-only` run.
- Plain page addresses still open for real. If your app changes data when a link is merely opened, do not include that link.
- "Local site uses" also covers a test site you open with `--allow-host`.

## Checking screens yourself
`node scripts/ui-check.mjs http://localhost:3000 [more addresses] [options]`

| Option | Use |
|---|---|
| `--login <url>` | open a sign-in or demo link first. It is opened **for real**, even with live data |
| `--state <file>` | use a saved Playwright sign-in instead |
| `--dark theme=dark` | the localStorage setting behind your own dark mode switch |
| `--reads-only <text>` | with live data, let through requests that only read but look like saves. Give part of the address **without the first `/`**: `rpc/read`, not `/rpc/read` |
| `--allow-host <name>` | check a test site you own. Not needed for this computer or private network addresses such as `192.168.1.20` |

On Windows, Git Bash rewrites option values that start with `/` into a folder such as `C:/Program Files/Git/...`. The script stops and tells you if that happens.

It exits with 1 when it finds problems and 3 when it could not test, so you can use it in other scripts.

## Reading the check results
- **SKIP means nobody checked it.** It is not a pass.
- **Dependencies that reach users** fail the check; **tools only** is a warning. The split trusts your package.json. If your bundler ships something listed under devDependencies, that problem can reach users too.
- **Accepted risks:** list a dependency problem you can live with in `scripts/accepted-risks.conf`, with the severity, a reason and a last day. It shows as ACCEPTED until that day, or until it gets more severe.
- **Android:** set `ANDROID_BUILD` in `scripts/check.conf` to build one phone type only, or `"off"`. `ANDROID_LINT="off"` skips lint. Both then show as SKIP.
- Workspace projects are not tested twice. If the root script names no project, the kit assumes it covers all of them. The NOTE lines show what was assumed.
- Tests share a database or port? Set `JOBS=1` in `scripts/check.conf`.
- Risky-code rules are downloaded from semgrep.dev; your code is scanned on your computer.

## Keep the kit out of a public repo
`docs/FINDINGS.md` lists weaknesses you have not fixed yet, so never publish it. To hide the kit from git on your computer only, run this in the project folder. Remove any line for a file you do want to share:

```bash
cat >> "$(git rev-parse --git-path info/exclude)" <<'END'
/.claude/
/.maestro/
/CLAUDE.md
/README-START-HERE.md
/docs/FINDINGS.md
/docs/COVERAGE.md
/scripts/check.sh
/scripts/check.conf
/scripts/accepted-risks.conf
/scripts/check-helper.mjs
/scripts/state.sh
/scripts/ui-check.mjs
/scripts/android-test.sh
/reports/
END
git ls-files .claude .maestro CLAUDE.md README-START-HERE.md docs scripts reports
```

- The last line lists files git already tracks. For each kit file in it, run `git rm --cached <file>` and commit. Older commits still contain it.
- Hidden files are not backed up by git. Keep a copy somewhere private, and note that `git clean -fdx` deletes them.
- Never put kit files in a folder your website serves.

## Limits
- Agents are told not to edit files, and each audit compares the project before and after. That is a check, not a sandbox.
- The rules that block reading secrets cover Claude's file tools, not every command. Keep production secrets off this machine.
- Test only apps and servers you own or have permission to test.
- Get a human security test before you handle payments or sensitive data.
