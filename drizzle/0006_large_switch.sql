CREATE TABLE `journal_site_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`platform_key` text NOT NULL,
	`site_key` text NOT NULL,
	`journal_id` text NOT NULL,
	`source` text DEFAULT 'INFERRED' NOT NULL,
	`manually_confirmed` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`journal_id`) REFERENCES `journals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_journal_site_mapping` ON `journal_site_mappings` (`owner_user_id`,`platform_key`,`site_key`);--> statement-breakpoint
CREATE INDEX `idx_journal_site_mapping_journal` ON `journal_site_mappings` (`journal_id`);--> statement-breakpoint
CREATE TABLE `manual_field_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`field_name` text NOT NULL,
	`manual_value` text,
	`automatic_value` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_manual_field_override` ON `manual_field_overrides` (`owner_user_id`,`entity_type`,`entity_id`,`field_name`);--> statement-breakpoint
CREATE INDEX `idx_manual_field_override_entity` ON `manual_field_overrides` (`entity_type`,`entity_id`);--> statement-breakpoint
ALTER TABLE `manuscripts` ADD `current_submission_id` text;--> statement-breakpoint
ALTER TABLE `manuscripts` ADD `current_submission_manually_selected` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `status_events` ADD `import_fingerprint` text;--> statement-breakpoint
ALTER TABLE `status_events` ADD `manually_edited` integer DEFAULT false NOT NULL;