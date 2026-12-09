CREATE TABLE "cardholder_assignments" (
	"ledger_account_id" uuid NOT NULL,
	"ending" text NOT NULL,
	"person_id" uuid NOT NULL,
	CONSTRAINT "cardholder_assignments_ledger_account_id_ending_pk" PRIMARY KEY("ledger_account_id","ending"),
	CONSTRAINT "cardholder_assignment_four_digits" CHECK ("cardholder_assignments"."ending" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
ALTER TABLE "cardholder_assignments" ADD CONSTRAINT "cardholder_assignments_ledger_account_id_ledger_accounts_id_fk" FOREIGN KEY ("ledger_account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cardholder_assignments" ADD CONSTRAINT "cardholder_assignments_person_id_persons_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE no action ON UPDATE no action;