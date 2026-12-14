CREATE TABLE `rate_hits` (
	`id` text PRIMARY KEY NOT NULL,
	`bucket` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_hits_bucket_idx` ON `rate_hits` (`bucket`,`at`);