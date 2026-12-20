ALTER TABLE `bill` ADD `allowed_method_ids` text;--> statement-breakpoint
ALTER TABLE `bill` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `bill` ADD `editing_until` integer;--> statement-breakpoint
ALTER TABLE `bill` ADD `editing_by` text;--> statement-breakpoint
ALTER TABLE `subscription` ADD `allowed_method_ids` text;