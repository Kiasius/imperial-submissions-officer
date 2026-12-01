# Desktop migration audit

## Scope and conclusion

The existing application is a React/TypeScript modular monolith deployed through Vinext to a private Cloudflare Worker with D1 persistence. Its domain model and most product behavior are suitable for a local desktop application. The authenticated tracking execution environment is not.

The desktop refactor therefore preserves the existing UI, database vocabulary, parser modules, reconciliation rules, manual corrections, paper/submission identity, duplicate review, import/export, and status history. It adds a local runtime around those assets instead of rewriting them.

## Existing architecture

- **UI:** React 19 client application in `app/tracker-app.tsx` with dashboard, paper-level current state, submission detail, complete status history, deadlines, correspondence, merge review, journal management, connection controls, and JSON/CSV backup.
- **HTTP boundary:** App Router handlers under `app/api` validate input and call the server store.
- **Domain orchestration:** `lib/server/store.ts` owns D1 transactions, projections, status-event reconciliation, manual override precedence, imports, merges, tracking runs, and notifications.
- **Database:** SQLite-compatible D1 schema in `db/schema.ts`, SQL migrations in `drizzle`, and idempotent compatibility/repair logic in `lib/server/runtime-schema.ts` and `lib/server/store.ts`.
- **Tracking:** platform parsers/adapters under `lib/tracking`; browser-assisted page capture converges on the same status-event reconciliation used by server-side checks.
- **Identity:** host authentication scopes an optional self-hosted web instance. ORCID is a separate identity/metadata integration and is not a journal authentication source.
- **Scheduling:** due checks run when `/api/dashboard` is loaded and while the browser dashboard remains open. There is no independent local background process.

## Existing behavior to retain

1. `Manuscript/Paper -> many Submissions -> many StatusEvents`.
2. Separate submission, journal status, first-detected, last-detected, and last-checked dates.
3. Raw and normalized platform status values.
4. Observation deduplication and later journal-date upgrades.
5. Manual field and Timeline corrections that survive automatic refresh.
6. ScholarOne revision-ID canonicalization such as `.R1` without creating another paper.
7. Rejection and cross-journal resubmission history.
8. Conservative duplicate suggestions plus explicit merge/keep-separate decisions.
9. SNAPP, ScholarOne, Editorial Manager, Research Square, generic URL, and manual parsers/fallbacks.
10. Lossless JSON backup with credential material excluded.

## Why authenticated tracking currently fails

The Worker/server adapters can submit traditional forms and retain a bounded cookie jar, but they cannot provide the browser environment required by modern journal systems:

- no visible window in which the owner can complete SSO, ORCID sign-in, MFA, CAPTCHA, or browser verification;
- no application-owned persistent Chromium profile that survives process restarts;
- no access to client-rendered state that appears only after interactive navigation;
- no safe way to reuse the owner's normal browser profile;
- cloud scheduling is coupled to dashboard requests rather than a continuously available local scheduler;
- server-side redirects can resemble loops because the server cannot complete the interactive authentication step.

This is an execution-environment limitation, not primarily a parsing limitation.

## Desktop framework decision

Use **Electron** with the existing React/TypeScript renderer.

Electron is selected because it provides, in one compatible runtime:

- application-managed persistent Chromium partitions;
- visible login windows and hidden/background collection windows using the same partition;
- macOS Keychain-backed `safeStorage` for small local secrets;
- Node access for SQLite, migrations, filesystem backups, and a local scheduler;
- direct reuse of the existing TypeScript parsing and reconciliation modules;
- a practical signed `.app`/DMG packaging path.

Tauri would reduce binary size, but would introduce a Rust command layer and a second browser-automation integration while the existing product, parsers, actions, and tests are TypeScript. A Swift rewrite would discard substantially more working code without improving the central session problem.

## Target boundaries

```text
Electron renderer (existing React UI)
        |
        +-- context-isolated preload bridge
        |
Electron main process
        +-- local API/action dispatcher
        +-- SQLite database + migrations
        +-- Connector Manager
        |      +-- per-platform navigation
        |      +-- existing parsers
        |      +-- existing reconciliation/store
        +-- Browser Session Manager
        |      +-- persist: profile partitions
        |      +-- visible interactive login
        |      +-- hidden authenticated collection
        +-- local scheduler
        +-- structured sync logs
        +-- macOS safeStorage
```

Authentication and extraction remain separate. A browser profile can be connected, login-required, expired, failed, unsupported, or never configured independently of whether a parser can understand a particular page.

## Migration strategy

- The cloud D1 database is never deleted or modified by installing the desktop application.
- The desktop database is stored under `Application Support/Submission Manager/submission-manager.sqlite`.
- Existing JSON backups import through the same owner-scoped import logic; IDs and historical events are retained.
- Desktop-only connection/session metadata is stored in additive tables and never exported with browser cookies.
- Existing status-event repair migrations run idempotently on the local copy.
- Browser profiles live under Electron's application data directory and are not copied into backups or uploaded.

## First end-to-end connector

The desktop runtime uses one common authenticated-browser connector foundation, with Research Square as the first complete discovery/detail flow because its My Articles and Peer Review Timeline model exercises account discovery plus rich historical events. ScholarOne, SNAPP, and Editorial Manager use the same session manager and retain their existing platform-specific parsers and identity rules.

## Known verification boundary

Automated tests can verify local database migration, profile reuse configuration, authentication-state transitions, page-capture parsing, deduplication, scheduler claiming, and renderer behavior. A real third-party session can only be proven after the owner completes that platform's normal interactive login. MFA and CAPTCHA are never bypassed.
