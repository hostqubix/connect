CREATE TABLE `mail_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text DEFAULT 'application/octet-stream' NOT NULL,
	`content_id` text,
	`content_disposition` text DEFAULT 'attachment' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`storage_path` text NOT NULL,
	`sha256` text NOT NULL,
	`is_inline` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `mail_messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mail_attachments_message_idx` ON `mail_attachments` (`message_id`);--> statement-breakpoint
CREATE INDEX `mail_attachments_cid_idx` ON `mail_attachments` (`message_id`,`content_id`);--> statement-breakpoint
CREATE TABLE `mail_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`message_id` text,
	`summary` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_events_created_idx` ON `mail_events` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `mail_events_type_idx` ON `mail_events` (`event_type`);--> statement-breakpoint
CREATE TABLE `mail_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`smtp_envelope_from` text DEFAULT '' NOT NULL,
	`smtp_envelope_to_json` text DEFAULT '[]' NOT NULL,
	`from_header` text DEFAULT '' NOT NULL,
	`from_address` text DEFAULT '' NOT NULL,
	`from_name` text DEFAULT '' NOT NULL,
	`to_header` text DEFAULT '' NOT NULL,
	`to_addresses_json` text DEFAULT '[]' NOT NULL,
	`cc_header` text DEFAULT '' NOT NULL,
	`bcc_header` text DEFAULT '' NOT NULL,
	`reply_to_header` text DEFAULT '' NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`message_id_header` text,
	`date_header` text,
	`received_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`html_body` text,
	`text_body` text,
	`headers_json` text DEFAULT '{}' NOT NULL,
	`raw_storage_path` text,
	`mime_structure_json` text DEFAULT '[]' NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`is_starred` integer DEFAULT false NOT NULL,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`attachment_count` integer DEFAULT 0 NOT NULL,
	`has_remote_images` integer DEFAULT false NOT NULL,
	`analysis_json` text DEFAULT '{}' NOT NULL,
	`session_meta_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `mail_messages_received_idx` ON `mail_messages` (`received_at`,`id`);--> statement-breakpoint
CREATE INDEX `mail_messages_read_idx` ON `mail_messages` (`is_read`);--> statement-breakpoint
CREATE INDEX `mail_messages_starred_idx` ON `mail_messages` (`is_starred`);--> statement-breakpoint
CREATE INDEX `mail_messages_project_idx` ON `mail_messages` (`project_id`);--> statement-breakpoint
CREATE INDEX `mail_messages_from_addr_idx` ON `mail_messages` (`from_address`);--> statement-breakpoint
CREATE INDEX `mail_messages_subject_idx` ON `mail_messages` (`subject`);--> statement-breakpoint
CREATE TABLE `mail_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`enabled` integer DEFAULT true NOT NULL,
	`host` text DEFAULT '127.0.0.1' NOT NULL,
	`port` integer DEFAULT 1025 NOT NULL,
	`allow_remote` integer DEFAULT false NOT NULL,
	`max_size_mb` integer DEFAULT 25 NOT NULL,
	`max_recipients` integer DEFAULT 100 NOT NULL,
	`max_connections` integer DEFAULT 50 NOT NULL,
	`max_messages` integer DEFAULT 500 NOT NULL,
	`max_storage_mb` integer DEFAULT 1024 NOT NULL,
	`retention_days` integer DEFAULT 30 NOT NULL,
	`tls_mode` text DEFAULT 'off' NOT NULL,
	`tls_cert_path` text,
	`tls_key_path` text,
	`auth_mode` text DEFAULT 'none' NOT NULL,
	`auth_username` text,
	`auth_password_encrypted` text,
	`chaos_json` text DEFAULT '{}' NOT NULL,
	`routing_rules_json` text DEFAULT '[]' NOT NULL,
	`relay_enabled` integer DEFAULT false NOT NULL,
	`relay_host` text,
	`relay_port` integer DEFAULT 587,
	`relay_secure` integer DEFAULT false NOT NULL,
	`relay_username` text,
	`relay_password_encrypted` text,
	`relay_allowlist_json` text DEFAULT '[]' NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
