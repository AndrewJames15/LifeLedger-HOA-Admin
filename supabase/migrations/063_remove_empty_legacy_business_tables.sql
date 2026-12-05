-- Remove the confirmed-empty Business Manager and linked rental tables as a group.
-- Apply this cleanup to Life Ledger Staging. The schema restore is in supabase/rollbacks.
do $legacy_cleanup$
declare
  target regclass;
  has_rows boolean;
begin
  perform set_config('search_path', 'pg_catalog', true);
  perform set_config('lock_timeout', '3s', true);

  -- Hold these locks until commit so the row checks cannot race an insert.
  lock table
    public.bookings,
    public.business_expenses,
    public.business_transactions,
    public.businesses,
    public.clients,
    public.customers,
    public.invoices,
    public.products,
    public.properties,
    public.property_expenses,
    public.rent_payments,
    public.sales,
    public.services,
    public.tenants,
    public.units
  in access exclusive mode;

  foreach target in array array[
    'public.bookings'::regclass,
    'public.business_expenses'::regclass,
    'public.business_transactions'::regclass,
    'public.businesses'::regclass,
    'public.clients'::regclass,
    'public.customers'::regclass,
    'public.invoices'::regclass,
    'public.products'::regclass,
    'public.properties'::regclass,
    'public.property_expenses'::regclass,
    'public.rent_payments'::regclass,
    'public.sales'::regclass,
    'public.services'::regclass,
    'public.tenants'::regclass,
    'public.units'::regclass
  ] loop
    execute format('select exists (select 1 from %s)', target) into has_rows;
    if has_rows then
      raise exception 'Legacy cleanup stopped. Table % contains data.', target;
    end if;
  end loop;

  drop table
    public.bookings,
    public.business_expenses,
    public.business_transactions,
    public.businesses,
    public.clients,
    public.customers,
    public.invoices,
    public.products,
    public.properties,
    public.property_expenses,
    public.rent_payments,
    public.sales,
    public.services,
    public.tenants,
    public.units
  restrict;
end
$legacy_cleanup$;
