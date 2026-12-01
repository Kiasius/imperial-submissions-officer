# Database

## Storage choice

The primary macOS application uses a local SQLite database through a D1-compatible wrapper, allowing the existing tested store/reconciliation layer to run without a cloud service. The optional web companion uses Cloudflare D1/SQLite through Drizzle. The logical schema is relational and portable to PostgreSQL. File bytes are reserved for local or object storage; the database stores metadata and checksums.

Desktop-only additive tables are `platform_accounts`, `platform_account_targets`, `platform_account_submission_links`, `sync_jobs`, and `sync_logs`. A platform account stores an opaque persistent-partition identifier and authentication state—not a username, password, or cookie value. Browser storage lives in Electron's application data directory. `platform_account_submission_links` records which account actually discovered each centralized-dashboard Submission, allowing several Taylor & Francis accounts on the same host without guessing ownership from the URL. Sync jobs retain interval, next-run time, running claim, and consecutive failure count; sync logs retain structured counts and redacted failure stages. The Disconnect workflow previews and then deletes only the Submissions explicitly owned by that account, along with their dependent history; Papers with other journal attempts remain intact.

## Paper, submission, and status-event boundaries

- `users` owns all personal data.
- `manuscripts` is the Paper aggregate: the underlying academic work, independent of any journal attempt. It owns manuscript authors, tags, manuscript events, and one or more submissions.
- `manuscripts.current_submission_id` selects the attempt that determines the Paper's current dashboard state. Chronology supplies the default; the owner can select a different attempt and lock that choice.
- `submissions` is one attempt to submit that Paper to one journal. It owns status events, deadlines, correspondence, tracking sources, and tracking runs.
- `status_events` is one reconciled journal workflow event within exactly one submission. Repeated crawler observations update its observation metadata instead of creating another visible stage. Status events from different journals are never flattened into one journal timeline.
- `journals` links optional publishers, platforms, and adapter configuration.

The cardinality is `Paper (manuscripts) → many journal Submissions → many Status Events`. A changed status never creates a second Paper or Submission. A later submission to a different journal remains a separate Submission and may be manually attached to the same Paper.

## History model

`submissions.current_*` is a read-optimized projection. `status_events` is the source of historical truth. A status mutation must:

1. read the current projection;
2. insert a new immutable event with previous values;
3. update the projection and `current_status_since`;
4. store `website_status_at` separately when the journal explicitly supplies its own status date;
5. create any notification and audit record;
6. commit all statements atomically.

No normal tracking workflow deletes status events. Genuine changes append new events. A correction to an imported event updates that event's presentation while `manual_field_overrides` retains both the manual and latest automatic values; resetting the field restores the automatic value without inventing a duplicate transition. An idempotent repair migration may consolidate obvious legacy polling duplicates after preserving the best publisher date, provenance, manual overrides, and detection range.

`website_status_at` is the journal/history date when one is available. The dashboard's effective Status Date uses that value, then the best matching stored event date, then the journal-displayed submission date; it never uses the latest tracker check merely to make the manuscript appear newer. Each event has nullable `status_at` (the chronology date), non-null `detected_at` (first observation), nullable `last_detected_at`, `observation_count`, and `status_date_source` (`JOURNAL`, `SUBMISSION`, `INFERRED`, or `MANUAL`). Explicit journal dates can upgrade a submission-date estimate for the same event, while manual corrections remain authoritative. The public concepts remain distinct: submission date, status/event date, and tracker detection/check time.

## Constraints

- Stable opaque text IDs avoid leaking sequence counts and simplify future sync.
- Foreign keys prevent orphaned history.
- `(owner_user_id, internal_reference)` uniquely identifies a manuscript reference.
- `platform_identity_key` combines platform, account/site identity, and the canonical platform manuscript ID. ScholarOne revision suffixes such as `.R1` are aliases of their base manuscript number, so a revision row updates the same Submission.
- `journal_site_mappings` separates a ScholarOne/SNAPP site identifier from the actual journal and gives manually confirmed mappings precedence on later imports.
- `manual_field_overrides` protects owner corrections with database triggers: an adapter update refreshes `automatic_value`, while the current domain column remains on `manual_value` until reset.
- `(owner_user_id, journal_id, external_submission_id)` remains a legacy duplicate guard; aliases are preserved in `external_submission_aliases_json`.
- User-scoped unique keys prevent cross-user collisions.
- Confidence and support-level checks reject invalid state vocabulary.
- Indexes serve the dashboard, journal lookup, timelines, deadlines, notifications, and scheduler queues.

## Required entities

The schema includes `User`, `ORCIDProfile`, `Manuscript` (the Paper record), `Author`, `Journal`, `Publisher`, `SubmissionPlatform`, `Submission`, `StatusEvent`, `Deadline`, `EditorialMessage`, `Attachment`, `TrackingSource`, `TrackingCredential`, `TrackingRun`, `Notification`, `Tag`, and `JournalAdapterConfiguration`. It also includes join tables, `JournalSiteMapping`, `ManualFieldOverride`, `ManuscriptEvent`, `ExternalSourceConnection`, `ExternalSourceRecord`, `AuditEvent`, `ManuscriptDuplicateReview`, and `AppDataMigration` for durable corrections and idempotent repair. External source records link Research Square article identity and detail URLs to an existing Paper/Submission without conflating broad platform progress with journal status.

## Existing-data deduplication

Runtime migration `paper_submission_identity_v1` backfills platform identity keys and consolidates duplicate rows with the same owner, platform account/site, and canonical manuscript ID. Related status events, deadlines, correspondence, attachments, tracking sources/runs, notifications, and manuscript timeline events are moved before the duplicate row is removed. The most recent revision alias supplies the current projection; the earliest submission date and every distinct status event are retained.

Runtime migration `status_event_observation_reconciliation_v4` repairs legacy Timeline noise. Within each Submission it consolidates repeated automatic observations that represent the same normalized/raw stage and actual date, upgrades inferred automatic dates from later journal evidence, preserves manual events and overrides, and records first/last detection plus observation count. Distinct explicit event dates or distinct raw workflow stages remain separate.

Cross-journal title similarity never triggers this automatic migration. It creates a review suggestion that the owner can merge or dismiss. Manual merge re-parents every Submission to the chosen Paper and preserves each journal-specific timeline.

`TrackingSource.credentialId` associates one submission's selected tracking mode with an owner-scoped encrypted `TrackingCredential`. A shared SNAPP credential can therefore authorize several sources while each Submission keeps its own direct URL. Deleting a credential sets the reference to null and the application switches affected sources to manual tracking before deletion. Credential ciphertext is deliberately excluded from backup exports.

## Backups and portability

JSON export is the lossless product backup. CSV exports are flattened views for analysis, not authoritative round-trip backups. Attachments require a separate object-store archive in the phase that enables file uploads.
