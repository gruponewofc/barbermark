CREATE TABLE `blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`professional_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'bloqueio' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`professional_id`) REFERENCES `professionals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `blocks_shop_idx` ON `blocks` (`shop_id`,`starts_at`);--> statement-breakpoint
CREATE TABLE `charges` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`client_id` text NOT NULL,
	`subscription_id` text,
	`amount_cents` integer NOT NULL,
	`description` text NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`due_at` text NOT NULL,
	`paid_at` text,
	`provider` text DEFAULT 'simulado' NOT NULL,
	`provider_id` text,
	`pix_code` text,
	`pay_url` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `charges_shop_idx` ON `charges` (`shop_id`,`due_at`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`name` text NOT NULL,
	`price_cents` integer NOT NULL,
	`cost_cents` integer DEFAULT 0 NOT NULL,
	`stock` integer DEFAULT 0 NOT NULL,
	`min_stock` integer DEFAULT 0 NOT NULL,
	`removed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `products_shop_idx` ON `products` (`shop_id`);--> statement-breakpoint
CREATE TABLE `stock_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`product_id` text NOT NULL,
	`kind` text NOT NULL,
	`qty` integer NOT NULL,
	`unit_cents` integer DEFAULT 0 NOT NULL,
	`cost_cents` integer DEFAULT 0 NOT NULL,
	`client_id` text,
	`appointment_id` text,
	`professional_id` text,
	`payment_method` text,
	`at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stock_moves_shop_idx` ON `stock_moves` (`shop_id`,`at`);--> statement-breakpoint
CREATE TABLE `waitlist` (
	`id` text PRIMARY KEY NOT NULL,
	`shop_id` text NOT NULL,
	`client_id` text NOT NULL,
	`service_id` text NOT NULL,
	`professional_id` text,
	`day` text NOT NULL,
	`from_time` text NOT NULL,
	`to_time` text NOT NULL,
	`status` text DEFAULT 'ativo' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `waitlist_shop_idx` ON `waitlist` (`shop_id`,`day`);--> statement-breakpoint
ALTER TABLE `crm_settings` ADD `billing_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `crm_settings` ADD `billing_days_before` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `crm_settings` ADD `billing_provider` text DEFAULT 'simulado' NOT NULL;--> statement-breakpoint
ALTER TABLE `professionals` ADD `work_hours` text;