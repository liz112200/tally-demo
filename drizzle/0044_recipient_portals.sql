CREATE TABLE "contributions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"bill_id" uuid,
	"state" text NOT NULL,
	"revision" integer NOT NULL,
	"entry" jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"share_id" uuid,
	"settlement_id" uuid,
	"bank_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contribution_state" CHECK ("contributions"."state" in ('pending','changes','approved','linked','declined','withdrawn')),
	CONSTRAINT "contribution_target" CHECK (num_nonnulls("contributions"."share_id", "contributions"."settlement_id") <= 1)
);
--> statement-breakpoint
CREATE TABLE "recipient_portals" (
	"person_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"email" text,
	"generation" uuid DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" text,
	"code_bill" uuid,
	"code_expires" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"sends" integer DEFAULT 0 NOT NULL,
	"window_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "recipient_sessions" (
	"hash" text PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_person_id_recipient_portals_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."recipient_portals"("person_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_bill_id_share_links_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."share_links"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_share_id_split_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."split_shares"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_bank_id_transactions_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipient_portals" ADD CONSTRAINT "recipient_portals_person_id_persons_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipient_sessions" ADD CONSTRAINT "recipient_sessions_person_id_recipient_portals_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."recipient_portals"("person_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contributions_inbox" ON "contributions" USING btree ("person_id","state","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "contributions_bank" ON "contributions" USING btree ("bank_id");
--> statement-breakpoint
-- The viewer needs aggregate amounts only. No bank details or receipt review metadata.
CREATE FUNCTION portal_totals(guest uuid)
RETURNS TABLE (incoming bigint, outgoing bigint, credit bigint, prepaid bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 WITH debts AS (
   SELECT ss.id, payer.is_owner AS incoming, ss.amount_cents
   FROM split_shares ss
   JOIN splits sp ON sp.id = ss.split_id
   JOIN persons payer ON payer.id = sp.payer_person_id
   JOIN persons participant ON participant.id = ss.person_id
   LEFT JOIN transactions t ON t.id = sp.transaction_id
   WHERE (sp.transaction_id IS NULL OR t.deleted_at IS NULL)
     AND ((payer.is_owner AND participant.id = guest) OR (participant.is_owner AND payer.id = guest))
 ), applied AS (
   SELECT a.settlement_id, a.split_share_id, a.amount_cents
   FROM settlement_allocations a JOIN debts d ON d.id=a.split_share_id
 ), open_shares AS (
   SELECT incoming, greatest(0, d.amount_cents-coalesce(sum(a.amount_cents),0)) AS due
   FROM debts d LEFT JOIN applied a ON a.split_share_id=d.id
   GROUP BY d.id, d.incoming, d.amount_cents
 ), credits AS (
   SELECT s.direction, greatest(0,s.amount_cents-coalesce(sum(a.amount_cents),0)) AS surplus
   FROM settlements s LEFT JOIN applied a ON a.settlement_id=s.id
   WHERE s.person_id=guest AND NOT s.is_offset GROUP BY s.id
 )
 SELECT coalesce((select sum(due) from open_shares where incoming),0)::bigint,
        coalesce((select sum(due) from open_shares where not incoming),0)::bigint,
        coalesce((select sum(surplus) from credits where direction='incoming'),0)::bigint,
        coalesce((select sum(surplus) from credits where direction='outgoing'),0)::bigint;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION portal_totals(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE VIEW portal_receipts AS
 SELECT b.id, b.review_person_id AS person_id,b.token,b.created_at,b.total_cents-b.owing_cents AS net,
        p.name, o.name AS owner_name
 FROM share_links b JOIN persons p ON b.review_person_id=p.id
 JOIN persons o ON o.is_owner
 JOIN recipient_portals rp ON rp.person_id=p.id AND rp.enabled
 WHERE NOT p.is_owner AND p.deleted_at IS NULL AND b.revoked_at IS NULL;
--> statement-breakpoint
-- Soft deletion permanently invalidates earlier sessions, even if the person is restored.
CREATE FUNCTION stop_recipient_portal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE recipient_portals SET enabled=false, generation=gen_random_uuid(), code_hash=null, email=null
    WHERE person_id=NEW.id;
  DELETE FROM recipient_sessions WHERE person_id=NEW.id;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER stop_recipient_portal AFTER UPDATE OF deleted_at ON persons
 FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION stop_recipient_portal();
