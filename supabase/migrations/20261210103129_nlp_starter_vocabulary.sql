begin;

-- Starter vocabulary for the existing organization. These are proposals for
-- manager review, not live business operations or automatically learned rules.
-- No business table is written. No personal, customer, or real site data is seeded.
do $seed$
declare
  v_org record;
begin
  for v_org in
    select o.id as organization_id, p.id as actor_id
    from public.organizations o
    join lateral (
      select id from public.profiles
      where organization_id = o.id and role::text = 'boss' and account_status = 'active'
      order by created_at, id limit 1
    ) p on true
  loop
    -- Existing audit trigger requires auth.uid(); attribute this data import
    -- to the organization's active boss instead of inventing a user ID.
    perform set_config('request.jwt.claim.sub', v_org.actor_id::text, true);

    insert into public.nlp_rules
      (organization_id, rule_key, kind, intent_id, payload, enabled, created_by, updated_by)
    select v_org.organization_id, s.rule_key, 'synonym', s.intent_id,
      jsonb_build_object('term', s.term), false, v_org.actor_id, v_org.actor_id
    from (values
      ('starter.v1.clock_in.1',  'attendance.clock_in',  '出勤開始'),
      ('starter.v1.clock_in.2',  'attendance.clock_in',  '早上到工地'),
      ('starter.v1.clock_out.1', 'attendance.clock_out', '出勤結束'),
      ('starter.v1.clock_out.2', 'attendance.clock_out', '今天收攤'),
      ('starter.v1.expense.1',   'expense.create',      '記材料費'),
      ('starter.v1.expense.2',   'expense.create',      '登記油錢'),
      ('starter.v1.advance.1',   'expense.advance',     '我先出錢'),
      ('starter.v1.advance.2',   'expense.advance',     '材料我先付'),
      ('starter.v1.receipt.1',   'receipt.create',      '客戶匯款'),
      ('starter.v1.receipt.2',   'receipt.create',      '工程款入帳'),
      ('starter.v1.todo_add.1',  'todo.create',         '加入工作清單'),
      ('starter.v1.todo_add.2',  'todo.create',         '幫我排一件事'),
      ('starter.v1.todo_find.1', 'todo.query',          '今天有什麼事要做'),
      ('starter.v1.todo_find.2', 'todo.query',          '列出工作清單'),
      ('starter.v1.site.1',      'site.query',          '看施工案件'),
      ('starter.v1.site.2',      'site.query',          '工地目前做到哪'),
      ('starter.v1.quote.1',     'quote.query',         '看估價單'),
      ('starter.v1.quote.2',     'quote.query',         '找估價資料')
    ) as s(rule_key, intent_id, term)
    on conflict (organization_id, rule_key) do nothing;

    insert into public.nlp_training_cases
      (organization_id, redacted_text, expected_intent, expected_status,
       expected_slots, reference_at, verified, created_by)
    select v_org.organization_id, s.phrase, s.intent_id, s.expected_status,
      '{}'::jsonb, '2026-12-10T08:00:00+08:00'::timestamptz, false, v_org.actor_id
    from (values
      ('出勤開始',           'attendance.clock_in',  'recognized'),
      ('出勤結束',           'attendance.clock_out', 'recognized'),
      ('記材料費',           'expense.create',      'needs_clarification'),
      ('我先出錢',           'expense.advance',     'needs_clarification'),
      ('客戶匯款',           'receipt.create',      'needs_clarification'),
      ('加入工作清單',       'todo.create',         'needs_clarification'),
      ('今天有什麼事要做',   'todo.query',          'recognized'),
      ('看施工案件',         'site.query',          'recognized'),
      ('看估價單',           'quote.query',         'recognized')
    ) as s(phrase, intent_id, expected_status)
    where not exists (
      select 1 from public.nlp_training_cases c
      where c.organization_id = v_org.organization_id and c.redacted_text = s.phrase
    );
  end loop;
end
$seed$;

commit;
