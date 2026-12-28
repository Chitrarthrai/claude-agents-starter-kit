# Claude Agents Starter Kit

Review your app with a team of specialist agents in [Claude Code](https://code.claude.com/docs), without burning through your usage limits.

Free scripts do the scanning on your own computer. Then **one agent at a time** looks deeper and reports what it finds, with proof. Agents never fix anything: you decide what gets changed, one problem at a time.

Works with web apps, APIs and Android apps. The scripts recognize JavaScript, Python, Go, Flutter and Gradle projects, and you can add your own checks.

## Quick start

1. Commit your project, so you can undo everything.
2. Copy `.claude`, `.maestro`, `scripts`, `docs` and `CLAUDE.md` into its main folder. Merge by hand if a file already exists.
3. Fill in the top of `CLAUDE.md`, including whether your local site uses **test data or live data**.
4. Run the free checks in your terminal (Git Bash or WSL on Windows):

   ```bash
   bash scripts/check.sh full
   ```

   Results go in `reports/`, which stays out of git by itself.

5. Open Claude Code in that folder and run your first audit:

   ```
   /audit security access
   ```

You need a Claude plan that includes Claude Code. **[Read the full setup guide](README-START-HERE.md)** for the optional free tools, upgrading and all settings.

## Commands

| Command | What it does |
|---|---|
| `/audit <area> [part] [scope] [deep]` | Runs one review agent and records its findings |
| `/fix-next` | Fixes the worst open problem, tests it, and looks for the same mistake elsewhere |
| `/release-check` | Tells you GO or NO-GO before you go live |

## The agents

| Area | Looks for |
|---|---|
| `security` | Reaching other people's data, weak login, leaked secrets, one user breaking the app for everyone |
| `data` | Wrong totals, rounding, time zones, numbers that differ between screens |
| `failure` | Offline use, double taps, half-finished saves, false success messages |
| `backend` | Slow queries, missing database rules, risky migrations |
| `ui` | Four screen sizes, light and dark mode, keyboard use, forms |
| `android` | Gradle, R8 and signing, plus the real release app on an emulator |
| `slop` | Dead, duplicated or fake code |
| `product` | Missing or unneeded features |

A separate agent, `finding-verifier`, tries to prove every high-severity finding wrong before it is recorded.

## Free scripts

These use no Claude tokens.

| Script | What it does |
|---|---|
| `scripts/check.sh` | Lint, tests, builds, leaked keys, risky code and vulnerable dependencies |
| `scripts/ui-check.mjs` | Opens your pages in a real browser and measures layout, contrast and keyboard problems |
| `scripts/android-test.sh` | Installs your release APK on an emulator and runs Maestro flows |

## Safe by default

- **Live data:** unless you say the site uses test data, browser audits fake every request that could save.
- **Honest results:** anything not checked is listed as SKIP or NOT CHECKED, never as a pass.
- **Your phone is left alone:** Android tests run only on emulators.

## Limits

- Agents can miss problems and make mistakes. Get a human security test before you handle payments or sensitive data.
- Test only apps and servers you own or have permission to test.
- Once filled in, `docs/FINDINGS.md` lists weaknesses you have not fixed yet. Keep it out of public repos; the setup guide shows how.
