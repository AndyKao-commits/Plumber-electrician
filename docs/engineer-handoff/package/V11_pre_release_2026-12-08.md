# 工程管家 V1.1｜發布前整合查核（2026-12-08）

本清單串接 [Draft PR #123](https://github.com/AndyKao-commits/Plumber-electrician/pull/123)、[PR #120](https://github.com/AndyKao-commits/Plumber-electrician/pull/120)、[正式網站](https://plumber-electrician-seven.vercel.app/) 與本專案的 [發布驗收總表](./V11_release_gate.md)。依據「工程管家 介面調整：生產報告與實作規格.docx」、「工程管家 介面調整示意.pdf」及 2026-12-08 使用者確認的淺色配色規則。兩份舊規格提到的離線草稿／自動同步已由現行 **Online-only** 決議取代，禁止離線業務操作、離線補送及重試；LINE 傳圖流程維持現狀。

## 已查核的版本與環境

| 項目 | 唯讀查核結果 | 發布前動作 |
|---|---|---|
| PR #123 | `feat/v1-1-simplification` 保持 Draft；配色基準 `a237cd6b6b0651e9925d300d2801a32f1c26d1d4`；Build #311、Database #221、LINE #151 成功 | 每次新提交重新查三套 CI，不合併 main |
| PR #120 | head `5ba2fe7ce51eb6d3844f3a85d33c66a5a3321deb`，仍 open；14 個 migration 版本全部已列正式 ledger | 不重播這 14 個版本；逐檔核對功能而非覆寫 V1.1 |
| 雙 PR 共用檔 | 57 個：13 個內容相同、6 個 V1.1 已移除的舊離線檔、38 個內容不同 | 已發現工地 → 本案報價深連結遺漏，本筆修復；其餘差異須完成語意核對 |
| 正式 Vercel | `plumber-electrician-seven.vercel.app` 指向 `main` `2dfcfb4fd41a5c80a5eb12cbc91f5721f072d6e1`；Production 環境變數名稱存在 | 不把 Preview 直接升正式；需 Production 環境重新建置與實際登入驗收 |
| 正式 Supabase | `rhpzvqvkmllbdtkpouwn`，PostgreSQL 17.11，22 筆 migration，最新 `20261207015600` | CI 隔離 PG15 通過不等於正式 PG17 相容；核對 catalog、資料相依、權限及還原點 |
| 候選 V1.1 migration | 原列 31 個版本未列正式 ledger；新增第 32 筆施工回報原子關聯候選尚未部署；`receipt_payment_links`、`salary_statements` 尚不存在 | 只依序套用確認缺少且已審核的版本；禁止 reset、push 全歷史或刪除既有資料 |
| 正式 Edge Function | `line-webhook` ACTIVE Version 42、`admin-create-member` ACTIVE Version 7、`line-push` ACTIVE Version 10 | 先核對候選程式與正式設定；維持 Version 42 至正式發布步驟，不重部署 `line-push`。必要更新只在 schema/權限門檻成立後進行 |
| 註冊與歷史清除 RPC | 正式 `complete_signup(text,text,text)` 為 SECURITY DEFINER，匿名及登入角色有 EXECUTE；三支舊工地清除 RPC 仍允許登入角色執行 | 候選 migration 封閉註冊與撤銷舊清除 RPC；Owner 已回報正式 Auth 公開註冊已關閉；Dashboard 尚未可讀取，匿名登入開關仍待獨立核對 |
| 備份／回復 | Owner 表示 Supabase 無法備份且不要求新增備份；目前未取得可用還原點證據 | 明列無備份風險；網站回退不能回復資料庫。逐筆審核影響並準備前向修復，重大資料變更仍受專案安全規範限制 |
| 實際驗收 | R01–R16 的真實角色、手機、桌面、LINE、Storage／Auth 尚未完成 | 以既有授權帳號逐項記錄版本、裝置、角色、結果；不得用 CI 冒稱實機成功 |

## 本筆連結整合

- 工地頁的「報價」直接連到 `/quotes?siteId=<案件 ID>`；僅有報價權限者看到入口。相關報價的「本案全部」也帶同一 ID。
- 報價頁帶案件 ID 時只列本案報價及其合約／請款統計，新增表單只選該工地；已結案工地保留歷史瀏覽，禁止新建。使用「查看全部報價」回到全公司列表。
- 原有首頁快捷：`/expenses?focus=expense`、`/expenses?focus=receipt`、`/photos`、`/reports`；收支待處理入口 `/expenses?view=pending`。出勤及工地仍由首頁進入。這些路徑不得因配色或導航調整而失效。
- 薪資單只有已發放快照能供員工下載及預覽；員工薪資不因 UI 重構而對其他角色公開。

## 封閉式帳號註冊政策（Owner 2026-12-08 確認）

- 唯一正常開通流程：已登入且啟用的管理員或具同等管理權限者，於網站後台「帳號與管理 → 開通新帳號」建立；後端 `admin-create-member` 再核對登入身分與角色，使用 service role Admin API 建立 Auth 使用者及同組織 profile，首次登入要求改密碼。
- 師傅、主管、訪客、停用者、只獲 account 功能授權者不得開通。登入頁沒有自助註冊，`supabaseRepos.signUp` 直接拒絕；候選 `complete_signup` 封鎖 migration 尚未在正式庫套用。
- Owner 提供的 Supabase「User Signups」截圖顯示「Allow new users to sign up」及「Allow anonymous sign-ins」開關均為關閉外觀；截圖仍有「Save changes」按鈕，無法據此確認已儲存或重新載入後仍關閉。管理員 Admin API 建立帳號與公開 signup 是兩條不同路徑，正式開通仍須實測。
- 正式驗收：重新載入 Dashboard 確認兩個開關保持關閉；隔離環境證明公開 signup／匿名登入／舊 RPC 均拒絕，管理員可開通、非管理員拒絕，並驗證首次登入改密碼；正式 schema 與部署門檻成立前，不以截圖當作已完成後端封鎖。

## 正式 schema 候選順序（未套用）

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
28. `20261207174000_v11_legacy_erp_read_only.sql`
29. `20261208080000_v11_remaining_erp_read_only.sql`
30. `20261208092900_v11_billing_lifecycle.sql`
31. `20261208095300_v11_legacy_purge_rpc_compatibility.sql`
32. `20261208114500_v11_construction_report_atomic.sql`（新增候選，待 CI 與正式相容性核對）

這是**候選順序**，不是可直接在正式庫執行的腳本。PR #120 的 14 個已列 ledger 版本不得重播；先逐項檢查正式物件、既有資料的唯一性與 FK、政策覆寫、RPC 依賴、Auth/Storage。候選函式包含帳號刪除、收款作廢、工地清除等業務操作；套用函式定義與實際呼叫必須分開審核，不執行歷史資料清除。

## 發布前執行順序與停止條件

1. **程式整合**：完成其餘 38 個差異檔的功能語意核對，保留 V1.1 的 Online-only、封閉帳號、收款關聯、薪資快照及 PR #120 必要的報價／請款／LINE 行為。每次提交讀回變更檔案並查三套 CI。
2. **正式唯讀預檢**：確認正式 schema 與候選 SQL 前置條件、22 筆 ledger 的版本和物件內容，檢查既有資料是否違反新增唯一鍵／FK。Owner 於 2026-12-08 回報公開註冊已關閉；目前 Dashboard 仍顯示登入頁，尚無可獨立讀取的設定證據，匿名登入也未獨立核對。候選 `complete_signup` 封鎖與管理員開通流程仍待正式驗收。Owner 已表明不新增備份；須記錄沒有還原點的風險，逐筆審核 migration 對正式資料與 Storage 的影響及前向修復方案。若有可能破壞歷史資料或無法安全修復，停止 schema 發布。
3. **授權角色驗收**：管理員、主管、師傅、停用帳號、跨組織、未登入；工地 → 報價、收支待處理、薪資發放、照片與 LINE。於手機及桌面核對淺色對比、強光、PWA 更新和斷線後不續送。不得在正式庫製造陌生測試帳號或破壞業務資料。
4. **資料庫發布**：門檻成立後，按上述候選版本（含下方第 33 筆）逐一套用**仍未套用**且已確認相容的 migration；每筆檢查 schema/權限/資料完整性，失敗即停止。禁止重播 PR #120 或 77 筆歷史 migration、reset 正式庫、刪除歷史資料。
5. **應用發布**：先驗證並部署必要 Edge Function（含 `line-webhook` 與管理員開通帳號功能；不重部署 `line-push`），再以 Production 環境建置 V1.1 網站，核對正式別名、版本 SHA、登入／業務讀寫及回退路徑。Vercel 回退無法撤銷 DB migration；資料庫須預先準備前向修復方案；目前不能假定存在既有還原點。

目前決策：**尚未達正式發布門檻**。本查核不變更正式資料、Auth 設定、LINE 或 Vercel 正式別名。

## 後續程式修正（第 113–114 筆，待最新 CI）

- 第 112 筆 HEAD `5f9c4e3ed267f71cfcf16f61eea5348c3b59341e`：Build #317、Database #227、LINE #157 全部成功。第 113 筆修正出勤自審說明：管理員可自審，主管不得自審，未變更權限。
- 網站施工回報原先 INSERT 回報後另行 UPDATE 照片，未檢查 UPDATE 結果；改為 DB trigger 於同一交易連結待處理照片，沿用 RLS、照片來源與刪除防護，拒絕跨組織、其他工地及重複附用，保留 service-role LINE 流程。前端取消第二次寫入，加入連線中斷防護與送出鎖；新增 CI 合成資料測試，包含失敗回滾。不得在正式資料庫執行測試或重新整理歷史回報。新 migration 必須先於新版網站部署；舊版的第二次 pending UPDATE 將無匹配列。
- 第 114 筆 CI 尚未確認；新增 migration 尚未核對正式 PostgreSQL 17 或正式 catalog。R01–R16、其餘雙 PR 語意差異、無備份風險及正式 Auth/Edge/部署仍未結案；禁止直接合併或發布。

## Owner 最新刪除政策與第 115 筆

新增 [建立／刪除矩陣](./V11_delete_matrix.md)，取代先前有歷史資料一律禁止刪除的業務規則。工地完整清除仍是發布阻礙；不得重新開放舊 purge RPC 或擅自清除正式資料。第 114 筆 Build #319、LINE #159 成功，DB #229 失敗於既有同工地已歸屬照片首次附用測試。本筆在尚未部署的候選 migration 保留同工地已歸屬照片首次附用、刪除意圖優先及拒絕重複附用，新增回歸。待辦中心補既有個人通知刪除入口與連線、錯誤、提交防護。候選數維持 32；最新 CI 待驗。

## 第 116 筆：工地關聯唯讀預覽
第 115 筆 Build #320、Database #230、LINE #160 全數通過。正式 catalog 唯讀確認 16 個直接 FK：attendance、attendance_corrections、cash_receipt_reports、construction_reports、daily_logs、employee_advances、expense_reports、location_checkins、photo_uploads、purchases、quotations、repair_cases、salary_entries、site_defects、site_members、temporary_locations。另確認 quotations 下報價版本、細項、追加減、成本、請款節點/文件、付款/預收及收款；付款分配、預收應用、附件與薪資更正有間接 FK。正式 catalog 與候選 CI schema 不完全相同。
新增第 33 筆候選 migration `20261208120000_v11_site_purge_inventory.sql`：管理員及同等權限可查唯讀 FK 路徑及各路徑筆數（public 單欄 FK 最多三層，防循環，不可加總）、精確工地 href 待辦/通知及薪資快照內的明細 ID。拒絕跨組織及一般師傅，個別 site_delete 權限不代表敏感資料預覽授權。只回傳數量與路徑，不回傳其他公司資料或 Storage 路徑。新增隔離 SQL 回歸測試，CI 待驗。
限制：這不是完整刪除計畫；複合 FK、超過三層、其他 schema、非精確 href、已解除工地 ID 的歷史、共用款項/薪資、Storage 實體及法定留存仍待核對。未接入舊刪除 UI，未實作刪除交易或重新開放舊 purge RPC。現有刪除行為尚不符合 Owner 新規則，仍阻擋發布。未修改正式資料或設定。

## 第 117 筆：附件及共用關聯分析、工地現場資料原子刪除內部元件
第 116 筆 Build #321、DB #231、LINE #161 全通過。正式 ledger 唯讀未見 20261208114500 與 20261208120000；擴充尚未部署的第 33 筆候選，不增加 Migration 版本。
- get_site_purge_inventory 新增已知附件去重計數：工地照片、回報引用、支出、收款（含報價關聯）、代墊（含支出關聯）、已提交 LINE 收據批次全部照片；標示共用/衝突、路徑組織前綴及 Storage catalog 有無。僅回傳數量，不代表物件內容或所有參照已驗證。
- 新增跨工地付款分配、預收抵充、退款與收款關聯的計數；薪資單若含非本案或無法識別的明細，標示共用/未解析。新增已知 siteId 草稿、非精確工地 href 與現場資料 ID 指紋。
- 新增 private.purge_site_field_only_atomic：未授權給前端、anon、authenticated、service_role；不重新開放舊 RPC。只作完整刪除交易的內部元件。管理員驗權、工地名稱與預覽比對、工地/子資料鎖及 notices/line_flow_drafts NOWAIT 寫入屏障；僅對已知現場範圍刪除工地、成員指派、缺失、日誌及版本、無附件回報、施工地點、精確 href 待辦/通知，並保留稽核。存在其他已知非空關聯、附件或未支援 catalog 邊則不執行。此暫時限縮是開發分段，不是新的業務刪除限制；待整合財務、出勤、薪資、Storage 及法定保存判斷後才能接入正式流程。
- 新增合成 CI 測試：共用附件判斷、未授權公開呼叫、名稱與過期預覽拒絕、現場資料及稽核、其他工地與帳號保留。最新 CI 尚未通過；仍須測晚期回滾、並行、全部資料類型與實機 Storage。未修改正式資料、未合併或部署。

## 第 118 筆：工地財務刪除候選（未公開）
第 117 筆 Build #322、LINE #162 成功，DB #232 因 v11_site_purge_inventory.sql 第 27 行 DO 區塊分隔符語法失敗；已修正，不移除測試。擴充尚未部署的 20261208120000 候選，版本數仍 33。
- 增加財務內容指紋及待保留判斷計數，避免同筆數而金額或內容變更後仍執行；不以雜湊作權限憑證。
- 擴充未公開 private.purge_site_field_only_atomic：只允許明確未正式化的報價、細項、草稿請款及細項、未請款/取消節點、草稿追加減及細項、未審支出/收款及未核銷代墊；要求無附件、無共用衝突、無不支援關聯。鎖定財務寫入表 NOWAIT；逐子表刪除並在同一交易保留刪除 IDs 稽核。
- 正式報價、已輸出版本、正式/作廢請款、付款/退款、預收抵充、已審核支出收款、核銷與其他不支援資料暫不開放；不是新的永久禁刪業務規則，待建立受控法定留存及共用處理後整合。現有所有不可變更 Trigger、舊 purge RPC 撤權維持。未建立任何可由前端呼叫的繞過路徑。
- 補合成 CI 測試：草稿財務清除、非本案資料保留、金額變更後舊預覽拒絕、重複提交拒絕、末端 site DELETE trigger 注入失敗後整體回滾及無刪除稽核。新測試待 CI；財務並行及正式清除、薪資、出勤、Storage、實機皆未完成。
未變更正式環境或合併 main；仍阻擋發布。下一步：依既有私有交易 context 模式設計精確記錄授權與法定保存的正式財務路徑，並完成並行/跨組織測試、剩餘關聯及附件。

## 第 119 筆：修復合法請款測試資料、正式財務依賴及保留防護
第 118 筆 Build #323、LINE #163 成功，DB #233 失敗於 v11_site_purge_inventory.sql:85：billing requires an accepted quotation。移除不合法的「編輯中報價建立請款」fixture，另建立已接受報價→請款節點→正式請款→付款分配的合法流程；保留原草稿財務、晚期失敗回滾、過期預覽等測試。未修改建立請款業務規則。
- 正式財務指紋納入報價版本、付款與分配、預收與抵充、退款、折讓、成本及收款付款關聯；調整跨工地判斷的 NULL 語意，補折讓、請款節點、代墊核銷及收款報價的雙向關聯。
- 補正式報價、付款分配、預收抵充、成本及收款連結的留存待查數量；正式資料狀態不等於法定留存判定。新增正式交易內容變更後拒絕舊預覽、既有不可變更 Trigger、越權、跨組織及共用折讓保護測試。
- 未開放正式財務刪除、未新增任何 Trigger 繞過路徑；須先確認本輪 CI 全通過，再建立依資料類型及實際保留需求的私有授權刪除交易。CI 尚待，正式刪除、並行、薪資、Storage、UI、實機未完成。
候選 Migration 仍 33；未修改正式環境、未合併 main。

## 第 120 筆：正式財務內部原子刪除候選
第 119 筆 Build #324、DB #234、LINE #164 全通過。Owner 更新：個人內部使用，不額外開發法定留存審查功能；不以正式、審核、歷史狀態一律拒絕刪除。此是產品規格，不是對實際法律適用的判定。既有安全稽核、共用資料、權限與交易完整性仍保留；有外部保存義務由管理者另行確認處理。
- 在未部署候選 20261208120000 中擴充未公開的 private.purge_site_field_only_atomic：已知工地專屬正式報價及版本、請款及細項、付款分配、預收抵充、退款、折讓、成本、收款付款連結、代墊核銷等依子表優先刪除；拒絕跨工地、未解析連結、附件及未支援關聯。
- 新增 private.site_finance_purge_context，僅交易 ID、操作者、組織、工地、表名與精確資料 ID 對應的 DELETE 允許原有五個不可變更 Trigger 例外；一般 UPDATE/DELETE 仍受保護，禁止 anon/authenticated/service_role 直接操作 context 或呼叫 helper，不使用前端可設定的 GUC。
- 補正式交易刪除成功、其他工地文件保留、context 權限及清理回歸；原有跨工地衝突、回滾測試維持。CI 尚未驗證；尚缺正式財務完整矩陣、並行、Storage、出勤薪資及 UI；不開放新 public purge。正式環境未修改。

## 第 121 筆：工地專屬出勤薪資、正式財務測試擴充
第 120 筆 Build #325、Database #235、LINE #165 全通過。擴充尚未部署的第 33 筆候選 migration，不新增版本。
- 新增出勤薪資內容指紋及關聯數量，納入補打卡 original/effective_site_id 非 FK、班次地點、薪資更正、薪資單及相關月份付款；同一班次有其他/未指定地點或更正涉及其他工地時拒絕整筆清除。
- 內部交易加入明確專屬工地出勤、更正、薪資明細、更正紀錄及全數明細專屬且無付款的薪資單刪除；沿用月份 advisory lock、資料庫交易及稽核。涉及共用/未解析薪資單、月份薪資付款、跨工地班次、日薪與其他出勤的依賴時暫拒整筆刪除，待明確分配及更正流程。此非一律禁刪歷史，不新增法定留存功能。
- 擴充 SQL fixture 驗證跨工地地點拒絕、專屬出勤/薪資清除、晚期回滾及正式預收抵充、退款、折讓。仍需補共用薪資、已核銷代墊及收款連結的完整成功/失敗測試，以及新版交易並行測試。未開放網站使用，Storage、完整 UI、實機未完成。最新 CI 待驗，未修改正式環境或合併 main。

## 第 122 筆：跨工地班次、共用薪資單與實際付款保護
第 121 筆 Build #326、LINE #166 通過，DB #236 失敗於 v11_site_purge_inventory.sql:165：已下班班次不能新增施工地點。改以當日上班→登記兩工地→下班的合法合成流程驗證，保留既有 guard。
- 共用班次保留原上下班時間及其他工地地點，不猜測重新分配；僅清除被刪工地 ID 與其地點，專屬班次才整筆刪除。已處理的共用更正保留其他關聯並移除本案 ID；待核准的共用更正若仍提議本案，或日薪涉及不明確的出勤分配，暫拒交易避免默默變更核准/薪資。
- 共用薪資單只移除本案明細 ID，其餘快照內容、順序及原付款保持不變；空且無付款的專屬快照刪除。保留原確認/發放資訊，新增 site_purged_at 標記於管理員/師傅薪資單與匯出。實際員工月份付款不自行分攤、不退款、不刪除。稽核區分刪除與保留/調整 ID。
- 擴充合成測試：原專屬出勤/薪資清除、跨工地班次保留、其他地點保留、只移除本案薪資明細、其他明細與實際付款不變。尚未取得最新 CI，正式財務擴充測試也須待通過；共用更正、日薪、並行、Storage 與完整 UI 尚待驗證。無新增 Migration 版本、無正式寫入、無 main 合併。

## 第 123 筆：私有附件精確計畫與新版交易並行測試
第 122 筆 Build #327、DB #237、LINE #167 全數通過。沿用尚未發布的第 33 筆候選 migration，不新增版本。
- 將既有附件清查 CTE 抽為單一來源 private.site_purge_media_plan(uuid)，僅管理員組織範圍內的內部 helper，anon/authenticated/service_role 無 EXECUTE。精確路徑、照片 metadata ID、Storage catalog row、刪除意圖及引用狀態；分為 eligible、preserve_shared、manual_review、catalog_missing。額外檢查路徑組織/上傳者前綴、缺 metadata、其他未完成 LINE 批次與既有刪除意圖。公開 inventory 只提供數量與指紋，不提供路徑。指紋涵蓋附件身份/意圖，避免同筆數的過期預覽。
- 保留現有 Storage / 財務附件 RLS 與 photo guards，尚未授權整案 Storage remove，也未放寬內部交易對附件的拒絕；不能將 eligible 視為實際刪除授權。Supabase Storage API 才能刪除物件，SQL catalog 僅唯讀確認。後續必須實作跨請求刪除意圖、引用鎖定、精確授權、API remove、部分失敗人工核對、完成確認；版本化 bucket/實體檔案尚需核對。不新增離線或背景佇列。
- 擴充合成回歸：共用檔案保留、專屬檔案分類、同筆數意圖變更使舊預覽失效、禁止私有路徑直接呼叫。新增現有 Database CI 中新版 purge 與財務 writer 的雙連線 NOWAIT 衝突及使用者重新預覽後明確提交測試（非自動重試）。第 123 筆 CI 待驗。其餘待核銷/收款連結、共用日薪與更正、Storage 實際清除、UI、實機尚未完成；未改正式環境。

## 第 124 筆：專屬附件 DB-first 清除候選
第 123 筆 Build #328、LINE #168 通過；DB #238 附件清查步驟通過，整套仍驗證中（提交前再查）。沿用尚未部署第 33 筆 migration。
- 內部工地交易允許已註冊、單一 metadata/Storage catalog、明確專屬且無批次的附件，先在同一資料庫原子交易寫入 private.site_purge_media_cleanup 精確物件 ID/version 清除紀錄，再刪除關聯業務與照片 metadata、工地；SQL 不刪 Storage。若 DB 交易失敗清除紀錄亦回滾。共用、缺失、異常、LINE 批次、其他未知關聯仍拒絕交易，避免誤刪；待整合完整分類。
- 新增僅管理員同組織可查及確認已提交的附件清除 RPC；Storage SELECT/DELETE restrictive policy 僅對該精確未確認物件允許，保留一般照片防護。永久保留已清除路徑識別，阻止 authenticated Storage 重新上傳及所有 metadata writer 重新註冊；service_role 本身繞過 Storage RLS，所有既有上傳採 UUID 路徑，仍須驗證服務端路徑及實際 Storage API。無背景工作、無自動補送/重試。
- Repository 增加 confirmSiteMediaCleanup：明確線上呼叫、只刪 server 回傳路徑、再核對完成、斷線或部分失敗人工確認。未接入網站，也未公開內部整案 purge；尚需可恢復的 UI 入口及實際 Storage 驗收。
- 合成 SQL 測試：DB-first 保留實體目錄、未移除不可確認、權限、路徑重用、確認與重複操作；CI 目錄移除僅為隔離測試模擬，非 Storage 實機。新增 repository 成功、部分失敗、斷網、人工再確認測試。最新 CI 待驗。尚缺共用附件及 LINE 批次整合、完整財務與日薪更正、實機驗證。不修改正式環境，不合併 main。

## 第 125 筆：已提交 LINE 批次及共用財務附件
第 124 筆 Build #329、DB #239、LINE #169 全數通過。擴充未部署第 33 筆 migration。
- 附件計畫使用精確 kind + 業務 ID 匹配已完成 purchase 草稿，包含次要照片及無批次的已完成提交，並納入草稿內容指紋。內部交易只清除完全專屬、同組織、同上傳者且可確認的已提交批次及草稿；保留原稽核。其他批次、活動草稿、混用批次及異常附件仍阻擋交易。
- 共用財務附件保留原 metadata 與實體檔案，僅解除本案 site_id，禁止列入 Storage 清除紀錄；僅接受單一註冊與 catalog、無批次且已確認無跨組織引用的範圍。不猜測施工照片其他工地可見權限，涉及跨工地施工回報仍待處理。
- 新增管理員唯讀 list_pending_site_purge_cleanups RPC，只回傳工地 ID、待處理數量與時間，供後續人工入口使用，沒有背景執行或自動補送。
- 新增真實 submit_line_cash_atomic 合成 fixture 驗證兩張 LINE 收據、提交草稿、共用財務附件與待清除列表權限。最新 CI 待驗。未開放整案 public purge 或接入 UI；未完成活動草稿、共用施工附件、日薪/更正、代墊核銷/收款連結完整測試、實機 Storage。未修改正式環境或合併 main。

## 第 126 筆：明確工地活動草稿清除候選
第 125 筆 Build #330、DB #240、LINE #170 全通過。擴充既有未部署第 33 筆 migration。
- 納入已選定工地、collecting/awaiting_confirmation/paused、未提交的 purchase/photo_upload 草稿及其精確批次；計畫指紋納入草稿內容。交易驗證批次、組織、上傳者、照片狀態、明確收據路徑及是否被其他草稿引用，符合條件才隨工地清除並保留附件清除紀錄。Processing、混用/未解析批次及不支援草稿仍拒絕，不自動重送或重啟 LINE 操作。
- 合成 SQL 測試：明確活動草稿與待上傳照片清除、processing 草稿拒絕、其他工地草稿保留。最新 CI 待驗。尚需核對 LINE service-role 上傳與草稿更新並行（包含已取得舊 draft 的請求），共用施工照片可見性、其餘日薪/更正與財務回歸，以及完整公開 RPC/網站與實機。不開放整案 purge、未修改正式環境。

## 第 127 筆：LINE 事件並行屏障與共用施工照片
第 126 筆 Build #331、DB #241、LINE #171 全通過。維持未部署候選第 33 筆。
- 沿用 LINE 私聊既有 line_event_leases，工地交易以 NOWAIT 鎖住 lease table 並拒絕本組織任何未到期的已提交事件 lease（含選工地前）。避免刪除期間新事件取得 lease，並保護事件進行中 Storage 上傳與 metadata 寫入；不新增背景工作、不搶占 lease。新增 active purchase/photo_upload 草稿 JSON 工地存在性檢查，拒絕刪除後舊 siteId 被重新寫入。保守限制可能暫時阻擋同組織其他 LINE 操作；需後續驗證 lease 過期與 Edge 實際執行時間。
- 共用非財務施工照片若能核對唯一同組織存續施工回報工地，保留 metadata、Storage、原上傳者並改關聯至該工地；不擴大為全組織可見。多工地/跨組織/財務混合或未知批次仍保護，不猜測。附件指紋納入精確 report IDs、組織及 site IDs。
- 新增合成回歸：已提交 LINE lease 拒絕、跨連線 lease 釋放後重新預覽、刪除後舊草稿拒絕、共用施工照片唯一存續工地關聯與多工地拒絕。尚未驗證最新 CI；需核對真實照片可見性、舊資料異常、並行 claim 反向測試、剩餘財務/日薪更正及 Storage 實機。整案公開 RPC 和網站 UI 尚未接入。未修改正式環境或合併 main。

## 第 128 筆：完整工地刪除候選 RPC、網站預覽與人工附件入口
第 127 筆 Build #332、DB #242、LINE #172 全通過。維持未部署第 33 筆 migration。
- 新增 authenticated-only delete_site_permanently(uuid,text,jsonb) 候選 RPC，管理員/同等管理員且 site_delete feature，委派既有 private 原子交易，核對名稱及完整後端預覽，回傳工地 ID 與待清除附件數量。保留 legacy delete_site_atomic 的既有個別授權有限流程，未重新授權舊 purge RPC；尚需檢查舊入口繞過完整確認的相容性。
- 正式模式管理員工地詳情改用後端完整預覽，逐關聯路徑顯示數量（不可加總），共用、附件、出勤薪資與通知計數、輸入完整名稱二次確認、單一操作 ref 防重複、runOnlineOperation 同一連線 guard。DB 已確認提交才接續 Storage 清除；如部分失敗，顯示 DB 已刪、附件待核對並導向工地列表。不得自動補送，不回退舊 RPC。
- 附件清除紀錄加入工地名稱；工地列表管理員專屬「待清除附件」唯讀查詢與明確人工確認，保留既有 ACL。非管理員個別授權及本機舊流程維持相容。
- 新增 authenticated endpoint 角色、跨組織、錯誤名稱、偽造預覽、重複操作及委派管理員測試；repository 預覽原樣、拒絕錯誤確認/斷線、無回退及查詢待清除測試。CI 尚待；仍須補實體 Storage/網頁驗收、完整日薪/更正/代墊/收款回歸及未支援關聯處理，不認定整案完成。未修改正式環境、未合併 main。

## 第 129 筆：撤除舊版未確認刪除與正式財務回歸
第 128 筆 Build #333、DB #243、LINE #173 全數通過。未部署候選 migration 仍 33。
- 撤除 authenticated/anon/service_role 舊 delete_site_atomic(uuid) 執行權限；Repository 舊未確認入口直接拒絕，正式網站所有 site_delete 授權走新版確認流程。完整管理員使用完整清查及 purge；個別授權者僅能透過 get_empty_site_delete_preview/delete_empty_site_confirmed 刪除真正無任何 FK 或已知 JSON/href 關聯的工地，不返回敏感關聯數量，確認時鎖定、再檢查及核對原始預覽。保留本機舊流程相容，不改正式環境。
- 更新原角色與雙連線競態測試，不再期待歷史資料被解除關聯而保留；確認與刪除競態拒絕，重新預覽後可明確刪除已確認專屬收支。新增實際核銷及收款付款連結 fixture 與刪除驗證。CI 尚待。
- 個別授權採保守空工地範圍，不擴張財務/薪資/共用資料權限；涉及工地成員等任何關聯仍需管理員。尚待完整日薪/更正、剩餘未支援關聯、Storage 實體及網站角色驗收，未認定工地子任務結案。不合併 main、不部署。

## 第 130 筆：歷史採購、維修及暫存地點工地關聯
第 129 筆 Build #334、DB #244、LINE #174 全通過；含已核銷代墊、收款付款連結、撤除舊 RPC、個別授權與財務並行回歸。
- 沿用未部署第 33 筆 migration，加入歷史採購（無入庫）、採購專屬額度事件、維修案件／指派／到訪、同工地維修報價、客戶工地連結及已合併暫存地點的精確清除。客戶、其他工地、材料庫存保留；不恢復已撤除 ERP 新增/修改功能。已入庫採購、保固/客訴/材料使用/庫存及跨工地維修報價仍須明確處理，不擅自回沖庫存。
- 已合併暫存地點無其他引用才刪除；仍有其他財務引用時保留 inactive、解除被刪工地合併關聯；不自行重新啟用。新增內容指紋、NOWAIT legacy writer barrier、入站 FK schema allowlist 及網站繁中關聯名稱。
- 合成 SQL 測試新增同筆數內容變動拒絕舊預覽、已入庫保護、歷史專屬資料刪除、共用客戶及其他工地/材料存量保留。最新 CI 待驗。共享暫存地點情境、日薪與更正、剩餘庫存/保固/客訴關聯、實體 Storage 與網站實機仍待；不結案、不改正式環境、不合併 main。

## 第 131 筆：維修報價 XOR 修正及保固客訴關聯
第 130 筆 Build #335、LINE #175 通過，DB #245 失敗於 v11_site_purge_inventory.sql:577 quotations_project_xor_repair。修正測試為 repair_case_id 唯一關聯，不改 constraint；新增 private.site_purge_quote_site 統一實際歸屬供附件、財務指紋、跨工地帳務及交易使用。FK inventory 擴至四跳、補維修報價子資料 allowlist，既有權限及原子交易不變。
- 明確專屬保固、保固評估、客訴及維修關聯連結，加入內容指紋、鎖定、FK allowlist、同組織及雙端歸屬驗證，跨工地共用保固/客訴仍保護；刪除維修關聯連結而不刪另一維修案件。
- 合成 fixture 驗證合法維修報價及正式版本刪除、其他工地維修報價/保固保留、專屬保固評估/客訴/相關維修連結清除。仍需最新 CI 及四跳、交叉保固負向測試。已入庫採購、材料使用與庫存、共用暫存地點、日薪更正及實機 Storage/UI 尚待。不新增 migration、不改正式環境、不合併 main。

## 第 132 筆：修正四跳正式財務路徑
第 131 筆 Build #336、LINE #176 通過，DB #246 失敗於 v11_site_purge_inventory.sql:318 正式財務 purge（尚未整合的關聯）。四跳清查新增直接工地報價→請款節點→請款單→請款細項/付款分配/預收抵充/折讓四條路徑。這些終端關聯已由原子交易的 children-first 精確刪除與嚴格 finance FK allowlist 支援；僅補齊路徑 allowlist，不放寬跨工地或角色規則。新增實際四跳付款分配、預收抵充、折讓計數回歸（跨工地折讓仍須拒絕）。未支援路徑錯誤 DETAIL 提供 schema 關聯名稱，不暴露資料內容，方便後續定位。
維持未部署候選第 33 筆；第 132 筆 CI 待驗。#131 維修報價與保固/客訴 fixture 尚未走到，不提前判定通過。已入庫採購、材料使用/庫存、共用暫存地點、日薪/更正、實體 Storage/UI 仍待。未改正式環境、不合併 main。

## 第 133 筆：歷史材料使用、已入庫採購與空庫位
第 132 筆 Build #337、DB #247、LINE #177 最終全部通過，含四跳財務、維修報價、保固、客訴與歷史 ERP fixture。第 131 筆失敗根因是新增四跳直接報價路徑未納入 allowlist，非權限或資料本身失效。
- 延用未部署第 33 筆 migration。完整同組織入庫 tuple 可隨工地刪除採購紀錄，異常 tuple 拒絕；工地專屬材料使用可刪除，雙端歸屬/材料組織不符拒絕。採業務紀錄清除不代表實物退庫的設計，不改材料總量、其他工地或既有庫存流水。ERP 一般寫入依舊停用。刪除非預設 site 庫位及零餘量列前，必須沒有預留、序號、流水或實際存量；其他情況暫拒，需人工處理物理庫存與共享歷史。
- 增加 legacy 指紋、資料表 NOWAIT 鎖、精確 FK allowlist 及操作稽核 ID。合成測試覆蓋正常/異常入庫、材料使用、跨工地保護、零與非零庫位、共享材料/庫存流水不變、已合併暫存地點有存續支出時保留停用 alias；最新 CI 待驗。未完成非空庫位、共用保固及日薪/更正、實體 Storage/UI。無新增 migration、無正式環境修改、無 main 合併。

## 第 134 筆：依使用者最新確認簡化工地刪除
第 133 筆 Build #338、DB #248、LINE #178 全通過。使用者明確確認：出勤、日薪帶入工地僅為地點紀錄，庫存功能應已隨 ERP 撤除，不應要求材料歸屬處理。
- 推翻先前候選的出勤/薪資明細永久刪除與薪資快照移除規則。保留所有人事記錄（含單一工地、跨工地、待審及日薪、其他薪資明細、薪資更正、版本與付款），僅清除被刪工地 ID；保留原有薪資地點名稱快照。出勤關聯地點保留原始 GPS/地址/名稱，只有原先無任何其他地點資訊才使用確實工地名稱作文字標籤；無班次的工地專屬位置仍刪除。不再依工地計算日薪或刪除已發放薪資。不新增 site_purged_at 候選欄位，移除相應 UI 提示。
- 不重啟 ERP 或要求庫存歸屬確認。已撤除 ERP 歷史庫位僅解除 site_id（包含非空庫位）；原庫存餘量、預留、序號與流水不改動，故不會以庫存數量阻擋工地刪除。此處採不擅自全域 DROP/清空歷史資料的最小方案。現有 ERP 一般寫入禁用維持，異常跨組織關聯仍拒絕。專屬材料使用/採購既有已驗證刪除保持。
- 更新回歸測試：日薪/班次/待審更正保留，跨工地工時與地點、薪資版本與付款不變；非空歷史庫位與存量保留而解除關聯；新版預覽顯示保留語意。仍待第 134 筆 CI，實機 Storage/UI、共用保固及全站刪除矩陣未結案。未改正式環境、未合併 main、未新增 migration。
