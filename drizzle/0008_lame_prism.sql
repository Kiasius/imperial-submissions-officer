CREATE TABLE `external_source_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`platform_key` text NOT NULL,
	`label` text NOT NULL,
	`dashboard_url` text,
	`enabled` integer DEFAULT true NOT NULL,
	`last_scanned_at` integer,
	`last_error` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_external_source_connection` ON `external_source_connections` (`owner_user_id`,`platform_key`,`label`);--> statement-breakpoint
CREATE INDEX `idx_external_source_connection_owner` ON `external_source_connections` (`owner_user_id`,`platform_key`);--> statement-breakpoint
CREATE TABLE `external_source_records` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`connection_id` text,
	`platform_key` text NOT NULL,
	`external_key` text NOT NULL,
	`manuscript_id` text,
	`submission_id` text,
	`title` text NOT NULL,
	`journal_name` text,
	`detail_url` text NOT NULL,
	`current_raw_status` text,
	`current_normalized_status` text,
	`latest_progress` text,
	`match_confidence` text DEFAULT 'UNMATCHED' NOT NULL,
	`match_method` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`first_seen_at` integer DEFAULT (unixepoch()) NOT NULL,
	`last_seen_at` integer DEFAULT (unixepoch()) NOT NULL,
	`last_scanned_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `external_source_connections`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`manuscript_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_external_source_record_identity` ON `external_source_records` (`owner_user_id`,`platform_key`,`external_key`);--> statement-breakpoint
CREATE INDEX `idx_external_source_record_manuscript` ON `external_source_records` (`manuscript_id`);--> statement-breakpoint
CREATE INDEX `idx_external_source_record_submission` ON `external_source_records` (`submission_id`);