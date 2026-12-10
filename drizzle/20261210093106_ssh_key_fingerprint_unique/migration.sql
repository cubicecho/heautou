DROP INDEX "uq_user_ssh_keys_user_id_fingerprint";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_ssh_keys_fingerprint" ON "user_ssh_keys" ("fingerprint");