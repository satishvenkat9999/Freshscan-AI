# FreshScan test fixtures

The sample MP4 fixtures were intentionally excluded from the public release because they could not be confidently verified as free of faces/personal/private content in this environment.

Missing from public snapshot (kept in original local project only):
- `backend/test/fixtures/fruit-fresh.mp4`
- `backend/test/fixtures/fruit-bad.mp4`
- `backend/test/fixtures/fruit-multiview.mp4`

Impact:
- Default backend tests (`npm test`) do NOT depend on these files.
- Live E2E scripts that reference them: `backend/test/m4.e2e.live.js`, `backend/test/m5.e2e.live.js` (and `backend/test/e2e.live.js` uses `FIXTURE_DIR`).

Safe replacement:
- Record your own non-sensitive produce-only clips (no faces, people, documents, or PII) with the same names under `backend/test/fixtures/` before running live E2E scripts.
