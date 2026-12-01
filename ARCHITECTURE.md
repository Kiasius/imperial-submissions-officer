# Architecture

## Decision summary

The primary product target is a local macOS Electron application. It reuses the React/TypeScript UI, SQLite-compatible domain model, parser modules, reconciliation rules, and import/export workflows while running authenticated execution inside an application-managed local browser session layer. The optional self-hosted web companion remains a lightweight migration/backup interface and does not receive local browser profiles.

See `DESKTOP_AUDIT.md` for the pre-refactor architecture analysis, failure modes, framework decision, and migration boundary.

Imperial Submissions Officer is a privacy-conscious modular monolith. The web UI, server-side workflows, relational persistence, identity boundary, import/export, and adapter orchestration live in one application. Publisher adapters are modules behind a stable contract, not external services and not UI-specific scrapers.

The optional web companion uses Vinext (the Next.js App Router-compatible runtime), TypeScript, React, Drizzle, and Cloudflare D1/SQLite. The primary desktop target uses Electron, the same React application, local SQLite, persistent Chromium partitions, macOS `safeStorage`, and a process-owned scheduler. PostgreSQL remains a possible future choice for self-hosted deployments, not a requirement for the local desktop product.

## Boundaries

- **Identity:** private host identity protects the deployed personal instance. ORCID OAuth is a separate application-identity module and becomes authoritative once an ORCID client, exact HTTPS callback, and encryption key are configured.
- **Core domain:** Papers (`manuscripts`), journal-specific Submissions, immutable submission Status Events, deadlines, messages, attachments, and paper-level timeline events.
- **Tracking:** adapter registry, adapter contract, tracking sources, credentials, runs, and confidence-aware reconciliation.
- **Account synchronization:** authenticated Editorial Manager connections discover journal-scoped Author folders. Browser-verified ScholarOne and SNAPP scans import only visible structured page data after the user signs in on the publisher site; no cross-origin password or cookie sharing is required.
- **Delivery:** dashboard, manual workflows, search, export, and in-app notifications.
- **Desktop runtime:** context-isolated IPC, additive local schema, persistent per-account browser partitions, structured sync logs, and independently scheduled connectors. ScholarOne/Editorial Manager partitions are bound to the exact hostname plus journal site/publication code; Taylor & Francis identities use distinct account partitions plus explicit account-to-Submission ownership links. Cross-site navigation is rejected, and Cookie/DOM-storage changes are flushed per partition.
- **Blobs:** file metadata is relational; file bytes belong in object storage. Phase 1 exposes metadata and correspondence entry, not unimplemented uploads.

## Invariants

1. A manuscript and a submission are different records.
2. One Paper may have many journal Submissions; one Submission may have many statuses. A status change never creates another Paper or Submission.
3. Genuine status transitions append events. A user may correct an imported event in place; the manual value and latest automatic value are stored separately so refresh cannot undo the correction and the user can restore the imported value.
4. Submission date, publisher status date, and tracker detection/check time are independent fields.
5. Raw platform language is never overwritten by normalization.
6. Every owned query is scoped by `owner_user_id` on the server.
7. A low-confidence automatic observation cannot replace a user-confirmed manual status without confirmation.
8. Deleting an adapter or losing a session cannot delete domain history.
9. Secrets are references or ciphertext, never plaintext logs or UI fields.
10. A Paper's dashboard state comes from its explicit current Submission. Historical rejection does not make a later resubmitted Paper currently rejected.
11. Journal, platform, and platform-site/connection are separate concepts. A manually confirmed site-to-journal mapping is reused by later imports.

## Request flow

```text
browser -> server route/action -> ownership + validation -> domain service
        -> D1 transaction -> status event / notification / audit event

dashboard due-check loop -> adapter registry -> tracking run -> reconciliation
                    -> unchanged: last checked only
                    -> exact reliable change: append status event + notify
                    -> ambiguous change: request review
                    -> failure: preserve data + backoff + visible diagnostic
```

## Tracking execution responsibility

- **Website backend:** public tracking URLs and the existing bounded traditional-form connectors. It never receives a browser cookie and stops at MFA, CAPTCHA, SSO, or browser verification.
- **Local App:** persistent signed-in browser profiles, background collection, and local scheduling. It passes structured visible-page observations into the shared parser and store; connectors do not write domain tables directly.
- **Website browser scan:** the signed-in browser captures only visible structured fields for ScholarOne, SNAPP, Editorial Manager, Taylor & Francis, MDPI, Research Square, and SSRN. The website imports that payload through the same parser, normalization, timeline reconciliation, paper matching, and merge logic used by the App.
- **Future browser extension:** may guide or trigger the same user-authorized browser scan, but does not become a credential store or bypass an interactive login boundary.

## Architectural risks

| Risk | Control |
| --- | --- |
| Publisher HTML changes | Selectors and parsers exist only inside versioned adapters with fixtures. |
| Access terms, MFA, CAPTCHA | No bypass. Prefer public URLs/APIs, then permitted browser sessions, otherwise manual tracking. |
| Status ambiguity | Store raw and normalized values, source, rule, and confidence. Require confirmation for weak observations. |
| History corruption | Append-only events, foreign keys, transactional projections, exports, and audit entries. |
| Duplicate scraper rows | Platform/account/canonical-ID identity, idempotent migration, alias preservation, and manual cross-journal merge review. |
| Credential disclosure | Web Crypto encryption with key rotation; redact logs; no password collection. |
| OAuth account takeover | Exact redirect URI, state and nonce validation, secure cookies, server-side token exchange. |
| Small-sample analytics | Minimum sample thresholds and visible denominators before displaying rates. |
| SQLite concurrency ceiling | Appropriate for a personal app; retain a PostgreSQL port path for multi-user use. |

## Confirmed vs experimental

- **Supported in Phase 1:** private dashboard, durable manual records, status history, deadlines, correspondence text, search/filter, JSON/CSV export, tracking URL storage.
- **Configuration-gated:** ORCID OAuth; production credentials and the final HTTPS callback are external prerequisites.
- **Supported browser-assisted paths:** configured ScholarOne journal listings (`https://mc.manuscriptcentral.com/<journal-code>`) and SNAPP `submission-details` pages. Exact platform submission-ID matches reconcile automatically; uncertain matches remain non-authoritative.
- **Experimental:** generic public metadata and publication-scoped server-side account adapters where publisher themes vary.
- **Manual only:** every journal platform until its adapter passes fixtures, contract tests, live health checks, and legal review.
Preprint providers form a UI/domain category, not a shared scraper. Research Square keeps its own authentication, discovery, parsing, and external identity rules; future arXiv or other providers should add separate adapters behind the same category. A Research Square account record may carry preprint evidence, publisher-integrated peer-review evidence, or both, so **My Articles** is only a discovery index and every private article timeline is scanned separately. Journal submissions remain `Paper → Submission → StatusEvent`; explicit preprint versions link to the Paper without being misrepresented as a journal attempt.
