# Failed-form release trials

The fixture submits a weekly digest preference. Its broken handler reads an obsolete field name and responds with HTTP 422. The fixed handler accepts the submitted field and returns 200. Both serve the same HTML.

## Reproduce

Use Node 22 and an installed Chrome or Edge. Set `OPENGRAVITY_CHROME_PATH` if the executable is elsewhere.

```sh
npm ci --prefix server
npm run build
npm test
npm run test:release
npm ci --prefix scripts/benchmark
node scripts/bench-browser.cjs
```

The release smoke test packs the project, installs the tarball in a fresh directory, drives two trusted browser clicks and exports the observed interaction. It installs Playwright Test in a separate temporary project and runs the same file against both fixture modes. It checks the red run's assertion message, so a missing browser or a broken selector cannot count as a successful bug reproduction. Temporary artifacts are printed at the end for inspection.

## What went wrong during testing

| Trial | Observation and outcome |
| --- | --- |
| Package install | The root manifest lacked runtime dependencies and Git ignored compiled output. Added production dependencies, a build before packaging and a file allowlist. Tested the installed CLI outside the checkout. |
| Control names | The first export called the Save button “Weekly digest” after reading a neighboring label. Replaced that guess with the button's accessible name. The same issue affected semantic button lookup in the relay and was corrected there too. |
| Reproduction | A real browser recorded the checkbox and Save button. The failure summary contained POST and 422. Playwright failed on “Could not save preferences” and passed after switching the server handler. |
| Playwright MCP comparison | The pinned version expects a target reference and sometimes writes post-click snapshots to a file. The benchmark uses the references from its explicit inspection, then checks the checkbox state and message in its final snapshot. |
| Hosted runners | Downloaded Chrome could not acquire its sandbox on Ubuntu. The Linux job uses the system browser. A Windows run reached the fixture before the input appeared. Navigation now checks the new document loader and the demo waits for its first field. |
| Distribution | The release tarball installs through GitHub. The npm registry requires separate publisher authentication. |

## Five-step protocol benchmark

The benchmark starts a fresh browser profile for each implementation, opens the same local fixture, inspects its controls, enables the digest, submits and reads the failure. It checks observed state and counts the initial tool catalog once. It tokenizes serialized tool requests and returned content with o200k_base. Each lean call includes an exact-name schema lookup. All three paths use predetermined tool names. No model chooses actions in this trial. A client that defers loading schemas or reuses previous lookups will have different costs.

| Implementation | Initial catalog tokens | Interaction tokens | Total | Calls after listing |
| --- | ---: | ---: | ---: | ---: |
| OpenGravity full | 6,350 | 403 | 6,753 | 5 |
| OpenGravity lean | 224 | 1,652 | 1,876 | 10 |
| Playwright MCP 0.0.86 | 4,572 | 855 | 5,427 | 5 |

These measurements cover one cold session. The raw output includes per-step timings, but browser startup and connection paths differ, so those times do not establish a speed ranking. See [raw results](benchmark-results.json).

## Recording your form

Run `opengravity record-test start` on the intended tab. Interact with the form and stay on the same document, then run `opengravity record-test export --expect "Preferences saved" --out preferences.spec.cjs`. Supply the full test URL through `OG_TEST_URL` when running Playwright. Labeled text fields use numbered `OG_INPUT_1` variables for synthetic values. The exporter supports native checkboxes, labeled text fields and named buttons, and asserts on a single status region. It rejects unsupported captured actions. Review control names and your expected message before sharing the test.

The failure summary observes same-origin fetch responses in standalone mode. An extension's isolated JavaScript world can prevent it from seeing page fetch calls. Navigation resets a recording. Existing output files are protected from overwrite.

