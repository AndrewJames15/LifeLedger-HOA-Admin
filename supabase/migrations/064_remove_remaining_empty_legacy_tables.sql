-- Remove empty tables from the retired personal, grocery, and household features.
-- Apply to Life Ledger Staging. The schema restore is in supabase/rollbacks.
do $legacy_cleanup$
declare
  target regclass;
  has_rows boolean;
begin
  perform set_config('search_path', 'pg_catalog', true);
  perform set_config('lock_timeout', '3s', true);

  -- Prevent inserts between the empty-table checks and removal.
  lock table
    public.accounts,
    public.apartments,
    public.bills,
    public.budget_categories,
    public.checklist_items,
    public.checklists,
    public.debts,
    public.grocery_items,
    public.grocery_lists,
    public.household_items,
    public.notifications,
    public.payment_history,
    public.savings_goals,
    public.transactions,
    public.user_extras
  in access exclusive mode;

  foreach target in array array[
    'public.accounts'::regclass,
    'public.apartments'::regclass,
    'public.bills'::regclass,
    'public.budget_categories'::regclass,
    'public.checklist_items'::regclass,
    'public.checklists'::regclass,
    'public.debts'::regclass,
    'public.grocery_items'::regclass,
    'public.grocery_lists'::regclass,
    'public.household_items'::regclass,
    'public.notifications'::regclass,
    'public.payment_history'::regclass,
    'public.savings_goals'::regclass,
    'public.transactions'::regclass,
    'public.user_extras'::regclass
  ] loop
    execute format('select exists (select 1 from %s)', target) into has_rows;
    if has_rows then
      raise exception 'Legacy cleanup stopped. Table % contains data.', target;
    end if;
  end loop;

  drop table
    public.accounts,
    public.apartments,
    public.bills,
    public.budget_categories,
    public.checklist_items,
    public.checklists,
    public.debts,
    public.grocery_items,
    public.grocery_lists,
    public.household_items,
    public.notifications,
    public.payment_history,
    public.savings_goals,
    public.transactions,
    public.user_extras
  restrict;
end
$legacy_cleanup$;
