-- Live private security/transaction support tables; metadata only.
-- Reference only, not a migration. Never execute on production.
-- Dependencies and ACL restoration must be validated in isolated CI.


CREATE TABLE private."deleted_daily_wage_dates" (
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "attendance_date" date NOT NULL
);

CREATE TABLE private."receipt_payment_void_context" (
  "transaction_id" bigint NOT NULL,
  "receipt_id" uuid NOT NULL,
  "payment_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL
);

CREATE TABLE private."site_finance_purge_context" (
  "transaction_id" bigint NOT NULL,
  "actor_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "relation_name" text NOT NULL,
  "row_id" uuid NOT NULL
);

CREATE TABLE private."site_purge_context" (
  "transaction_id" bigint NOT NULL,
  "site_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL
);

CREATE TABLE private."site_purge_grants" (
  "actor_id" uuid NOT NULL,
  "site_id" uuid NOT NULL,
  "preview" jsonb NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);

CREATE TABLE private."site_purge_media_cleanup" (
  "site_id" uuid NOT NULL,
  "site_name" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "storage_path" text NOT NULL,
  "object_id" uuid NOT NULL,
  "object_version" text,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_at" timestamp with time zone
);

ALTER TABLE private."deleted_daily_wage_dates" ADD CONSTRAINT "deleted_daily_wage_dates_pkey" PRIMARY KEY (organization_id, user_id, attendance_date);

ALTER TABLE private."receipt_payment_void_context" ADD CONSTRAINT "receipt_payment_void_context_pkey" PRIMARY KEY (transaction_id, receipt_id);

ALTER TABLE private."site_finance_purge_context" ADD CONSTRAINT "site_finance_purge_context_pkey" PRIMARY KEY (transaction_id, relation_name, row_id);

ALTER TABLE private."site_finance_purge_context" ADD CONSTRAINT "site_finance_purge_context_relation_name_check" CHECK ((relation_name = ANY (ARRAY['quotation_items'::text, 'quotation_versions'::text, 'billing_documents'::text, 'billing_document_items'::text, 'change_order_items'::text])));

ALTER TABLE private."site_purge_context" ADD CONSTRAINT "site_purge_context_pkey" PRIMARY KEY (transaction_id);

ALTER TABLE private."site_purge_grants" ADD CONSTRAINT "site_purge_grants_pkey" PRIMARY KEY (actor_id, site_id);

ALTER TABLE private."site_purge_media_cleanup" ADD CONSTRAINT "site_purge_media_cleanup_pkey" PRIMARY KEY (storage_path);

ALTER TABLE private."deleted_daily_wage_dates" ENABLE ROW LEVEL SECURITY;

ALTER TABLE private."site_finance_purge_context" ENABLE ROW LEVEL SECURITY;

ALTER TABLE private."site_purge_media_cleanup" ENABLE ROW LEVEL SECURITY;
