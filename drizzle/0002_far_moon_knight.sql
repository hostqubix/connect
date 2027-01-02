CREATE TABLE `mail_aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`domain_id` text NOT NULL,
	`address` text NOT NULL,
	`target_mailbox_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`description` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`domain_id`) REFERENCES `mail_domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_mailbox_id`) REFERENCES `mail_mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_aliases_address_unique` ON `mail_aliases` (`address`);--> statement-breakpoint
CREATE INDEX `mail_aliases_domain_idx` ON `mail_aliases` (`domain_id`);--> statement-breakpoint
CREATE INDEX `mail_aliases_target_idx` ON `mail_aliases` (`target_mailbox_id`);--> statement-breakpoint
CREATE TABLE `mail_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`original_recipient` text NOT NULL,
	`resolved_recipient` text NOT NULL,
	`alias_id` text,
	`routing_reason` text DEFAULT 'mailbox' NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`is_starred` integer DEFAULT false NOT NULL,
	`is_archived` integer DEFAULT false NOT NULL,
	`is_trashed` integer DEFAULT false NOT NULL,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`delivered_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `mail_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mail_mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alias_id`) REFERENCES `mail_aliases`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_deliveries_msg_mailbox_uq` ON `mail_deliveries` (`message_id`,`mailbox_id`);--> statement-breakpoint
CREATE INDEX `mail_deliveries_mailbox_delivered_idx` ON `mail_deliveries` (`mailbox_id`,`delivered_at`,`id`);--> statement-breakpoint
CREATE INDEX `mail_deliveries_state_idx` ON `mail_deliveries` (`mailbox_id`,`is_trashed`,`is_archived`,`is_read`);--> statement-breakpoint
CREATE INDEX `mail_deliveries_starred_idx` ON `mail_deliveries` (`mailbox_id`,`is_starred`);--> statement-breakpoint
CREATE INDEX `mail_deliveries_message_idx` ON `mail_deliveries` (`message_id`);--> statement-breakpoint
CREATE TABLE `mail_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`project_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`unknown_recipient_policy` text DEFAULT 'capture_all' NOT NULL,
	`catch_all_mailbox_id` text,
	`description` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_domains_name_unique` ON `mail_domains` (`name`);--> statement-breakpoint
CREATE INDEX `mail_domains_project_idx` ON `mail_domains` (`project_id`);--> statement-breakpoint
CREATE INDEX `mail_domains_status_idx` ON `mail_domains` (`status`);--> statement-breakpoint
CREATE TABLE `mail_mailboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`domain_id` text NOT NULL,
	`project_id` text,
	`username` text NOT NULL,
	`address` text NOT NULL,
	`display_name` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`retention_days` integer DEFAULT 30 NOT NULL,
	`max_messages` integer DEFAULT 500 NOT NULL,
	`storage_quota_mb` integer DEFAULT 256 NOT NULL,
	`auth_username` text,
	`auth_password_encrypted` text,
	`last_received_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`domain_id`) REFERENCES `mail_domains`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_mailboxes_address_unique` ON `mail_mailboxes` (`address`);--> statement-breakpoint
CREATE INDEX `mail_mailboxes_domain_idx` ON `mail_mailboxes` (`domain_id`);--> statement-breakpoint
CREATE INDEX `mail_mailboxes_project_idx` ON `mail_mailboxes` (`project_id`);--> statement-breakpoint
CREATE INDEX `mail_mailboxes_status_idx` ON `mail_mailboxes` (`status`);--> statement-breakpoint
CREATE TABLE `mail_smtp_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`remote_address` text,
	`client_hostname` text,
	`secure` integer DEFAULT false NOT NULL,
	`auth_user` text,
	`envelope_from` text DEFAULT '' NOT NULL,
	`recipient_count` integer DEFAULT 0 NOT NULL,
	`accepted_count` integer DEFAULT 0 NOT NULL,
	`rejected_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`error_summary` text,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
CREATE INDEX `mail_smtp_sessions_started_idx` ON `mail_smtp_sessions` (`started_at`);--> statement-breakpoint
ALTER TABLE `mail_events` ADD `mailbox_id` text;--> statement-breakpoint
ALTER TABLE `mail_events` ADD `domain_id` text;--> statement-breakpoint
ALTER TABLE `mail_events` ADD `session_id` text;--> statement-breakpoint
CREATE INDEX `mail_events_mailbox_idx` ON `mail_events` (`mailbox_id`);--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `hostname` text DEFAULT 'connect-mail.local' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `trash_retention_days` integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `unknown_recipient_policy` text DEFAULT 'capture_all' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `auto_create_mailbox` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `default_domain_id` text;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `ip_allowlist_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_settings` ADD `rate_limit_per_minute` integer DEFAULT 120 NOT NULL;