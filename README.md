# lock-verdict

Upload a `package-lock.json` and get back the packages with known vulnerabilities.

The checker is small on purpose. What this repository explores is the loop around it: when the service gives a wrong answer, an alert starts an AI agent, which finds the cause, proves it with a failing test, opens a pull request and adds a check so the same kind of mistake is caught before the next merge. A person approves the merge.

## The loop

```mermaid
flowchart LR
    A[Service] -->|metrics| B[Prometheus]
    B --> C[Grafana alert]
    C -->|webhook| D[GitHub Actions]
    D --> E[Claude Code]
    E -->|failing test, fix, new check| F[Pull request]
    F -->|CI passes, a person approves| G[main]
    G -->|redeploy| A
```

1. **Detect.** Every five minutes the service checks a fixed list of package versions and compares its verdicts with the ones OSV.dev gives. Any disagreement is exposed as a metric.
2. **Alert.** If a disagreement lasts ten minutes, Grafana calls the GitHub API, which starts a workflow.
3. **Diagnose and fix.** Claude Code reproduces the disagreement, writes a test that fails, then fixes the cause.
4. **Learn.** It adds a file to `checks/` describing what to verify from now on. Every later change goes through those checks.
5. **Approve.** CI runs on the pull request and a person decides whether to merge.

## Why compare verdicts

The worst failure for a vulnerability checker is a vulnerable package reported as safe. Nothing crashes and no error is logged, so an alert on errors would never fire.

The service decides for itself whether a version falls inside an advisory's range. OSV.dev can answer the same question directly, which gives an independent result to compare with.

## API

`POST /scans` takes the content of a `package-lock.json` (lockfile version 2 or 3).

```json
{
  "checked": 212,
  "vulnerable": [
    {
      "name": "example-package",
      "version": "1.2.3",
      "advisories": [
        { "id": "GHSA-xxxx-xxxx-xxxx", "summary": "...", "fixedIn": "1.2.4" }
      ]
    }
  ],
  "unknown": []
}
```

A package lands in `unknown` when its advisories could not be fetched or its version could not be read. The service never reports a package as safe because a lookup failed. Each entry is `{ "name", "version", "reason" }`, where the reason is `advisories_unavailable`, `version_unreadable` or `name_unreadable`.

A body that is not a lockfile of version 2 or 3 is answered with `400` and the list of what is wrong.

`GET /metrics` exposes the metrics for Prometheus: `verdict_mismatch`, one series for each current disagreement, and `verdict_check_last_success_timestamp_seconds`. A comparison that could not ask OSV.dev about every package leaves both as they were.

`npm run check:verdicts` runs the same comparison once, from the command line. It exits with `0` when the verdicts agree, `1` when one differs and `2` when they could not all be checked.

## Design choices

| I chose | Over | What I lose |
| --- | --- | --- |
| Comparing verdicts with OSV.dev | Alerting on errors only | Mistakes in OSV's own data go unseen, because both answers rely on it |
| A fixed list of package versions | Comparing every user scan | Bugs that only affect packages outside the list |
| The agent opens a pull request | The agent deploys its fix | A fix waits for a person, even at 4am |
| A person approves every merge | Automatic merge for low-risk fixes | Speed, until there is enough history to know which fixes are low risk |
| Checks in `checks/`, in plain Markdown | Checks inside `.claude/skills/` | One extra file to read, but the agent can write to it in CI, where `.claude/` is protected |
| Everything in Docker Compose | A hosted deployment | No public URL, and redeploying after a merge is manual |

## Limits on the agent

- It is started only by the alert. The alert carries only package names and versions from the fixed list, so nothing a user uploads reaches the prompt.
- `main` is protected: no direct pushes, CI must pass and a person must approve.
- One run at a time, with a limit on turns and a timeout. No new run starts while one of its pull requests or issues is open.
- If it cannot reproduce the problem, or three attempts fail, it opens an issue with its findings and changes no code.
- If a run ends without a pull request or an issue, the workflow opens an issue with a link to the run.
- If the comparison itself stops running, a second alert opens an issue and the agent is not involved.

Known gap: both alerts reach GitHub with the same token, so an expired token silences both. The alerts would still show in Grafana.

## Run it

Requires Docker.

```sh
cp .env.example .env
docker compose up
```

The service runs on `localhost:3000` and Grafana on `localhost:3001`.

To connect the loop to GitHub:

1. In `.env`, set the repository name and a fine-grained token limited to this repository, with read and write access to contents.
2. Install the [Claude GitHub App](https://github.com/apps/claude) on the repository.
3. Run `claude setup-token` and save the result as a repository secret named `CLAUDE_CODE_OAUTH_TOKEN`.
4. Protect `main`: require a pull request, one approval and a passing CI run, with no one allowed to bypass it. The required checks are `Use case tests`, `Presentation tests`, `Lint`, `Integration tests` and `Docker Compose`.

To try the agent without Grafana, start the "Agent fix" workflow by hand from the Actions tab.

## Status

- [x] Scan endpoint and version matcher
- [x] Verdict comparison and metrics
- [ ] Grafana alerts
- [ ] Workflow that starts the agent
- [ ] First incident handled from alert to merge

## First incident

To be written after the first full run: what the alert said, what the agent did, a link to its pull request, what went wrong along the way, and how the bug got there.
