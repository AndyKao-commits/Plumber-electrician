# V1.1 release boundary inventory — 第 84 筆（查核紀錄，非正式發布）

查核基準：PR #123 第 83 筆 e2f2f41f11cd0ad3bd1386652de2aefa57ddcee1，83 commits / 134 files；第 82 筆 Build #287 / DB #197 / LINE #127、第 83 筆 Build #288 / DB #198 / LINE #128 全通過，Build log 79 files / 313 tests。以下為唯讀查核，未變更正式資料、權限、Auth 或部署。

## 停用 ERP 後端邊界

App.tsx 八個 Advanced 路由：customers、repairs、complaints、analytics、purchases、inventory、petty-cash、suppliers。AdvancedErpGate 依前端 showAdvancedErp 旗標導向 /more，非後端授權。supabaseRepos.ts 保留 purchases 讀寫與 materials、stock_reservations 等查詢；直接 REST 存取不經前端檢查。

正式 catalog 唯讀查核（僅 schema/policy/privilege，未讀業務資料）：
- purchases：RLS on；authenticated 具 SELECT/INSERT/UPDATE/DELETE table grant。SELECT 同組織，INSERT 本人同組織，UPDATE 本人或指定角色同組織；未見 DELETE policy。不能把 grant 等同有效操作，trigger/constraint 仍需核對。
- materials：RLS on；authenticated 四種 table grant 均有；ALL policy 只比對 current_user_org_id。
- petty_cash_accounts、petty_cash_disbursements、petty_cash_ledger_entries、petty_cash_top_up_requests：RLS on；authenticated 四種 table grant 均有；ALL policy 以 profiles 中的 auth.uid() 組織比對，未顯示個別功能或 active 限制。
- 依 purchase/petty_cash/material/stock/supplier 前綴僅查得上述六張正式表；不能推論其他名稱或 schema、view、RPC、Edge Function 均安全。關鍵字 RPC 查詢僅返回 protect_purchase_approval_transition（非 SECURITY DEFINER，應核對 trigger 類型及內容，不視為可用業務 RPC）。
- 發布阻擋：先對八功能建立完整依賴及 API/RPC/RLS/LINE inventory，區分獨立停用寫入與現行功能依賴、授權歷史讀取。禁止一律撤權或刪除歷史資料。需 Owner 確認歷史讀取範圍；隔離環境回歸直接 REST、角色、跨組織與現行報價/收支/客服等。此筆沒有修改 ERP 業務邏輯或政策。

## Migration 候選清單

GitHub main...feat/v1-1-simplification diff 的 27 個 migration，依版本排序；正式 migration ledger 查得 22 筆，最新 20261207015600，以下 27 筆版本未列於正式 ledger。這不是完整正式發布腳本，也不表示歷史 schema 一定相同。

1. `20261207022000_v11_manager_authority.sql`
2. `20261207035700_v11_receipt_authority.sql`
3. `20261207041400_v11_receipt_atomic.sql`
4. `20261207103500_v11_receipt_history_links.sql`
5. `20261207104400_v11_salary_statements.sql`
6. `20261207104600_v11_salary_release_guard.sql`
7. `20261207132000_v11_salary_period_lock.sql`
8. `20261207132800_v11_receipt_payment_identity.sql`
9. `20261207135000_v11_receipt_payment_void.sql`
10. `20261207144000_v11_billing_history_dependencies.sql`
11. `20261207145000_v11_advance_expense_security.sql`
12. `20261207145500_v11_attendance_correction_security.sql`
13. `20261207151000_v11_location_checkin_guard.sql`
14. `20261207151800_v11_photo_storage_guards.sql`
15. `20261207153000_v11_site_delete_atomic.sql`
16. `20261207154500_v11_site_members_and_assignment_atomic.sql`
17. `20261207155000_v11_photo_delete_confirmation.sql`
18. `20261207160000_v11_line_draft_media_guard.sql`
19. `20261207161000_v11_line_cash_atomic.sql`
20. `20261207162000_v11_field_finance_transaction_audit.sql`
21. `20261207163000_v11_salary_correction_atomic.sql`
22. `20261207164500_v11_expense_category_swap_atomic.sql`
23. `20261207165000_v11_access_todo_expiry_guards.sql`
24. `20261207170000_v11_notice_spend_audit.sql`
25. `20261207171000_v11_disabled_account_guard.sql`
26. `20261207172000_v11_signup_tenant_isolation.sql`
27. `20261207173000_v11_closed_account_provisioning.sql`

PR #120（184 commits / 78 files）相對 main 有 14 個 migration，正式 ledger 均已列相同版本；須核對檔案內容、schema drift 與兩 PR 共用原始碼，不能重跑既有 migration 或直接合併。正式歷史 ledger 並非完整 repo baseline 證明。

## 隔離測試與回復

Database Check 使用 GitHub Actions ephemeral supabase/postgres:15.8.1.060，replay-isolated.sh 驗證 GITHUB_ACTIONS、127.0.0.1、postgres、5432 並清除其他連線變數；含 CI-only Storage bootstrap 與空 legacy petty cash tables 重建，禁止在正式執行。正式資料庫為 PostgreSQL 17；CI 的 PG15 不等同正式 PG17 或完整 Supabase Auth/Storage。已連接 Supabase 只看到正式專案，無獨立 hosted 測試專案。完整隔離環境尚未建立；優先 Docker + Supabase CLI 本機、合成資料、獨立 URL/keys、獨立 LINE 測試設定，拒絕正式連線。
發布前需核對正式備份可用性、保留期、資料庫及 Storage 物件備份、版本 SHA/環境設定安全留存；在隔離環境執行回復、核對資料完整性與 RPO 1h/RTO 4h（既有驗收目標，未證明達標）。資料庫 migration 回復需個別評估相容性、forward fix 或完整還原；網站版本回退不能撤銷 DB migration。不得直接 reset/push 正式 DB。未執行備份或回復。

## Gate

14/15（93.3% 開發階段）；R01–R16 實機未驗證。下一步：完成 ERP 邊界與依賴、正式 hosted Auth 封閉註冊設定確認（不在正式建立測試帳號）、完整非正式環境與備份回復演練、雙 PR 相容性核對。三套新 SHA CI 及真實驗收證據齊備後才可判定發布就緒。保持 Draft，不合併、不部署。
