-- Shuttle lists and Realtime depend on authenticated SELECT privileges.
-- The existing policies limit rows to the resident and the assigned HOA team.
grant select (
  id, subdivision_id, resident_id, resident_name, resident_address, resident_phone,
  pickup_lat, pickup_lng, pickup_address, pickup_accuracy, status, requested_at,
  driver_notified_at, driver_on_way_at, completed_at, cancelled_at, cancelled_reason,
  pickup_qr_expires_at
) on public.hoa_shuttle_requests to authenticated;

-- Phone settings match saved device tokens against the signed-in user's rows.
grant select (user_id, token) on public.hoa_push_tokens to authenticated;

-- The Shuttle actions require a signed-in user.
revoke execute on function
  public.hoa_create_shuttle_request(uuid, numeric, numeric, text, integer),
  public.hoa_update_shuttle_request_status(uuid, text, text),
  public.hoa_issue_shuttle_pickup_qr(uuid)
from public, anon;

grant execute on function
  public.hoa_create_shuttle_request(uuid, numeric, numeric, text, integer),
  public.hoa_update_shuttle_request_status(uuid, text, text),
  public.hoa_issue_shuttle_pickup_qr(uuid)
to authenticated, service_role;
