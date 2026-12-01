CREATE TABLE `app_data_migrations` (
	`id` text PRIMARY KEY NOT NULL,
	`applied_at` integer DEFAULT (unixepoch()) NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `manuscript_duplicate_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`manuscript_a_id` text NOT NULL,
	`manuscript_b_id` text NOT NULL,
	`status` text DEFAULT 'DISMISSED' NOT NULL,
	`reason` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`manuscript_a_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`manuscript_b_id`) REFERENCES `manuscripts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_manuscript_duplicate_review_pair` ON `manuscript_duplicate_reviews` (`owner_user_id`,`manuscript_a_id`,`manuscript_b_id`);--> statement-breakpoint
ALTER TABLE `manuscripts` ADD `doi` text;--> statement-breakpoint
ALTER TABLE `manuscripts` ADD `preprint_doi` text;--> statement-breakpoint
ALTER TABLE `status_events` ADD `status_at` integer;--> statement-breakpoint
-- Existing SQLite/D1 tables cannot add a column with the non-constant
-- unixepoch() default. Runtime schema reconciliation backfills this value.
ALTER TABLE `status_events` ADD `detected_at` integer;--> statement-breakpoint
ALTER TABLE `submissions` ADD `platform_identity_key` text;--> statement-breakpoint
ALTER TABLE `submissions` ADD `external_submission_aliases_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_submissions_platform_identity` ON `submissions` (`owner_user_id`,`platform_identity_key`);
