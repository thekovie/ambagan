CREATE TABLE `__new_payment` (
	`id` text PRIMARY KEY NOT NULL,
	`statement_id` text NOT NULL,
	`user_id` text NOT NULL,
	`destination_method_id` text,
	`sending_app` text,
	`amount_minor` integer NOT NULL,
	`transaction_ref` text,
	`transaction_ref_norm` text,
	`transaction_date` integer,
	`notes` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`submitted_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer,
	`decline_reason` text,
	`adjustment_note` text,
	`source` text DEFAULT 'MEMBER' NOT NULL,
	`waived_minor` integer DEFAULT 0 NOT NULL,
	`reported_minor` integer,
	`payer_name` text,
	`reversed_at` integer,
	`reversed_by` text,
	`reversal_reason` text,
	FOREIGN KEY (`statement_id`) REFERENCES `statement`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`destination_method_id`) REFERENCES `payment_method`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`reviewed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reversed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_payment`("id", "statement_id", "user_id", "destination_method_id", "sending_app", "amount_minor", "transaction_ref", "transaction_ref_norm", "transaction_date", "notes", "status", "submitted_at", "reviewed_by", "reviewed_at", "decline_reason", "adjustment_note", "source", "waived_minor", "reported_minor", "payer_name", "reversed_at", "reversed_by", "reversal_reason") SELECT "id", "statement_id", "user_id", "destination_method_id", "sending_app", "amount_minor", "transaction_ref", "transaction_ref_norm", "transaction_date", "notes", "status", "submitted_at", "reviewed_by", "reviewed_at", "decline_reason", "adjustment_note", 'MEMBER', 0, NULL, NULL, NULL, NULL, NULL FROM `payment`;--> statement-breakpoint
DROP TABLE `payment`;--> statement-breakpoint
ALTER TABLE `__new_payment` RENAME TO `payment`;--> statement-breakpoint
CREATE INDEX `payment_statement_idx` ON `payment` (`statement_id`);--> statement-breakpoint
CREATE INDEX `payment_ref_idx` ON `payment` (`transaction_ref_norm`);--> statement-breakpoint
CREATE INDEX `payment_status_idx` ON `payment` (`status`,`submitted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_one_pending_per_statement` ON `payment` (`statement_id`) WHERE "payment"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX `payment_reference_in_use` ON `payment` (`transaction_ref_norm`) WHERE "payment"."status" NOT IN ('DECLINED','REVERSED');--> statement-breakpoint
-- A statement marked paid with less than its amount was a waiver: record it, or it would come back as debt.
UPDATE `payment` SET `waived_minor` = (SELECT `amount_minor` FROM `statement` WHERE `statement`.`id` = `payment`.`statement_id`) - `amount_minor`
WHERE `status` = 'APPROVED' AND EXISTS (
	SELECT 1 FROM `statement` WHERE `statement`.`id` = `payment`.`statement_id` AND `statement`.`status` = 'PAID' AND `statement`.`amount_minor` > `payment`.`amount_minor`
);