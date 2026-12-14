# ZXBench Private Holdout Directory Contract (`private-holdout-v1`)

## Purpose
Prevent training data contamination and benchmark gaming by keeping hidden evaluation tasks, test harnesses, reference solutions, and canary strings **physically outside the public repository**.

## Environment & Path Rules
1. Configure via `ZXB_PRIVATE_HOLDOUT_ROOT` (absolute path outside the repository working tree, e.g., `../zxbench-private-holdout`).
2. Paths resolving inside the repository working tree (including symlinks targeting inside the repo) are unconditionally rejected as `SECURITY_VIOLATION`.
3. Public repo `.gitignore` explicitly blocks accidental commits of `private-holdout/`, `*.holdout.json`, `.zxb-private/`, and `holdout-secrets/`.
4. When `ZXB_PRIVATE_HOLDOUT_ROOT` is unset or absent, ZXBench gracefully degrades to `public_only` mode without failing open-source deployments.

## Directory Layout
```
<ZXB_PRIVATE_HOLDOUT_ROOT>/
  manifest.json      # policyVersion, packId, scenariosFile, scenariosSha256, credentialId, credentialSignatureSha256, canaryTokens, count
  scenarios.json     # Private Scenario[] definitions (never exported or returned by /api/scenarios)
```

## Integrity & Credential Verification
- `scenariosSha256 === sha256(utf8(scenarios.json))`
- `credentialSignatureSha256 === sha256("${credentialId}:${scenariosSha256}:private-holdout-v1")`
- Tampering with `scenarios.json` or `manifest.json` invalidates the holdout pack cleanly without crashing the server.

## Export Redaction Contract
- `GET /api/scenarios` NEVER serves private holdout items.
- `GET /api/runs/:id/report/export` and `GET /api/runs/:id/export` run `redactPrivateHoldoutPayload(...)`, stripping prompts, hidden tests, reference solutions, raw candidate/judge outputs, and any occurrence of registered `canaryTokens` while preserving aggregate scores and `contaminationReport` (`publicMean`, `privateMean`, `contaminationGap`).
