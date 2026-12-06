# 正式發布前驗收與回復方案（2026-12-06）

狀態：草稿 PR #120，未授權合併、正式部署或正式資料庫修改。以下是操作計畫，不是已執行紀錄。

## 發布門檻

- [ ] 凍結候選 SHA，確認最新 Build Check、Database Check、PDF 產物及 lint 結果。
- [ ] 使用隔離測試環境驗證正式 schema 差異、既有資料相容性及 Edge Function。
- [ ] 確認舊附件分類、Storage HTTP/UPDATE、直接支出取消/刪除的核銷一致性、正常連線出勤、禁止離線寫入及無 FK 關聯資料。
- [ ] 取得案件硬刪限制與代墊獨立核銷行為確認。
- [ ] 完成下方實機清單並記錄角色、環境、SHA、結果、證據。
- [ ] 取得使用者明確發布授權、安排維護窗口及確認可還原備份。

## Migration 順序（候選分支）

先唯讀比對 supabase_migrations.schema_migrations、實際欄位、RLS、Trigger、函式定義；不可僅依檔案存在判定已套用，不可重跑所有歷史 migration。

1. 20261206090406_restore_finance_extension_tables_with_manager_guards.sql：先前已在正式環境套用；只核對版本與內容，不重跑。
2. 20261206092400_billing_lifecycle_and_payment_dependencies.sql
3. 20261206093400_fix_expense_category_org_order.sql
4. 20261206093600_atomic_employee_advance_settlement.sql
5. 20261206094400_atomic_employee_advance_cancel.sql
6. 20261206095400_protect_site_delete_history.sql（硬刪策略待確認）
7. 20261206100300_guard_location_checkin_attendance.sql
8. 20261206101900_restrict_advance_and_receipt_approval.sql
9. 20261206102100_restrict_expense_review_and_threshold.sql
10. 20261206102800_quote_feature_and_site_delete_guards.sql
11. 20261206104800_photo_storage_access_guards.sql
12. 20261206132000_attendance_correction_idempotency.sql
13. 20261206134500_atomic_attendance_correction_approval.sql

若後續新增 migration，更新此清單並重新驗證順序。每次只套用核對後尚未套用的版本；不得因 schema drift 擅自標記 migration 已完成。

## 備份與回復

發布前保存目前 Vercel deployment ID、Git SHA、Edge Function 原始版本與設定名稱（不記錄密鑰）、LINE 選單 ID/綁定狀態、資料庫 schema、資料備份及 migration history。確認 Supabase 方案實際可用的備份/還原能力，必要時另行產生受保護的邏輯備份，Storage 檔案獨立備份（資料庫備份不等於物件備份）。在隔離環境演練還原，核對筆數、金額、關聯及權限；未演練不得宣稱可回復。

經授權後，維護窗口先停止可能衝突的寫入，套用核對過的 migration 並驗證；再部署相容網站與 LINE Edge Function，確認簽章、reply-only、環境變數與健康狀態。每步失敗立即停止，保留日誌且不擴大修改。

回復順序依故障種類決定：前端故障可回到已知正常 Vercel deployment，但先確認舊前端仍與新 schema 相容；LINE 故障回復已保存的 Edge Function 版本。資料庫故障優先使用經驗證的 forward fix 或針對性反向 migration；不得直接 DROP 有資料的表、降低 RLS 或盲目覆蓋正式庫。若需整庫還原，先停止寫入、評估備份後新交易、取得明確授權，演練後再執行。驗證帳務、權限及 LINE 後才恢復服務。此文件不包含已測試的逐項反向 SQL，正式發布前須補齊。

## 實機回歸清單（未執行）

每項記錄候選 SHA、裝置、角色、預期/實際結果及證據。iPhone Safari/LINE LIFF、Android、桌面；320/375/390/768px；網路中斷、載入、空資料、錯誤及重複提交。

| 編號 | 驗收項目 | 預期 |
|---|---|---|
| M01 | 訪客歡迎詞、報修、詢價、其他問題、綁定教學、網站 | 固定歡迎詞不提身分；reply-only |
| M02 | 綁定/解除/重新綁定及角色切換 | Rich Menu 與網站權限同步；未綁定不得進入內部功能 |
| M03 | 師傅/主管/管理員導覽 | 身分正確、管理者配色正確、無撤除的管理面板 |
| M04 | 連線上下班、GPS、未打卡定位、工地切換及補打卡審核 | 無跨日；午休不扣；重複位置不重寫；LINE 對話草稿維持30分鐘/24小時規則；網路中斷禁止正式寫入，不自動重播 |
| M05 | 相簿/拍攝、多張照片、取消、重試 | 工地關聯正確、進度清楚、Storage 與資料列一致 |
| M06 | 帳務附件與工地授權 | 本人/管理員/跨組織及舊附件；實際 HTTP SELECT/INSERT/DELETE/UPDATE |
| M07 | 一般支出、代墊及核銷取消 | 工地保留；門檻正確；不重複入帳；直接取消不得破壞核銷 |
| M08 | 收款與簽名、確認/作廢 | 不重複；簽名不列入施工照片；未授權不得自審 |
| M09 | 待辦分派、完成、舊訊息再次點擊 | 不重複寫入；提醒及列表一致 |
| M10 | 工程報告、缺失、結案/重開、報價入口 | 無重複照片區、狀態繁中、日期不溢出 |
| M11 | 刪除空案件與有歷史案件 | 僅依核准策略；所有關聯與 Storage 影響明確 |
| M12 | 報價與追加減 | 既有測試案例有效合約6825、已收3300、欠3525 |
| M13 | 請款、收款分配、預收、作廢 | 金額一致、歷史保留、關聯阻擋、不得重複 |
| M14 | PDF、CSV、列印、歷史版本 | 正確組織抬頭；中文可選取搜尋；三種稅制；長明細及分頁；手機下載 |
| M15 | 報價手機操作區 | 日期不溢出、長名稱換行、按鈕48px、觸控44px |
| M16 | LINE 群組與未授權操作 | 不公開薪資或敏感收支；群組 postback 也需驗證 |
| M17 | 跨組織與直接 API | 不能依前端隱藏代替後端授權 |
| M18 | 測試資料清理 | 依正式作廢/取消規則，不硬刪歷史，不刪真實案件 |

## 驗收記錄

前次自動化證據：Build #107（232 tests）、Database #31、PDF artifact 15987110485。最新候選版本須另記結果。實機、正式 schema 比對及備份回復尚未完成。

## 2026-12-06 範圍變更
停止離線功能開發與驗收，僅驗證斷網提示、禁止新增佇列及重連不重播；保留舊草稿。正常連線補打卡審核、冪等性及權限仍為發布門檻。Build #137、Database #61 已通過 3397187；停用離線後的候選 SHA 仍須重新驗證。

## 補打卡原子核准發布門檻
Build #152 通過，Database #76 發現管理者代建出勤 RLS 限制；候選 RPC 已改為限角色、組織、申請者及待核准資料列的 SECURITY DEFINER，須取得新 CI 授權、並行及回復測試證據。不得放寬 attendance 全表 INSERT 權限。PDF 樣本 Artifact 15989932678 已記錄於集中驗收文件；正式手機下載、Storage HTTP 與 LINE 群組仍須實機驗收。

## 2026-12-06 候選版本與實機放行增補
基準 3d57f230（PR 149 commits）：Build #161、Database #85、LINE Webhook #5 成功。後續提交須重新核對 CI，不以基準結果代替。

### M01–M18 共通必要條件（待驗收）
- [ ] 確認 Preview 實際 build SHA、Supabase 專案識別碼與正式不同；LINE 測試 channel、LIFF、Webhook 及 Rich Menu 均獨立。不得只依 Preview 名稱判定。不得揭露金鑰。
- [ ] 確認缺少測試環境設定時不回退正式 URL（目前 vite.config.ts 與 supabaseConfig.ts 有正式 URL 預設，為阻礙）；隔離未證實不得實機寫入。
- [ ] M04/M05/M07/M08/M09：斷網後按送出，顯示錯誤、保留表單、無假成功、無新增佇列或業務資料；恢復連線、切換前景及重開頁面均不得自行送出。人工確認後重新提交僅產生一筆；對送出途中斷線的未知結果先查核伺服器紀錄。
- [ ] M12/M13/M17：同樣驗證斷網、重連、雙擊及權限；不得產生未授權或重複財務資料。
- [ ] 舊離線歷史資料不刪除、不自動重播；正常連線補打卡仍可依權限申請及審核。
- [ ] 核對個別 Mutation 覆寫、Service Worker 及全站寫入入口；實機證據記錄裝置、角色、環境、SHA、預期、實際、資料筆數。

判定：CI 隔離配置已查證，實機環境隔離未查證；暫不放行實機寫入。正式發布另須完整 M01–M18、schema 差異核對、備份回復演練及明確授權。

## 2026-12-06 環境防護及 Mutation 回歸增補
- 基準 6a93213：PR 154 commits，Build #165、Database #89、LINE Webhook #9 全數通過。環境設定 guard 與單元測試已通過基準 CI；實際部署未驗證。
- 本次查閱 useAttendance、useFieldFinance、useReports、useQuotes、usePhotos 五個 hook（50 個 useMutation 呼叫），另查 queryClient、offlineQueue、formalOfflineDrafts、offlineSync。照片操作未見明確斷網 guard，故新增共用 MutationCache.onMutate 拒絕斷網操作，並新增實際 Mutation 執行、重連、人工重試及查詢測試；待本提交 CI。
- 全站掃描工具呼叫數上限仍存在，未完成其餘 hook、page、component、lib 的呼叫來源查核；不可宣稱全站無重播。舊草稿與佇列清理函式仍存在，本次不刪除歷史資料。
- Vercel 工程管家專案不可存取，Supabase / LINE 實機隔離尚無證據；禁止實機寫入，需核對正式 URL 別名、環境識別與實際部署相容性。M01–M18、schema 比對、備份回復及發布授權仍待完成。

## 2026-12-06 Online-only 最終清查增補
- 基準 553bb4f：156 commits、60 changed files；Build #167、Database #91、LINE Webhook #11 全數成功。前一基準 a58eff6 的 Build #166 亦成功，包含 QueryClient Mutation 斷網／重連測試。網站定位前及寫入前已加入斷網 guard；手機 GPS 仍待實測。
- 已完成 24 個 Hook 指定關鍵字掃描，計 114 個 useMutation 呼叫；另查 HomePage、ProfilePage、SettingsPage、TeamPage、AccessPage、TodosPage、LiffAttendancePage、LiffExpensePage、LiffLocationPage、LocationCheckinPage、AttendancePage、LiffHubPage、LineBindCallbackPage。此為部分靜態檢查，不代表全部寫入路徑行為驗證。
- package-lock.json：Supabase JS / PostgREST / Storage / Auth / Functions 2.119.0；vite-plugin-pwa 2.0.0、Workbox 7.4.1。官方 PostgREST 文件 https://supabase.com/docs/guides/api/automatic-retries-in-supabase-js 說明 GET/HEAD/OPTIONS 可重試，POST/PATCH/PUT/DELETE 不自動重試；Storage、Auth、直接 fetch、RPC 語意及精確版本原始碼尚待核對。
- 本提交移除 PWA offline navigation fallback、HTML precache 及廣泛的圖片 runtime cache（可能包含施工照片）；只保留靜態 build 資源與安裝設定。未主動刪除歷史資料或既有快取；舊版 SW 更新、線上深連結與安裝相容性須實機驗證。新提交 CI 待確認。
- 固定政策：不提供離線業務操作、暫存、補送或失敗寫入自動重試；未提交畫面表單可保留，正常連線補打卡仍可使用。剩餘頁面、元件、直接 HTTP、歷史草稿呼叫來源未完整查證。
- Vercel 工程管家專案無存取權；Supabase、Storage、LINE channel、Webhook、LIFF、Rich Menu 隔離未確認。需管理者授權正確 Vercel 專案、指定已存在且與正式分離的測試資源，否則禁止 M01–M18 實機寫入。不得新增付費服務或改正式環境。

## 2026-12-06 LINE 環境防護與 PWA 產出驗證
- 基準 2e73acf：158 commits、64 changed files；Build #169、Database #93、LINE Webhook #13 均成功。LINE Login 三組環境回歸測試隨 Build 通過；密碼修改與 LINE 綁定連線防護已提交。
- 新增 CI 建置產出檢查 scripts/verify-online-only-sw.mjs：直接執行產出 dist/sw.js 的 Workbox 註冊邏輯（隔離 stub），驗證 precache 僅靜態資源、無 runtime route 或 background sync，並驗證 manifest 安裝 metadata。新提交測試待 CI，不宣稱已通過。
- 手機舊版 SW 更新、安裝、深層連結仍須實機測試。舊佇列及 formalOfflineDrafts 函式仍存在，全部呼叫來源尚未完成掃描；禁止刪除歷史資料。
- Vercel/Supabase/LINE 測試環境隔離尚未確認，仍禁止實機寫入；其餘發布門檻不變。

## 2026-12-06 PWA 產出驗收及隔離環境證據
- 基準 0a075b70f1870932c9cd302ca6a9d3b777ac5779，PR #120 160 commits / 65 files。Build #171 (47667431778)、Database #95 (47667431792)、LINE Webhook #15 (47667431756) 全數 success。
- Build #170 的失敗僅為驗證腳本未允許 manifest.webmanifest；0a075b7 僅允許該安裝 manifest。Build #171 job 146138516632 實際日誌：69 test files、254 tests passed；queryClient.test.ts 2 tests、lineLogin.test.ts 3 tests；第 9 步 Verify generated online-only service worker success，輸出 Online-only Service Worker verified: 9 static precache entries, no runtime routes; manifest present. 產出檢查不替代舊 SW 更新、手機安裝、深連結實測。
- 本批讀取 PhotosPage、ReportsPage、QuoteDetailPage、SiteDetailPage、LiffFrame 指定關鍵字；直接照片下載及組織/案件查詢為讀取，工地成員寫入使用 Mutation；未發現本批重試覆寫。其餘頁面、元件、lib 呼叫來源及歷史離線資料完整性尚未完成，不能宣告全站清查完成。
- Supabase 唯讀專案清單僅有正式 andy electrician (rhpzvqvkmllbdtkpouwn)，未發現可存取的獨立測試專案。Vercel 工程管家專案不可存取，LINE 測試資源尚未確認。未對正式環境執行 SQL 或寫入。
- 現有 supabase/config.toml project_id 與 .env.example URL 指向正式專案，README 未見完整本機隔離流程；Database CI 使用 supabase/postgres:15.8.1.060 且 PGHOST=127.0.0.1。可規劃獨立目錄的本機 Supabase CLI/Docker，使用合成資料、明確本機 URL/key，沿用 migration/RLS/Storage/Edge Functions；不得 link/push/reset 遠端正式庫。手機 HTTPS、GPS、LINE 測試 channel/webhook/LIFF/Rich Menu 仍待配置及驗證。尚未啟動本機堆疊，禁止以可行性取代隔離證據。
- M01–M18 實機寫入仍不放行；候選程式碼完整清查未結束；其餘正式發布門檻不變。

## 2026-12-07 驗收政策更新與正式發布前證據
- 使用者已明確確認：沿用正式 Supabase、現有 LINE 官方帳號及 Vercel 工程管家專案；不需要本機驗收或獨立 Supabase/LINE 測試環境，不新增付費服務。本節取代先前文件中要求建立本機或隔離測試環境的門檻；不代表授權合併、部署、重大資料變更或重設正式資料庫。
- c079b3f：163 commits / 67 files，Build #174、Database #98、LINE #18 全數成功。69 test files、256 tests passed；221 tracked source files 掃描，legacy 25、lifecycle 35、transport 458、retry 20、environment 24 命中行。歷史離線函式命中僅相關模組及測試，領取及自動清除停用、正式歷史草稿唯讀，保留人工更正標記。關鍵字掃描不等同完整行為審查。
- d0ada4f 全站斷網時隱藏及 inert 業務畫面、保留已掛載表單；背景 Effect 不因此停止。886ad78：網站/LIFF 定位 Effect 改依身分與手動 nonce、圖文選單圖片驗證與呼叫期間提交鎖、RPC 通知連線檢查。Build #175 (47671086910) job 146150112881：69 files / 257 tests passed、lineNotify 2 tests、來源掃描及 PWA 產出檢查成功；LINE #19 success，Database #99 初次查詢執行中。定位與圖文選單尚需線上操作驗證；其餘 API/背景路徑判讀未完成。
- 正式 Supabase rhpzvqvkmllbdtkpouwn 唯讀 list_migrations 回傳 6 筆，最新 20261206090406 restore_finance_extension_tables_with_manager_guards；候選 Git Tree 共 77 個 migration SQL，最新 20261206134500 atomic_attendance_correction_approval。登記差異不等於未套用，禁止直接補跑全部 SQL；須以實際 schema/RPC/RLS/constraints/Storage policies 與 migration 逐項比對，備份與回復方案核准後另行授權必要變更。
- 發布順序：完成剩餘程式判讀與 CI → 候選 SHA 凍結 → 正式 Schema 差異與備份回復核對 → 取得明確發布授權 → 合併與部署 → 使用可辨識且經核准的測試紀錄進行 M01–M18 線上驗收。正式環境不得重設、刪除歷史或任意變更現有 LINE Rich Menu/推播；維持 Reply-only。破壞性驗收僅限經授權的測試資料，不操作真實業務紀錄。Vercel 工程管家專案存取仍待確認；尚未凍結、合併、部署或執行正式寫入。

## Production read-only release preflight (2026-12-07)
- User explicitly authorized release when safety gates pass; backup/restore evidence still missing. No production writes performed in this review.
- Production has 6 photo metadata records, 4 already classified as finance; matching the proposed backfill predicate finds 0 updates, 0 nonstandard ownership paths. site-photos bucket is private. Recheck immediately before migration.
- current_user_role() maps access_template=owner to boss, consistent with self-approval policy. Existing expense_reports_sync_category() lacks the candidate org fallback/guard. Twelve migrations 20261206092400 through 20261206134500 have necessary changes; dependencies and existing site/schema constraints still require full verification. Do not replay 77 files.
- Production Edge Functions: five match candidate (admin-create-member v7, admin-delete-member v7, line-rich-menu-admin v3, line-sync-rich-menu v1, line-unbind v1) after newline normalization. line-login-exchange v5 differs principally in comments; line-webhook v40 requires candidate update after compatibility review; retain production-only line-rich-menu-setup v3. line-push v9 still implements push/retry; candidate changed to pure no-op without database writes or network access, with two permissionless Deno tests. Production has 1 pending outbox record, 1 active pg_cron job, 0 active jobs with command mentioning line-push or notification_outbox. No historical outbox record altered. Production functions not deployed in this review; preserve JWT settings.
- Production catalog confirms private photo bucket, required role helpers and base attendance/finance/profile columns; missing billing void fields and attendance correction operation key are expected migration changes. Remaining constraints, dependencies, API path behavior and current deployed website compatibility are not yet fully verified.

## 2026-12-07 production release progress
- d160a7f: 166 commits / 72 files; Build #177 (47672661148), Database #101 (47672661147), LINE #21 (47672661174) success. Two new permissionless disabled push Deno tests passed (job 146155146055).
- Production line-push upgraded from v9 to v10; ACTIVE, verify_jwt=true, deployed source matches candidate. Pending outbox count remained 1 before/after deployment. No authenticated HTTP invocation verified. Do not redeploy this unchanged function. Other functions unchanged.
- Read-only production catalog review: 24 CHECK/UNIQUE constraints across nine core tables, 38 foreign keys in selected scope; 16 reference sites (10 SET NULL, 4 CASCADE including site_members, 2 default NO ACTION). Site history trigger remains necessary. No actual site deletion performed. Existing status constraints are compatible with reviewed migration state literals. Full dependencies/current deployed frontend compatibility remain to be verified.
- Backup availability/restore point not verified; do not apply production migrations or merge until safety gates satisfied. No migration applied in this review.
