ALTER TABLE `statement` ADD `last_emailed_at` integer;--> statement-breakpoint
ALTER TABLE `statement` ADD `last_messaged_at` integer;--> statement-breakpoint
-- The newest asking email that reached the person's current address, from what the log still holds.
UPDATE `statement` SET `last_emailed_at` = (
	SELECT max(`e`.`sent_at`) FROM `email_log` `e` JOIN `user` `u` ON `u`.`id` = `statement`.`user_id` AND `u`.`email` = `e`.`to_email`
	WHERE `e`.`statement_id` = `statement`.`id` AND `e`.`status` = 'SENT'
		AND `e`.`type` IN ('SOA_GENERATED', 'DUE_TOMORROW', 'DUE_TODAY', 'OVERDUE', 'BILL_UPDATED')
);
