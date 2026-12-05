-- Restore the previous API surface. Receipt records remain in the existing ledger.
drop function public.hoa_resident_receipt_details(uuid) restrict;
