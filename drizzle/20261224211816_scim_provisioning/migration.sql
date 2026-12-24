ALTER TYPE "audit_type" ADD VALUE 'client_scim_set';--> statement-breakpoint
ALTER TYPE "audit_type" ADD VALUE 'client_scim_removed';--> statement-breakpoint
ALTER TYPE "audit_type" ADD VALUE 'app_provisioning_failed';--> statement-breakpoint
CREATE TABLE "app_accounts" (
	"client_id" text,
	"user_id" text,
	"base_url" text NOT NULL,
	"remote_id" text,
	"username" text NOT NULL,
	"sent" jsonb,
	CONSTRAINT "pk_app_accounts" PRIMARY KEY("client_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "scim_base_url" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "scim_token" text;