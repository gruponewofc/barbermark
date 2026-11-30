CREATE TABLE `crm_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`trigger` text NOT NULL,
	`offset` integer NOT NULL,
	`service_id` text,
	`professional_id` text,
	`message` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crm_rules_shop_idx` ON `crm_rules` (`shop_id`);--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text DEFAULT 'recepcao' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_shop_email_idx` ON `members` (`shop_id`,`email`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`price_cents` integer NOT NULL,
	`service_ids` text NOT NULL,
	`quantity` integer,
	`discount_pct` integer DEFAULT 0 NOT NULL,
	`removed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `plans_shop_idx` ON `plans` (`shop_id`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`client_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`started_at` text NOT NULL,
	`renews_at` text NOT NULL,
	`last_paid_at` text,
	`status` text DEFAULT 'ativo' NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `subscriptions_shop_idx` ON `subscriptions` (`shop_id`);--> statement-breakpoint
ALTER TABLE `appointments` ADD `payment_method` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `subscription_id` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `reference_photo` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `email` text;--> statement-breakpoint
ALTER TABLE `crm_messages` ADD `rule_id` text;--> statement-breakpoint
ALTER TABLE `professionals` ADD `commission_pct` integer DEFAULT 40 NOT NULL;--> statement-breakpoint
ALTER TABLE `professionals` ADD `email` text;