---
name: fix-next
description: Fix the worst open finding, prove it, look for the same mistake elsewhere, and stop.
argument-hint: "[optional finding ID]"
disable-model-invocation: true
---

Finding: $ARGUMENTS (if empty, take the highest-severity open one in docs/FINDINGS.md, proven before unproven)

1. Read that finding's row and proof, then only the code involved. State the cause in one sentence.
2. Reproduce it first, with a test that fails because of the problem where practical. If `bash scripts/state.sh data` says LIVE for that app, fake every save. If you cannot reproduce it, change no code: set Proof to `unproven`, say what you tried, and stop.
3. Ask me before a fix that changes the database schema, stored data, login, access rules, a public API or signing.
4. Make the smallest fix at the cause. No unrelated refactoring.
5. Run the test or steps again, then `bash scripts/check.sh quick`.
6. Search for the same mistake elsewhere: grep for the pattern, not just the same words, including other platforms and scheduled jobs.
   - Same cause and same small fix, up to 5 places: fix them now and test them too.
   - Anything else: add it to docs/FINDINGS.md as a new open finding that names this one. Do not fix it.
   - Say what you searched for and how many places you looked at, even if you found nothing.
7. If everything passes, set the status to `fixed` and write what proved it. If not, leave it open and say why.
8. Stop. Do not start another finding, and do not commit unless I ask.
