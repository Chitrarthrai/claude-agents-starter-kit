---
name: audit
description: Run one review agent on one area, check its claims and record findings and coverage.
argument-hint: "<area> [part] [folder, screen or changes] [deep]"
disable-model-invocation: true
---

Request: $ARGUMENTS

Only one agent runs at a time. Agents report; nobody fixes anything during an audit.

## 1. Work out the request
| Area | Agent | Parts |
|---|---|---|
| security | security-attacker | access, login, storage, server, app |
| backend | backend-db-reviewer | |
| data | data-accuracy-reviewer | |
| failure | failure-reviewer | |
| ui | ui-reviewer | |
| android | android-build-reviewer (build), android-device-tester (device) | build, device |
| slop | slop-reviewer | |
| product | product-critic | |

- "deep" anywhere means deep mode. A part must match a word above exactly; anything else is the scope.
- No area: show me the list and stop.
- Area has parts but none was given: pick the one never audited, or audited longest ago, in docs/COVERAGE.md. Say which. Never run several parts in one audit.
- No scope: use the NOT checked items for that area in docs/COVERAGE.md. If there are none, ask me for a folder or screen and stop.
- ui needs a local or test URL. Ask if you do not know it. Never use the public production site.

## 2. Collect the starting point
- Run `bash scripts/state.sh` and keep the output (date, commit, fingerprint, data mode).
- Data mode: `site` is for ui and failure, `phone` is for android device. If it says LIVE, tell me in one line that saves will be faked or skipped, and how to change it: answer "Local site uses" or "Phone test app uses" in CLAUDE.md. Do not change that line yourself. A sign-in link is opened for real, so use only one I gave you.
- Read only the rows for this area in docs/COVERAGE.md. If a row covers this scope, run `bash scripts/state.sh since <commit>`. Start with its NOT checked items, then the changed files.
- Scope "changes" means the files listed by `bash scripts/state.sh changes`.
- Grep docs/FINDINGS.md for this area and note the known findings, including rejected ones, in one line each.

## 3. Run the agent
Give it: part, scope, depth, URL if needed, data mode ("test data" or "LIVE data, fake every save"), where to start, and the known findings.
- Normal: one run, at most 7 findings.
- Deep: up to 3 runs of the same agent, one after another, with no limit on findings. Start each new run with the previous NOT CHECKED list as its scope and the findings so far as known. Stop early when nothing useful is left.
Then run `bash scripts/state.sh` again. If the fingerprint changed, tell me which files changed before going on. Do not undo anything yourself.

## 4. Check the claims
- High and medium: is there a failing test or exact steps? If a test was supplied, save it in reports/scratch/ and run it once. Set Proof to `test (ran)`, `steps (ran)`, `steps (from code)` or `unproven`. A test that passes is not proof.
- If there is any high finding, start finding-verifier once with all of them together: only the data mode and each claim, location and proof, not your opinion.
  - CONFIRMED: record it with the severity that the evidence supports.
  - REFUTED: open the line it cites. If it holds, record the finding as `rejected` with the reason, so that later audits skip it.
  - UNSURE: keep it open and set Proof to `unproven`.

## 5. Record
- docs/FINDINGS.md: one table row each, next free ID, status `open`. Below the table add `### F-000` with the proof steps or test path and the smallest fix. If the file has the older columns, add the missing ones and keep every row.
- docs/COVERAGE.md: one row per area, part and scope. Update the existing row instead of adding a second. Write the date and commit from step 2, what was checked, and everything NOT checked, including older items still not covered. With LIVE data, list each real save that was not tested. Never drop an unchecked item without checking it.

## 6. Reply
Worst first, short: new findings with their proof, how many were rejected, what was NOT checked, and the one audit you would run next. Do not fix anything.
