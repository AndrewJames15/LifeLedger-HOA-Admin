-- Schema-only rollback for migration 063 on Life Ledger Staging.
-- The migration requires every target to be empty at the time of removal.
-- Run this rollback in isolation after confirming that these legacy tables are absent.
begin;

set local search_path = public, extensions;
create table public."bookings" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "service_id" uuid,
  "customer_id" uuid,
  "scheduled_at" timestamp with time zone not null,
  "status" text default 'scheduled'::text not null,
  "payment_status" text default 'unpaid'::text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."business_expenses" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "description" text not null,
  "amount" numeric(12,2) not null,
  "occurred_on" date default CURRENT_DATE not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."business_transactions" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "type" text not null,
  "amount" numeric(12,2) not null,
  "description" text,
  "occurred_on" date default CURRENT_DATE not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."businesses" (
  "id" uuid default uuid_generate_v4() not null,
  "user_id" uuid not null,
  "name" text not null,
  "type" text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."clients" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "name" text not null,
  "contact" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."customers" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "name" text not null,
  "contact" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."invoices" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "client_id" uuid,
  "amount" numeric(12,2) not null,
  "status" text default 'draft'::text not null,
  "due_date" date,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."products" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "name" text not null,
  "sku" text,
  "price" numeric(12,2) not null,
  "cost" numeric(12,2) default 0 not null,
  "stock" numeric(10,2) default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."properties" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "name" text not null,
  "address" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."property_expenses" (
  "id" uuid default uuid_generate_v4() not null,
  "property_id" uuid not null,
  "description" text not null,
  "amount" numeric(12,2) not null,
  "occurred_on" date default CURRENT_DATE not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."rent_payments" (
  "id" uuid default uuid_generate_v4() not null,
  "tenant_id" uuid not null,
  "amount" numeric(12,2) not null,
  "due_date" date not null,
  "paid_date" date,
  "status" text default 'pending'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."sales" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "product_id" uuid,
  "quantity" numeric(10,2) not null,
  "total_amount" numeric(12,2) not null,
  "customer_name" text,
  "payment_status" text default 'paid'::text,
  "occurred_on" date default CURRENT_DATE not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."services" (
  "id" uuid default uuid_generate_v4() not null,
  "business_id" uuid not null,
  "name" text not null,
  "fee" numeric(12,2) not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."tenants" (
  "id" uuid default uuid_generate_v4() not null,
  "unit_id" uuid not null,
  "name" text not null,
  "contact" text,
  "deposit" numeric(12,2),
  "lease_start" date,
  "lease_end" date,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
create table public."units" (
  "id" uuid default uuid_generate_v4() not null,
  "property_id" uuid not null,
  "unit_number" text not null,
  "monthly_rent" numeric(12,2) not null,
  "status" text default 'available'::text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
alter table public."bookings" add constraint "bookings_pkey" PRIMARY KEY (id);
alter table public."business_expenses" add constraint "business_expenses_pkey" PRIMARY KEY (id);
alter table public."business_transactions" add constraint "business_transactions_pkey" PRIMARY KEY (id);
alter table public."business_transactions" add constraint "business_transactions_type_check" CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text])));
alter table public."businesses" add constraint "businesses_pkey" PRIMARY KEY (id);
alter table public."businesses" add constraint "businesses_type_check" CHECK ((type = ANY (ARRAY['SELLING'::text, 'FOOD'::text, 'RENTAL'::text, 'SERVICE'::text, 'FREELANCE'::text, 'OTHER'::text])));
alter table public."clients" add constraint "clients_pkey" PRIMARY KEY (id);
alter table public."customers" add constraint "customers_pkey" PRIMARY KEY (id);
alter table public."invoices" add constraint "invoices_pkey" PRIMARY KEY (id);
alter table public."invoices" add constraint "invoices_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'paid'::text, 'overdue'::text])));
alter table public."products" add constraint "products_pkey" PRIMARY KEY (id);
alter table public."properties" add constraint "properties_pkey" PRIMARY KEY (id);
alter table public."property_expenses" add constraint "property_expenses_pkey" PRIMARY KEY (id);
alter table public."rent_payments" add constraint "rent_payments_pkey" PRIMARY KEY (id);
alter table public."rent_payments" add constraint "rent_payments_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'overdue'::text])));
alter table public."sales" add constraint "sales_pkey" PRIMARY KEY (id);
alter table public."services" add constraint "services_pkey" PRIMARY KEY (id);
alter table public."tenants" add constraint "tenants_pkey" PRIMARY KEY (id);
alter table public."units" add constraint "units_pkey" PRIMARY KEY (id);
alter table public."units" add constraint "units_status_check" CHECK ((status = ANY (ARRAY['available'::text, 'occupied'::text, 'reserved'::text, 'maintenance'::text])));
alter table public."bookings" add constraint "bookings_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."bookings" add constraint "bookings_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
alter table public."bookings" add constraint "bookings_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL;
alter table public."business_expenses" add constraint "business_expenses_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."business_transactions" add constraint "business_transactions_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."businesses" add constraint "businesses_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public."clients" add constraint "clients_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."customers" add constraint "customers_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."invoices" add constraint "invoices_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."invoices" add constraint "invoices_client_id_fkey" FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
alter table public."products" add constraint "products_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."properties" add constraint "properties_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."property_expenses" add constraint "property_expenses_property_id_fkey" FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
alter table public."rent_payments" add constraint "rent_payments_tenant_id_fkey" FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
alter table public."sales" add constraint "sales_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."sales" add constraint "sales_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
alter table public."services" add constraint "services_business_id_fkey" FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE;
alter table public."tenants" add constraint "tenants_unit_id_fkey" FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE;
alter table public."units" add constraint "units_property_id_fkey" FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."bookings" enable row level security;
create policy "owner_via_business" on public."bookings" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = bookings.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = bookings.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."bookings" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."bookings" to "anon";
grant MAINTAIN on public."bookings" to "authenticated";
grant TRUNCATE on public."bookings" to "service_role";
grant REFERENCES on public."bookings" to "service_role";
grant TRIGGER on public."bookings" to "service_role";
grant MAINTAIN on public."bookings" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.business_expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."business_expenses" enable row level security;
create policy "owner_via_business" on public."business_expenses" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = business_expenses.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = business_expenses.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."business_expenses" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."business_expenses" to "anon";
grant MAINTAIN on public."business_expenses" to "authenticated";
grant TRUNCATE on public."business_expenses" to "service_role";
grant REFERENCES on public."business_expenses" to "service_role";
grant TRIGGER on public."business_expenses" to "service_role";
grant MAINTAIN on public."business_expenses" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.business_transactions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."business_transactions" enable row level security;
create policy "owner_via_business" on public."business_transactions" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = business_transactions.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = business_transactions.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."business_transactions" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."business_transactions" to "anon";
grant MAINTAIN on public."business_transactions" to "authenticated";
grant TRUNCATE on public."business_transactions" to "service_role";
grant REFERENCES on public."business_transactions" to "service_role";
grant TRIGGER on public."business_transactions" to "service_role";
grant MAINTAIN on public."business_transactions" to "service_role";
CREATE INDEX idx_businesses_user ON public.businesses USING btree (user_id);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.businesses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."businesses" enable row level security;
create policy "owner_all" on public."businesses" as PERMISSIVE for ALL to PUBLIC using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
revoke all privileges on public."businesses" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."businesses" to "anon";
grant MAINTAIN on public."businesses" to "authenticated";
grant TRUNCATE on public."businesses" to "service_role";
grant REFERENCES on public."businesses" to "service_role";
grant TRIGGER on public."businesses" to "service_role";
grant MAINTAIN on public."businesses" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."clients" enable row level security;
create policy "owner_via_business" on public."clients" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = clients.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = clients.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."clients" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."clients" to "anon";
grant MAINTAIN on public."clients" to "authenticated";
grant TRUNCATE on public."clients" to "service_role";
grant REFERENCES on public."clients" to "service_role";
grant TRIGGER on public."clients" to "service_role";
grant MAINTAIN on public."clients" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."customers" enable row level security;
create policy "owner_via_business" on public."customers" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = customers.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = customers.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."customers" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."customers" to "anon";
grant MAINTAIN on public."customers" to "authenticated";
grant TRUNCATE on public."customers" to "service_role";
grant REFERENCES on public."customers" to "service_role";
grant TRIGGER on public."customers" to "service_role";
grant MAINTAIN on public."customers" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."invoices" enable row level security;
create policy "owner_via_business" on public."invoices" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = invoices.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = invoices.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."invoices" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."invoices" to "anon";
grant MAINTAIN on public."invoices" to "authenticated";
grant TRUNCATE on public."invoices" to "service_role";
grant REFERENCES on public."invoices" to "service_role";
grant TRIGGER on public."invoices" to "service_role";
grant MAINTAIN on public."invoices" to "service_role";
CREATE INDEX idx_products_business ON public.products USING btree (business_id);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."products" enable row level security;
create policy "owner_via_business" on public."products" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = products.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = products.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."products" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."products" to "anon";
grant MAINTAIN on public."products" to "authenticated";
grant TRUNCATE on public."products" to "service_role";
grant REFERENCES on public."products" to "service_role";
grant TRIGGER on public."products" to "service_role";
grant MAINTAIN on public."products" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.properties FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."properties" enable row level security;
create policy "owner_via_business" on public."properties" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = properties.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = properties.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."properties" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."properties" to "anon";
grant MAINTAIN on public."properties" to "authenticated";
grant TRUNCATE on public."properties" to "service_role";
grant REFERENCES on public."properties" to "service_role";
grant TRIGGER on public."properties" to "service_role";
grant MAINTAIN on public."properties" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.property_expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."property_expenses" enable row level security;
create policy "owner_via_property2" on public."property_expenses" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM (properties p
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((p.id = property_expenses.property_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM (properties p
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((p.id = property_expenses.property_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."property_expenses" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."property_expenses" to "anon";
grant MAINTAIN on public."property_expenses" to "authenticated";
grant TRUNCATE on public."property_expenses" to "service_role";
grant REFERENCES on public."property_expenses" to "service_role";
grant TRIGGER on public."property_expenses" to "service_role";
grant MAINTAIN on public."property_expenses" to "service_role";
CREATE INDEX idx_rent_payments_tenant ON public.rent_payments USING btree (tenant_id, due_date);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.rent_payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."rent_payments" enable row level security;
create policy "owner_via_tenant" on public."rent_payments" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM (((tenants t
     JOIN units u ON ((u.id = t.unit_id)))
     JOIN properties p ON ((p.id = u.property_id)))
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((t.id = rent_payments.tenant_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM (((tenants t
     JOIN units u ON ((u.id = t.unit_id)))
     JOIN properties p ON ((p.id = u.property_id)))
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((t.id = rent_payments.tenant_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."rent_payments" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."rent_payments" to "anon";
grant MAINTAIN on public."rent_payments" to "authenticated";
grant TRUNCATE on public."rent_payments" to "service_role";
grant REFERENCES on public."rent_payments" to "service_role";
grant TRIGGER on public."rent_payments" to "service_role";
grant MAINTAIN on public."rent_payments" to "service_role";
CREATE INDEX idx_sales_business_date ON public.sales USING btree (business_id, occurred_on DESC);
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.sales FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."sales" enable row level security;
create policy "owner_via_business" on public."sales" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = sales.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = sales.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."sales" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."sales" to "anon";
grant MAINTAIN on public."sales" to "authenticated";
grant TRUNCATE on public."sales" to "service_role";
grant REFERENCES on public."sales" to "service_role";
grant TRIGGER on public."sales" to "service_role";
grant MAINTAIN on public."sales" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.services FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."services" enable row level security;
create policy "owner_via_business" on public."services" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = services.business_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = services.business_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."services" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."services" to "anon";
grant MAINTAIN on public."services" to "authenticated";
grant TRUNCATE on public."services" to "service_role";
grant REFERENCES on public."services" to "service_role";
grant TRIGGER on public."services" to "service_role";
grant MAINTAIN on public."services" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."tenants" enable row level security;
create policy "owner_via_unit" on public."tenants" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM ((units u
     JOIN properties p ON ((p.id = u.property_id)))
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((u.id = tenants.unit_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM ((units u
     JOIN properties p ON ((p.id = u.property_id)))
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((u.id = tenants.unit_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."tenants" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."tenants" to "anon";
grant MAINTAIN on public."tenants" to "authenticated";
grant TRUNCATE on public."tenants" to "service_role";
grant REFERENCES on public."tenants" to "service_role";
grant TRIGGER on public."tenants" to "service_role";
grant MAINTAIN on public."tenants" to "service_role";
CREATE TRIGGER trg_updated_at BEFORE UPDATE ON public.units FOR EACH ROW EXECUTE FUNCTION set_updated_at();
alter table public."units" enable row level security;
create policy "owner_via_property" on public."units" as PERMISSIVE for ALL to PUBLIC using ((EXISTS ( SELECT 1
   FROM (properties p
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((p.id = units.property_id) AND (b.user_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM (properties p
     JOIN businesses b ON ((b.id = p.business_id)))
  WHERE ((p.id = units.property_id) AND (b.user_id = auth.uid())))));
revoke all privileges on public."units" from PUBLIC, anon, authenticated, service_role;
grant MAINTAIN on public."units" to "anon";
grant MAINTAIN on public."units" to "authenticated";
grant TRUNCATE on public."units" to "service_role";
grant REFERENCES on public."units" to "service_role";
grant TRIGGER on public."units" to "service_role";
grant MAINTAIN on public."units" to "service_role";

commit;
