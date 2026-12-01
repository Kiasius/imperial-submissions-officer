CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`manuscript_id` text,
	`submission_id` text,
	`editorial_message_id` text,
	`kind` text NOT NULL,
	`filename` text NOT NULL,
	`media_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`object_key` text NOT NULL,
	`sha256` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`editorial_message_id`) REFERENCES `editorial_messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_attachments_object_key` ON `attachments` (`object_key`);--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text,
	`occurred_at` integer DEFAULT (unixepoch()) NOT NULL,
	`category` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text,
	`entity_id` text,
	`outcome` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_audit_events_owner_time` ON `audit_events` (`owner_user_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `authors` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`given_name` text,
	`family_name` text,
	`display_name` text NOT NULL,
	`email` text,
	`orcid` text,
	`affiliation` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_authors_owner_name` ON `authors` (`owner_user_id`,`display_name`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_authors_owner_orcid` ON `authors` (`owner_user_id`,`orcid`);--> statement-breakpoint
CREATE TABLE `deadlines` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`type` text DEFAULT 'REVISION' NOT NULL,
	`revision_type` text,
	`due_at` integer NOT NULL,
	`source` text DEFAULT 'MANUAL' NOT NULL,
	`confidence` text DEFAULT 'MANUAL' NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`reminder_offsets_json` text DEFAULT '[30,14,7,3,1,0]' NOT NULL,
	`completed_at` integer,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_deadlines_due_status` ON `deadlines` (`due_at`,`status`);--> statement-breakpoint
CREATE INDEX `idx_deadlines_submission` ON `deadlines` (`submission_id`);--> statement-breakpoint
CREATE TABLE `editorial_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`type` text NOT NULL,
	`subject` text,
	`sender` text,
	`received_at` integer,
	`original_content` text NOT NULL,
	`sanitized_html` text,
	`extracted_json` text,
	`extraction_confirmed_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_editorial_messages_submission` ON `editorial_messages` (`submission_id`);--> statement-breakpoint
CREATE TABLE `journal_adapter_configurations` (
	`id` text PRIMARY KEY NOT NULL,
	`journal_id` text NOT NULL,
	`adapter_key` text NOT NULL,
	`configuration_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'MANUAL_ONLY' NOT NULL,
	`last_verified_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`journal_id`) REFERENCES `journals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_journal_adapter_config` ON `journal_adapter_configurations` (`journal_id`,`adapter_key`);--> statement-breakpoint
CREATE TABLE `journals` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`short_name` text,
	`publisher_id` text,
	`submission_platform_id` text,
	`issn` text,
	`eissn` text,
	`homepage_url` text,
	`submission_url` text,
	`tracking_url_pattern` text,
	`category` text,
	`indexing_json` text DEFAULT '[]' NOT NULL,
	`ranking_json` text DEFAULT '{}' NOT NULL,
	`average_review_days` integer,
	`apc_minor_units` integer,
	`apc_currency` text,
	`open_access_model` text,
	`notes` text,
	`last_verified_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`publisher_id`) REFERENCES `publishers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_platform_id`) REFERENCES `submission_platforms`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_journals_owner_name` ON `journals` (`owner_user_id`,`name`);--> statement-breakpoint
CREATE INDEX `idx_journals_publisher` ON `journals` (`publisher_id`);--> statement-breakpoint
CREATE TABLE `manuscript_authors` (
	`manuscript_id` text NOT NULL,
	`author_id` text NOT NULL,
	`author_order` integer NOT NULL,
	`role` text,
	PRIMARY KEY(`manuscript_id`, `author_id`),
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `authors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_manuscript_authors_order` ON `manuscript_authors` (`manuscript_id`,`author_order`);--> statement-breakpoint
CREATE TABLE `manuscript_events` (
	`id` text PRIMARY KEY NOT NULL,
	`manuscript_id` text NOT NULL,
	`submission_id` text,
	`occurred_at` integer DEFAULT (unixepoch()) NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`notes` text,
	`source` text DEFAULT 'MANUAL' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_manuscript_events_time` ON `manuscript_events` (`manuscript_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `manuscript_tags` (
	`manuscript_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`manuscript_id`, `tag_id`),
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `manuscripts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`internal_reference` text NOT NULL,
	`title` text NOT NULL,
	`short_title` text,
	`manuscript_type` text,
	`abstract` text,
	`keywords_json` text DEFAULT '[]' NOT NULL,
	`corresponding_author_id` text,
	`project` text,
	`research_area` text,
	`version` text DEFAULT 'v1' NOT NULL,
	`completed_at` integer,
	`current_status` text DEFAULT 'DRAFT' NOT NULL,
	`notes` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`corresponding_author_id`) REFERENCES `authors`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_manuscripts_owner_reference` ON `manuscripts` (`owner_user_id`,`internal_reference`);--> statement-breakpoint
CREATE INDEX `idx_manuscripts_owner_status` ON `manuscripts` (`owner_user_id`,`current_status`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`submission_id` text,
	`deadline_id` text,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`channel` text DEFAULT 'IN_APP' NOT NULL,
	`read_at` integer,
	`sent_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`deadline_id`) REFERENCES `deadlines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_owner_read` ON `notifications` (`owner_user_id`,`read_at`);--> statement-breakpoint
CREATE TABLE `orcid_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`orcid` text NOT NULL,
	`display_name` text,
	`scope` text DEFAULT '/authenticate' NOT NULL,
	`access_token_ciphertext` text,
	`refresh_token_ciphertext` text,
	`token_expires_at` integer,
	`profile_last_synced_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "orcid_profiles_orcid_format" CHECK("orcid_profiles"."orcid" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9X][0-9X]')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_orcid_profiles_user_id` ON `orcid_profiles` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_orcid_profiles_orcid` ON `orcid_profiles` (`orcid`);--> statement-breakpoint
CREATE TABLE `publishers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`website_url` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_publishers_name` ON `publishers` (`name`);--> statement-breakpoint
CREATE TABLE `status_events` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`occurred_at` integer DEFAULT (unixepoch()) NOT NULL,
	`raw_status` text NOT NULL,
	`normalized_status` text NOT NULL,
	`source` text NOT NULL,
	`confidence` text NOT NULL,
	`notes` text,
	`previous_raw_status` text,
	`previous_normalized_status` text,
	`detected_automatically` integer DEFAULT false NOT NULL,
	`confirmed_by_user_at` integer,
	`created_by_user_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "status_events_confidence" CHECK("status_events"."confidence" IN ('EXACT', 'HIGH', 'MEDIUM', 'LOW', 'MANUAL'))
);
--> statement-breakpoint
CREATE INDEX `idx_status_events_submission_time` ON `status_events` (`submission_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `submission_platforms` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`support_level` text DEFAULT 'MANUAL_ONLY' NOT NULL,
	`adapter_key` text DEFAULT 'manual' NOT NULL,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "submission_platforms_support_level" CHECK("submission_platforms"."support_level" IN ('SUPPORTED', 'EXPERIMENTAL', 'MANUAL_ONLY', 'BROKEN', 'UNKNOWN'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submission_platforms_key` ON `submission_platforms` (`key`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`manuscript_id` text NOT NULL,
	`journal_id` text NOT NULL,
	`publisher_id` text,
	`submission_platform_id` text,
	`external_submission_id` text,
	`submission_url` text,
	`tracking_url` text,
	`submitted_at` integer,
	`current_raw_status` text DEFAULT 'Draft' NOT NULL,
	`current_normalized_status` text DEFAULT 'DRAFT' NOT NULL,
	`current_status_confidence` text DEFAULT 'MANUAL' NOT NULL,
	`current_status_since` integer DEFAULT (unixepoch()) NOT NULL,
	`status_last_checked_at` integer,
	`last_successful_check_at` integer,
	`adapter_status` text DEFAULT 'MANUAL_ONLY' NOT NULL,
	`last_error` text,
	`last_error_at` integer,
	`editorial_office` text,
	`handling_editor` text,
	`decision_at` integer,
	`decision_type` text,
	`notes` text,
	`previous_submission_id` text,
	`next_submission_id` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`journal_id`) REFERENCES `journals`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`publisher_id`) REFERENCES `publishers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_platform_id`) REFERENCES `submission_platforms`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "submissions_confidence" CHECK("submissions"."current_status_confidence" IN ('EXACT', 'HIGH', 'MEDIUM', 'LOW', 'MANUAL'))
);
--> statement-breakpoint
CREATE INDEX `idx_submissions_owner_status` ON `submissions` (`owner_user_id`,`current_normalized_status`);--> statement-breakpoint
CREATE INDEX `idx_submissions_manuscript` ON `submissions` (`manuscript_id`);--> statement-breakpoint
CREATE INDEX `idx_submissions_journal` ON `submissions` (`journal_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_submissions_owner_external_id` ON `submissions` (`owner_user_id`,`journal_id`,`external_submission_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_tags_owner_name` ON `tags` (`owner_user_id`,`name`);--> statement-breakpoint
CREATE TABLE `tracking_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`submission_platform_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`encrypted_payload` text NOT NULL,
	`key_version` integer NOT NULL,
	`expires_at` integer,
	`last_used_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submission_platform_id`) REFERENCES `submission_platforms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_tracking_credentials_owner_label` ON `tracking_credentials` (`owner_user_id`,`label`);--> statement-breakpoint
CREATE TABLE `tracking_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`tracking_source_id` text,
	`adapter_key` text NOT NULL,
	`started_at` integer DEFAULT (unixepoch()) NOT NULL,
	`finished_at` integer,
	`outcome` text NOT NULL,
	`http_status` integer,
	`detected_raw_status` text,
	`detected_normalized_status` text,
	`confidence` text,
	`diagnostic_code` text,
	`error_message` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_source_id`) REFERENCES `tracking_sources`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_tracking_runs_submission_time` ON `tracking_runs` (`submission_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `tracking_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`kind` text NOT NULL,
	`url` text,
	`adapter_key` text DEFAULT 'manual' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`check_interval_minutes` integer DEFAULT 1440 NOT NULL,
	`next_check_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_tracking_sources_due` ON `tracking_sources` (`enabled`,`next_check_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`host_user_id` text,
	`email` text,
	`display_name` text,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`notification_preferences_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_users_host_user_id` ON `users` (`host_user_id`);