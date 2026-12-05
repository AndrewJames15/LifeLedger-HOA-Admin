-- Schema-only rollback of migration 064 for Life Ledger Staging.
-- The migration checks that every legacy table is empty before removal.
-- Run in isolation after confirming these table names are absent.
begin;

set local search_path = public, extensions;

create table public."accounts" (
  "id" text not null,
  "user_id" uuid not null,
  "name" text not null,
  "account_type" text default 'cash'::text not null,
  "balance" numeric(12,2) default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."apartments" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "unit_number" text,
  "monthly_rent" numeric(12,2),
  "deposit" numeric(12,2),
  "landlord_name" text,
  "lease_start" date,
  "lease_end" date,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."bills" (
  "id" text not null,
  "user_id" uuid not null,
  "name" text not null,
  "amount" numeric(12,2) not null,
  "due_date" date not null,
  "frequency" text default 'monthly'::text not null,
  "status" text default 'unpaid'::text not null,
  "is_subscription" boolean default false not null,
  "reminder_days_before" integer default 2,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."budget_categories" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "category" text not null,
  "monthly_limit" numeric(12,2) not null,
  "month" date default date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone) not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."checklist_items" (
  "id" uuid default uuid_generate_v4() not null,
  "checklist_id" uuid not null,
  "label" text not null,
  "done" boolean default false not null,
  "position" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."checklists" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."debts" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "debt_type" text default 'other'::text,
  "total_amount" numeric(12,2) not null,
  "remaining_amount" numeric(12,2) not null,
  "monthly_payment" numeric(12,2),
  "due_date" date,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."grocery_items" (
  "id" text not null,
  "list_id" text not null,
  "name" text not null,
  "estimated_price" numeric(12,2) default 0 not null,
  "quantity" numeric(8,2) default 1 not null,
  "checked" boolean default false not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."grocery_lists" (
  "id" text not null,
  "user_id" uuid not null,
  "name" text default 'Grocery Trip'::text not null,
  "budget" numeric(12,2) default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "status" text default 'active'::text not null,
  "total_spent" numeric(12,2) default 0 not null,
  "txn_id" text,
  "completed_on" date
);
create table public."household_items" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "quantity" numeric(8,2),
  "min_stock" numeric(8,2),
  "estimated_days_remaining" integer,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."notifications" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "type" text not null,
  "ref_id" uuid,
  "remind_at" timestamp with time zone not null,
  "sent" boolean default false not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."payment_history" (
  "id" text not null,
  "user_id" uuid not null,
  "kind" text not null,
  "source_id" text,
  "source_name" text not null,
  "amount" numeric(12,2) not null,
  "paid_date" date not null,
  "txn_id" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."savings_goals" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "target_amount" numeric(12,2) not null,
  "current_amount" numeric(12,2) default 0 not null,
  "target_date" date,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."transactions" (
  "id" text not null,
  "user_id" uuid not null,
  "account_id" text,
  "kind" text not null,
  "amount" numeric(12,2) not null,
  "category" text,
  "description" text,
  "occurred_on" date default CURRENT_DATE not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."user_extras" (
  "user_id" uuid not null,
  "payload" jsonb default '{}'::jsonb not null,
  "updated_at" timestamp with time zone default now() not null
);

alter table public."accounts" add constraint "accounts_pkey" PRIMARY KEY (id);
alter table public."apartments" add constraint "apartments_pkey" PRIMARY KEY (id);
alter table public."bills" add constraint "bills_pkey" PRIMARY KEY (id);
alter table public."bills" add constraint "bills_status_check" CHECK ((status = ANY (ARRAY['unpaid'::text, 'overdue'::text, 'paid'::text])));
alter table public."budget_categories" add constraint "budget_categories_pkey" PRIMARY KEY (id);
alter table public."checklist_items" add constraint "checklist_items_pkey" PRIMARY KEY (id);
alter table public."checklists" add constraint "checklists_pkey" PRIMARY KEY (id);
alter table public."debts" add constraint "debts_pkey" PRIMARY KEY (id);
alter table public."grocery_items" add constraint "grocery_items_pkey" PRIMARY KEY (id);
alter table public."grocery_lists" add constraint "grocery_lists_pkey" PRIMARY KEY (id);
alter table public."household_items" add constraint "household_items_pkey" PRIMARY KEY (id);
alter table public."notifications" add constraint "notifications_pkey" PRIMARY KEY (id);
alter table public."payment_history" add constraint "payment_history_kind_check" CHECK ((kind = ANY (ARRAY['bill'::text, 'debt'::text])));
alter table public."payment_history" add constraint "payment_history_pkey" PRIMARY KEY (id);
alter table public."savings_goals" add constraint "savings_goals_pkey" PRIMARY KEY (id);
alter table public."transactions" add constraint "transactions_pkey" PRIMARY KEY (id);
alter table public."transactions" add constraint "transactions_type_check" CHECK ((kind = ANY (ARRAY['income'::text, 'expense'::text])));
alter table public."user_extras" add constraint "user_extras_pkey" PRIMARY KEY (user_id);
alter table public."accounts" add constraint "accounts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."apartments" add constraint "apartments_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."bills" add constraint "bills_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."budget_categories" add constraint "budget_categories_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."checklist_items" add constraint "checklist_items_checklist_id_fkey" FOREIGN KEY (checklist_id) REFERENCES checklists(id) ON DELETE CASCADE;
alter table public."checklists" add constraint "checklists_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."debts" add constraint "debts_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."grocery_items" add constraint "grocery_items_list_id_fkey" FOREIGN KEY (list_id) REFERENCES grocery_lists(id) ON DELETE CASCADE;
alter table public."grocery_lists" add constraint "grocery_lists_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."household_items" add constraint "household_items_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."notifications" add constraint "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."payment_history" add constraint "payment_history_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."savings_goals" add constraint "savings_goals_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."transactions" add constraint "transactions_account_id_fkey" FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL;
alter table public."transactions" add constraint "transactions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."user_extras" add constraint "user_extras_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."accounts" enable row level security;
create policy "owner_all" on public."accounts" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."accounts" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."accounts" to "anon";
grant MAINTAIN on public."accounts" to "authenticated";
grant MAINTAIN on public."accounts" to "service_role";
grant REFERENCES on public."accounts" to "service_role";
grant TRIGGER on public."accounts" to "service_role";
grant TRUNCATE on public."accounts" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.apartments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."apartments" enable row level security;
create policy "owner_all" on public."apartments" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."apartments" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."apartments" to "anon";
grant MAINTAIN on public."apartments" to "authenticated";
grant MAINTAIN on public."apartments" to "service_role";
grant REFERENCES on public."apartments" to "service_role";
grant TRIGGER on public."apartments" to "service_role";
grant TRUNCATE on public."apartments" to "service_role";
CREATE INDEX idx_bills_user_due ON public.bills USING btree (user_id, due_date);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.bills FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."bills" enable row level security;
create policy "owner_all" on public."bills" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."bills" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."bills" to "anon";
grant MAINTAIN on public."bills" to "authenticated";
grant MAINTAIN on public."bills" to "service_role";
grant REFERENCES on public."bills" to "service_role";
grant TRIGGER on public."bills" to "service_role";
grant TRUNCATE on public."bills" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.budget_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."budget_categories" enable row level security;
create policy "owner_all" on public."budget_categories" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."budget_categories" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."budget_categories" to "anon";
grant MAINTAIN on public."budget_categories" to "authenticated";
grant MAINTAIN on public."budget_categories" to "service_role";
grant REFERENCES on public."budget_categories" to "service_role";
grant TRIGGER on public."budget_categories" to "service_role";
grant TRUNCATE on public."budget_categories" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.checklist_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."checklist_items" enable row level security;
create policy "owner_via_checklist" on public."checklist_items" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM checklists c
  WHERE ((c.id = checklist_items.checklist_id) AND (c.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM checklists c
  WHERE ((c.id = checklist_items.checklist_id) AND (c.user_id = auth.uid())))));
revoke all privileges on public."checklist_items" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."checklist_items" to "anon";
grant MAINTAIN on public."checklist_items" to "authenticated";
grant MAINTAIN on public."checklist_items" to "service_role";
grant REFERENCES on public."checklist_items" to "service_role";
grant TRIGGER on public."checklist_items" to "service_role";
grant TRUNCATE on public."checklist_items" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.checklists FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."checklists" enable row level security;
create policy "owner_all" on public."checklists" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."checklists" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."checklists" to "anon";
grant MAINTAIN on public."checklists" to "authenticated";
grant MAINTAIN on public."checklists" to "service_role";
grant REFERENCES on public."checklists" to "service_role";
grant TRIGGER on public."checklists" to "service_role";
grant TRUNCATE on public."checklists" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.debts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."debts" enable row level security;
create policy "owner_all" on public."debts" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."debts" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."debts" to "anon";
grant MAINTAIN on public."debts" to "authenticated";
grant MAINTAIN on public."debts" to "service_role";
grant REFERENCES on public."debts" to "service_role";
grant TRIGGER on public."debts" to "service_role";
grant TRUNCATE on public."debts" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.grocery_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."grocery_items" enable row level security;
create policy "owner_via_list" on public."grocery_items" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM grocery_lists l
  WHERE ((l.id = grocery_items.list_id) AND (l.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM grocery_lists l
  WHERE ((l.id = grocery_items.list_id) AND (l.user_id = auth.uid())))));
revoke all privileges on public."grocery_items" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."grocery_items" to "anon";
grant MAINTAIN on public."grocery_items" to "authenticated";
grant MAINTAIN on public."grocery_items" to "service_role";
grant REFERENCES on public."grocery_items" to "service_role";
grant TRIGGER on public."grocery_items" to "service_role";
grant TRUNCATE on public."grocery_items" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.grocery_lists FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."grocery_lists" enable row level security;
create policy "owner_all" on public."grocery_lists" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."grocery_lists" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."grocery_lists" to "anon";
grant MAINTAIN on public."grocery_lists" to "authenticated";
grant MAINTAIN on public."grocery_lists" to "service_role";
grant REFERENCES on public."grocery_lists" to "service_role";
grant TRIGGER on public."grocery_lists" to "service_role";
grant TRUNCATE on public."grocery_lists" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.household_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."household_items" enable row level security;
create policy "owner_all" on public."household_items" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."household_items" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."household_items" to "anon";
grant MAINTAIN on public."household_items" to "authenticated";
grant MAINTAIN on public."household_items" to "service_role";
grant REFERENCES on public."household_items" to "service_role";
grant TRIGGER on public."household_items" to "service_role";
grant TRUNCATE on public."household_items" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."notifications" enable row level security;
create policy "owner_all" on public."notifications" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."notifications" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."notifications" to "anon";
grant MAINTAIN on public."notifications" to "authenticated";
grant MAINTAIN on public."notifications" to "service_role";
grant REFERENCES on public."notifications" to "service_role";
grant TRIGGER on public."notifications" to "service_role";
grant TRUNCATE on public."notifications" to "service_role";
CREATE INDEX idx_payment_history_user_date ON public.payment_history USING btree (user_id, paid_date DESC);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.payment_history FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."payment_history" enable row level security;
create policy "owner_all" on public."payment_history" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."payment_history" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."payment_history" to "anon";
grant MAINTAIN on public."payment_history" to "authenticated";
grant MAINTAIN on public."payment_history" to "service_role";
grant REFERENCES on public."payment_history" to "service_role";
grant TRIGGER on public."payment_history" to "service_role";
grant TRUNCATE on public."payment_history" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.savings_goals FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."savings_goals" enable row level security;
create policy "owner_all" on public."savings_goals" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."savings_goals" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."savings_goals" to "anon";
grant MAINTAIN on public."savings_goals" to "authenticated";
grant MAINTAIN on public."savings_goals" to "service_role";
grant REFERENCES on public."savings_goals" to "service_role";
grant TRIGGER on public."savings_goals" to "service_role";
grant TRUNCATE on public."savings_goals" to "service_role";
CREATE INDEX idx_transactions_user_date ON public.transactions USING btree (user_id, occurred_on DESC);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."transactions" enable row level security;
create policy "owner_all" on public."transactions" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."transactions" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."transactions" to "anon";
grant MAINTAIN on public."transactions" to "authenticated";
grant MAINTAIN on public."transactions" to "service_role";
grant REFERENCES on public."transactions" to "service_role";
grant TRIGGER on public."transactions" to "service_role";
grant TRUNCATE on public."transactions" to "service_role";
alter table public."user_extras" enable row level security;
create policy "owner_all" on public."user_extras" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."user_extras" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."user_extras" to "anon";
grant MAINTAIN on public."user_extras" to "authenticated";
grant MAINTAIN on public."user_extras" to "service_role";
grant REFERENCES on public."user_extras" to "service_role";
grant TRIGGER on public."user_extras" to "service_role";
grant TRUNCATE on public."user_extras" to "service_role";

commit;
