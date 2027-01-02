CREATE TABLE "portal_google_requests" (
	"hash" text PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"generation" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"email" text NOT NULL,
	"subject" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recipient_portals" ADD COLUMN "google_approval" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "portal_google_requests" ADD CONSTRAINT "portal_google_requests_person_id_recipient_portals_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."recipient_portals"("person_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_google_requests" ADD CONSTRAINT "portal_google_requests_bill_id_share_links_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."share_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_google_by_person" ON "portal_google_requests" USING btree ("person_id","expires_at");
--> statement-breakpoint
-- Preserve preauthorized and code-only access. The seeded demo uses the new default.
UPDATE recipient_portals SET google_approval=false
WHERE enabled AND (SELECT shobj_description(oid,'pg_database') FROM pg_database
  WHERE datname=current_database()) IS DISTINCT FROM 'tally-demo';
