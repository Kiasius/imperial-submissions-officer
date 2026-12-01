# Tracking adapters

## Support matrix

The statuses below describe extraction maturity. In the macOS application, Research Square, ScholarOne, SNAPP, Editorial Manager, Taylor & Francis, and MDPI all run through a shared persistent-session connector: the user completes the real site login in a visible isolated browser profile, while platform-specific parsers and identity rules remain separate from authentication.

| Platform | Status | Notes |
| --- | --- | --- |
| Manual tracking | SUPPORTED | Safe fallback; status and deadlines are user-entered. |
| Generic tracking URL | EXPERIMENTAL | Safe public-page inspection, platform detection, explicit metadata extraction, diagnostics, and manual checks. It never uses journal credentials or silently promotes a detected status. |
| ScholarOne Manuscripts | SUPPORTED (desktop session / browser scan) | The local app assigns each exact journal site its own persistent Cookie/storage profile and scans Submitted Manuscripts, Manuscripts with Decisions, and revision folders. The web companion retains its visible-page scan fallback. |
| Editorial Manager / Elsevier | EXPERIMENTAL | Live Author-account validation, publication-wide Author-folder discovery/import, publisher submission/status dates, encrypted session tracking, exact submission-ID matching, and automatic history updates are implemented for publication-scoped `editorialmanager.com` URLs. Optional saved credentials use the macOS-encrypted credential store and never enter logs, exports, or manuscript records. |
| SAGE systems | MANUAL ONLY | Domain detection alone is not support. |
| Springer Nature Snapp | SUPPORTED (desktop session) | One persistent Springer Nature browser profile is reusable across direct `submission-details` URLs. The user completes staged email → continue → password login in the normal visible page; the connector returns to each direct URL and imports publisher-dated history exposed under Progress so far / Show history. |
| Research Square | SUPPORTED (desktop external-source account) | Uses `/home` My Articles only for discovery, then enters every private article detail page. It supports reusable macOS-encrypted credentials, conservatively matches existing Papers, and imports dated Peer Review Timeline, journal, version, preprint/non-preprint, and progress evidence. Ambiguous titles require a manual link. |
| SSRN | SUPPORTED (desktop external-source account) | Uses a persistent SSRN account session to scan every My Papers category. Imports Abstract ID, title, created/updated dates, public status/link, and metrics; an approved public paper becomes a Paper-level preprint event rather than a journal Submission. |
| Taylor & Francis Submission Portal | EXPERIMENTAL (desktop session) | Uses the live `rp.tandfonline.com` dashboard, excludes ORCID/institutional/SSO controls from normal credential login, scans My Articles and expanded detail controls, and imports ID, title, journal, status, charges, journal dates, active and rejected records. Multiple identities use independent persistent profiles; imported submissions are explicitly bound to the discovering account. Semantic table/card fixtures are covered; live portal variants still need field verification. |
| MDPI SuSy | EXPERIMENTAL (desktop session) | Scans Submitted Manuscripts categories including incomplete, processing, online, rejected, withdrawn and archived. Imports ID, journal, section/special issue, title, status and submission date; empty categories are valid. Co-authored discovery can reuse the same category walker later. |
| Other Springer Nature systems | MANUAL ONLY | Requires platform-specific access review. |
| Wiley | MANUAL ONLY | No credentials collected in Phase 1. |
| OJS | MANUAL ONLY | Version and journal configuration vary. |
| Custom / unknown | MANUAL ONLY | Preserve URL and allow manual updates. |

## Desktop connector boundary

`BrowserSessionManager` owns navigation and persistent sessions; `SubmissionPlatformConnector` owns platform discovery and extraction; the existing store owns matching, event reconciliation, manual-override precedence, and database transactions. A successful page read does not write directly to tables. Every scan converges on the same imported event log used by the global Status History and individual Submission Timeline.

Visible login windows and background collection windows use the same per-account `persist:` partition. For ScholarOne, the partition identity includes the journal hostname and site code (`<journal-code>`); opening another journal's URL in that account is rejected. Cookie and DOM-storage changes are flushed shortly after each navigation/change rather than waiting for application exit. Normal identity-provider redirect chains are allowed to complete; only repeated non-progress states, invalid/off-scope navigation, closed windows, or recognizable login pages produce structured authentication/navigation failures. An interactive monitor reads the current page without navigating away, so it does not interrupt sequential email/password forms.

Scheduled sync counts `statusEventsFound` separately from `statusEventsAdded`. Re-reading a known platform event may increase observation metadata but must not inflate the new-event count. Consecutive temporary failures use bounded exponential backoff; login-required/session-expired failures stop useful extraction and surface re-login rather than repeatedly polling the same page.

The web companion exposes the same visible-page scan payload for every desktop parser family. ScholarOne, SNAPP, Editorial Manager, Taylor & Francis, MDPI, Research Square, and SSRN therefore share extraction and reconciliation code across App and website; only session ownership and scheduling differ. Taylor & Francis and MDPI scans carry a researcher-chosen non-sensitive account label so records from separate signed-in identities do not share a platform identity namespace.

## Contract

`SubmissionTrackerAdapter` exposes detection, authentication, submission/status/deadline/message retrieval, normalization, and health checks. Results carry timestamps, sources, raw text, normalized status, and confidence. Typed failures distinguish authentication, blocking, unsupported features, and temporary faults.

Adapters never write domain tables directly. The orchestration layer owns transactions, comparison, notifications, retries, and confidence rules.

## Generic public inspection

The experimental generic adapter accepts only public HTTP(S) pages on standard ports. It rejects embedded credentials, local/private/link-local IP ranges, local hostnames, unsafe redirect targets, oversized bodies, non-HTML content, and more than twelve redirects. Every redirect is revalidated before fetching and exact redirect loops are rejected. Domain-scoped cookies are retained only during the one bounded inspection so normal identity-provider transit can complete. Responses are capped at 512 KiB and requests time out after 12 seconds.

The inspector stores sanitized metadata and diagnostics, never the fetched HTML body. A status is considered only when the public page exposes an explicit status metadata field or status data attribute. Page prose is not guessed. A detected difference becomes a notification and suggestion; it does not overwrite a manually confirmed status.

ScholarOne and Snapp are distinct connection families. ScholarOne uses the journal's Author account when a standard username/password form is available. It then follows Author Center to Submitted Manuscripts and additional visible decision/revision folders. Snapp combines a reusable platform account with each Submission's dedicated direct URL. A repeated observation updates detection metadata on the existing workflow event; only a genuine stage change creates another event. Publisher status dates remain separate from local observation time.

## ScholarOne authenticated inspection

The ScholarOne adapter accepts a journal-scoped `mc.manuscriptcentral.com/<site-code>` URL, detects the actual password form and hidden fields, submits credentials only to the same HTTPS journal path, and verifies an authenticated Author page before saving anything. It follows visible Author Center and Submitted Manuscripts links, plus Manuscripts with Decisions and revision folders exposed by that journal. Table extraction requires a manuscript/submission number and a status column; status cells are split into visible lines so Contact Journal and ADM labels do not hide the actual bullet status. Hyphenated dates such as `10-Jul-2026`, `SUBMITTED`, `STATUS DATE`, and `DECISIONED` are normalized without locale-dependent parsing. Rejections remain permanent events. Revision aliases such as `SO-26-1001.R1` canonicalize to base identity `SO-26-1001`, while the alias and both stages are retained. A high-confidence change is applied only when the canonical saved manuscript ID is found. The password never enters the stored session or logs.

ScholarOne journals can replace the standard form with ORCID SSO, institutional SSO, MFA, CAPTCHA, Cloudflare browser verification, or a NextGen client-only interface. Any publication-scoped ScholarOne URL can be configured without a source-code change. The desktop connector gives every hostname/site-code pair an isolated persistent profile, enters the Author dashboard, follows submission, decision, and revision folders, and reuses that profile in a hidden background window. If the session expires, saved macOS-encrypted credentials are attempted before a visible login is requested. Page bodies, passwords, MFA values, and cookies are never written to the manuscript database, logs, or exports.

The SNAPP account adapter validates the Springer Nature hostname and expected UUID, follows the identity provider's staged email → continue → password forms, and permits bounded authentication redirects whose cookie state is progressing. It then returns to every requested `submission-details/<uuid>` page. Account credentials are encrypted once and can be linked to several submission-specific URLs, including submissions at different journals. Targets are scanned independently, retain separate journal mappings and status histories, and expose per-target Open/Sync controls. If the authenticated response exposes a history link or server-rendered history, the adapter imports it; client-only **Show history** is activated in the shared-session browser. The first `Submission received` date can supply the submission date and the newest relevant history pair supplies a broader current stage's date.

Both paths use the same reconciliation rules: explicit publisher dates improve automatic estimates for the same event, repeated scans update observation metadata instead of adding timeline nodes, and manually corrected values remain authoritative until reset. MFA, CAPTCHA, browser attestation, and anti-bot challenges are not bypassed.

## Research Square enrichment

Research Square is an account-level external source that may expose preprint information, publisher-integrated peer-review progress, or both; merely appearing under **My Articles** does not prove that a version was preprinted. The local app opens the current sign-in route and `/home` dashboard in its isolated provider profile. The researcher may sign in manually or save an email/password through macOS encryption for reusable assisted login. My Articles is used only to discover stable external article identities and private detail URLs. Exact normalized titles are linked automatically only when unique; high-similarity matches require a clear margin; ambiguous or unmatched records remain visible for manual linking and never create a duplicate Paper automatically.

Every synchronization then enters each discovered private article detail page. A detail-page scan imports dated Peer Review Timeline events into the linked Submission when a journal can be identified, and stores article versions plus explicit preprint/non-preprint evidence as Paper events. A specific newest dated event such as `Editor assigned — 13 Aug 2026` may advance the linked Submission; a broad banner such as “under consideration” remains supporting context and cannot regress a more specific status. Equivalent same-day cross-source observations reconcile to one status event, while distinct journal stages remain separate. Research Square cookies remain inside its isolated Electron partition; an optional password is stored only as macOS-encrypted ciphertext and is excluded from logs, history, renderer account objects, and backups.

Login pages, HTTP authentication failures, CAPTCHA, MFA, and private session requirements pause public tracking and preserve the manual workflow. DNS resolution is controlled by the hosting runtime, so outbound-network restrictions remain a deployment-layer defense in addition to application URL validation.

## Editorial Manager authenticated inspection

The Editorial Manager adapter performs a bounded GET of the selected publication login page, verifies that a traditional username/password form is available, submits an Author login to that publication, and stores only the encrypted session returned after a positively identified authenticated page. It treats the Author Main Menu as a folder index: folder labels and visible counts are read first, zero-count folders are skipped, and up to eight non-empty same-publication folders are opened before submission extraction. Every publication can use the same-publication fallback routes `auth_pendSubmissions.asp?currentPage=1` and `auth_decSubmissions.asp?currentPage=1` when Submissions Being Processed or Submissions with a Decision is JavaScript-only, or when the authenticated `default2.aspx` page omits Author-folder links. Conventional tables and labelled card rows are imported when they expose a status/decision and either a platform submission number or enough stable listing metadata to derive a local tracking identity. `Initial Date Submitted`, `Status Date`, `Decision Date`, and `Date Decisioned` are normalized and stored as publisher-provided dates. If a Processed row initially required a stable derived identity and a later Decision row reveals the real manuscript number, same-journal/title/submission-date evidence upgrades the existing Submission and retains the derived value as an alias rather than creating a duplicate Paper. Rejected and accepted rows retain their raw decision wording and remain permanent history events. The session cannot be reused for a different publication code. Status extraction is limited to the saved submission ID's nearby status fields and known Editorial Manager status labels. A high-confidence changed status is applied only when the exact saved manuscript or reconciled derived identity appears on the authenticated page; this appends a new automatic event with the previous raw and normalized values. Unmatched or ambiguous observations remain review items.

Journal-domain SSO remains isolated inside the journal browser session. The tracker therefore offers either its verified Author-account path or an explicit user-assisted **Open & update** scan; it no longer presents an SSO shortcut as though it connected the tracker.

## Adapter graduation

An adapter moves from MANUAL ONLY to EXPERIMENTAL only after:

- documented permitted access path;
- sanitized HTML/API fixtures;
- parser and normalization tests;
- auth-expiry, MFA/CAPTCHA, changed-selector, and timeout tests;
- redacted diagnostic logging;
- manual fallback.

It moves to SUPPORTED only after repeated live checks show reliable extraction and the configuration is documented. A failing supported adapter becomes BROKEN rather than silently falling back to guessed statuses.
