CREATE TABLE `payment_gateways` (
	`shop_id` text PRIMARY KEY NOT NULL,
	`provider` text DEFAULT 'asaas' NOT NULL,
	`env` text DEFAULT 'producao' NOT NULL,
	`api_key` text NOT NULL,
	`webhook_token` text NOT NULL,
	`webhook_ok` integer DEFAULT false NOT NULL,
	`last_error` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_gateways_webhook_token_unique` ON `payment_gateways` (`webhook_token`);--> statement-breakpoint
ALTER TABLE `charges` ADD `method` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `cpf` text;--> statement-breakpoint
ALTER TABLE `clients` ADD `gateway_customer_id` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `pay_mode` text DEFAULT 'balcao' NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `gateway_sub_id` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `pay_url` text;