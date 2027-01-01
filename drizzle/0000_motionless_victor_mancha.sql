CREATE TABLE `application_runtime_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `application_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`is_encrypted` integer DEFAULT false NOT NULL,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `encryption_key_metadata` (
	`key_id` text PRIMARY KEY NOT NULL,
	`algorithm` text DEFAULT 'aes-256-gcm' NOT NULL,
	`storage_source` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`rotated_from_key_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`rotated_at` text
);
--> statement-breakpoint
CREATE TABLE `permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`category` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `permissions_name_unique` ON `permissions` (`name`);--> statement-breakpoint
CREATE TABLE `recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recovery_codes_user_idx` ON `recovery_codes` (`user_id`);--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role_id` text NOT NULL,
	`permission_id` text NOT NULL,
	PRIMARY KEY(`role_id`, `permission_id`),
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`is_system` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roles_name_unique` ON `roles` (`name`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`csrf_token_hash` text NOT NULL,
	`remember_me` integer DEFAULT false NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_idx` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `two_factor_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`encrypted_secret` text NOT NULL,
	`verified_at` text,
	`last_used_counter` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `two_factor_settings_user_id_unique` ON `two_factor_settings` (`user_id`);--> statement-breakpoint
CREATE TABLE `user_roles` (
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`assigned_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`user_id`, `role_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`full_name` text NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`avatar_initials` text,
	`last_login_at` text,
	`failed_login_count` integer DEFAULT 0 NOT NULL,
	`locked_until` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_idx` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `access_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`remote_app_id` text NOT NULL,
	`name` text NOT NULL,
	`domain` text NOT NULL,
	`type` text DEFAULT 'self_hosted' NOT NULL,
	`session_duration` text,
	`allowed_idps_json` text DEFAULT '[]' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_apps_account_remote_idx` ON `access_applications` (`account_id`,`remote_app_id`);--> statement-breakpoint
CREATE TABLE `access_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`remote_policy_id` text NOT NULL,
	`name` text NOT NULL,
	`decision` text NOT NULL,
	`precedence` integer DEFAULT 1 NOT NULL,
	`include_json` text DEFAULT '[]' NOT NULL,
	`exclude_json` text DEFAULT '[]' NOT NULL,
	`require_json` text DEFAULT '[]' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `access_applications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_policies_app_remote_idx` ON `access_policies` (`application_id`,`remote_policy_id`);--> statement-breakpoint
CREATE TABLE `cloudflare_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`remote_account_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text,
	`capabilities_json` text DEFAULT '{}' NOT NULL,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cf_accounts_conn_remote_idx` ON `cloudflare_accounts` (`connection_id`,`remote_account_id`);--> statement-breakpoint
CREATE INDEX `cf_accounts_remote_id_idx` ON `cloudflare_accounts` (`remote_account_id`);--> statement-breakpoint
CREATE TABLE `cloudflare_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`auth_method` text NOT NULL,
	`oauth_client_id` text,
	`encrypted_access_token` text,
	`encrypted_refresh_token` text,
	`encrypted_api_token` text,
	`token_expires_at` text,
	`granted_scopes_json` text DEFAULT '[]' NOT NULL,
	`detected_capabilities_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_validated_at` text,
	`last_sync_at` text,
	`last_error` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`oauth_client_id`) REFERENCES `cloudflare_oauth_clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `cf_connections_status_idx` ON `cloudflare_connections` (`status`);--> statement-breakpoint
CREATE TABLE `cloudflare_oauth_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`client_id` text NOT NULL,
	`encrypted_client_secret` text,
	`client_type` text DEFAULT 'public' NOT NULL,
	`redirect_uri` text NOT NULL,
	`authorization_url` text NOT NULL,
	`token_url` text NOT NULL,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `cloudflare_tunnels` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`account_id` text NOT NULL,
	`remote_tunnel_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`tunnel_type` text DEFAULT 'cfd_tunnel' NOT NULL,
	`config_src` text DEFAULT 'cloudflare' NOT NULL,
	`status` text DEFAULT 'inactive' NOT NULL,
	`conns_active_at` text,
	`conns_inactive_at` text,
	`remote_created_at` text,
	`remote_deleted_at` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cf_tunnels_account_remote_idx` ON `cloudflare_tunnels` (`account_id`,`remote_tunnel_id`);--> statement-breakpoint
CREATE INDEX `cf_tunnels_status_idx` ON `cloudflare_tunnels` (`status`);--> statement-breakpoint
CREATE TABLE `cloudflare_virtual_networks` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`remote_vnet_id` text NOT NULL,
	`name` text NOT NULL,
	`comment` text,
	`is_default` integer DEFAULT false NOT NULL,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cf_vnets_account_remote_idx` ON `cloudflare_virtual_networks` (`account_id`,`remote_vnet_id`);--> statement-breakpoint
CREATE TABLE `cloudflare_zones` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`account_id` text,
	`remote_zone_id` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`type` text,
	`plan_name` text,
	`name_servers_json` text DEFAULT '[]' NOT NULL,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cf_zones_conn_remote_idx` ON `cloudflare_zones` (`connection_id`,`remote_zone_id`);--> statement-breakpoint
CREATE INDEX `cf_zones_account_idx` ON `cloudflare_zones` (`account_id`);--> statement-breakpoint
CREATE INDEX `cf_zones_name_idx` ON `cloudflare_zones` (`name`);--> statement-breakpoint
CREATE TABLE `dns_records` (
	`id` text PRIMARY KEY NOT NULL,
	`zone_id` text NOT NULL,
	`remote_record_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`ttl` integer DEFAULT 1 NOT NULL,
	`proxied` integer DEFAULT false NOT NULL,
	`priority` integer,
	`comment` text,
	`managed_by_hostqubix` integer DEFAULT false NOT NULL,
	`associated_tunnel_id` text,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`zone_id`) REFERENCES `cloudflare_zones`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`associated_tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dns_records_zone_remote_idx` ON `dns_records` (`zone_id`,`remote_record_id`);--> statement-breakpoint
CREATE INDEX `dns_records_name_type_idx` ON `dns_records` (`name`,`type`);--> statement-breakpoint
CREATE TABLE `tunnel_configuration_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`tunnel_id` text NOT NULL,
	`version` integer NOT NULL,
	`config_json` text NOT NULL,
	`change_summary` text,
	`source` text DEFAULT 'local' NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tunnel_config_versions_tunnel_idx` ON `tunnel_configuration_versions` (`tunnel_id`,`version`);--> statement-breakpoint
CREATE TABLE `tunnel_configurations` (
	`id` text PRIMARY KEY NOT NULL,
	`tunnel_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`config_json` text NOT NULL,
	`warp_routing_enabled` integer DEFAULT false NOT NULL,
	`source` text DEFAULT 'cloudflare' NOT NULL,
	`last_synced_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tunnel_configurations_tunnel_id_unique` ON `tunnel_configurations` (`tunnel_id`);--> statement-breakpoint
CREATE TABLE `tunnel_connectors` (
	`id` text PRIMARY KEY NOT NULL,
	`tunnel_id` text NOT NULL,
	`remote_connector_id` text NOT NULL,
	`client_version` text,
	`arch` text,
	`opened_at` text,
	`status` text DEFAULT 'connected' NOT NULL,
	`connections_json` text DEFAULT '[]' NOT NULL,
	`is_local_managed` integer DEFAULT false NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tunnel_connectors_tunnel_remote_idx` ON `tunnel_connectors` (`tunnel_id`,`remote_connector_id`);--> statement-breakpoint
CREATE TABLE `tunnel_hostnames` (
	`id` text PRIMARY KEY NOT NULL,
	`tunnel_id` text NOT NULL,
	`zone_id` text,
	`hostname` text NOT NULL,
	`path_pattern` text,
	`service_url` text NOT NULL,
	`origin_request_json` text DEFAULT '{}' NOT NULL,
	`rule_order` integer DEFAULT 0 NOT NULL,
	`gateway_enabled` integer DEFAULT false NOT NULL,
	`original_service_url` text,
	`managed_dns_record_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`zone_id`) REFERENCES `cloudflare_zones`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tunnel_hostnames_tunnel_idx` ON `tunnel_hostnames` (`tunnel_id`);--> statement-breakpoint
CREATE INDEX `tunnel_hostnames_hostname_idx` ON `tunnel_hostnames` (`hostname`);--> statement-breakpoint
CREATE TABLE `tunnel_routes` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`tunnel_id` text,
	`virtual_network_id` text,
	`remote_route_id` text,
	`network_cidr` text NOT NULL,
	`comment` text,
	`sync_status` text DEFAULT 'synced' NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`virtual_network_id`) REFERENCES `cloudflare_virtual_networks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tunnel_routes_tunnel_idx` ON `tunnel_routes` (`tunnel_id`);--> statement-breakpoint
CREATE INDEX `tunnel_routes_account_idx` ON `tunnel_routes` (`account_id`);--> statement-breakpoint
CREATE TABLE `tunnel_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`tunnel_id` text NOT NULL,
	`encrypted_token` text NOT NULL,
	`key_id` text NOT NULL,
	`rotated_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tunnel_tokens_tunnel_id_unique` ON `tunnel_tokens` (`tunnel_id`);--> statement-breakpoint
CREATE TABLE `discovered_local_services` (
	`id` text PRIMARY KEY NOT NULL,
	`port` integer NOT NULL,
	`protocol` text DEFAULT 'tcp' NOT NULL,
	`listen_address` text NOT NULL,
	`pid` integer,
	`process_name` text,
	`executable_path` text,
	`working_directory` text,
	`detected_service_type` text,
	`http_available` integer DEFAULT false NOT NULL,
	`https_available` integer DEFAULT false NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `discovered_local_addr_port_idx` ON `discovered_local_services` (`listen_address`,`port`,`protocol`);--> statement-breakpoint
CREATE TABLE `project_environment_variables` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`service_id` text,
	`key` text NOT NULL,
	`value_encrypted` text,
	`value_plain` text,
	`is_secret` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_env_project_idx` ON `project_environment_variables` (`project_id`);--> statement-breakpoint
CREATE TABLE `project_process_events` (
	`id` text PRIMARY KEY NOT NULL,
	`project_process_id` text NOT NULL,
	`event_type` text NOT NULL,
	`message` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_process_id`) REFERENCES `project_processes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_process_events_proc_idx` ON `project_process_events` (`project_process_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `project_process_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`service_id` text NOT NULL,
	`stream` text DEFAULT 'stdout' NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_process_logs_service_idx` ON `project_process_logs` (`service_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `project_processes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`service_id` text NOT NULL,
	`pid` integer,
	`status` text DEFAULT 'stopped' NOT NULL,
	`exit_code` integer,
	`restart_count` integer DEFAULT 0 NOT NULL,
	`started_at` text,
	`stopped_at` text,
	`last_error` text,
	`cpu_percent` integer,
	`memory_bytes` integer,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_processes_service_idx` ON `project_processes` (`service_id`);--> statement-breakpoint
CREATE INDEX `project_processes_status_idx` ON `project_processes` (`status`);--> statement-breakpoint
CREATE TABLE `project_services` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`service_type` text DEFAULT 'web' NOT NULL,
	`command` text NOT NULL,
	`args_json` text DEFAULT '[]' NOT NULL,
	`working_directory` text,
	`protocol` text DEFAULT 'http' NOT NULL,
	`host` text DEFAULT '127.0.0.1' NOT NULL,
	`port` integer,
	`startup_order` integer DEFAULT 0 NOT NULL,
	`depends_on_service_id` text,
	`auto_restart` integer DEFAULT false NOT NULL,
	`auto_start` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_services_project_idx` ON `project_services` (`project_id`);--> statement-breakpoint
CREATE TABLE `project_tunnels` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`service_id` text,
	`tunnel_id` text NOT NULL,
	`public_hostname` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_tunnels_proj_tunnel_idx` ON `project_tunnels` (`project_id`,`tunnel_id`,`public_hostname`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`directory_path` text NOT NULL,
	`framework` text DEFAULT 'custom' NOT NULL,
	`package_manager` text,
	`default_port` integer,
	`detected_metadata_json` text DEFAULT '{}' NOT NULL,
	`auto_start` integer DEFAULT false NOT NULL,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_idx` ON `projects` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `projects_dir_idx` ON `projects` (`directory_path`);--> statement-breakpoint
CREATE TABLE `quick_tunnels` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`project_id` text,
	`service_id` text,
	`target_url` text NOT NULL,
	`public_url` text,
	`use_gateway` integer DEFAULT false NOT NULL,
	`pid` integer,
	`status` text DEFAULT 'stopped' NOT NULL,
	`expires_at` text,
	`last_error` text,
	`logs_tail` text,
	`started_at` text,
	`stopped_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `quick_tunnels_status_idx` ON `quick_tunnels` (`status`);--> statement-breakpoint
CREATE TABLE `background_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_type` text NOT NULL,
	`correlation_id` text,
	`resource_key` text,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`result_json` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`progress_percent` integer DEFAULT 0 NOT NULL,
	`progress_message` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`timeout_ms` integer DEFAULT 120000 NOT NULL,
	`locked_by` text,
	`lease_expires_at` text,
	`run_after` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`started_at` text,
	`completed_at` text,
	`error_message` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `bg_jobs_status_run_after_idx` ON `background_jobs` (`status`,`run_after`,`priority`);--> statement-breakpoint
CREATE INDEX `bg_jobs_resource_key_idx` ON `background_jobs` (`resource_key`,`status`);--> statement-breakpoint
CREATE TABLE `cloudflared_installations` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`arch` text NOT NULL,
	`executable_path` text NOT NULL,
	`version` text,
	`install_method` text DEFAULT 'unknown' NOT NULL,
	`is_managed` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`verified_at` text,
	`latest_available_version` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cloudflared_services` (
	`id` text PRIMARY KEY NOT NULL,
	`connector_key` text NOT NULL,
	`tunnel_id` text NOT NULL,
	`service_manager` text DEFAULT 'child_process' NOT NULL,
	`token_file_path` text,
	`config_file_path` text,
	`pid` integer,
	`status` text DEFAULT 'stopped' NOT NULL,
	`auto_start` integer DEFAULT false NOT NULL,
	`restart_policy` text DEFAULT 'on-failure' NOT NULL,
	`executable_path` text,
	`version` text,
	`uptime_started_at` text,
	`last_error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cloudflared_services_connector_key_unique` ON `cloudflared_services` (`connector_key`);--> statement-breakpoint
CREATE INDEX `cloudflared_services_tunnel_idx` ON `cloudflared_services` (`tunnel_id`);--> statement-breakpoint
CREATE TABLE `gateway_configuration_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`gateway_instance_id` text,
	`version` integer NOT NULL,
	`routes_snapshot_json` text NOT NULL,
	`change_summary` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`gateway_instance_id`) REFERENCES `gateway_instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `gateway_events` (
	`id` text PRIMARY KEY NOT NULL,
	`gateway_instance_id` text,
	`event_type` text NOT NULL,
	`message` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`gateway_instance_id`) REFERENCES `gateway_instances`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `gateway_events_created_idx` ON `gateway_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `gateway_instances` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`listen_host` text DEFAULT '127.0.0.1' NOT NULL,
	`listen_port` integer DEFAULT 9080 NOT NULL,
	`status` text DEFAULT 'stopped' NOT NULL,
	`pid` integer,
	`dropped_log_count` integer DEFAULT 0 NOT NULL,
	`active_connections` integer DEFAULT 0 NOT NULL,
	`last_heartbeat_at` text,
	`started_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gateway_instances_name_unique` ON `gateway_instances` (`name`);--> statement-breakpoint
CREATE TABLE `gateway_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`gateway_instance_id` text,
	`requests_count` integer DEFAULT 0 NOT NULL,
	`error_count` integer DEFAULT 0 NOT NULL,
	`dropped_log_count` integer DEFAULT 0 NOT NULL,
	`active_connections` integer DEFAULT 0 NOT NULL,
	`bytes_in` integer DEFAULT 0 NOT NULL,
	`bytes_out` integer DEFAULT 0 NOT NULL,
	`recorded_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`gateway_instance_id`) REFERENCES `gateway_instances`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `gateway_metrics_recorded_idx` ON `gateway_metrics` (`recorded_at`);--> statement-breakpoint
CREATE TABLE `gateway_routes` (
	`id` text PRIMARY KEY NOT NULL,
	`cloudflare_account_id` text,
	`tunnel_id` text,
	`hostname_id` text,
	`project_id` text,
	`project_service_id` text,
	`public_hostname` text NOT NULL,
	`path_pattern` text DEFAULT '/' NOT NULL,
	`origin_url` text NOT NULL,
	`origin_protocol` text DEFAULT 'http' NOT NULL,
	`origin_host` text NOT NULL,
	`origin_port` integer NOT NULL,
	`gateway_listener` text DEFAULT '127.0.0.1:9080' NOT NULL,
	`route_priority` integer DEFAULT 100 NOT NULL,
	`preserve_host_header` integer DEFAULT true NOT NULL,
	`origin_host_header` text,
	`verify_origin_tls` integer DEFAULT true NOT NULL,
	`connection_timeout_ms` integer DEFAULT 10000 NOT NULL,
	`request_timeout_ms` integer DEFAULT 60000 NOT NULL,
	`idle_timeout_ms` integer DEFAULT 120000 NOT NULL,
	`websocket_enabled` integer DEFAULT true NOT NULL,
	`streaming_enabled` integer DEFAULT true NOT NULL,
	`traffic_logging_enabled` integer DEFAULT true NOT NULL,
	`capture_policy_id` text,
	`enabled` integer DEFAULT true NOT NULL,
	`configuration_version` integer DEFAULT 1 NOT NULL,
	`last_deployed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`cloudflare_account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`hostname_id`) REFERENCES `tunnel_hostnames`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `gateway_routes_hostname_idx` ON `gateway_routes` (`public_hostname`);--> statement-breakpoint
CREATE INDEX `gateway_routes_enabled_idx` ON `gateway_routes` (`enabled`,`route_priority`);--> statement-breakpoint
CREATE TABLE `job_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`status` text NOT NULL,
	`worker_id` text,
	`error_message` text,
	`started_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`job_id`) REFERENCES `background_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `job_attempts_job_idx` ON `job_attempts` (`job_id`);--> statement-breakpoint
CREATE TABLE `job_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`metadata_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `background_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `job_logs_job_idx` ON `job_logs` (`job_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `managed_processes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`process_type` text NOT NULL,
	`supervisor` text DEFAULT 'pm2' NOT NULL,
	`pid` integer,
	`status` text DEFAULT 'stopped' NOT NULL,
	`cpu_percent` real,
	`memory_bytes` integer,
	`restart_count` integer DEFAULT 0 NOT NULL,
	`auto_start` integer DEFAULT true NOT NULL,
	`config_json` text DEFAULT '{}' NOT NULL,
	`last_restart_at` text,
	`last_error` text,
	`started_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `managed_processes_name_unique` ON `managed_processes` (`name`);--> statement-breakpoint
CREATE TABLE `process_events` (
	`id` text PRIMARY KEY NOT NULL,
	`process_id` text,
	`process_name` text NOT NULL,
	`event_type` text NOT NULL,
	`message` text,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`process_id`) REFERENCES `managed_processes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `process_events_name_created_idx` ON `process_events` (`process_name`,`created_at`);--> statement-breakpoint
CREATE TABLE `process_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`process_name` text NOT NULL,
	`stream` text DEFAULT 'stdout' NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `process_logs_name_created_idx` ON `process_logs` (`process_name`,`created_at`);--> statement-breakpoint
CREATE TABLE `process_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`process_id` text,
	`cpu_percent` real,
	`memory_bytes` integer,
	`uptime_seconds` integer,
	`recorded_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`process_id`) REFERENCES `managed_processes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `process_metrics_proc_idx` ON `process_metrics` (`process_id`,`recorded_at`);--> statement-breakpoint
CREATE TABLE `synchronization_items` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_id` text,
	`action` text NOT NULL,
	`message` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `synchronization_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sync_items_run_idx` ON `synchronization_items` (`run_id`);--> statement-breakpoint
CREATE TABLE `synchronization_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`account_id` text,
	`scope` text DEFAULT 'full' NOT NULL,
	`trigger` text DEFAULT 'manual' NOT NULL,
	`correlation_id` text,
	`status` text DEFAULT 'running' NOT NULL,
	`items_discovered` integer DEFAULT 0 NOT NULL,
	`items_updated` integer DEFAULT 0 NOT NULL,
	`items_deleted` integer DEFAULT 0 NOT NULL,
	`items_failed` integer DEFAULT 0 NOT NULL,
	`error_summary` text,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sync_runs_conn_started_idx` ON `synchronization_runs` (`connection_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `synchronization_states` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`resource_type` text NOT NULL,
	`interval_seconds` integer DEFAULT 300 NOT NULL,
	`last_synced_at` text,
	`next_sync_at` text,
	`last_status` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`cursor` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_states_conn_res_idx` ON `synchronization_states` (`connection_id`,`resource_type`);--> statement-breakpoint
CREATE TABLE `health_check_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`result_id` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`status` text NOT NULL,
	`duration_ms` real,
	`error_code` text,
	`error_message` text,
	`started_at` text NOT NULL,
	`completed_at` text NOT NULL,
	FOREIGN KEY (`result_id`) REFERENCES `health_check_results`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hc_attempts_result_idx` ON `health_check_attempts` (`result_id`);--> statement-breakpoint
CREATE TABLE `health_check_results` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`execution_id` text NOT NULL,
	`correlation_id` text,
	`check_type` text NOT NULL,
	`target_url` text,
	`request_method` text,
	`sanitized_request_headers` text,
	`sanitized_request_body` text,
	`response_status_code` integer,
	`sanitized_response_headers` text,
	`sanitized_response_body` text,
	`response_content_type` text,
	`response_size_bytes` integer,
	`response_body_truncated` integer DEFAULT false NOT NULL,
	`resolved_ip_address` text,
	`dns_duration_ms` real,
	`connection_duration_ms` real,
	`tls_duration_ms` real,
	`time_to_first_byte_ms` real,
	`download_duration_ms` real,
	`total_duration_ms` real,
	`tls_certificate_metadata` text,
	`redirect_chain` text,
	`assertion_results` text,
	`status` text NOT NULL,
	`attempt_number` integer DEFAULT 1 NOT NULL,
	`error_code` text,
	`error_message` text,
	`started_at` text NOT NULL,
	`completed_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `health_monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hc_results_monitor_created_idx` ON `health_check_results` (`monitor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `hc_results_status_idx` ON `health_check_results` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `health_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`severity` text DEFAULT 'critical' NOT NULL,
	`failure_reason` text,
	`failure_count` integer DEFAULT 1 NOT NULL,
	`recovery_count` integer DEFAULT 0 NOT NULL,
	`trigger_result_id` text,
	`started_at` text NOT NULL,
	`acknowledged_at` text,
	`acknowledged_by` text,
	`resolved_at` text,
	`downtime_duration_ms` integer,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `health_monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trigger_result_id`) REFERENCES `health_check_results`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `hc_incidents_monitor_status_idx` ON `health_incidents` (`monitor_id`,`status`);--> statement-breakpoint
CREATE INDEX `hc_incidents_started_idx` ON `health_incidents` (`started_at`);--> statement-breakpoint
CREATE TABLE `health_monitor_statistics` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`period` text NOT NULL,
	`total_checks` integer DEFAULT 0 NOT NULL,
	`successful_checks` integer DEFAULT 0 NOT NULL,
	`failed_checks` integer DEFAULT 0 NOT NULL,
	`observed_uptime_percent` real,
	`avg_duration_ms` real,
	`min_duration_ms` real,
	`max_duration_ms` real,
	`median_duration_ms` real,
	`p95_duration_ms` real,
	`p99_duration_ms` real,
	`incident_count` integer DEFAULT 0 NOT NULL,
	`total_downtime_ms` integer DEFAULT 0 NOT NULL,
	`computed_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `health_monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `hc_stats_monitor_period_idx` ON `health_monitor_statistics` (`monitor_id`,`period`);--> statement-breakpoint
CREATE TABLE `health_monitors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`project_id` text,
	`project_service_id` text,
	`cloudflare_account_id` text,
	`tunnel_id` text,
	`hostname_id` text,
	`connector_id` text,
	`monitor_type` text NOT NULL,
	`target_url` text,
	`target_host` text,
	`target_port` integer,
	`request_method` text DEFAULT 'GET' NOT NULL,
	`encrypted_request_headers` text,
	`encrypted_request_body` text,
	`expected_status_codes` text DEFAULT '[200,201,204,301,302]' NOT NULL,
	`expected_headers` text,
	`response_assertions` text,
	`response_time_threshold_ms` integer DEFAULT 5000 NOT NULL,
	`timeout_ms` integer DEFAULT 10000 NOT NULL,
	`interval_seconds` integer DEFAULT 60 NOT NULL,
	`retry_count` integer DEFAULT 1 NOT NULL,
	`retry_delay_ms` integer DEFAULT 1000 NOT NULL,
	`failure_threshold` integer DEFAULT 2 NOT NULL,
	`recovery_threshold` integer DEFAULT 2 NOT NULL,
	`follow_redirects` integer DEFAULT true NOT NULL,
	`verify_tls` integer DEFAULT true NOT NULL,
	`capture_response` integer DEFAULT true NOT NULL,
	`capture_limit_bytes` integer DEFAULT 32768 NOT NULL,
	`state_changing_approved` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`current_status` text DEFAULT 'unknown' NOT NULL,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`consecutive_successes` integer DEFAULT 0 NOT NULL,
	`last_checked_at` text,
	`last_success_at` text,
	`last_failure_at` text,
	`next_check_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_service_id`) REFERENCES `project_services`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`cloudflare_account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`hostname_id`) REFERENCES `tunnel_hostnames`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`connector_id`) REFERENCES `cloudflared_services`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `health_monitors_enabled_next_idx` ON `health_monitors` (`enabled`,`next_check_at`);--> statement-breakpoint
CREATE INDEX `health_monitors_status_idx` ON `health_monitors` (`current_status`);--> statement-breakpoint
CREATE TABLE `health_status_events` (
	`id` text PRIMARY KEY NOT NULL,
	`monitor_id` text NOT NULL,
	`previous_status` text NOT NULL,
	`new_status` text NOT NULL,
	`trigger_result_id` text,
	`reason` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`monitor_id`) REFERENCES `health_monitors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trigger_result_id`) REFERENCES `health_check_results`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `hc_status_events_monitor_idx` ON `health_status_events` (`monitor_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `traffic_capture_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`mode` text DEFAULT 'metadata_and_headers' NOT NULL,
	`max_request_body_bytes` integer DEFAULT 65536 NOT NULL,
	`max_response_body_bytes` integer DEFAULT 65536 NOT NULL,
	`allowed_content_types_json` text DEFAULT '[]' NOT NULL,
	`excluded_content_types_json` text DEFAULT '[]' NOT NULL,
	`excluded_paths_json` text DEFAULT '[]' NOT NULL,
	`excluded_methods_json` text DEFAULT '[]' NOT NULL,
	`sensitive_header_names_json` text DEFAULT '[]' NOT NULL,
	`sensitive_field_names_json` text DEFAULT '[]' NOT NULL,
	`sampling_rate` real DEFAULT 1 NOT NULL,
	`retention_days` integer DEFAULT 7 NOT NULL,
	`anonymize_client_ip` integer DEFAULT false NOT NULL,
	`error_only_payloads` integer DEFAULT false NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_capture_policies_name_unique` ON `traffic_capture_policies` (`name`);--> statement-breakpoint
CREATE TABLE `traffic_daily_statistics` (
	`id` text PRIMARY KEY NOT NULL,
	`bucket_start` text NOT NULL,
	`hostname` text DEFAULT '__all__' NOT NULL,
	`total_requests` integer DEFAULT 0 NOT NULL,
	`success_count` integer DEFAULT 0 NOT NULL,
	`client_error_count` integer DEFAULT 0 NOT NULL,
	`server_error_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`bytes_in` integer DEFAULT 0 NOT NULL,
	`bytes_out` integer DEFAULT 0 NOT NULL,
	`avg_duration_ms` real,
	`p95_duration_ms` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_day_stats_bucket_host_idx` ON `traffic_daily_statistics` (`bucket_start`,`hostname`);--> statement-breakpoint
CREATE TABLE `traffic_hourly_statistics` (
	`id` text PRIMARY KEY NOT NULL,
	`bucket_start` text NOT NULL,
	`hostname` text DEFAULT '__all__' NOT NULL,
	`total_requests` integer DEFAULT 0 NOT NULL,
	`success_count` integer DEFAULT 0 NOT NULL,
	`client_error_count` integer DEFAULT 0 NOT NULL,
	`server_error_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`bytes_in` integer DEFAULT 0 NOT NULL,
	`bytes_out` integer DEFAULT 0 NOT NULL,
	`avg_duration_ms` real,
	`p95_duration_ms` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_hr_stats_bucket_host_idx` ON `traffic_hourly_statistics` (`bucket_start`,`hostname`);--> statement-breakpoint
CREATE TABLE `traffic_minute_statistics` (
	`id` text PRIMARY KEY NOT NULL,
	`bucket_start` text NOT NULL,
	`hostname` text DEFAULT '__all__' NOT NULL,
	`tunnel_id` text,
	`project_id` text,
	`total_requests` integer DEFAULT 0 NOT NULL,
	`success_count` integer DEFAULT 0 NOT NULL,
	`client_error_count` integer DEFAULT 0 NOT NULL,
	`server_error_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`bytes_in` integer DEFAULT 0 NOT NULL,
	`bytes_out` integer DEFAULT 0 NOT NULL,
	`avg_duration_ms` real,
	`p95_duration_ms` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `traffic_min_stats_bucket_host_idx` ON `traffic_minute_statistics` (`bucket_start`,`hostname`);--> statement-breakpoint
CREATE TABLE `traffic_payloads` (
	`id` text PRIMARY KEY NOT NULL,
	`traffic_request_id` text NOT NULL,
	`payload_type` text NOT NULL,
	`content_type` text,
	`content_encoding` text,
	`original_size_bytes` integer DEFAULT 0 NOT NULL,
	`captured_size_bytes` integer DEFAULT 0 NOT NULL,
	`storage_type` text DEFAULT 'sqlite_blob' NOT NULL,
	`encrypted_payload` blob,
	`storage_reference` text,
	`compression_type` text DEFAULT 'none' NOT NULL,
	`encryption_key_id` text,
	`is_truncated` integer DEFAULT false NOT NULL,
	`is_redacted` integer DEFAULT false NOT NULL,
	`capture_status` text DEFAULT 'captured' NOT NULL,
	`checksum` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`expires_at` text,
	FOREIGN KEY (`traffic_request_id`) REFERENCES `traffic_requests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `traffic_payloads_req_idx` ON `traffic_payloads` (`traffic_request_id`);--> statement-breakpoint
CREATE INDEX `traffic_payloads_expires_idx` ON `traffic_payloads` (`expires_at`);--> statement-breakpoint
CREATE TABLE `traffic_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`correlation_id` text,
	`trace_id` text,
	`cloudflare_account_id` text,
	`tunnel_id` text,
	`hostname_id` text,
	`connector_id` text,
	`project_id` text,
	`gateway_route_id` text,
	`gateway_instance_id` text,
	`method` text NOT NULL,
	`protocol` text DEFAULT 'http' NOT NULL,
	`http_version` text DEFAULT '1.1' NOT NULL,
	`hostname` text NOT NULL,
	`path` text NOT NULL,
	`sanitized_url` text NOT NULL,
	`sanitized_query` text,
	`sanitized_request_headers` text,
	`request_body_reference` text,
	`request_content_type` text,
	`request_size_bytes` integer DEFAULT 0 NOT NULL,
	`request_body_captured` integer DEFAULT false NOT NULL,
	`request_body_truncated` integer DEFAULT false NOT NULL,
	`response_status` integer,
	`sanitized_response_headers` text,
	`response_body_reference` text,
	`response_content_type` text,
	`response_size_bytes` integer DEFAULT 0 NOT NULL,
	`response_body_captured` integer DEFAULT false NOT NULL,
	`response_body_truncated` integer DEFAULT false NOT NULL,
	`client_ip_metadata` text,
	`user_agent` text,
	`sanitized_referrer` text,
	`cloudflare_ray_id` text,
	`cloudflare_country` text,
	`origin_url` text,
	`origin_status` integer,
	`connection_duration_ms` real,
	`time_to_first_byte_ms` real,
	`origin_duration_ms` real,
	`gateway_duration_ms` real,
	`total_duration_ms` real,
	`status` text DEFAULT 'received' NOT NULL,
	`error_code` text,
	`error_message` text,
	`received_at` text NOT NULL,
	`forwarded_at` text,
	`response_started_at` text,
	`completed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`cloudflare_account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`hostname_id`) REFERENCES `tunnel_hostnames`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`connector_id`) REFERENCES `cloudflared_services`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`gateway_route_id`) REFERENCES `gateway_routes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`gateway_instance_id`) REFERENCES `gateway_instances`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `traffic_req_created_idx` ON `traffic_requests` (`created_at`);--> statement-breakpoint
CREATE INDEX `traffic_req_hostname_created_idx` ON `traffic_requests` (`hostname`,`created_at`);--> statement-breakpoint
CREATE INDEX `traffic_req_status_created_idx` ON `traffic_requests` (`response_status`,`created_at`);--> statement-breakpoint
CREATE INDEX `traffic_req_method_idx` ON `traffic_requests` (`method`);--> statement-breakpoint
CREATE INDEX `traffic_req_tunnel_idx` ON `traffic_requests` (`tunnel_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `traffic_req_project_idx` ON `traffic_requests` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `traffic_req_corr_idx` ON `traffic_requests` (`correlation_id`);--> statement-breakpoint
CREATE INDEX `traffic_req_ray_idx` ON `traffic_requests` (`cloudflare_ray_id`);--> statement-breakpoint
CREATE TABLE `api_request_environments` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`encrypted_variables` text NOT NULL,
	`is_active` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_request_environments_name_unique` ON `api_request_environments` (`name`);--> statement-breakpoint
CREATE TABLE `endpoint_protection_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`hostname_id` text,
	`public_hostname` text NOT NULL,
	`protection_type` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`username` text,
	`password_hash` text,
	`ip_allowlist_json` text DEFAULT '[]' NOT NULL,
	`rate_limit_per_minute` integer,
	`expires_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`hostname_id`) REFERENCES `tunnel_hostnames`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `endpoint_prot_hostname_idx` ON `endpoint_protection_rules` (`public_hostname`);--> statement-breakpoint
CREATE TABLE `network_diagnostics` (
	`id` text PRIMARY KEY NOT NULL,
	`check_type` text NOT NULL,
	`target` text,
	`status` text NOT NULL,
	`duration_ms` integer,
	`summary` text NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL,
	`remediation` text,
	`run_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`run_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `net_diag_created_idx` ON `network_diagnostics` (`created_at`);--> statement-breakpoint
CREATE TABLE `request_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `request_replays` (
	`id` text PRIMARY KEY NOT NULL,
	`source_traffic_request_id` text,
	`target_origin_url` text NOT NULL,
	`method` text NOT NULL,
	`path` text NOT NULL,
	`sanitized_headers` text,
	`sanitized_body` text,
	`response_status` integer,
	`sanitized_response_headers` text,
	`sanitized_response_body` text,
	`duration_ms` integer,
	`status` text DEFAULT 'completed' NOT NULL,
	`error_message` text,
	`executed_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`source_traffic_request_id`) REFERENCES `traffic_requests`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`executed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `request_replays_source_idx` ON `request_replays` (`source_traffic_request_id`);--> statement-breakpoint
CREATE TABLE `saved_api_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_id` text,
	`name` text NOT NULL,
	`method` text DEFAULT 'GET' NOT NULL,
	`url` text NOT NULL,
	`query_params_json` text DEFAULT '[]' NOT NULL,
	`headers_json` text DEFAULT '[]' NOT NULL,
	`body_type` text DEFAULT 'none' NOT NULL,
	`body_content` text,
	`encrypted_auth_config` text,
	`allow_external` integer DEFAULT false NOT NULL,
	`last_response_status` integer,
	`last_duration_ms` integer,
	`last_executed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `request_collections`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `saved_api_requests_collection_idx` ON `saved_api_requests` (`collection_id`);--> statement-breakpoint
CREATE TABLE `temporary_access_links` (
	`id` text PRIMARY KEY NOT NULL,
	`public_hostname` text NOT NULL,
	`token_hash` text NOT NULL,
	`label` text,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `temp_access_links_host_idx` ON `temporary_access_links` (`public_hostname`);--> statement-breakpoint
CREATE TABLE `webhook_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`project_id` text,
	`tunnel_id` text,
	`response_status` integer DEFAULT 200 NOT NULL,
	`response_headers_json` text DEFAULT '{}' NOT NULL,
	`response_body` text DEFAULT '{"ok":true}' NOT NULL,
	`response_delay_ms` integer DEFAULT 0 NOT NULL,
	`encrypted_signing_secret` text,
	`signature_provider` text,
	`signature_header` text,
	`enabled` integer DEFAULT true NOT NULL,
	`expires_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tunnel_id`) REFERENCES `cloudflare_tunnels`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_endpoints_slug_unique` ON `webhook_endpoints` (`slug`);--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint_id` text NOT NULL,
	`traffic_request_id` text,
	`method` text NOT NULL,
	`sanitized_headers` text,
	`sanitized_query` text,
	`sanitized_body` text,
	`content_type` text,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`signature_valid` integer,
	`forwarded_status` text,
	`forwarded_response_code` integer,
	`forwarded_error` text,
	`source_ip` text,
	`received_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`endpoint_id`) REFERENCES `webhook_endpoints`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`traffic_request_id`) REFERENCES `traffic_requests`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `webhook_events_endpoint_received_idx` ON `webhook_events` (`endpoint_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `webhook_forwarding_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint_id` text NOT NULL,
	`target_url` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`preserve_headers` integer DEFAULT true NOT NULL,
	`fail_on_forward_error` integer DEFAULT true NOT NULL,
	`timeout_ms` integer DEFAULT 10000 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`endpoint_id`) REFERENCES `webhook_endpoints`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhook_fwd_rules_endpoint_idx` ON `webhook_forwarding_rules` (`endpoint_id`);--> statement-breakpoint
CREATE TABLE `api_request_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`api_request_log_id` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`sanitized_request_metadata` text,
	`response_status` integer,
	`sanitized_response_metadata` text,
	`duration_ms` integer,
	`retry_reason` text,
	`retry_delay_ms` integer,
	`error_code` text,
	`error_message` text,
	`started_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`api_request_log_id`) REFERENCES `api_request_logs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `api_req_attempts_log_idx` ON `api_request_attempts` (`api_request_log_id`,`attempt_number`);--> statement-breakpoint
CREATE TABLE `api_request_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`correlation_id` text,
	`parent_request_id` text,
	`user_id` text,
	`connection_id` text,
	`cloudflare_account_id` text,
	`cloudflare_zone_id` text,
	`background_job_id` text,
	`synchronization_run_id` text,
	`provider` text DEFAULT 'cloudflare' NOT NULL,
	`operation` text NOT NULL,
	`resource_type` text,
	`resource_id` text,
	`method` text NOT NULL,
	`base_url` text NOT NULL,
	`endpoint` text NOT NULL,
	`sanitized_request_url` text NOT NULL,
	`sanitized_request_headers` text,
	`sanitized_request_query` text,
	`sanitized_request_body` text,
	`response_status` integer,
	`sanitized_response_headers` text,
	`sanitized_response_body` text,
	`request_size_bytes` integer DEFAULT 0 NOT NULL,
	`response_size_bytes` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`is_rate_limited` integer DEFAULT false NOT NULL,
	`error_code` text,
	`error_message` text,
	`cloudflare_errors` text,
	`cloudflare_messages` text,
	`cloudflare_ray_id` text,
	`rate_limit_metadata` text,
	`source` text DEFAULT 'web' NOT NULL,
	`started_at` text NOT NULL,
	`completed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`connection_id`) REFERENCES `cloudflare_connections`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`cloudflare_account_id`) REFERENCES `cloudflare_accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`cloudflare_zone_id`) REFERENCES `cloudflare_zones`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `api_req_logs_created_idx` ON `api_request_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `api_req_logs_status_idx` ON `api_request_logs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `api_req_logs_conn_idx` ON `api_request_logs` (`connection_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `api_req_logs_corr_idx` ON `api_request_logs` (`correlation_id`);--> statement-breakpoint
CREATE INDEX `api_req_logs_operation_idx` ON `api_request_logs` (`operation`);--> statement-breakpoint
CREATE TABLE `application_launch_history` (
	`id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`platform` text NOT NULL,
	`arch` text NOT NULL,
	`node_version` text NOT NULL,
	`pid` integer NOT NULL,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`stopped_at` text,
	`exit_reason` text
);
--> statement-breakpoint
CREATE TABLE `application_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`category` text DEFAULT 'app' NOT NULL,
	`source` text DEFAULT 'web' NOT NULL,
	`correlation_id` text,
	`message` text NOT NULL,
	`metadata_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `app_logs_created_level_idx` ON `application_logs` (`created_at`,`level`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`action` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_id` text,
	`outcome` text DEFAULT 'success' NOT NULL,
	`ip_address` text,
	`correlation_id` text,
	`metadata_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `authentication_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`email` text,
	`event_type` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`reason` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `auth_logs_created_idx` ON `authentication_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `backups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`file_path` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`checksum_sha256` text NOT NULL,
	`is_encrypted` integer DEFAULT false NOT NULL,
	`includes_payloads` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`notes` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `connector_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`connector_service_id` text,
	`tunnel_id` text,
	`stream` text DEFAULT 'stdout' NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `connector_logs_created_idx` ON `connector_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `installation_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`component` text DEFAULT 'cloudflared' NOT NULL,
	`action` text NOT NULL,
	`status` text NOT NULL,
	`message` text NOT NULL,
	`details_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `install_logs_created_idx` ON `installation_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `log_retention_policies` (
	`category` text PRIMARY KEY NOT NULL,
	`retention_days` integer NOT NULL,
	`max_size_bytes` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`last_cleanup_at` text,
	`last_deleted_count` integer DEFAULT 0 NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notification_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`channel_type` text NOT NULL,
	`encrypted_config` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_tested_at` text,
	`last_error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notification_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`notification_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`sent_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`channel_id`) REFERENCES `notification_channels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notif_deliveries_notif_idx` ON `notification_deliveries` (`notification_id`);--> statement-breakpoint
CREATE TABLE `notification_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`event_type` text NOT NULL,
	`channel_id` text NOT NULL,
	`cooldown_seconds` integer DEFAULT 300 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`channel_id`) REFERENCES `notification_channels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`category` text DEFAULT 'system' NOT NULL,
	`resource_type` text,
	`resource_id` text,
	`dedup_key` text,
	`is_read` integer DEFAULT false NOT NULL,
	`read_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notifications_unread_idx` ON `notifications` (`is_read`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_dedup_idx` ON `notifications` (`dedup_key`,`created_at`);--> statement-breakpoint
CREATE TABLE `security_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`event_type` text NOT NULL,
	`source` text DEFAULT 'web' NOT NULL,
	`ip_address` text,
	`message` text NOT NULL,
	`metadata_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `security_logs_created_idx` ON `security_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `storage_statistics` (
	`id` text PRIMARY KEY NOT NULL,
	`category` text NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`recorded_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `system_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`source` text DEFAULT 'system' NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`metadata_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `system_events_created_idx` ON `system_events` (`created_at`);