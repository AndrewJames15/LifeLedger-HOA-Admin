-- The registry spelling keeps existing property lookups and older clients compatible.
-- The constraints validate existing rows before taking effect. No data is moved.
alter table public.hoa_subdivisions
  add constraint hoa_subdivisions_north_fields_name
    check (name = 'Northfields Executive Village'),
  add constraint hoa_subdivisions_single_village unique (name);

-- To reverse the scope restriction:
-- alter table public.hoa_subdivisions
--   drop constraint hoa_subdivisions_north_fields_name,
--   drop constraint hoa_subdivisions_single_village;
