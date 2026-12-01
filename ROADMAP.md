# Roadmap

## Desktop foundation — implemented in v0.1.0

The React product now runs as a local macOS Electron application with local SQLite, additive migrations, persistent per-account browser partitions, visible manual login, background reuse of authenticated sessions, explicit authentication state, an Accounts screen, structured sync logs, process-owned scheduled jobs, bounded retry/backoff, and merge-safe web-backup import. ScholarOne, Editorial Manager, Springer Nature SNAPP, Taylor & Francis, MDPI, Research Square, and SSRN share the same session layer while retaining their platform-specific parsers and canonical identity rules.

**Verified locally:** TypeScript type checking, ESLint, web production build, offline multi-timezone core unit tests, desktop runtime/integrity tests, rendered HTML contract tests, desktop renderer/main/preload builds, and a forensically verified ad-hoc signed macOS `.app` release archive.

**Distribution remaining:** Apple Developer ID signing, hardened runtime entitlements, notarization, release-channel updates, and user-operated live login/sync verification across additional publisher themes. Real MFA/CAPTCHA/SSO behavior cannot be certified by fixtures and is intentionally not automated around.

## Phase 1 — usable core

**Scope:** private identity gate, ORCID integration boundary, manuscripts, journals, submissions, immutable status history, deadlines, dashboard, manual updates, tracking URL storage, search/filter, correspondence text, and JSON/CSV export.

**Acceptance criteria:** records survive reloads; all queries are owner-scoped; one Paper can contain multiple journal Submissions; a status change appends history rather than creating a record; submission/status/check dates remain distinct; deadlines show urgency; exports contain provenance; tests, type checks, lint, migration generation, and production build pass.

**Current-state projection implemented:** each Paper has one inferred or manually selected current Submission; all dashboard counts and filters use that projection. Dynamic workflow filters, manual correction precedence/reset, shared journal-site configuration, notification access, and existing-data repair are complete.

**External activation:** ORCID login becomes active after the owner supplies registered client credentials and an exact HTTPS callback. It must not block the private single-user core.

## Phase 2 — generic tracking

Public URL inspection, safe outbound-request policy, platform detection, scheduled checks, backoff, tracking logs, status-change notifications, and visible availability state. No authenticated scraping.

**Implemented:** SSRF-aware public URL policy, bounded HTML metadata retrieval, redirect revalidation, platform fingerprints, conservative normalization, on-demand checks, durable tracking runs, change/attention notifications, visible diagnostics, and retry timestamps with exponential backoff.

**Implemented for the personal dashboard:** per-source intervals are configurable and due checks run automatically while the dashboard remains open. An immediate manual check remains available.

**Desktop:** scheduled checks run independently of the dashboard while the application process is open and resume overdue work after restart. An always-on launch agent is intentionally not installed. The web companion still requires an external host scheduler for checks while its dashboard is closed. Notification deduplication and operational rate-limit telemetry remain.

## Phase 3 — one adapter

**Implemented experimentally:** Editorial Manager publication detection, one-time Author credential verification, standard Author-folder discovery/import, encrypted session storage, reusable account synchronization, session expiry handling, per-submission account selection, selectable intervals, scoped status parsing, exact-ID automatic reconciliation, fixtures, and failure logging for any publication-scoped Editorial Manager portal.

**Additional adapter implemented:** ScholarOne standard Author-account verification, Author Center, Submitted Manuscripts, Manuscripts with Decisions and revision-folder navigation, import, encrypted session reuse, canonical base/revision manuscript-ID checks, rejection retention, status-date persistence, and sanitized fixtures. SSO/MFA/CAPTCHA/browser-verification variants remain user-action fallbacks.

**Remaining before SUPPORTED:** repeated live checks across more publication themes, authenticated sanitized fixtures supplied by account owners, access review, and parser monitoring for both Editorial Manager and ScholarOne.

## Phase 4 — additional adapters

ScholarOne authenticated dashboard synchronization and Springer Nature Snapp direct-link/history-dialog scanning are now implemented. Same-platform legacy duplicates are migrated automatically; cross-journal candidates use explicit merge/keep-separate review. SAGE, additional Elsevier configurations, other Springer Nature systems, and OJS remain sequential additions. Each adapter graduates independently through MANUAL ONLY → EXPERIMENTAL → SUPPORTED.

## Phase 5 — researcher productivity

File uploads, email and decision-letter extraction with confirmation, revision tasks, sample-size-aware analytics, journal outcome history, ORCID publication reconciliation, and optional Zotero integration.

## Assumptions to resolve

1. Is this permanently single-user, or should household/research-group sharing be planned?
2. Which timezone should deadline cutoffs use per journal?
3. Should attachment bytes remain local/device-owned or use encrypted cloud object storage?
4. Which additional Editorial Manager and ScholarOne publication themes need sanitized status-page fixtures from contributors?
5. Which ORCID scopes are genuinely needed beyond `/authenticate` and public reads?
6. What retention and deletion policy applies to correspondence and exported backups?
7. Are email notifications required in Phase 1, or are private in-app notices sufficient?
