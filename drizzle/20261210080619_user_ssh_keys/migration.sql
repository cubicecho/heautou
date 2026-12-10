CREATE TYPE "ssh_key_type" AS ENUM('ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'sk-ssh-ed25519@openssh.com', 'sk-ecdsa-sha2-nistp256@openssh.com', 'ssh-rsa');--> statement-breakpoint
ALTER TYPE "audit_type" ADD VALUE 'ssh_key_added';--> statement-breakpoint
ALTER TYPE "audit_type" ADD VALUE 'ssh_key_removed';--> statement-breakpoint
CREATE TABLE "user_ssh_keys" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"type" "ssh_key_type" NOT NULL,
	"key" text NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_user_ssh_keys_user_id" ON "user_ssh_keys" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_ssh_keys_user_id_fingerprint" ON "user_ssh_keys" ("user_id","fingerprint");