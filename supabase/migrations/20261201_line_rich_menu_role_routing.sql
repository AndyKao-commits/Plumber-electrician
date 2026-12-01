-- LINE Rich Menu routing per organization.
-- Visitor is the Messaging API default; staff/supervisor share one per-user menu;
-- administrators use the admin work menu, whose tabs switch via rich menu aliases.

alter table public.org_spend_settings
  add column if not exists line_visitor_rich_menu_id text,
  add column if not exists line_staff_rich_menu_id text,
  add column if not exists line_admin_work_rich_menu_id text,
  add column if not exists line_admin_manage_rich_menu_id text,
  add column if not exists line_admin_work_alias_id text,
  add column if not exists line_admin_manage_alias_id text,
  add column if not exists line_rich_menu_updated_at timestamptz;

comment on column public.org_spend_settings.line_visitor_rich_menu_id is
  'Messaging API default Rich Menu for unbound visitors.';
comment on column public.org_spend_settings.line_staff_rich_menu_id is
  'Shared per-user Rich Menu for 師傅 and 主管.';
comment on column public.org_spend_settings.line_admin_work_rich_menu_id is
  'Administrator work-tab Rich Menu; linked per-user after LINE binding.';
comment on column public.org_spend_settings.line_admin_manage_rich_menu_id is
  'Administrator management-tab Rich Menu.';
comment on column public.org_spend_settings.line_admin_work_alias_id is
  'Rich Menu alias for administrator work tab.';
comment on column public.org_spend_settings.line_admin_manage_alias_id is
  'Rich Menu alias for administrator management tab.';
