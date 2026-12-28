# 一人一個 Auth 身分：第五階段候選架構

2026-12-21 正式資料庫唯讀目錄：107 個應用函式與 38 條 public/storage policy 直接引用 auth.uid()；account_actors 0 筆。以下目錄是逐項實際遷移的工作清單，不代表每個引用均應替換。

## 候選流程與目前實作範圍

- Auth user ID 是人的登入身分；每個團隊仍保有獨立且不可跨團隊搬移的業務 profile ID。生日、薪資、出勤、工地、個別授權與歷史外鍵不能任意合併。
- 使用 Supabase 已驗證 JWT 的 session_id，由伺服器核對 auth.sessions.user_id，並在一個尚未交付客戶端的新 session 上一次性寫入私有 scope。既有 session 不重新綁定。新的 token 先經受信任服務建立、驗證與綁定，再交付瀏覽器；不可先交付 token 再變更範圍。
- 每次業務查詢仍檢查有效 session、canonical account、成員資格與 profile 停權/改密狀態。不以 user_metadata、瀏覽器 header 或 UI 選擇當作權限。撤權或無效 session 不退回其他團隊。
- 目前新增的 SQL 僅為 CI 候選實作（supabase/tests/fixtures），在交易內建立後回滾，不是 Migration，不會隨網站發布啟用。候選實作含單一 Auth 的團隊開通、邀請消耗、一次性 session 綁定和即時角色判斷，對實際工地 RLS、打卡 RPC、GPS 讀取政策進行有限整合測試。
- 候選拒絕尚未更改初始密碼的業務請求。正式整合需保留原始登入/改密路徑；不可讓既有員工鎖死。停權原團隊但第二團隊仍有效時，須由可信 switch service 選取有效 membership。
- session scope 不設會級聯抹除的 FK；保留已綁定 session 的記錄防止退回原團隊。正式版需定義過期清除、復原及 session 不可再利用的證據。
- 正式版的 service 綁定只允許綁定由服務本次新取得且尚未交付的 session。候選 SQL 同時驗證並鎖定 source/fresh Auth session，拒絕同一 session 重用、過期、撤銷與跨帳號；候選 Edge 發行協調程式已新增，先驗證來源、解析團隊、發行及驗證新 session、最後綁定才回傳憑證，失敗只嘗試撤銷已驗證的新 session。可信 Auth API adapter 及真實 token 簽發/refresh 驗收尚未完成，不可直接發布。
- 2026-12-22：#608、#730、#570、#71 全數通過。新增候選 Auth SDK adapter（沿用固定 2.49.1）與 service-only resolve RPC；在 Auth 發行前檢查來源 session 及目標 membership，發行後再次驗證並綁定。同時拒絕 AAL2、已知 MFA、匿名、未確認 email、內部 actor，拒絕不匹配的 link/user/JWT sub，僅以已驗證的新 token 呼叫 local logout。以真實 SDK + 模擬 HTTP 測試，未連線真正 Auth。
- 2026-12-22：#609、#731、#571、#72 已全部通過。重新確認官方 SDK `generateLink` 文件明示 magiclink 可以建立使用者，因此即使驗證回傳 ID 仍可能有新增帳號的副作用；移除候選 magiclink/verifyOtp 發行路徑。
- 本輪替代候選以既有帳號的密碼重新驗證取得新 session，先確認原 Auth source、目標會員資格、帳號及 MFA factors（MFA 檢查失敗即拒絕）；新 session 仍須核對相同 account/session 綁定才可交付。密碼只存在單一服務請求記憶體，不保存或記錄；不得使用空密碼、恢復連結或自動建立帳號。切換需要重新輸入密碼是候選方案的 UX 取捨，尚未核准接入 UI。
- 新增 GitHub Actions disposable local Auth job（CLI 2.75.0、SDK 2.49.1；無 project link、正式 secret 或正式資料），驗證真實密碼登入/發行、同 account 不同 session、refresh 保留 session ID、local revoke 不影響原 session、錯密碼與 email 變更競爭不新增帳號。這輪 Auth API 真實測試的 resolve/bind 為測試回呼；Database Check 另驗證真實候選 RPC/RLS，不等於完整端到端整合。須等待 CI 實際結果。
- LINE #572 的真實 Auth 容器啟動成功，但第一次既有帳號登入測試失敗；CLI 的 email provider toggle 可能同時停用登入，修正隔離設定為全域 enable_signup=false 而 email provider 保持啟用，並新增真實陌生人註冊拒絕測試。尚未修改專案根目錄 config.toml 或正式 Auth 設定；正式設定需另行唯讀核查。
- LINE #573 真實 Auth job 全數通過（1 組、3 個子測試）；確認公開註冊拒絕但既有帳號可登入、同一 Auth sub 持有不同 session_id、refresh 保留 session_id、local revoke 不影響另一 session、錯密碼及 email 變更競爭不新增帳號。Build #733、Database #611、Phone #74 及原 webhook job 均通過。真實 Auth job 尚以測試回呼代表 resolve/bind，非完整 DB/API 整合。
- 本輪擴大 rollback-only SQL 候選：額外 15 個業務 RPC/trigger 及 21 條業務 RLS policy（含原先 GPS policy 合計 22 條）。限定明確名單、保留原角色/權限/操作，替換業務 profile 參照，未修改 Auth account / LINE / 平台身分查詢或正式 Migration。新增收支/代墊、薪資、待辦、出勤修正、稽核的跨團隊同一人矩陣；A 老闆與 B 師傅同一 Auth ID，B 老闆另有帳號。候選 CI 已通過：Build #734、Database #612、LINE #574、Phone #75。
- 本輪新增 7 個照片/R2 業務函式與 2 條照片 INSERT policy 的 CI 候選調整。驗收 B 師傅上傳者不可冒用 A canonical root、工地配對、他人收據及限制工地拒讀、A/B 容量隔離、兩階段照片刪除、跨團隊拒刪與 B profile 稽核；用隔離 R2 catalog 模擬物件及已確認刪除，未呼叫真實 R2，也未改寫正式 R2 Edge uploader 或 Migration。CI 已通過：Build #735、Database #613、LINE #575、Phone #76。
- 本輪新增 13 個報價/請款/收款業務函式與 3 條 RLS policy 的 CI 候選調整。加入反向角色矩陣：原本在 A 為師傅的 canonical 帳號建立 D 自有團隊，D profile 不等於 Auth sub；驗收 B 師傅拒絕請款、B 管理員的版本匯出與作廢歸屬、D 老闆的收款關聯/作廢、版本及請款刪除、折讓退款、報價刪除與稽核。保留舊有權限門檻，未給管理員新增永久刪除權限。Database #614 驗證發現測試的直接角色欄位 UPDATE 被既有觸發器正確阻擋；改採 B 老闆既有 boss_set_member_access RPC 進行升降權，保留原防護，重新 CI 驗證（Build #737、Database #615、LINE #577、Phone #78 全數通過）。仍為隔離交易候選，不修改正式 Migration。
- 本輪新增 disposable CLI 同一堆疊的真實 Auth＋PostgREST＋完整已驗證應用 schema/候選 RPC/RLS 驗收，僅在 GitHub Actions loopback 測試，沿用真實 Auth catalog，不安裝模擬 auth.sessions。關閉公開註冊、Auth 新 session 與綁定不可重用、雙團隊同步存取、跨團隊寫入拒絕、B 師傅支出稽核、refresh／停權／撤銷後存取等情境均須通過；Storage 在該 job 仍是隔離 catalog fixture，未對 R2 真實物件或手機/LINE 前端驗收。Build #738、Database #616、Phone #79、原 webhook job 通過；LINE #578 的真實 Auth job 在初始化 schema 時遇到容器內 supabase_admin socket 密碼驗證失敗（原 Auth 子測試已通過），本輪補上已確認為隔離 CLI 堆疊的固定測試密碼，重新驗證。Build #739、Database #617、Phone #80、LINE #579 原 webhook 與真實 Auth 基礎測試通過；#579 的應用 schema 初始化已越過密碼驗證，於 R2 quota migration 遇到 CLI 舊 Storage catalog 缺少 is_delete_marker。僅對 guarded、空白、RLS 啟用的 disposable catalog 補足該欄位並檢查型別，不修改正式 Storage、歷史 Migration 或業務授權。Build #740、Database #618、LINE #580（原 webhook、真實 Auth 與真實 Auth＋PostgREST＋應用 RLS 的整合 job）、Phone #81 全部通過。真實 Auth 整合已驗收同一 Auth 人員的 A/B session、工地 RLS、B 支出及稽核、refresh、停權、撤銷與 A 原 session 存續。
- 新增真實 Auth TOTP/AAL2 拒絕驗收（隔離 CLI），包括在 admin factor preflight 與 password reauth 間啟用已驗證 MFA 的競爭；必須拒絕交付及綁定、不得新增帳號。這只驗證 fail-closed，不代表已有支援 MFA 切換的 UX/發行流程，亦未證明未交付的競爭 session 已被清理。Build #741、Database #619、LINE #581、Phone #82 已全數通過（真實 Auth 2 組、3 子測試；真實 Auth＋應用 DB/RLS 1 組）。
- 本輪唯讀確認正式 Auth catalog 的 sessions.aal/factor_id 與 mfa_factors.id/user_id/status/factor_type 存在，postgres 可讀，anon/authenticated 不可讀 factor，service_role 不可更新 factor。依此新增僅 CI 候選 DB assurance gate：已驗證 factor 出現時拒絕 AAL1，AAL2 須保有該帳號仍有效的已驗證 factor，JWT aal 須等於現行 session aal，service-only scope binding 拒絕降級。SQL 矩陣及實際 GoTrue/PostgREST 升級 AAL2、舊 token 拒讀與 AAL2→AAL1 bind 拒絕待 CI。沒有修改正式庫、歷史 Migration 或 Auth 設定；Build #742、Database #620、LINE #582、Phone #83 全數通過，真實 DB AAL1 拒絕、AAL2 可讀及降級 bind 拒絕已驗收。
- 新增正向 TOTP 候選 adapter：已有 AAL2 的來源憑證、既有已驗證 TOTP factor、password reauth、該新 session 自己的 TOTP challenge、AAL2 與相同 canonical/session 驗證、DB 綁定後才交付；錯碼、舊 AAL1 及未交付競爭 session 的安全撤銷均須實測。候選未接入 UI/production index，不保存 OTP 或密碼，不新增 MFA factor，未開放陌生註冊。Build #743、Database #621、LINE #583、Phone #84 全數通過，真實 TOTP 正向切換、錯碼拒絕、未交付競爭 session 撤銷與 A/B AAL2 scope 已驗證；其他 factor 類型沒有正向切換支援。
- 新增僅 CI 候選 HTTP reauth/switch handler（嚴格 JSON/身分欄位白名單、限定 Origin、no-store、有限請求大小）及 authenticated-only 無參數 candidate_current_workspace RPC；新增未接入 production 的瀏覽器 handoff 模組，以 Auth getUser 驗證相同 account/不同 session/相同 AAL，再依 RPC 獨立確認 profile/organization，最後才 commit 新 tab key。不登出原 session，避免中斷其他頁籤；正式根 session 分頁儲存策略、duplication/refresh 競爭、React query/cache 與手機 UI 遷移仍待驗。隔離 Deno 真 HTTP、真 SDK、真 Auth＋DB 與獨立記憶體 tab-storage/reload 整合已通過 Build #744、Database #622、LINE #584、Phone #85，前端新增 5 組失敗/交接測試。
- 新增隔離 Chromium fixture（不進入生產 bundle），使用 lockfile 的實際網頁 SDK 與真 Auth、候選 HTTP/DB、不同頁籤 sessionStorage，測試同一帳號兩次登入、手機尺寸頁籤切換、重載、實際 RLS 工地、更新憑證及單一頁籤登出後原團隊依然可用。無新增 browser automation 依賴，採 CI runner 的 Chromium/CDP；新 CI 待驗。此 fixture 不是正式 React UI 或實機手機。
- 真實 Auth 發行仍有發布閘門：MFA 操作競爭、較高 AAL、初始改密、帳號刪除競爭、Auth session 限制、資料庫綁定和跨頁籤交付仍須驗證。候選 adapter 不接入 production index。
- 裸 PG17 CI 映像不包含 auth.sessions；Database #606 因缺表失敗。補上僅在空白 CI 容器建立的五欄 Auth catalog fixture 後，Database #607 的候選步驟已通過。這是 DB 授權驗證，不是真實 GoTrue/Auth API 驗證。

## 接續整合順序（全部驗收前不得啟用）

1. 逐一分類以下 107 個函式與 38 條 policy：Auth 真正身分與業務 profile 必須分開；尤其帳號停權、改密、帳號刪除、平台權限、個人背景、service role 觸發器及審計不可盲目批次替換。
2. 分批保留原函式簽章並測試 RPC、RLS、觸發器與稽核；完整財務/薪資/請款、R2、通知、Storage、Realtime 如有使用均須驗證。須保留歷史 Migration。
3. 網站 auth repository、所有 Edge Functions、帳號新增刪除、LINE 綁定與推播訂閱改採可信業務 profile。特別是 R2 upload、admin-delete-member、admin-create-member、LINE sync/unbind 及 web-push-events 不可仍用 canonical ID 當團隊 profile。
4. LINE 同一 line_user_id 對 canonical account；雙團隊時在操作前明確選團隊，停權後拒絕該團隊，舊草稿不得移轉。單團隊原行為不變。
5. 真實 Supabase Auth 簽發新 session、刷新、登出、撤銷、不同頁籤並行與手機驗收；候選 SQL 模擬 JWT context 並非實際 Auth API 驗證。
6. 產生正式新 Migration、部署順序及回退方案前，重新唯讀查原始 actor 數量、所有 CI 通過，再經授權發布。現在不直接改正式庫或 Auth 帳號。

## 正式資料庫直接引用清單（唯讀快照）

### 函式（107）

- `private.billing_delete_scope(p_kind text, p_id uuid)`
- `private.check_construction_photo_delete(p_ids uuid[])`
- `private.field_finance_delete_scope(p_kind text, p_id uuid)`
- `private.field_finance_media_plan(p_expense_ids uuid[], p_receipt_ids uuid[], p_advance_ids uuid[])`
- `private.purge_site_field_only_atomic(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)`
- `private.quote_delete_scope(p_id uuid)`
- `private.receipt_payment_void_active(p_receipt uuid, p_payment uuid)`
- `private.site_finance_purge_allowed(p_relation text, p_id uuid, p_org uuid)`
- `private.site_purge_active(p_site uuid)`
- `private.site_purge_media_plan(p_site_id uuid)`
- `private.site_purge_path_allowed(p_path text)`
- `private.temporary_location_media_plan(p_temp_id uuid)`
- `public.admin_purge_unlinked_profile(p_target_id uuid, p_confirm_name text)`
- `public.approve_attendance_correction_atomic(p_correction_id uuid)`
- `public.assign_attendance_site_atomic(p_site_id uuid)`
- `public.audit_authenticated_field_finance()`
- `public.audit_authenticated_salary_write()`
- `public.audit_own_todo_completion()`
- `public.audit_spend_setting_write()`
- `public.authorize_quotation_version_soft_delete()`
- `public.auto_close_my_expired_attendance()`
- `public.boss_set_member_access(p_target_user_id uuid, p_role_group_name text, p_access_template text, p_finance_authorized boolean, p_role_group_id uuid, p_features jsonb, p_permission_overrides jsonb)`
- `public.cancel_employee_advance_atomic(p_id uuid, p_note text)`
- `public.clock_in_with_address_atomic(p_latitude double precision, p_longitude double precision, p_label text, p_address text)`
- `public.clock_out_with_address_atomic(p_latitude double precision, p_longitude double precision, p_label text, p_address text)`
- `public.confirm_construction_photo_delete(p_ids uuid[])`
- `public.confirm_salary_statement(p_employee uuid, p_year integer, p_month integer)`
- `public.confirm_site_purge_cleanup(p_site_id uuid)`
- `public.construction_photo_remove_allowed(p_path text)`
- `public.correct_salary_entry_atomic(p_id uuid, p_amount numeric, p_title text, p_note text, p_note_provided boolean, p_reason text, p_expected_updated_at timestamp with time zone)`
- `public.create_assigned_todo_atomic(p_assignee uuid, p_title text, p_detail text, p_href text)`
- `public.create_line_bind_code()`
- `public.create_notices_for_roles(p_roles text[], p_kind text, p_title text, p_detail text, p_href text, p_as_todo boolean, p_exclude_self boolean)`
- `public.current_user_feature_enabled(p_feature text)`
- `public.current_user_is_boss_like()`
- `public.current_user_org_id()`
- `public.current_user_role()`
- `public.delete_attendance_confirmed(p_id uuid, p_preview jsonb)`
- `public.delete_attendance_correction_confirmed(p_id uuid, p_preview jsonb)`
- `public.delete_billing_confirmed(p_kind text, p_id uuid, p_preview jsonb)`
- `public.delete_construction_report_confirmed(p_report_id uuid, p_preview jsonb)`
- `public.delete_construction_report_with_photo_confirmed(p_report_id uuid, p_preview jsonb)`
- `public.delete_empty_site_confirmed(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)`
- `public.delete_field_finance_confirmed(p_kind text, p_id uuid, p_preview jsonb)`
- `public.delete_location_checkin_confirmed(p_location_id uuid, p_preview jsonb)`
- `public.delete_quote_confirmed(p_id uuid, p_preview jsonb)`
- `public.delete_quote_version_confirmed(p_id uuid, p_preview jsonb)`
- `public.delete_salary_confirmed(p_kind text, p_id uuid, p_preview jsonb)`
- `public.delete_site_atomic(p_site_id uuid)`
- `public.delete_site_permanently(p_site_id uuid, p_confirm_name text, p_expected_inventory jsonb)`
- `public.delete_temporary_location_confirmed(p_id uuid, p_preview jsonb)`
- `public.dismiss_org_announcement(p_id uuid)`
- `public.dispatch_notice_phone_push()`
- `public.expense_reports_sync_category()`
- `public.get_attendance_correction_delete_preview(p_id uuid)`
- `public.get_attendance_delete_preview(p_id uuid)`
- `public.get_construction_report_delete_preview(p_report_id uuid)`
- `public.get_empty_site_delete_preview(p_site_id uuid)`
- `public.get_location_checkin_delete_preview(p_location_id uuid)`
- `public.get_quote_version_delete_preview(p_id uuid)`
- `public.get_salary_delete_preview(p_kind text, p_id uuid)`
- `public.get_site_history_counts(p_site uuid)`
- `public.get_site_purge_cleanup(p_site_id uuid)`
- `public.get_site_purge_inventory(p_site_id uuid)`
- `public.get_temporary_location_delete_preview(p_id uuid)`
- `public.guard_audit_profile_update()`
- `public.guard_org_spend_settings_insert()`
- `public.guard_org_spend_settings_write()`
- `public.guard_photo_identity()`
- `public.guard_site_details_edit()`
- `public.link_receipt_payment(p_receipt uuid, p_payment uuid, p_method text)`
- `public.link_report_photo_atomic()`
- `public.list_approver_ids(p_exclude_self boolean)`
- `public.list_deleted_daily_wage_dates(p_employee uuid, p_year integer, p_month integer)`
- `public.list_pending_site_purge_cleanups()`
- `public.manage_billing_record(p_quote uuid, p_id uuid, p_action text, p_title text, p_amount numeric)`
- `public.manage_temporary_location(p_temporary_location_id uuid, p_name text, p_is_active boolean)`
- `public.mark_password_changed()`
- `public.merge_temporary_location_into_site(p_temporary_location_id uuid, p_site_id uuid)`
- `public.nlp_append_rule_version()`
- `public.nlp_record_rule_version()`
- `public.photo_path_allowed(p_path text, p_write boolean)`
- `public.photo_site_allowed(p_site uuid)`
- `public.prepare_construction_photo_delete(p_ids uuid[])`
- `public.protect_attendance_correction_review()`
- `public.protect_issued_billing_document()`
- `public.protect_quotation_privileged_transition()`
- `public.publish_org_announcement(p_title text, p_body text, p_id uuid)`
- `public.release_salary_statement(p_id uuid)`
- `public.rename_current_organization(p_name text)`
- `public.review_cash_receipt_atomic(p_id uuid, p_decision text, p_note text)`
- `public.set_site_members_atomic(p_site_id uuid, p_user_ids uuid[])`
- `public.settle_employee_advances_atomic(p_ids uuid[], p_note text)`
- `public.site_purge_cleanup_allowed(p_path text)`
- `public.swap_expense_category_order_atomic(p_first uuid, p_second uuid, p_first_order integer, p_second_order integer)`
- `public.upsert_employee_pay_setting_atomic(p_user_id uuid, p_pay_type text, p_base_amount numeric, p_effective_from date, p_note text)`
- `public.upsert_temporary_location(p_name text)`
- `public.void_linked_receipt_payment(p_receipt uuid, p_reason text)`
- `public.withdraw_org_announcement(p_id uuid)`
- `r2_private.purge_cleanup_allowed(p_path text)`
- `workspace_private.create_invite(p_role text)`
- `workspace_private.current_account()`
- `workspace_private.current_team_storage_usage()`
- `workspace_private.is_platform_operator()`
- `workspace_private.list_my_workspaces()`
- `workspace_private.r2_prepare_web_delete(p_path text)`
- `workspace_private.r2_read_locator(p_path text)`

### RLS policy（38）

- `public.attendance / attendance_update_own / UPDATE`
- `public.attendance / attendance_write_own / INSERT`
- `public.attendance_corrections / attendance_corrections_insert_own / INSERT`
- `public.attendance_corrections / attendance_corrections_pending_insert_guard / INSERT`
- `public.attendance_corrections / attendance_corrections_select_own_or_approver / SELECT`
- `public.attendance_corrections / attendance_corrections_update_approver / UPDATE`
- `public.attendance_corrections / v11_correction_rejection_only / UPDATE`
- `public.audit_logs / v11_audit_actor_insert / INSERT`
- `public.cash_receipt_reports / cash_receipt_reports_insert_own / INSERT`
- `public.cash_receipt_reports / cash_receipt_reports_read_own_or_manager / SELECT`
- `public.construction_reports / construction_reports_insert_own / INSERT`
- `public.customer_credit_notes / customer_credit_notes_manager_all / ALL`
- `public.customer_refunds / customer_refunds_manager_all / ALL`
- `public.employee_advances / employee_advances_insert_own / INSERT`
- `public.employee_advances / employee_advances_select_own_or_boss / SELECT`
- `public.employee_pay_settings / pay_settings_select_own_or_boss / SELECT`
- `public.expense_reports / expense_reports_insert_own / INSERT`
- `public.expense_reports / expense_reports_read_own_or_manager / SELECT`
- `public.line_bind_codes / line_bind_codes_select_own / SELECT`
- `public.line_flow_drafts / line_flow_drafts_select_own / SELECT`
- `public.location_checkins / location_checkins_insert_own / INSERT`
- `public.location_checkins / location_checkins_select_own_or_boss / SELECT`
- `public.nlp_training_cases / nlp_training_manager_insert / INSERT`
- `public.nlp_training_cases / nlp_training_manager_update / UPDATE`
- `public.notices / notices_own / ALL`
- `public.org_announcement_dismissals / announcement_dismissal_read / SELECT`
- `public.organization_memberships / organization_memberships_read_own / SELECT`
- `public.photo_uploads / photo_uploads_insert_guard / INSERT`
- `public.photo_uploads / photo_uploads_insert_own / INSERT`
- `public.profiles / profiles_update_own / UPDATE`
- `public.quotation_versions / quotation_versions_manager_insert / INSERT`
- `public.salary_entries / salary_entries_select_own_or_boss / SELECT`
- `public.salary_entry_corrections / salary_corrections_select_own_or_boss / SELECT`
- `public.salary_payments / salary_payments_select_own_or_boss / SELECT`
- `public.salary_statements / salary_statements_read / SELECT`
- `public.site_defects / site_defects_insert_own / INSERT`
- `public.web_push_subscriptions / web_push_own / ALL`
- `storage.objects / site_photos_insert_own / INSERT`

### 2026-12-22：候選 Web 媒體服務實際 Auth/DB 驗收
- 發現正式 upload adapter 用 Auth user.id 直接讀取 profiles，對候選 B 團隊的獨立 profile 不成立；不能以 root profile 或前端傳入的團隊 ID 作為替代。
- 新增未接入正式 index.ts 的候選 upload adapter：先驗證真實 JWT，再用同一 token 讀候選 session scope；service-only reservation RPC 在資料庫重新核對 account/session/AAL/profile/org、R2 模式及用途，沿用既有工地權限、額度鎖、上傳雜湊及保守容量處理。已開始的上傳仍遵循既有不自動重試、不在不確定時釋放容量的規則；未宣稱能撤回已進行的物件操作。
- CI 隔離空白 stack 使用既有 mode transition 切到 R2，整合真實 Auth/PostgREST、實際上傳/讀取/刪除 handler、真實 ledger 與可觀測的記憶體物件 transport；驗證 A/B 路徑及歸屬、拒絕異團隊工地與讀取/下載/刪除、B 刪除確認與容量釋放、service-only 預留、拒絕 scope/AAL 代換、B 2GB 滿額不影響 A。後續 commit 已確認該輪 CI 通過；不是 Cloudflare R2 連線驗收，未動正式環境或歷史 Migration。

### 2026-12-22：正式網站程式接入 loopback 候選
- 上輪 commit `639124afdfe4979da5047fd31bb687d9b35b2213` 四套 CI（Build #746、Database #624、LINE #586、Phone #87）全數通過；真實 Auth/DB 媒體 handler 與隔離物件 transport 驗收完成，不等於 Cloudflare R2 真實連線。
- 本輪只在 `VITE_CANONICAL_WORKSPACE_CI=true`、`ci-canonical`、精確 loopback API 與瀏覽器 origin 同時成立時接入候選。任何錯誤設定皆不退回正式 backend；一般正式與預覽環境仍使用原契約。
- 上線程式的 auth repository 先以已驗證 Auth 帳號確認 DB session scope，再以獨立 team profile 取得角色與權限；拒絕帳號、團隊、profile、狀態不一致與未知改密狀態，不回退至 root。成員清單的既有 DB 函式在候選 fixture 中改用驗證的當前 profile，保留原本 account_for 根帳號關聯。
- 候選 root 及切換使用 tab-local Supabase session；沿用原網站的 switchFormalWorkspace 與完整頁面 reload，不撤銷其他分頁可能仍用的舊 session。兩個現有切換入口新增僅候選可見的單次密碼確認欄。候選邀請建立／加入／改密仍封閉，未完成 MFA 登入畫面、原團隊停權後登入、LINE、通知及正式身分遷移／復原驗收。
- Chromium 測試改為實際網站 auth、teams、sites repository，以及 switchFormalWorkspace；驗證根帳號 A 老闆、B 師傅正確 profile/角色與雙向成員資格、錯密碼不切換、reload、兩分頁、手機 viewport、資料隔離及 local logout。測試入口仍為 CI harness，非完整 React 頁面操作驗收。Commit `6b5fa0febcc06e9ae3c511e1c89b2e35afda58ad` 四套 CI（Build #747、Database #625、LINE #587、Phone #88）通過；此項不再重做同等手動驗收。

### 2026-12-22：實際 React 頁面候選驗收（CI 通過）
- 以同一隔離 loopback stack 另行建置網站原始 `src/main.tsx`，不使用 mock repository、假登入狀態或替代 React 頁面；保留既有直接 repository harness 作為自動回歸。
- 新增 Chromium DOM 測試：兩分頁的登入表單、本機手機 viewport、A 老闆／B 師傅顯示、錯密碼確認時不換頁且清除密碼、首頁頂部及管理我的團隊兩個切換入口、工地清單不混入其他團隊、成員帳號管理頁權限拒絕、返回自己團隊、單分頁登出後另一分頁仍能讀取。測試使用僅限 CI 的合成帳號及真實 GoTrue/PostgREST；未新增 Auth 帳號的數量檢查延續。
- 本機 Vite 實際 React bundle 建置及 CDP 腳本語法檢查通過；本機沒有可運行的 Chromium/隔離 Supabase stack，後續確認 commit `e90c2a5063f6352dbbec409dce224044495325ef` 的 Build #748、Database #626、LINE #588、Phone #89 全數通過；實際 React CI 驗收結案，未正式部署。MFA、改密、LINE 明確路由、實際 Cloudflare R2、舊身分遷移與回復及備份仍是發布門檻。

### 2026-12-22：候選 MFA 登入與切換（CI 通過）
- 僅 loopback 候選啟用：密碼登入成功後確認 Auth factor catalog 與 AAL，若已有驗證器，缺少／錯誤驗證碼不會登入；中間 AAL1 session 在失敗時 local sign-out，資料庫 scope 同樣拒絕未完成 MFA。多個已驗證 TOTP 可明確選擇，不支援的驗證方式或不明狀態拒絕。
- 登入畫面在需要時顯示驗證器及一次性驗證碼，送出後清除密碼與驗證碼；兩個既有團隊切換入口共用候選 reauth 表單，先讀目前的 factor catalog，再由既有服務驗證密碼、TOTP、相同 Auth 帳號與 AAL。正式環境登入及切換維持原契約。
- 新增 Chromium 真實 Auth 合成 TOTP 帳號測試：密碼-only / 錯碼登入拒絕、正確驗證碼登入、錯碼切換不換頁、正確驗證碼切換 B 後工地隔離。保留原有非 MFA 測試作 CI 回歸。新增 6 組前端 MFA 單元測試，相關 19 組本機測試通過；commit `eece3e33d1bf91c9245beb74d56cb8537f89ebe4` 的 Build #749、Database #627、LINE #589、Phone #90 全數通過。
- 尚未驗證候選初次改密、MFA 註冊與復原操作、LINE 明確路由、實際 R2、舊身分遷移與備份復原；不得開放正式候選。


### 2026-12-22：候選首次改密（CI 通過）
- 僅隔離 CI 允許受限的首次登入 bootstrap：有效且符合 MFA 的 canonical session、自己的啟用 root 及原團隊成員資格；不回傳業務權限或開放業務 scope，不允許其他 account 或已綁定的 team session。
- 候選撤除 authenticated 直接執行舊 `mark_password_changed()` 的權限。改密服務先確認原 session 與目前密碼，臨時驗證 session 不交付；使用原 session 走 Auth 密碼更新，確認所有 session 已撤銷且無剩餘 Auth session 才由 service-only RPC 清除首次改密旗標；不返回任何 access/refresh token；完成後只記錄原團隊及本人稽核，不記錄密碼。故障結果不自動重試，保持未確認狀態並提示重新登入。尚未進行正式 Auth 設定與舊身分遷移驗收。
- 實際 React 頁面新增候選目前密碼欄、清除輸入、改密後重新登入；真實隔離 Auth＋PostgREST＋Chromium 新案例涵蓋轉址、直接工地頁拒絕、錯密碼、禁止直接解鎖、舊 session/舊密碼、AAL1 拒絕與 AAL2 改密後須重新驗證。新增 repository bootstrap 單元測試；實際隔離 Auth/DB/CDP 結果已確認：commit `68c19523c857875556b2d1bddabd52ca068ce9c8` 的 Build #750、Database #628、LINE #590、Phone #91 全部成功，LINE job log 有 MFA 改密及 React 初次改密正向證據；不等同正式啟用。
- 下一缺口：MFA 註冊/復原與停權後登入、LINE 明確團隊路由、真實 R2、舊身分遷移及回復、備份復原、團隊生命週期及匯出、隱私/條款和發布驗收。既有 React/MFA 通過項目只交由 CI 回歸。


### 2026-12-22：候選 LINE 原生路由（CI 通過）
- 保持正式 webhook 預設 dispatch 與統一圖文選單不變。候選 handler 只接受已驗證的個人 LINE 事件並沿用既有 DB event lease；未接上 production index，也未使用正式 LINE 憑證。
- 綁定只從 canonical root 取得，透過現行 membership 解析 team profile。雙團隊須明確選擇，單一團隊初次可直接使用；曾選團隊停用/不再有權限後不可默默退回其他團隊。每次重查 membership 與改密狀態，選擇時輪替 epoch，Flex/quick reply 按鈕附上 epoch，拒絕舊按鈕及切換前送出的延遲事件。
- 候選重用原生待辦與照片流程。資料庫鎖定單一 LINE 使用者的 context、禁止在其他團隊草稿未結束時切換，新增 immutable draft scope 與停權/改密/綁定變更時的 context invalidation；待辦既有 atomic RPC 改為驗證 canonical LINE route，保留當前 profile 及原權限／稽核。未自動取消、重送或移轉任何草稿。
- 新增 5 組純路由測試（本機以 Node 執行同一 TS 測試，Deno 及隔離 SQL 由 CI 執行），以及真實 GoTrue/PostgREST + DB lease + 既有 native dispatcher 測試：A/B/單團隊、拒絕非成員選擇、舊 epoch、草稿不可改歸屬、B 待辦完成及稽核、照片工地清單及未完成草稿隔離、停權後無自動 fallback。照片案例未實際傳送物件，未使用真實 LINE 網路 API 或實體手機。
- Commit `f09ff2bd892008130294aaeed85b1b53442ce6e1` 四套 CI（Build #751、Database #629、LINE #591、Phone #92）全數通過；LINE isolated-real-auth log 確認原生待辦、照片草稿、舊按鈕及撤權無 fallback。候選原生路由結案。
- 限制：LIFF/網站 team handoff、語意/其他原有 LINE flow、舊草稿清理、R2 物件操作及正式遷移仍待驗收；候選暫不發送直接業務 URI。

### 2026-12-22：候選 LINE 個人身分綁定（CI 通過）
- 舊六碼 consumption 會先清除另一個 profile 的相同 LINE ID，且舊個人頁可手動寫入原始 ID；候選明確停用舊 RPC、直接 profile 修改與舊網站 callback/repository 操作，不更動正式契約。
- 候選個人中心發行五分鐘有效、一次性的高熵挑戰，僅簽章驗證後的個人 LINE event 可領取第二個確認碼。原瀏覽器 Auth session、AAL 與 team profile 必須仍有效，並回到同一分頁輸入第二碼；私人表僅存雜湊、過期或重發即使舊碼失效。競爭確認由唯一約束與鎖防止覆蓋對方帳號；不把原始 LINE ID、密碼或兩個碼寫入稽核。
- 綁定只在 canonical root，A/B 都顯示同一個帳號狀態；解除是全帳號操作，使用當前有效 team profile 歸屬稽核、立即使候選 chat scope/epoch 失效，不清理舊草稿或呼叫正式 LINE API。候選頁面不提供直接 ID、舊 OAuth callback 或同步圖文選單操作。
- 新增真實隔離 Auth/PostgREST + native dispatcher 及 Chromium 個人中心測試：B 綁定、A/B 狀態、同帳號錯分頁、非成員/錯碼/重播/競爭、不允許舊 RPC、停權解除拒絕、A 解除；SQL 過期及真實 AAL1/AAL2 防護。Chromium 的 LINE 端由 localhost test driver 模擬經過驗證的 private event，不是實體手機／真正 LINE API；不宣稱正式上線。LIFF、正式統一圖文選單銜接與實體 LINE 驗收仍未完成。

- Commit `35fc2e3417739e20d18eb6c3f2fef990025621d4` 四套 CI（Build #753、Database #631、LINE #593、Phone #94）通過。Chromium 確認個人中心 B 綁定、A 共享狀態及解除、B 更新後舊綁定失效；此候選項目結案。

### 2026-12-22：候選 LIFF 工作頁面團隊交接（CI 通過）
- 明確 LINE 指令才可產生候選打卡、地點、記帳及工作選單 URI，固定 localhost 測試入口，預設 dispatcher 仍不發送候選連結。舊 native URI 仍保守替換；不改正式圖文選單、不存取真實 LINE API。
- URL 的選擇 epoch 不是登入憑證。唯讀 RPC 同時要求現有有效 Auth/AAL、同帳號 LINE 綁定及同一有效 team profile，拒絕未選擇、停權、解除、錯團隊、錯帳號、舊 epoch 與現行未完成 LINE 草稿。固定入口無 epoch 仍要相同驗證。前端先確認團隊，再由使用者確認進入並重新核對 epoch；業務頁在成功前不 mount，不讀取業務資料、不要求定位、不自動換團隊。已開啟的頁面保留 immutable web scope，並非聊天室一切換就轉移現有資料。
- 加入 CI 新增的 DB/API 權限與指令測試；實體手機內 LIFF SDK redirect、實際 GPS 與 LINE 圖文選單操作由使用者最後親自驗收，不以瀏覽器尺寸模擬替代。候選未接入正式 webhook，未啟用正式域名、未執行正式 Migration。真實 R2、舊身分遷移復原、備份及發布檢查仍待完成。

- Commit `942bc6b8f01aca5c0dc227d0ae48104f9a404406` 四套 CI（Build #754、Database #632、LINE #594、Phone #95）通過。LINE job 證據確認固定/帶 epoch 入口、上一個 epoch、錯團隊/帳號與未完成草稿拒絕。此 DB/API 交接不再重測同等情境。

### 2026-12-22：LIFF SDK 入口與正式端點連結準備
- 依 LINE 官方 LIFF 開啟流程，專用 ID 搭配原本對應的三個工作頁、共用 ID 搭配 /liff 路徑；候選 dispatcher 可由可信部署 config 傳入明確 ID，僅生成 liff.line.me 白名單入口及 epoch。沒有 ID 或不合法 ID 時不輸出業務 URI，不使用使用者輸入的任意網址。正式 dispatcher 尚未啟用候選，統一選單及原生照片照舊。
- 將 LIFF SDK 初始化與 App 動態載入的順序分開，SDK 完成才載入 router/Supabase；未解決 liff.state 或憑證時拒絕進入，不自行解碼 state 導向、不記錄初始化錯誤中的原始憑證。共用 hub 不再挪用綁定其他 endpoint 的專用 ID。SDK 完成後應用登入轉址不保存 liff.referrer/lineAppVersion；候選僅保存合法 epoch，已確認的 hub 子頁及返回連結沿用同 epoch。
- 本輪新增端點 URL、拒絕不合法設定、SDK 初始化順序及殘留憑證拒絕的程式契約測試。非實際 LINE 裝置驗收；正式 LINE Developers 的 endpoint/ID 配對、實體 LINE 轉址、相同帳號跨頁/定位與回聊天室均留在發布前最終人工驗收。候選單一 Auth 尚未上線，不改 Secrets 或圖文選單。
- 參考 LINE 官方文件：https://developers.line.biz/en/docs/liff/developing-liff-apps/#important-points-to-consider-when-initializing-the-liff-app 及 https://developers.line.biz/en/docs/liff/opening-liff-app/ 。

- LIFF SDK 入口 commit `f16f7ebea0d5b81892932c457fd50165fce0e9ca` 已確認 Build #755、Database #633、LINE #595、Phone #96 全數通過；不再重跑同等人工／模擬驗收。

### 2026-12-22：候選 LINE 原生照片 R2 授權與現況
- 正式環境唯讀 SQL 確認 provider mode = `r2`、舊 site-photos catalog 物件數 0、5 個已啟用的搬遷 alias、原生 quota ledger 尚無紀錄；未發現未完成 reservation 或 delete。這是資料庫狀態證據，不是本輪對 Cloudflare 物件的下載／上傳實測。既有 R2 連通及搬遷證據保留於 `docs/r2-migration.md`。
- 候選已驗證 LINE route 的 epoch 傳入原生照片服務，不再僅憑下載前的 profile 認定授權。預留額度、開始寫入、登記 business photo row 三處核對目前根帳號綁定、選擇 epoch、啟用 team profile、工地、照片類型及正在接收的同一批次草稿；RPC 僅 service role 可用。候選若不是 R2 模式即拒絕，不退回舊儲存。物件操作開始後如撤權或登記失敗，保留已使用或不確定容量供人工核查，禁止自動重試及不確定刪除。
- 新增實際候選 DB/API 驗收：有效草稿預留、錯團隊／工地／批次／epoch／類型／用途、browser 直接呼叫、未完成物件登記、取消草稿後拒絕 claim 與新預留；只解除已確認未開始的測試預留。不使用 LINE 或 R2 網路，不代表真實照片實機驗收。此輪 CI 結果以 PR 對應 commit 為準；正式 handler 仍未接入 canonical 候選。
- 剩餘：候選正式部署接合、既有身分遷移及回復、備份復原、團隊生命週期／匯出、條款及發布門檻。真實 LINE、LIFF、GPS、手機及 R2 照片人工操作由使用者集中最終驗收。

### 2026-12-22：正式服務入口接合準備（尚未啟用）
- 上一筆 `99805ea043d77621e0a5e2d70b82245c266a45fd` 四套 CI（Build #756、Database #634、LINE #596、Phone #97）通過；LINE job 真實 PostgREST 證明照片草稿/epoch、service-only 預留/claim、錯範圍及未寫入登記拒絕，不涉及 provider I/O。
- 在現有 workspace-session、line-webhook、r2-media-upload 的入口接入已驗證候選 handler；預設仍為 legacy，只有明確部署設定 `WORKSPACE_IDENTITY_CONTRACT=canonical-v1` 且 service-only DB contract marker 完全相符才進候選。設定不符、DB 錯誤或 marker 不符拒絕操作，不回退 legacy。LINE 仍先驗簽、使用原 per-user lease 及 Reply-only；Web R2 接上真實 transport 而非 memory adapter，未執行真實物件測試。
- 既有 CI 前端入口仍為 /switch；正式候選 web build 需另明確設定 `VITE_WORKSPACE_IDENTITY_CONTRACT=canonical-v1`、正式 deployment、既有正式 Supabase URL、`VITE_CANONICAL_APP_ORIGIN` 等於網站實際 HTTPS origin；密碼改密及切換送現有 workspace-session function，禁止 redirect，無任意 URL fallback。Server `APP_BASE_URL` 同須為精確 HTTPS origin。未修改任何正式設定或秘密。
- Candidate fixture 最後建立 contract marker 並撤除 legacy workspace prepare/provision/switch 及舊 R2 reserve 的 service role execute；候選 RPC 不依賴被撤除的 public wrappers。新增 marker ACL、舊 RPC 拒絕、設定不符與已簽章 webhook 選路測試。本機相關 20 組 Vitest 與 TypeScript build check 通過；四套完整 CI 以 commit 結果為準。
- **發布限制：** 此次仍只有 candidate fixture，未轉成正式 migration。必須先完成不可逆舊身分檢查、備份/復原、正式 migration 原子化與 rollback、其他服務（成員建立/停權、通知、LINE API 與資料匯出）契約相容驗收。切換期間須阻擋舊/新入口的混用與在途業務寫入，不能以調回 env `legacy` 代替 DB rollback。未開放多團隊給外部使用者，實體裝置驗收仍集中最後執行。
- 最新正式唯讀遷移基線（前一輪）：internal actor 0、含 Auth 的 legacy actor 0、雙團隊帳號 0；無 Auth 的 profile 2 筆均停權且仍有 membership、無 LINE 綁定。保留其歷史工資、出勤與帳務，不能以「無 Auth」判斷可刪除；正式遷移前須重查。

### 2026-12-22：既有身分原地切換前置檢查與交易回滾候選
- 上一筆 `c91573dc74d40f6c8ec797d9e982fe3f1442946a` 四套 CI（Build #757、Database #635、LINE #597、Phone #98）已通過。LINE #597 首次 Chromium 啟動未取得除錯埠，重新執行後成功。
- 以正式資料庫**純 SELECT 聚合**核實新前置條件：12 個阻擋項均為 0（actor 關聯、內部 Auth email、額外 membership、缺 home membership、有效 profile 缺 Auth、Auth 缺 profile、無 Auth 卻綁 LINE、未完 LINE 草稿／lease／綁定碼、未完 R2 物件／alias）；保留 2 筆無 Auth 的停權 profile。未讀取識別資料或憑證，未寫入正式庫。此為當下觀測而非發布保證。
- 候選採零 legacy actor 原地啟用方案，新增僅暫存 schema 的 inventory/guard。任何資料異常或未完成操作一律拒絕安裝；不猜測人員配對、不刪 Auth、舊 profile、LINE 或 R2 資料。正式切換前須在停止各寫入入口、排空在途請求並保有一致備份後重查；單靠此檢查不能提供併發寫入隔離。若未來存在 legacy actor，必須另行設計並驗證逐一轉換流程，不能直接套用零 actor 方案。
- Candidate SQL 由原有 DB rollback 測試或 real-Auth CI 單一交易安裝；新增 populated legacy rehearsal：先建立舊登入、停權歷史人員、出勤、薪資、LINE 完成草稿、R2 stored catalog，檢查問題基線拒絕、安裝後原帳號可讀本隊、異隊隔離、歷史 row 完全不變，再回到安裝前 savepoint，檢查候選物件不存在、legacy RPC 權限與 RLS 恢復。由 CI 執行，尚未證明正式環境遷移或備份還原。
- **回滾界線：** 此項只處理同一 DB transaction 尚未 commit 的 DDL 回滾，不能用來撤銷已開放寫入的 canonical 資料。正式 commit 前需完整的 SQL schema/ACL 反向更新流程、已驗證的 DB＋Auth＋R2 備份、切換期間一致性維護與正式復原程序。commit 後若已新增跨團隊 profile、session、照片或帳務，停止寫入後須保存新資料並採向前修復／受控復原，不可直接還原舊備份覆蓋新資料。仍無正式 Migration、未改設定、未發布。
- 備份方向參考 Supabase 官方 https://supabase.com/docs/guides/platform/backups 與 https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore ：不能只備份 public schema；需包含 Auth、私有 schema、Migration ledger、應用自訂 auth/storage DDL，R2 物件與部署設定另行備份。待下一階段落實。

### 2026-12-22：候選團隊建立／邀請／加入
- 階段七：解除管理我的團隊頁面在 candidate 模式下的三個入口限制。建立與加入走 `candidate_provision_my_workspace`，僅 authenticated 可呼叫；由已驗證的 Auth sub、session_id 與 AAL 取得來源，不接受 caller 指派帳號、團隊或角色；沿用原候選交易、配額鎖、一次性邀請與稽核。建立 team profile 不建立 Auth user，不自動切換既有 session，無 legacy fallback／離線重試。
- 邀請沿用既有 API，但在 candidate SQL 內以目前 team profile 鎖定真正老闆，保留 24 小時及每團隊最多 10 組未使用邀請碼，只允許 admin/member。根帳號在另一團隊的角色不能取得目前團隊的邀請權。
- 新增前端流程測試、真實 Auth CI 的 authenticated join、匿名／直接 service RPC／不合法 action／重用／名額／師傅拒絕，以及 SQL 的 secondary owner 建立／邀請歸屬、admin/member 拒絕、MFA 拒絕、邀請消耗後稽核及原 session 不自動換隊檢查。本機 workspaceSession 12 組測試及 TypeScript build check 通過；SQL／live Auth 以此 commit 的 CI 為準。
- 無正式 Migration、正式設定或業務資料變動；後續處理成員停權及退出、資料匯出與其歷史資料保全；最終實體操作集中人工驗收。

### 2026-12-23：本團隊成員停權與舊帳號入口隔離
- 前一筆 `67cbea2b52fac7a80c6cfa26ee3cc729606eb044` 的 Build #771、Database #649、LINE #611、Phone #112 全數通過，候選邀請／建立／加入不再重做。
- 成員狀態改走 authenticated `candidate_set_member_status`：從已驗證 session 找目前團隊實際老闆 profile，鎖定來源與同團隊非老闆成員，僅改 account_status，原子記錄正確 actor/organization 的稽核；拒絕直接 authenticated 狀態 UPDATE、自身、異隊、非老闆及無成員資格目標。既有 LINE context 失效 trigger 保留。原個人資料 RLS 與稽核改用候選 scope profile，避免第二團隊寫入時被 root identity 拒絕。
- 候選 UI 隱藏舊全域刪帳入口，使用本團隊停權；候選 fixture 撤回舊 profile purge 的 execute。舊 admin-create/delete Edge 使用合約與 DB marker 雙重檢查，僅在 legacy 且 marker 確實不存在時允許啟動，不將網路或權限錯誤視為 legacy。候選開通全新 Auth 的安全接合仍未完成，暫時隱藏舊開通入口；既有帳號邀請不受影響。此為防護與明確發布缺口，不宣稱候選全部帳號功能已完成。
- 新增 DB/live Auth 檢查 scoped suspension、foreign/self/worker/direct write/purge 拒絕、第二團隊 owner 稽核及原 Auth 保留；前端避免狀態操作附帶清空暱稱等欄位，無 legacy fallback。CI 結果待本 commit 驗證。停用期間已存在 session 無法操作；重新啟用可能恢復尚有效的 session（既有設計），如需永久撤銷或退出尚須另做。原始團隊停權但其他團隊仍有效時的 React 登入接合，以及新 Auth 安全開通、退出、匯出仍待處理。
- 未改正式環境、歷史 Migration、未刪真實使用者資料；不提前發布。

### 新 Auth 帳號開通（候選）
- 前一筆 `ad339ffe786ad1d078d94e17f279a5107f105c94` 四套 CI 通過（Build #772、Database #650、LINE #612、Phone #113）；本團隊停權、舊破壞性入口阻擋結案。
- 開通入口改為候選 scoped owner：Auth getUser 驗證、DB session 與 team profile、實際老闆角色、前端預期團隊比對；服務 RPC 再檢查 AAL/session/owner/membership 與新 Auth app metadata。新師傅的 profile、membership、稽核為同一 DB 交易，既有帳號不可直接連結，使用邀請流程。
- 候選新帳號隨機臨時密碼僅於 no-store 回應交付，首次登入必須改密；未修改既有帳號密碼。外部 Auth 與 PostgreSQL 無法共用交易，若 Auth 建立後 DB 或回應中斷，禁止自動刪除、重送或返回密碼；可能產生無法取得業務 scope 的孤立 Auth，或已完成但臨時密碼未交付的帳號，需受控查核／復原流程（仍待補齊）。
- 新增真實 GoTrue/PostgREST CI 帳號開通、匿名／跨團隊／角色提升／重複帳號拒絕、首次改密限制、稽核與 RLS 檢查；CI 待驗證。尚未正式啟用；不以 CI 取代最後實機驗收。

### 開通中斷確認與復原（候選）
- `aa290676179463d20194d26e90089e358919a205` 四套 CI 通過（Build #774、Database #652、LINE #614、Phone #115），已結案新帳號開通的原始候選驗收。
- 每次開通以 UUID 識別，臨時密碼用服務端既有密鑰、指定用途／團隊／帳號／識別碼 HMAC 派生，不保存密碼、不新增密鑰或背景重試。使用者可自行保存識別碼，網站只在當前畫面記憶。
- 老闆手動使用原姓名、帳號、識別碼確認： service-only RPC 重新查核 owner session、AAL、團隊及 Auth metadata，拒絕他隊、不同 request 或非初次開通帳號。先使用同一初始密碼驗證真實 Auth 並撤銷該次驗證 session，再確認已建立的待改密 profile，或註冊原 Auth UUID 的孤立帳號；不得重設密碼、刪帳或增加 Auth ID。已改密、遺失識別碼、服務密鑰已輪替或 Auth 狀態不明時拒絕復原，仍需受控管理程序。
- 新增實際 GoTrue/Auth-only 中斷 fixture、已提交但回應遺失的確認、他隊／錯碼拒絕及 Auth 數量／稽核測試。候選 SQL 非正式 Migration；本輪 CI 待驗證。

### 原團隊停權時的重新登入（候選）
- 開通中斷復原 commit `c49c2bcef1e7ddda7ff63a62b51d611626e0c525` 四套 CI 通過（Build #775、Database #653、LINE #615、Phone #116），不重做相同驗收。
- 原團隊停權但另一團隊有效時，僅明確重新輸入密碼並完成所需 MFA 才可查詢候選 fallback target。DB RPC 驗證既有 Auth session/AAL、無綁定 scope、原 profile 停權且無待改密，並由受信任 membership resolver 找出另一有效團隊；只回傳組織 ID，不授權業務讀寫。原有 scope 停權、兩隊皆停權、錯誤 AAL 及未確認身分不得自動切換。
- 沿用既有重新驗證及獨立 session handoff，核對新 token、同帳號、同 AAL、指定團隊及有效 profile，再完整重載登入頁。普通 refresh 不走此 fallback；沒有離線寫入或自動重試。新增 SQL 邊界、React 密碼/MFA 登入及隔離工地測試；本機 28 組 Vitest 與 TypeScript build check 通過，SQL 與 React CI 待確認。測試使用服務端 fixture 停權原 profile，不表示允許正式老闆被停權；不替代使用者最終實機驗收。
- 尚未改正式 migration 或服務設定；後續仍需團隊退出／匯出、備份復原、條款和最終發布準備。


### 2026-12-23：退出加入的團隊及歷史資料保全（候選）
- 前一筆 `7c1bccc9468b13bb1da837a87e51738b8521a7e5` 四套 CI 通過（Build #776、Database #654、LINE #616、Phone #117）；原團隊停權後的 React/MFA 登入接合結案。
- 從仍有效的自有團隊，使用者可自行退出另一加入團隊（含已停權的成員資格）。RPC 由目前 verified Auth/AAL、實際老闆 scope 和精確 membership UUID 查核，拒絕他人、老闆資格、過期 membership、未完成出勤/LINE 草稿/R2 操作。退出只停用舊 profile、封存使用者與歷史 actor 關聯、移除 live membership/actor mapping 並原子寫入該團隊稽核；保留 Auth、出勤、薪資、帳務、照片、R2 quota 及所有業務紀錄。新增 open attendance/reservation profile locks 降低退出競爭；已在途的其他業務操作仍需最終併發驗收，不宣稱所有寫入已排空。
- 舊 profile 禁止再啟用，重新加入須新邀請並建立新 team profile，舊 session 不會因重新加入而恢復。原始成員 profile 退出後仍保留 canonical Auth，同一帳號的新登入可進剩餘自有團隊。清單回傳 read-only membership ID，避免舊畫面退出新一輪加入。
- 本機 30 組 Vitest 與 TypeScript build check 通過；新增 SQL 退出/重邀/歷史保存、原始 profile 退出、過期 scope、R2 reserved 拒絕等測試與 rollback 物件檢查，完整 CI 待確認。尚未實體驗收或正式啟用。
- **限制：** 暫不允許退出唯一的加入團隊，要求先保有自有團隊，避免沒有可驗證業務 scope 的孤立帳號；單團隊退出、新帳號後續生命週期、老闆解散團隊、資料匯出與完整並行／通知安全須另行完成。未改歷史 Migration、不刪正式資料。

### 團隊業務資料匯出（候選）
- 前一筆 `063fc893f604c82a7671b54e3eeee4d4acb2b47f` 四套 CI 通過（Build #777、Database #655、LINE #617、Phone #118），退出另一團隊的候選驗收結案，不重做。
- 由目前有效且經 Auth/AAL 驗證的自有團隊老闆手動下載 JSON。RPC 綁定畫面預期 organization UUID、實際 team profile 及 owner membership；固定投影逐表 scope，歷史停權成員資料保留。成功產生快照才在同一交易寫入 team-local 稽核；不記錄匯出內容。
- 明確列出 45 組業務資料集（含帳務／薪資／出勤／工程／待辦／照片參照與 R2 新物件 metadata）。不含 Auth 憑證、LINE 私密綁定、個人聯絡欄位、原始 audit payload、legacy copy ledger、照片與附件原檔；不是完整資料庫備份。每表 10,000 列、快照 8,000,000 bytes 上限，超出拒絕而非截斷，較大團隊與附件須另提供可控完整匯出流程。
- 下載前核對所有列所屬團隊、列數及資料集，保留原始 SQL JSON 數字精度；網路中斷不下載或自動重試。檔案由使用者明確下載，不在網站暫存。新增 SQL 權限、歷史保存、稽核歸屬及 rollback 檢查；本機 18 組 Vitest、TypeScript build check 通過，完整 CI 待驗證。
- 未正式啟用，備份／回復、完整附件可攜性、唯一團隊退出／解散、法律審查及實機驗收仍為發布門檻。

### 團隊附件原檔分批匯出（候選）
- 前一筆 `8280a76dc8f3a85560e43ac228af8c9eaa5a5f83` 四套 CI 通過（Build #778、Database #656、LINE #618、Phone #119），45 組業務資料 JSON 候選匯出驗收結案。
- 自有團隊有效老闆手動讀取附件清冊，按批下載 ZIP。清冊以當前 Auth/AAL、owner membership、預期團隊及既有 R2 locator 查核，帶入已登記的施工照片／收據邏輯路徑與 ledger／遷移 alias SHA-256、大小、格式；不回傳實體 alias key 或簽章連結。每批前後比對清冊及再次查核 owner，每個物件仍由原 R2 read endpoint 個別授權。
- 每批最多 25 檔、32 MiB 原檔，單檔最多 15 MiB。記憶體內逐檔核對 size/SHA-256、使用安全 UUID 檔名及批次 manifest，全部通過才交付 ZIP，不修改、暫存至網站儲存或自動重試。未登記、無法讀取或狀態未確認數量明列，非完整備份；本次限 10,000 個已登記邏輯路徑，超出拒絕並請平台協助，不截斷。批次間清冊若改變須重新讀取；沒有跨請求交易一致性保證，須在停寫維護窗口取得一致的正式備份。
- 本機 7 組 Vitest（含實際 ZIP 生成與解包、SHA 不符、離線、跨團隊路徑與批次上限）及 TypeScript 通過；新增 CI SQL owner／member、alias、已刪除／未登記物件與稽核歸屬測試，完整 CI 待驗。真實 R2 原檔與手機下載由使用者最後驗收，未部署、未接觸正式照片或變更 Migration。

### 唯一加入團隊退出及新邀請重入（候選）
- 前一筆 `9f039a3e81a8700c5fee796498a72b7aaf1faf8d` Build #779、Database #657、LINE #619、Phone #120 全通過，附件原檔分批匯出候選驗收結案（真實 R2 仍留待實機）。
- 唯一加入團隊的有效成員可自行退出，保留 Auth、停用歷史 profile、釋出會員資格；沿用未完成打卡、LINE 草稿、R2 操作拒絕條件。退出後原有所有工作階段不可取得或重新指定業務 scope，前端清除本機 scope 並登出。非唯一團隊維持從自有團隊退出另一團隊的規則。
- 原帳號以新登入及有效 MFA（若啟用）、一次性新邀請碼重新加入；只能是主動退出最後團隊且目前無任何 membership 的帳號，不能據此自行註冊、建立團隊或恢復舊 actor。重新加入後仍須正式 handoff；若中斷，可清空邀請碼一般登入，不自動重送。舊綁定 session 與舊未綁定 session 均拒絕。
- 新增 SQL ACL、最後退出、舊 session、AAL 不符、一次性邀請、同一 Auth 與新 actor、rollback 清理測試；Build #780、Database #658、LINE #620、Phone #121 全數通過。僅候選，未正式啟用；老闆解散、完整並行排空、正式接合、備份及實機仍未結案。


### 隱私政策及服務條款公開草案（候選）
- 前一筆 `d90e919468590634238d31097947e42ea1500c9c` Build #780、Database #658、LINE #620、Phone #121 全數通過，唯一加入團隊退出及新邀請重入候選驗收結案。
- 新增未登入也可讀取的隱私政策與服務條款 v0.1 草案，登入頁及「更多」皆提供入口；內容列明帳號、團隊、出勤／GPS、薪資／帳務、照片、LINE、通知與稽核資料，並揭露 Supabase、Cloudflare R2、Vercel、LINE 等實際處理角色。
- 草案明確標示尚未生效，不推定使用者同意，也不虛構備份、保存期限、服務水準或法律審查已完成。營運者法定資料、處理地區、保存及刪除期限、解散／匯出流程、責任範圍、異常通報與專業法律審查仍是對外開放門檻。
- 新增靜態內容測試，防止正式版前誤移除草案標示或寫入「已生效／視為同意／已完成法律審查」等不實宣稱；本輪未收集同意、未變更 Migration、正式環境或現有使用者資料。


### 團隊解散申請與取消（候選）
- 前一筆 `85e8e15325695529300225ad7d58def6172b7834` Build #781、Database #659、LINE #621、Phone #122 全數通過，隱私政策與服務條款公開草案候選驗收結案。
- 僅目前自有團隊老闆可建立申請；資料庫要求同一團隊、同一老闆在 24 小時內完成業務 JSON 與附件清冊匯出，且沒有未下班、LINE 未完成流程或 R2 寫入／待刪除物件。
- 申請後保留 7 天等待期，頁面顯示最早處理時間並允許取消；建立及取消皆寫入團隊稽核。重複申請、跨團隊、非老闆、無匯出證據及未完成工作均拒絕。
- 瀏覽器 RPC 只能申請、查詢及取消，不具永久刪除權；本候選不刪 organization、profile、Auth、業務列或 R2 物件。最終執行器仍須驗證正式備份／復原證據、等待期、重新匯出、並行排空與逐層刪除清冊後才可設計。


### 團隊永久刪除執行清冊（候選）
- 前一筆 `097adcbe04ecb3e008cd2378f9d697e92d4c59f0` Build #788、Database #666、LINE #628、Phone #129 全數通過，解散申請、等待期及取消候選結案。
- 新增僅 `service_role` 可呼叫的解散執行清冊；匿名、登入使用者及瀏覽器均無權執行。清冊要求有效未取消申請、7 天等待期、申請後獨立記錄的備份還原驗證，並再次拒絕未下班、LINE 未完成流程及 R2 寫入／待刪除狀態。
- 清冊最多列出 10,000 個 R2／legacy 物件的邏輯路徑、實體 key、大小及 SHA-256；超限直接拒絕，不截斷。缺少還原證據時回傳明確 blocker，不冒稱可刪除。
- 本候選只產生有界刪除計畫，不刪資料庫列、Auth 身分或 R2 物件，也不把測試證據稱為正式備份。真正執行器仍須逐物件刪除回執、資料庫刪除順序、失敗續跑／回復與正式環境演練後才可接合。


### R2 逐物件刪除回執（候選）
- 前一筆 `680c639e67c2f91a96eb2e281fdca2d07c2cc336` Build #791、Database #669、LINE #631、Phone #132 全數通過，service-only 有界刪除清冊結案。
- 服務端準備時將當下 R2／legacy 目標凍結到私有回執 ledger；一般登入者、匿名、瀏覽器與 `service_role` 均不能直接讀寫該表，只能由三個窄化 RPC 準備、記錄及讀取彙總。
- 每個物件刪除成功後記錄獨立回執。相同回執重送為冪等，未知物件、錯誤種類、過短回執或同物件不同回執均拒絕；pending／deleted 數量讓中斷工作可從剩餘項目續跑。
- 候選不會自行呼叫 R2 DELETE，也未刪資料庫、Auth 或 ledger。正式 worker 還需把真實 R2 HTTP 成功結果接入、驗證無殘留後，才可進入資料庫逐層刪除與完成稽核。


### 團隊解散 R2 worker 租約（候選）
- 前一筆 `a8f2d38ef789b22d4f0fc5c2800f85302bcae188` Build #792、Database #670、LINE #632、Phone #133 全數通過，逐物件回執與中斷續跑 ledger 結案。
- 新增每批最多 25 個物件、5 分鐘租約及 `SKIP LOCKED` claim；並行 worker 不會取得同一筆有效租約。只有符合 request、kind、object key、lease token 且未過期的成功刪除才能寫入回執。
- Worker 候選沿用既有簽章 R2 transport，逐筆執行 DELETE 後再以 HEAD 404 確認不存在，才寫入回執；DELETE、HEAD 或回執任一步不確定即停止，不在同次執行自動重試。已成功項目保持完成，未完成租約過期後才可由明確下一次操作續跑。
- 本候選只有純函式與隔離 transport 測試，尚未註冊成可部署 endpoint、未讀正式金鑰、未呼叫真實 R2。資料庫與 Auth 刪除仍未開始。


### 團隊資料庫原子清除與 Auth 保留（候選）
- 前一筆 `f6ba48d90611c572d2761cc923264d924c9b9a39` Build #793、Database #671、LINE #633、Phone #134 全數通過，R2 worker 租約與失敗續跑候選結案。
- 新增僅 `service_role` 可呼叫的原子 finalizer。必須已完成清冊準備、等待期及備份還原驗證，且當下每個 R2／legacy 物件都有 deleted 回執；新增或遺漏物件、pending／deleting 租約均拒絕。
- Finalizer 只刪除精確 organization UUID 的應用資料，依外鍵重試子表至父表；任何未歸屬或未解決外鍵使整個交易回滾。最後才刪 organization，並驗證 profile、membership 與 tenant row 已清空。
- 團隊解散不是刪除人類帳號：先保存該團隊所有 membership 對應 Auth ID，清除後逐一確認 `auth.users` 仍存在。完成摘要寫入無團隊外鍵的私有 final audit，保存 request、原團隊 UUID、owner Auth、刪除列數、R2 回執數及保留 Auth IDs；一般角色及 service role 都不能直接讀表。
- CI 使用 rollback 內的合成團隊執行真正 SQL DELETE，並確認另一團隊與 Auth 身分未受影響。尚未變成歷史 Migration、未連正式資料庫或 R2；正式接合前仍需使用正式 schema ledger、受控備份及回復演練。

### 獨立 Migration SQL 與回滾邊界

- 使用 `node supabase/release/assemble-canonical-workspace-migration.mjs` 組成待審查 SQL。組裝沿用候選本體、切換前檢查及兩份匯出定義。SQL 不含 `psql` 的外部引用，執行端須以單一交易套用。
- Database CI 使用同一份組裝 SQL 在含舊身分及業務歷史的資料庫驗證，並回到切換前的 savepoint。LINE CI 在一次性 Auth 堆疊提交組裝 SQL，再從後續 API 請求驗證新契約及 RLS。
- 組裝工具位於 `supabase/release`。將 SQL 放進正式 Migration 清單前，須確認寫入凍結、在線服務切換順序、正式前置檢查及可執行的復原方案。已提交後的正式環境復原仍待驗證。

### 提交後切換復原演練

- Database CI 先保存合成舊環境的快照及指紋，再實際提交單一 Auth Migration。使用新的資料庫連線確認候選契約已生效、舊切換 RPC 已停用、歷史成員資格已封存，原 Auth 使用者仍只看得到所屬團隊的工地。
- 在接收任何新業務寫入前，把切換前的快照還原到另一個空白 CI 資料庫，比對七個 schema 的資料指紋、Migration ledger、目錄與有效權限，驗證舊成員資格及雙團隊 RLS。正式環境若已接收新資料，需先保全新資料，再採向前修復或受控復原。
- 此流程使用 CI 合成資料。正式環境若沒有可用的切換前資料庫快照，仍需另外驗證可執行的復原方案。

### 正式切換交易防護

- 組裝版 Migration 先鎖住身分、LINE 流程與 R2 清冊相關表，再在同一筆交易檢查切換條件。若有衝突的寫入正在處理，立刻中止，其他 DDL 等鎖上限為三秒。CI 用另一條 PostgreSQL 連線佔用 LINE 寫入鎖，確認 Migration 拒絕切換後仍能正常執行既有演練。
- 提交前核對 Auth 帳號總數、成員資格及封存總數、兩條 Auth 外鍵和切換 RPC 權限。任一不符會使交易失敗。使用者已決定本次略過正式備份與還原。此檢查在 Migration 提交前生效，提交後另依新版實際狀態修復。
