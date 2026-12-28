---
name: release-check
description: Decide whether this version is ready to go live, using the checks, findings and coverage. Changes nothing.
argument-hint: "[optional: web, api, android, or what is being released]"
disable-model-invocation: true
---

Releasing: $ARGUMENTS (if empty, everything in the project)

Do not start any agent, fix, commit, push, deploy or run a migration. Report only.

1. Version: `bash scripts/state.sh`. Uncommitted changes (a `+` after the commit; list them with `bash scripts/state.sh changes`) are a blocker, because what was tested is not what will ship.
2. Checks: `bash scripts/check.sh full`. Every FAIL is a blocker. Every SKIP is something nobody checked, not a pass. Every ACCEPTED line is a risk to list, with its last day.
3. Android, if included: `bash scripts/android-test.sh`. If it cannot run, the APK is untested. If it says LIVE data, real saves on the phone are untested.
4. Findings: grep docs/FINDINGS.md for open rows. Open high, proven or not, is a blocker. List open medium ones for me to decide.
5. Coverage: read docs/COVERAGE.md. For each area that matters to this release, run `bash scripts/state.sh since <commit>`. List areas never audited, code changed since its audit, and NOT checked items about login, access, payments, personal data or deletion.
6. Look briefly, and quote what you find:
   - debug switches, test accounts, mock data, or local and staging addresses in the release settings
   - required production settings named but not set (names only, never values)
   - pending migrations, and whether there is a backup and a way back
   - version number raised
   - .env files, source maps, or this kit's files inside the build output
7. Things only I can confirm: a restored backup, error alerts, someone available after launch, store or legal steps. List them as questions.

Answer in this shape:
**NO-GO**, **GO WITH KNOWN RISKS** or **GO**
Blockers | Risks to accept | Not checked | Questions for me
Say GO only with no blockers and nothing important unchecked. Say which commit this verdict is for.
