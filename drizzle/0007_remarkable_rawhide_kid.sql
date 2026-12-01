DROP INDEX `idx_status_events_submission_time`;--> statement-breakpoint
ALTER TABLE `status_events` ADD `status_date_source` text DEFAULT 'INFERRED' NOT NULL;--> statement-breakpoint
ALTER TABLE `status_events` ADD `last_detected_at` integer;--> statement-breakpoint
ALTER TABLE `status_events` ADD `observation_count` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_status_events_submission_time` ON `status_events` (`submission_id`,`status_at`);