CREATE TABLE `whatsapp_connections` (
	`shop_id` text PRIMARY KEY NOT NULL,
	`provider` text DEFAULT 'zapi' NOT NULL,
	`instance_id` text NOT NULL,
	`token` text NOT NULL,
	`client_token` text NOT NULL,
	`webhook_secret` text NOT NULL,
	`status` text DEFAULT 'aguardando' NOT NULL,
	`phone` text,
	`last_error` text,
	`connected_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shop_id`) REFERENCES `barbershops`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `whatsapp_connections_webhook_secret_unique` ON `whatsapp_connections` (`webhook_secret`);--> statement-breakpoint
ALTER TABLE `crm_messages` ADD `provider_message_id` text;--> statement-breakpoint
ALTER TABLE `crm_messages` ADD `delivery_error` text;