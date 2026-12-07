CREATE TABLE `lessons` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` integer NOT NULL,
	`file_id` integer NOT NULL,
	`title` text NOT NULL,
	`conversation_id` text,
	`status` text DEFAULT 'in_progress' NOT NULL,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lessons_course_idx` ON `lessons` (`course_id`);--> statement-breakpoint
CREATE INDEX `lessons_conversation_idx` ON `lessons` (`conversation_id`);