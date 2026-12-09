-- Retire the old offline sync store and unused proactive LINE push queue.
-- In-app notices, announcements, webhook reply-only, and online idempotency remain unchanged.
-- Abort if the production data differs from the reviewed retired scope.
do $retire$
begin
  lock table public.sync_operations, public.notification_outbox in access exclusive mode;
  if exists(select 1 from public.sync_operations) then
    raise exception '舊離線同步表仍有紀錄，停止精簡以免誤刪';
  end if;
  if exists(select 1 from public.notification_outbox where event_type is distinct from 'purchase.pending' or status is distinct from 'pending') then
    raise exception '舊推播佇列有未確認用途的紀錄，停止精簡';
  end if;
  drop function public.enqueue_line_notifications(uuid[],text,text,text,text,jsonb) restrict;
  drop table public.sync_operations, public.notification_outbox restrict;
end
$retire$;
notify pgrst, 'reload schema';
