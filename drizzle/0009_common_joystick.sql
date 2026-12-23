CREATE TABLE `user_alias` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`alias` text NOT NULL,
	`alias_key` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_alias_alias_key_unique` ON `user_alias` (`alias_key`);--> statement-breakpoint
CREATE INDEX `user_alias_user_idx` ON `user_alias` (`user_id`);