import { relations, sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
};

export const normalizedStatuses = [
  "DRAFT",
  "SUBMITTED",
  "TECHNICAL_CHECK",
  "WITH_EDITORIAL_OFFICE",
  "EDITOR_ASSIGNED",
  "WITH_EDITOR",
  "REVIEWER_INVITATION",
  "UNDER_REVIEW",
  "REVIEWS_COMPLETED",
  "DECISION_PENDING",
  "REVISION_REQUESTED",
  "MINOR_REVISION",
  "MAJOR_REVISION",
  "REVISION_SUBMITTED",
  "ACCEPTED",
  "PRODUCTION",
  "PUBLISHED",
  "REJECTED",
  "WITHDRAWN",
  "UNKNOWN",
] as const;

export type NormalizedStatus = (typeof normalizedStatuses)[number];

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    hostUserId: text("host_user_id"),
    email: text("email"),
    displayName: text("display_name"),
    timezone: text("timezone").notNull().default("UTC"),
    notificationPreferencesJson: text("notification_preferences_json")
      .notNull()
      .default("{}"),
    ...timestamps,
  },
  (table) => [uniqueIndex("idx_users_host_user_id").on(table.hostUserId)],
);

export const orcidProfiles = sqliteTable(
  "orcid_profiles",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orcid: text("orcid").notNull(),
    displayName: text("display_name"),
    scope: text("scope").notNull().default("/authenticate"),
    accessTokenCiphertext: text("access_token_ciphertext"),
    refreshTokenCiphertext: text("refresh_token_ciphertext"),
    tokenExpiresAt: integer("token_expires_at", { mode: "timestamp" }),
    profileLastSyncedAt: integer("profile_last_synced_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_orcid_profiles_user_id").on(table.userId),
    uniqueIndex("idx_orcid_profiles_orcid").on(table.orcid),
    check(
      "orcid_profiles_orcid_format",
      sql`${table.orcid} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9X][0-9X]'`,
    ),
  ],
);

export const publishers = sqliteTable(
  "publishers",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    websiteUrl: text("website_url"),
    notes: text("notes"),
    ...timestamps,
  },
  (table) => [uniqueIndex("idx_publishers_name").on(table.name)],
);

export const submissionPlatforms = sqliteTable(
  "submission_platforms",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    supportLevel: text("support_level").notNull().default("MANUAL_ONLY"),
    adapterKey: text("adapter_key").notNull().default("manual"),
    notes: text("notes"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_submission_platforms_key").on(table.key),
    check(
      "submission_platforms_support_level",
      sql`${table.supportLevel} IN ('SUPPORTED', 'EXPERIMENTAL', 'MANUAL_ONLY', 'BROKEN', 'UNKNOWN')`,
    ),
  ],
);

export const journals = sqliteTable(
  "journals",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    shortName: text("short_name"),
    publisherId: text("publisher_id").references(() => publishers.id, {
      onDelete: "set null",
    }),
    submissionPlatformId: text("submission_platform_id").references(
      () => submissionPlatforms.id,
      { onDelete: "set null" },
    ),
    issn: text("issn"),
    eissn: text("eissn"),
    homepageUrl: text("homepage_url"),
    submissionUrl: text("submission_url"),
    trackingUrlPattern: text("tracking_url_pattern"),
    category: text("category"),
    indexingJson: text("indexing_json").notNull().default("[]"),
    rankingJson: text("ranking_json").notNull().default("{}"),
    averageReviewDays: integer("average_review_days"),
    apcMinorUnits: integer("apc_minor_units"),
    apcCurrency: text("apc_currency"),
    openAccessModel: text("open_access_model"),
    notes: text("notes"),
    lastVerifiedAt: integer("last_verified_at", { mode: "timestamp" }),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_journals_owner_name").on(table.ownerUserId, table.name),
    index("idx_journals_publisher").on(table.publisherId),
  ],
);

export const authors = sqliteTable(
  "authors",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    givenName: text("given_name"),
    familyName: text("family_name"),
    displayName: text("display_name").notNull(),
    email: text("email"),
    orcid: text("orcid"),
    affiliation: text("affiliation"),
    ...timestamps,
  },
  (table) => [
    index("idx_authors_owner_name").on(table.ownerUserId, table.displayName),
    uniqueIndex("idx_authors_owner_orcid").on(table.ownerUserId, table.orcid),
  ],
);

export const manuscripts = sqliteTable(
  "manuscripts",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    internalReference: text("internal_reference").notNull(),
    title: text("title").notNull(),
    shortTitle: text("short_title"),
    manuscriptType: text("manuscript_type"),
    abstract: text("abstract"),
    keywordsJson: text("keywords_json").notNull().default("[]"),
    correspondingAuthorId: text("corresponding_author_id").references(
      () => authors.id,
      { onDelete: "set null" },
    ),
    project: text("project"),
    researchArea: text("research_area"),
    doi: text("doi"),
    preprintDoi: text("preprint_doi"),
    version: text("version").notNull().default("v1"),
    completedAt: integer("completed_at", { mode: "timestamp" }),
    currentStatus: text("current_status").notNull().default("DRAFT"),
    currentSubmissionId: text("current_submission_id"),
    currentSubmissionManuallySelected: integer("current_submission_manually_selected", { mode: "boolean" })
      .notNull()
      .default(false),
    notes: text("notes"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_manuscripts_owner_reference").on(
      table.ownerUserId,
      table.internalReference,
    ),
    index("idx_manuscripts_owner_status").on(
      table.ownerUserId,
      table.currentStatus,
    ),
  ],
);

export const manuscriptAuthors = sqliteTable(
  "manuscript_authors",
  {
    manuscriptId: text("manuscript_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => authors.id, { onDelete: "cascade" }),
    authorOrder: integer("author_order").notNull(),
    role: text("role"),
  },
  (table) => [
    primaryKey({ columns: [table.manuscriptId, table.authorId] }),
    uniqueIndex("idx_manuscript_authors_order").on(
      table.manuscriptId,
      table.authorOrder,
    ),
  ],
);

export const submissions = sqliteTable(
  "submissions",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    manuscriptId: text("manuscript_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "restrict" }),
    journalId: text("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    publisherId: text("publisher_id").references(() => publishers.id, {
      onDelete: "set null",
    }),
    submissionPlatformId: text("submission_platform_id").references(
      () => submissionPlatforms.id,
      { onDelete: "set null" },
    ),
    externalSubmissionId: text("external_submission_id"),
    platformIdentityKey: text("platform_identity_key"),
    externalSubmissionAliasesJson: text("external_submission_aliases_json")
      .notNull()
      .default("[]"),
    submissionUrl: text("submission_url"),
    trackingUrl: text("tracking_url"),
    submittedAt: integer("submitted_at", { mode: "timestamp" }),
    currentRawStatus: text("current_raw_status").notNull().default("Draft"),
    currentNormalizedStatus: text("current_normalized_status")
      .notNull()
      .default("DRAFT"),
    currentStatusConfidence: text("current_status_confidence")
      .notNull()
      .default("MANUAL"),
    currentStatusSince: integer("current_status_since", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    websiteStatusAt: integer("website_status_at", { mode: "timestamp" }),
    statusLastCheckedAt: integer("status_last_checked_at", { mode: "timestamp" }),
    lastSuccessfulCheckAt: integer("last_successful_check_at", {
      mode: "timestamp",
    }),
    adapterStatus: text("adapter_status").notNull().default("MANUAL_ONLY"),
    lastError: text("last_error"),
    lastErrorAt: integer("last_error_at", { mode: "timestamp" }),
    editorialOffice: text("editorial_office"),
    handlingEditor: text("handling_editor"),
    decisionAt: integer("decision_at", { mode: "timestamp" }),
    decisionType: text("decision_type"),
    notes: text("notes"),
    previousSubmissionId: text("previous_submission_id"),
    nextSubmissionId: text("next_submission_id"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    ...timestamps,
  },
  (table) => [
    index("idx_submissions_owner_status").on(
      table.ownerUserId,
      table.currentNormalizedStatus,
    ),
    index("idx_submissions_manuscript").on(table.manuscriptId),
    index("idx_submissions_journal").on(table.journalId),
    index("idx_submissions_platform_identity").on(
      table.ownerUserId,
      table.platformIdentityKey,
    ),
    uniqueIndex("idx_submissions_owner_external_id").on(
      table.ownerUserId,
      table.journalId,
      table.externalSubmissionId,
    ),
    check(
      "submissions_confidence",
      sql`${table.currentStatusConfidence} IN ('EXACT', 'HIGH', 'MEDIUM', 'LOW', 'MANUAL')`,
    ),
  ],
);

export const statusEvents = sqliteTable(
  "status_events",
  {
    id: text("id").primaryKey(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    occurredAt: integer("occurred_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    statusAt: integer("status_at", { mode: "timestamp" }),
    statusDateSource: text("status_date_source").notNull().default("INFERRED"),
    detectedAt: integer("detected_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    lastDetectedAt: integer("last_detected_at", { mode: "timestamp" }),
    observationCount: integer("observation_count").notNull().default(1),
    rawStatus: text("raw_status").notNull(),
    normalizedStatus: text("normalized_status").notNull(),
    source: text("source").notNull(),
    confidence: text("confidence").notNull(),
    notes: text("notes"),
    previousRawStatus: text("previous_raw_status"),
    previousNormalizedStatus: text("previous_normalized_status"),
    detectedAutomatically: integer("detected_automatically", { mode: "boolean" })
      .notNull()
      .default(false),
    confirmedByUserAt: integer("confirmed_by_user_at", { mode: "timestamp" }),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    importFingerprint: text("import_fingerprint"),
    manuallyEdited: integer("manually_edited", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [
    index("idx_status_events_submission_time").on(
      table.submissionId,
      table.statusAt,
    ),
    check(
      "status_events_confidence",
      sql`${table.confidence} IN ('EXACT', 'HIGH', 'MEDIUM', 'LOW', 'MANUAL')`,
    ),
  ],
);

export const manualFieldOverrides = sqliteTable(
  "manual_field_overrides",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    fieldName: text("field_name").notNull(),
    manualValue: text("manual_value"),
    automaticValue: text("automatic_value"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_manual_field_override").on(
      table.ownerUserId,
      table.entityType,
      table.entityId,
      table.fieldName,
    ),
    index("idx_manual_field_override_entity").on(table.entityType, table.entityId),
  ],
);

export const journalSiteMappings = sqliteTable(
  "journal_site_mappings",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platformKey: text("platform_key").notNull(),
    siteKey: text("site_key").notNull(),
    journalId: text("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "cascade" }),
    source: text("source").notNull().default("INFERRED"),
    manuallyConfirmed: integer("manually_confirmed", { mode: "boolean" })
      .notNull()
      .default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_journal_site_mapping").on(table.ownerUserId, table.platformKey, table.siteKey),
    index("idx_journal_site_mapping_journal").on(table.journalId),
  ],
);

export const deadlines = sqliteTable(
  "deadlines",
  {
    id: text("id").primaryKey(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    type: text("type").notNull().default("REVISION"),
    revisionType: text("revision_type"),
    dueAt: integer("due_at", { mode: "timestamp" }).notNull(),
    source: text("source").notNull().default("MANUAL"),
    confidence: text("confidence").notNull().default("MANUAL"),
    status: text("status").notNull().default("OPEN"),
    reminderOffsetsJson: text("reminder_offsets_json")
      .notNull()
      .default("[30,14,7,3,1,0]"),
    completedAt: integer("completed_at", { mode: "timestamp" }),
    notes: text("notes"),
    ...timestamps,
  },
  (table) => [
    index("idx_deadlines_due_status").on(table.dueAt, table.status),
    index("idx_deadlines_submission").on(table.submissionId),
  ],
);

export const editorialMessages = sqliteTable(
  "editorial_messages",
  {
    id: text("id").primaryKey(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    subject: text("subject"),
    sender: text("sender"),
    receivedAt: integer("received_at", { mode: "timestamp" }),
    originalContent: text("original_content").notNull(),
    sanitizedHtml: text("sanitized_html"),
    extractedJson: text("extracted_json"),
    extractionConfirmedAt: integer("extraction_confirmed_at", {
      mode: "timestamp",
    }),
    ...timestamps,
  },
  (table) => [index("idx_editorial_messages_submission").on(table.submissionId)],
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    manuscriptId: text("manuscript_id").references(() => manuscripts.id, {
      onDelete: "cascade",
    }),
    submissionId: text("submission_id").references(() => submissions.id, {
      onDelete: "cascade",
    }),
    editorialMessageId: text("editorial_message_id").references(
      () => editorialMessages.id,
      { onDelete: "cascade" },
    ),
    kind: text("kind").notNull(),
    filename: text("filename").notNull(),
    mediaType: text("media_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    objectKey: text("object_key").notNull(),
    sha256: text("sha256").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [uniqueIndex("idx_attachments_object_key").on(table.objectKey)],
);

export const trackingCredentials = sqliteTable(
  "tracking_credentials",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    submissionPlatformId: text("submission_platform_id")
      .notNull()
      .references(() => submissionPlatforms.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    encryptedPayload: text("encrypted_payload").notNull(),
    keyVersion: integer("key_version").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }),
    lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_tracking_credentials_owner_label").on(
      table.ownerUserId,
      table.label,
    ),
  ],
);

export const trackingSources = sqliteTable(
  "tracking_sources",
  {
    id: text("id").primaryKey(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    url: text("url"),
    adapterKey: text("adapter_key").notNull().default("manual"),
    credentialId: text("credential_id").references(() => trackingCredentials.id, {
      onDelete: "set null",
    }),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    checkIntervalMinutes: integer("check_interval_minutes")
      .notNull()
      .default(1440),
    nextCheckAt: integer("next_check_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [index("idx_tracking_sources_due").on(table.enabled, table.nextCheckAt)],
);

export const trackingRuns = sqliteTable(
  "tracking_runs",
  {
    id: text("id").primaryKey(),
    submissionId: text("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    trackingSourceId: text("tracking_source_id").references(
      () => trackingSources.id,
      { onDelete: "set null" },
    ),
    adapterKey: text("adapter_key").notNull(),
    startedAt: integer("started_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    finishedAt: integer("finished_at", { mode: "timestamp" }),
    outcome: text("outcome").notNull(),
    httpStatus: integer("http_status"),
    detectedRawStatus: text("detected_raw_status"),
    detectedNormalizedStatus: text("detected_normalized_status"),
    confidence: text("confidence"),
    diagnosticCode: text("diagnostic_code"),
    errorMessage: text("error_message"),
    metadataJson: text("metadata_json").notNull().default("{}"),
  },
  (table) => [index("idx_tracking_runs_submission_time").on(table.submissionId, table.startedAt)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    submissionId: text("submission_id").references(() => submissions.id, {
      onDelete: "cascade",
    }),
    deadlineId: text("deadline_id").references(() => deadlines.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    channel: text("channel").notNull().default("IN_APP"),
    readAt: integer("read_at", { mode: "timestamp" }),
    sentAt: integer("sent_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [index("idx_notifications_owner_read").on(table.ownerUserId, table.readAt)],
);

export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color"),
    ...timestamps,
  },
  (table) => [uniqueIndex("idx_tags_owner_name").on(table.ownerUserId, table.name)],
);

export const manuscriptTags = sqliteTable(
  "manuscript_tags",
  {
    manuscriptId: text("manuscript_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.manuscriptId, table.tagId] })],
);

export const journalAdapterConfigurations = sqliteTable(
  "journal_adapter_configurations",
  {
    id: text("id").primaryKey(),
    journalId: text("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "cascade" }),
    adapterKey: text("adapter_key").notNull(),
    configurationJson: text("configuration_json").notNull().default("{}"),
    status: text("status").notNull().default("MANUAL_ONLY"),
    lastVerifiedAt: integer("last_verified_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [uniqueIndex("idx_journal_adapter_config").on(table.journalId, table.adapterKey)],
);

export const manuscriptEvents = sqliteTable(
  "manuscript_events",
  {
    id: text("id").primaryKey(),
    manuscriptId: text("manuscript_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "cascade" }),
    submissionId: text("submission_id").references(() => submissions.id, {
      onDelete: "set null",
    }),
    occurredAt: integer("occurred_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    type: text("type").notNull(),
    title: text("title").notNull(),
    notes: text("notes"),
    source: text("source").notNull().default("MANUAL"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [index("idx_manuscript_events_time").on(table.manuscriptId, table.occurredAt)],
);

export const externalSourceConnections = sqliteTable(
  "external_source_connections",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    platformKey: text("platform_key").notNull(),
    label: text("label").notNull(),
    dashboardUrl: text("dashboard_url"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    lastScannedAt: integer("last_scanned_at", { mode: "timestamp" }),
    lastError: text("last_error"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_external_source_connection").on(table.ownerUserId, table.platformKey, table.label),
    index("idx_external_source_connection_owner").on(table.ownerUserId, table.platformKey),
  ],
);

export const externalSourceRecords = sqliteTable(
  "external_source_records",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").references(() => externalSourceConnections.id, { onDelete: "set null" }),
    platformKey: text("platform_key").notNull(),
    externalKey: text("external_key").notNull(),
    manuscriptId: text("manuscript_id").references(() => manuscripts.id, { onDelete: "set null" }),
    submissionId: text("submission_id").references(() => submissions.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    journalName: text("journal_name"),
    detailUrl: text("detail_url").notNull(),
    currentRawStatus: text("current_raw_status"),
    currentNormalizedStatus: text("current_normalized_status"),
    latestProgress: text("latest_progress"),
    matchConfidence: text("match_confidence").notNull().default("UNMATCHED"),
    matchMethod: text("match_method"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
    lastScannedAt: integer("last_scanned_at", { mode: "timestamp" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_external_source_record_identity").on(table.ownerUserId, table.platformKey, table.externalKey),
    index("idx_external_source_record_manuscript").on(table.manuscriptId),
    index("idx_external_source_record_submission").on(table.submissionId),
  ],
);

export const manuscriptDuplicateReviews = sqliteTable(
  "manuscript_duplicate_reviews",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    manuscriptAId: text("manuscript_a_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "cascade" }),
    manuscriptBId: text("manuscript_b_id")
      .notNull()
      .references(() => manuscripts.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("DISMISSED"),
    reason: text("reason"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("idx_manuscript_duplicate_review_pair").on(
      table.ownerUserId,
      table.manuscriptAId,
      table.manuscriptBId,
    ),
  ],
);

export const appDataMigrations = sqliteTable("app_data_migrations", {
  id: text("id").primaryKey(),
  appliedAt: integer("applied_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  detailsJson: text("details_json").notNull().default("{}"),
});

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    occurredAt: integer("occurred_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    category: text("category").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    outcome: text("outcome").notNull(),
    metadataJson: text("metadata_json").notNull().default("{}"),
  },
  (table) => [index("idx_audit_events_owner_time").on(table.ownerUserId, table.occurredAt)],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  orcidProfile: one(orcidProfiles),
  manuscripts: many(manuscripts),
  journals: many(journals),
  submissions: many(submissions),
}));

export const manuscriptsRelations = relations(manuscripts, ({ many, one }) => ({
  owner: one(users, { fields: [manuscripts.ownerUserId], references: [users.id] }),
  submissions: many(submissions),
  authors: many(manuscriptAuthors),
  events: many(manuscriptEvents),
}));

export const submissionsRelations = relations(submissions, ({ one, many }) => ({
  manuscript: one(manuscripts, {
    fields: [submissions.manuscriptId],
    references: [manuscripts.id],
  }),
  journal: one(journals, {
    fields: [submissions.journalId],
    references: [journals.id],
  }),
  statusEvents: many(statusEvents),
  deadlines: many(deadlines),
  messages: many(editorialMessages),
  trackingRuns: many(trackingRuns),
}));
