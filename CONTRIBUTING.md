# Contributing to Imperial Submissions Officer

Thank you for your interest in improving Imperial Submissions Officer.

## Licensing Notice for Contributors

This repository is governed by a strict **Non-Commercial Source-Available License** ([LICENSE](./LICENSE)), Copyright © 2026 Keping Ruan (阮柯平) (also known as Kiasius Reis).

By submitting a pull request or patch to this repository, you confirm that:

1. Your contribution is your original work (or you have full authority to submit it).
2. You grant Keping Ruan (阮柯平 / Kiasius Reis) a perpetual, worldwide, irrevocable, royalty-free right to incorporate, maintain, and distribute your contribution as part of Imperial Submissions Officer under the repository's license terms.

## Privacy and Copyright Rules for Issues and Pull Requests

- **Never** include real personal manuscript titles, unpublished paper IDs, SNAPP UUIDs, SSRN author `partid`s, personal target journal portfolios, cookies, passwords, or local `/Users/<name>` paths in bug reports, screenshots, or test fixtures.
- **Never** commit proprietary third-party journal ranking databases (such as Clarivate JCR exports or XR-Scholar tables) or unofficial third-party mirror links.
- All unit test fixtures must use strictly fictional manuscript titles, fictional journal names, synthetic IDs (e.g., `DEMO-26-1001`, `11111111-1111-4111-8111-111111111101`), and fictional author names.

## Local Development Setup

Requirements: Node.js `>= 22.13.0`, npm, and Xcode Command Line Tools on macOS.

```bash
npm ci
npm run desktop:start
```

## Verification Checklist Before Opening a PR

All checks run completely offline:

```bash
npx tsc --noEmit
npm run lint
TZ=UTC npx tsx --test tests/*.test.ts
TZ=America/New_York npx tsx --test tests/*.test.ts
TZ=Pacific/Kiritimati npm run desktop:test
npm run build
node --test tests/rendered-html.test.mjs
npm run desktop:build
```

## Engineering Guidelines

- **Respect publisher boundaries**: connectors must never bypass CAPTCHAs, Cloudflare challenges, MFA/2FA, paywalls, or rate limits.
- **Preserve verified dates**: never substitute polling/detection timestamps for publisher-supplied status dates, and never fabricate `0d` turnaround metrics when a decision date is missing.
- **Manual edits win**: automatic synchronization must preserve manual field overrides and user-edited status events.
- **Add regression tests**: parser fixes, analytics changes, and connector improvements should include offline unit tests in `tests/` or `desktop/tests/`.
