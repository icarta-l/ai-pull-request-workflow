---
name: verify
description: Verify a change to lock-verdict before committing it or opening a pull request. Runs the tests, type check, linter, the verdict comparison with OSV.dev and the checks in checks/. Use after any change to code, dependencies or configuration.
---

# Verify a change

The goal is evidence, not reassurance. Run the commands and read their output. If one can't run, report it as not run, never as passed.

## 1. See what changed

Run `git status --short` and `git diff --name-only origin/main`. Use the list to decide which checks apply in step 4.

## 2. Run the fast checks

1. `npm run typecheck`
2. `npm run lint`
3. `npm test`

Fix any failure before going on.

## 3. Compare verdicts with OSV.dev

Run `npm run check:verdicts`. It uses the real matcher and live data, so it can find mistakes the unit tests share with the code.

- **A disagreement:** the change isn't ready, even if every test passes.
- **OSV.dev can't be reached:** report this step as not run and say that the verdicts are unverified.

## 4. Run the checks learned from incidents

List the files in `checks/`. For each one, read "When it applies" and compare it with the list from step 1.

- If it applies, follow "What to do" and compare the result with the expected one.
- If it doesn't, give the reason in a few words.
- If you can't tell, run it.

## 5. Report

End with one line per step and per check file:

| Check | Result | Evidence |
| --- | --- | --- |
| `npm test` | passed | 42 passed, 0 failed |
| `checks/example.md` | skipped | no change to the lockfile parser |

Result is one of: passed, failed, skipped, not run. Then say in one sentence whether the change is ready. It isn't if anything failed or if step 3 was not run.
