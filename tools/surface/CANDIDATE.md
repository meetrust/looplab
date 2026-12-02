# Tight Surface v2.8.0 surface contract and P2 provenance

The `v2.8.0` Git tag marks the formal release. The P2 Green commit below pins the source that passed independent acceptance and consumer integration.

| Contract part | Version |
| --- | --- |
| npm package (release source) | `2.8.0` |
| npm package (fixed P2 Green source) | `2.8.0-candidate.0` |
| Surface engine | 1.1.0 |
| Rule set | 3 |
| Fixture set | 3 |
| Raw engine output schema | 2 |
| Strict CLI envelope schema | 1 |

## Fixed source

| Reference | Commit |
| --- | --- |
| v2.7.0 release | `36bda3aff99758fa5a70d9b6990b66586c2061db` |
| PR #3 original candidate | `ab5b4a80e4828572920c2c598c014f7a0bf517b3` |
| P1 Red | `853fbbfb4b561ec82edbd960ff2d49f7a8579788` |
| P1 Green and P2 implementation baseline | `aede01d75bea0f8f872e3e5c45102e4acefba1f3` |
| P2 Red, with frozen contract tests and the P1 engine | `e7afd49917bbab4bdd659b66d598bc7a0b432f78` |
| P2 Green | `46c13b42af98112a97bf7713cae24600879336fd` |

To reproduce P2 acceptance or consumer integration, take the contract from P2 Green. For the formal release, take it from the `v2.8.0` tag once created. Copy the files listed in the selected commit’s `manifest.json`, plus that manifest itself. Verify each file against the recorded SHA-256 before running the browser adapter. Record the repository, full commit, engine version, rule set, fixture set, raw schema and the manifest and engine hashes in the consumer lock. Use the same engine bytes with `scan({root, mode: "strict", required})` and compare every fixture to `golden.json` using `normalize()`. Use raw fields for node identity, per-instance Required, scope status, visibility and diagnostics. The Tight Surface contract has generic rules for all adapters.

## Migration from raw schema 1

- Use `options.root` for the submitted selector and `scope.id` for the actual document-unique root locator. A combined selector selects the first match in document order. Relative candidate IDs still belong to one scope. Use `nodeSelector` or the explicit member selectors to target DOM instances, including instances with repeated labels.
- Use `scopeStatus` for a scope itself and inspect all `scopes`. The top-level `status` aggregates descendants. An engine `pass` alone does not establish that each required scope passed the strict gate.
- Use `coverage.requiredMissing` to identify each omission by input selector, reason and instance when present. The same Required selector may produce several omissions in different scopes.
- Use `rect` for effective visible geometry and `rawRect`, `clipper` and `clips` to inspect clipping. Audit Attached decisions through `exemptions` and actual control checks through `controlPairs` and `coverage.executedRules`. The normalized Golden keeps its previous format.
- Update expectations for the approved D-04 and D-09 behavior changes. For example, a declared 23px gap against a 24px semantic floor now fails, and a checked 6px control pair can produce `pass`.
- Check actual keyboard focus in each product state. The geometry result covers the measured rows or surface boxes.

## Strict CLI

```sh
python3 tools/page_check.py http://localhost:5173/ \
  --strict-surface --surface-root main --theme day,night \
  --widths 1440,390,320 --coverage surface-coverage.json --json
```

The default root passed by the CLI is `main`. Pass `--surface-root` to select another scope. The literal default `main` includes visible same-document Portal dialogs. Use repeatable `--surface-required SELECTOR` for surfaces that must participate. With no requested theme the scanner records the document's actual theme as present, or `null` if absent.

Each requested theme and width has its own view with actual theme, scope statuses and raw scan. Exit 0 requires all scopes to pass, or explicit N/A acceptance supported by measured scope coverage. For an intentionally inapplicable view, pass `--allow-surface-na REASON` with the applicable rationale. N/A remains N/A in every report. Fail, blocked, review, theme mismatch, unapproved N/A and fallback results fail the gate. Invalid CLI arguments exit 2. The compatibility invocation keeps the FAIL-only exit behavior and six-field `--json` findings list. Legacy `--coverage` now has envelope `schemaVersion: 2`. It keeps `engineVersion`, `engineSha256` and `scans`. Migrate any assumed default theme to the actual nullable `theme`, use `themeRequested` for the request, and read the raw result as schema 2.

## Reproduce the portable contract

```sh
python3 -m pip install -r tools/surface/requirements.txt
python3 -m playwright install chromium webkit
npm ci
npm run check
python3 tools/surface_contract_test.py --browser chromium --out chromium.json --raw-out chromium-raw.json
python3 tools/surface_contract_test.py --browser webkit --out webkit.json --raw-out webkit-raw.json
```

The Chromium and WebKit runs use the same fixtures, normalized Golden and raw assertions. Refer to the independent acceptance report for exact browser versions, results and the fixed source hashes.
