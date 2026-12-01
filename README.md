<p align="center">
  <img src="./desktop/assets/app-icon.png" alt="Imperial Submissions Officer" width="96" height="96" />
</p>

<h1 align="center">Imperial Submissions Officer</h1>

<p align="center">
  A local-first macOS desktop tracker for academic manuscript submissions, peer-review timelines, follow-up windows, and offline journal ranking analytics.
</p>

<p align="center">
  <a href="./README_CN.md">简体中文</a> ·
  <a href="#supported-platforms">Supported Platforms</a> ·
  <a href="#installation">Installation</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/Kiasius/imperial-submissions-officer/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Kiasius/imperial-submissions-officer/ci.yml?branch=main&style=flat-square&label=CI" /></a>
  <img alt="macOS Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon%20(arm64)-0f172a?style=flat-square&logo=apple&logoColor=white" />
  <img alt="Local SQLite" src="https://img.shields.io/badge/Storage-Local%20SQLite-16887f?style=flat-square" />
  <img alt="Idle CPU" src="https://img.shields.io/badge/Idle%20CPU-0.0%25%20median-28CD72?style=flat-square" />
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/License-Non--Commercial%20All%20Rights%20Reserved-b91c1c?style=flat-square" /></a>
</p>

All data stays in a local SQLite database on your Mac. There is no cloud account, no telemetry, and no hosted server.

## Why It Exists

Managing multiple active papers across ScholarOne, Editorial Manager, Springer Nature SNAPP, Taylor & Francis, MDPI, Research Square, and SSRN usually means juggling dozens of tabs and spreadsheets, losing exact journal event dates, or misreading long waiting periods.

Imperial Submissions Officer models the actual academic lifecycle (`Paper -> multiple Submissions -> timestamped Status Events`) in one local workbench:

- **Journal event dates stay distinct from check dates**: polling timestamps never overwrite publisher status dates or distort turnaround metrics.
- **Manual edits take precedence**: user-corrected titles, dates, or statuses survive future automatic syncs.
- **Multi-journal resubmission history**: desk rejections, post-review rejections, revisions, and transfers remain linked under one paper record.
- **Built-in offline analytics**: turnaround medians (desk reject, first reviewed decision, acceptance), waiting distribution with 2-month follow-up grace periods, monthly submission/decision cadence, and portfolio breakdowns across user-provided local **JCR** and **XR-Scholar (新锐期刊分区表)** catalogues, including interactive drilldowns for ESCI and unclassified journals.

## Supported Platforms

| Platform | Authentication & Session Isolation | Notes |
| --- | --- | --- |
| **ScholarOne Manuscripts** | Per-journal isolated Chromium cookie partition | Scans Author Center, Submitted Manuscripts, Manuscripts with Decisions, and revision rounds (`.R1`, `.R2`) |
| **Editorial Manager / Elsevier** | Per-publication isolated partition | Handles `default2.aspx` async `iframe#content`, Author Main Menu, active and decision folders |
| **Springer Nature SNAPP** | Shared Springer Nature account across direct submission UUIDs | Opens client-rendered status history dialogs; skips terminal/rejected manuscripts during routine account-wide syncs |
| **Taylor & Francis Submission Portal** | Supports multiple independent accounts | Reads `rp.tandfonline.com` dashboard and audit logs; binds records strictly to the owning account |
| **MDPI SuSy** | Isolated account partition | Reads all manuscript status tables while preserving missing decision dates instead of fabricating `0d` durations |
| **Research Square** | Isolated account partition | Tracks private peer-review timelines and public preprint citation dates separately from journal records |
| **SSRN** | Isolated account partition | Tracks My Papers abstract IDs, creation dates, and last-updated dates |

The app never bypasses CAPTCHAs, Cloudflare checks, MFA, or paywalls, and never auto-accepts optional tracking cookies. When a portal requires interactive verification or cookie consent, background sync pauses cleanly and marks the account `LOGIN_REQUIRED` so you can sign in inside the managed browser window. Users are solely responsible for complying with each publisher's Terms of Service.

## Measured Resource Footprint

Measured on Apple Silicon macOS (Electron 43, Node 22/26, 20 configured publisher accounts, 42 stored submissions; physical footprint / RSS sampled across the Electron process tree):

| Metric | Condition | Measured Value |
| --- | --- | --- |
| CPU usage | Idle (main window open, 120s sample) | `0.22%` mean (`0.00%` median) |
| Idle wakeups | Idle (120s sample) | `0.00 / s` |
| Resident memory (RSS) | Steady idle (background renderers reclaimed after 3 min) | `~230–310 MB` |
| Peak process-tree memory | Active multi-account sync (`physical footprint` / total `RSS`) | `~457 MB` physical / `~547 MB` total RSS |
| SQLite database size | Default `40` retained sync logs per account (post-vacuum) | `~1.6–2.0 MB` |

Hidden background sync windows flush cookies and storage and are automatically destroyed 3 minutes after synchronization finishes. Sync logs are continuously capped at `40` entries per account.

## Requirements

- **Prebuilt Release**: macOS 13+ on **Apple Silicon (`arm64`)**. Intel (`x86_64`) Macs are not currently provided as prebuilt binaries and should build from source.
- **Build from Source**: Node.js `>= 22.13.0`, npm, and Xcode Command Line Tools (`xcode-select --install`) for native `better-sqlite3`.

## Installation

### Option 1: Prebuilt macOS Release (`arm64`)

1. Download the `Imperial-Submissions-Officer-v0.1.0-mac-arm64.zip` archive and `SHA256SUMS.txt` from [GitHub Releases](https://github.com/Kiasius/imperial-submissions-officer/releases).
2. Verify the download checksum:

```bash
shasum -a 256 -c SHA256SUMS.txt
```

3. Unzip the archive and move `Imperial Submissions Officer.app` to `/Applications`.

#### First-Launch Note (Unsigned / Ad-Hoc Signed Build)

Prebuilt releases are ad-hoc signed rather than Apple Developer ID notarized. On first launch, macOS Gatekeeper may warn that the app cannot be verified. To open it after verifying the SHA-256 checksum:

- **Terminal**:

```bash
xattr -cr "/Applications/Imperial Submissions Officer.app"
open "/Applications/Imperial Submissions Officer.app"
```

- **Or via System Settings**: attempt to open the app once, then go to **System Settings -> Privacy & Security** and click **Open Anyway**.

### Option 2: Build from Source

```bash
git clone https://github.com/Kiasius/imperial-submissions-officer.git
cd imperial-submissions-officer
npm ci
npm run desktop:start
```

To build a local macOS `.app` bundle (output sits in `release/mac-arm64/` on Apple Silicon or `release/mac/` on Intel):

```bash
npm run desktop:build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
# Apple Silicon:
codesign --force --deep --sign - "release/mac-arm64/Imperial Submissions Officer.app"
# Intel x64:
# codesign --force --deep --sign - "release/mac/Imperial Submissions Officer.app"
```

To build a clean, forensically verified release archive with `SHA256SUMS.txt`:

```bash
npm run desktop:release
```

## Interface Overview

- **Workbench (`Papers`)**: sortable and resizable columns (`Paper`, `Journal`, `Status`, `Status date`, `Days in status`, `Attempts`, `Last checked`, `JCR (2026)`, `XR-Scholar (2026)`), quick filters for action required, 12+ week waits, JCR quartiles, and XR-Scholar tiers/Top journals. First launch on an empty database preloads 3 clearly marked fictional demo papers (`SAMPLE-001`–`SAMPLE-003`) so you can explore every view immediately; deleting them permanently removes them and existing databases are never modified.
- **Submission Detail Drawer**: puts the **Status tracking** card (`Sync now`, `Open only`, `Open & update`) directly at the top, followed by 2026 JCR and 2026 XR-Scholar partition details, metadata, follow-up grace tracking, paper submission history, and newest-first status timeline.
- **Analytics (`Submission analytics`)**: peer-review funnel (separating confirmed desk rejections, post-review rejections, and stage-unrecorded historical rejections), decision turnaround distributions, waiting buckets, monthly cadence chart, JCR and XR-Scholar tier tables, and clickable drilldowns for `ESCI` / `SSCI` / `AHCI` / `SCIE` and `Unclassified` journals.
- **Localization**: UI labels for XR-Scholar partitions and analytics drilldowns automatically switch between English and Simplified Chinese based on the macOS system language.

## Local Data and Privacy

All user data is stored locally under `~/Library/Application Support/Submission Manager/` (directory mode `0700`, database mode `0600`):

- `submission-manager.sqlite`: manuscripts, submissions, status events, deadlines, correspondence, and bounded sync logs.
- `Partitions/`: isolated Chromium browser profiles per connected account (disposable caches are automatically trimmed at startup).
- `journal-catalogue.json` & `journal-review-times.json` *(optional, user-supplied)*: place your own local journal ranking and review-time reference files here to enrich analytics offline. No proprietary third-party ranking databases are bundled with this repository or its releases; see [examples/journal-catalogue.example.json](./examples/journal-catalogue.example.json) and [examples/journal-review-times.example.json](./examples/journal-review-times.example.json) for the schema.
- Saved credentials (optional) are encrypted via Electron `safeStorage` / macOS Keychain and are never exported in JSON/CSV backups.

See [SECURITY.md](./SECURITY.md) for the complete security boundary and network allowlist.

## Testing

All tests run offline without network access:

```bash
npx tsc --noEmit
npm run lint
npx tsx --test tests/*.test.ts
npm run desktop:test
npm run build
node --test tests/rendered-html.test.mjs
```

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) - module boundaries and data flow
- [DATABASE.md](./DATABASE.md) - SQLite schema and migration strategy
- [TRACKING_ADAPTERS.md](./TRACKING_ADAPTERS.md) - platform parser contracts and reconciliation rules
- [SECURITY.md](./SECURITY.md) - isolation model, credential encryption, and vulnerability reporting
- [CHANGELOG.md](./CHANGELOG.md) - release history
- [CONTRIBUTING.md](./CONTRIBUTING.md) - development workflow and contribution policy

## License and Copyright

Copyright © 2026 **Keping Ruan (阮柯平)** (also known as **Kiasius Reis**). All rights reserved.

This project is released under a strict **Non-Commercial Source-Available License** ([LICENSE](./LICENSE)).

- **Permitted**: viewing the source code, compiling/running the application locally for personal, individual academic research, or non-commercial evaluation, and using GitHub forks solely to submit pull requests back to this repository.
- **Prohibited without written permission**: any commercial use, hosted/SaaS operation, paid consulting or institutional production deployment, resale, sublicensing, unauthorized redistribution of source or binaries, and reuse of brand logos or icons.

See [LICENSE](./LICENSE), [NOTICE](./NOTICE), and [desktop/assets/ASSETS_LICENSE.md](./desktop/assets/ASSETS_LICENSE.md) for full terms, upstream open-source notices, and third-party trademark disclaimers.
