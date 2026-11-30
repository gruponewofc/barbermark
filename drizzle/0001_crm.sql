CREATE TABLE `appointments` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`client_id` text NOT NULL,
	`service_id` text NOT NULL,
	`professional_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`status` text DEFAULT 'agendado' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `professionals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `appointments_shop_start_idx` ON `appointments` (`shop_id`,`starts_at`);--> statement-breakpoint
CREATE TABLE `barbershops` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`timezone` text DEFAULT 'America/Sao_Paulo' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `barbershops_owner_user_id_unique` ON `barbershops` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`message` text NOT NULL,
	`segment` text NOT NULL,
	`sent_at` text,
	`recipients` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `campaigns_shop_idx` ON `campaigns` (`shop_id`);--> statement-breakpoint
CREATE TABLE `clients` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`birthday` text,
	`consent` integer DEFAULT false NOT NULL,
	`opted_out_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `clients_shop_idx` ON `clients` (`shop_id`);--> statement-breakpoint
CREATE TABLE `crm_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`client_id` text NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`appointment_id` text,
	`campaign_id` text,
	`body` text NOT NULL,
	`channel` text DEFAULT 'simulado' NOT NULL,
	`status` text DEFAULT 'enviada' NOT NULL,
	`sent_at` text NOT NULL,
	`reply` text,
	`replied_at` text,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crm_messages_dedupe_idx` ON `crm_messages` (`shop_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `crm_messages_shop_sent_idx` ON `crm_messages` (`shop_id`,`sent_at`);--> statement-breakpoint
CREATE TABLE `crm_settings` (
	`shop_id` text PRIMARY KEY NOT NULL,
	`reminder_enabled` integer DEFAULT true NOT NULL,
	`reminder_minutes` integer DEFAULT 30 NOT NULL,
	`reminder_template` text NOT NULL,
	`return_enabled` integer DEFAULT true NOT NULL,
	`return_grace_days` integer DEFAULT 2 NOT NULL,
	`return_min_visits` integer DEFAULT 2 NOT NULL,
	`return_template` text NOT NULL,
	`birthday_enabled` integer DEFAULT true NOT NULL,
	`birthday_discount` text DEFAULT '10%' NOT NULL,
	`birthday_template` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `professionals` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `professionals_shop_idx` ON `professionals` (`shop_id`);--> statement-breakpoint
CREATE TABLE `services` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`duration_min` integer NOT NULL,
	`price_cents` integer NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `services_shop_idx` ON `services` (`shop_id`);