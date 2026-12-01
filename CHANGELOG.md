# Changelog

All notable changes to Imperial Submissions Officer are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [0.1.0] - 2026-12-01

Initial public non-commercial source-available release for macOS (Apple Silicon `arm64`).

### Added

- **Local-First Academic Workbench**: three-tier data model (`Paper -> multiple Submissions -> timestamped Status Events`) backed by a local SQLite database with `0600` file permissions, full JSON/CSV backup and restore, and a 3-paper fictional first-run demo workspace on empty installations (skipped automatically on existing databases and never recreated after deletion).
- **Managed Browser Connectors**: per-account and per-journal isolated Chromium partitions with optional Keychain / Electron `safeStorage` credential encryption (with non-fatal startup fallback when Keychain access is denied) for:
  - ScholarOne Manuscripts (Author Center, Submitted Manuscripts, Manuscripts with Decisions, `.R1`/`.R2` revision identity canonicalization)
  - Editorial Manager / Elsevier (subframe-aware settling for `default2.aspx` async `iframe#content`, `mainpage.html` welcome-page login detection, active and decision folder scanning)
  - Springer Nature SNAPP (reusable account across direct manuscript UUIDs, client-rendered Show history extraction, routine skip of terminal records)
  - Taylor & Francis Submission Portal (multi-account isolation and audit-log extraction)
  - MDPI SuSy, Research Square (private peer-review timeline separate from public preprint citation dates), and SSRN
- **Offline Submission Analytics**:
  - Peer-review funnel separating confirmed desk rejections, post-review rejections, and stage-unrecorded historical rejections
  - Turnaround medians (overall decision, desk reject, first reviewed decision, acceptance) using verified publisher dates only
  - Active wait distribution with 12-week long-wait thresholds and 2-month follow-up grace windows
  - Monthly submission, post-review revision, and decision cadence chart
  - Offline portfolio breakdowns for user-provided **JCR** and **XR-Scholar (新锐期刊分区表)** local JSON catalogues, including Top journal tracking and interactive drilldowns for `ESCI` / `SSCI` / `AHCI` / `SCIE` and `Unclassified` journals (example templates provided under `examples/`; no proprietary third-party ranking databases are bundled)
- **Locale-Aware UI**: automatic English / Simplified Chinese switching for XR-Scholar partition labels and analytics drilldowns based on macOS system language.
- **Resource & Storage Efficiency**: 3-minute idle eviction for hidden background sync renderers, startup partition cache trimming and orphan removal, bounded per-account sync logs, and SQLite indexing.
- **Release & Compliance Infrastructure**: strict Non-Commercial Source-Available `LICENSE`, `NOTICE`, `ASSETS_LICENSE.md`, complete upstream `third-party-licenses/` notices (Electron, Chromium, Apache-2.0, MIT), `SECURITY.md`, offline multi-timezone unit test suite, GitHub Actions CI, and isolated `/tmp` staging release packager with SHA-256 checksums, stripped unused macOS privacy plist entries, and zero-leak forensic verification.
