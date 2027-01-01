# Checks

Each file here describes something to verify, learned from a real incident. The `verify` skill reads them before every commit. This file is the format, not a check.

```markdown
# <The behaviour this protects>

**When it applies:** <which kind of change should trigger it>

**What to do:** <a command or concrete steps, and the expected result>

**Where it comes from:** <link to the pull request>
```

Prefer a unit test when one can cover the whole family of mistakes. A check is for what a test can't express.
