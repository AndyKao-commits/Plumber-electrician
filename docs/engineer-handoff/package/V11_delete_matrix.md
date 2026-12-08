# V1.1｜建立／刪除完整性及發布門檻
Owner 2026-12-08 確認。第 114 筆基準 1abd89e22508a2aae0f842ed529c1d6161186062；第 115 筆初步原始碼盤點，非全站完成證明。

## 第 141 筆最新規則（優先於下方歷史紀錄）

已廢除 ERP 直接移除，不留唯讀保護或保護專屬資料。現行案件包含客戶資料；購買材料為支出，代墊逐筆確認還款後手動核銷。工地整案清除已通過候選資料庫測試，出勤及薪資不因工地刪除而刪除，只解除地點 ID。獨立業務紀錄的永久刪除尚未全部完成；安全稽核與其他案件、人員、共用資料不能被誤刪。LINE 不修改、不重複專項驗收。最新發布狀態以 V11_release_gate.md 開頭為準。

## 固定政策及最新規則
所有可建立業務資料須有刪除機制；完成、結案、審核、歷史狀態不是永久拒絕理由。停用、作廢不能一律取代永久刪除。工地刪除須移除專屬關聯與附件，保護其他工地、共用資料、帳務完整性、依法保存資料與安全稽核。保留既有角色及授權；個別 site_delete 不代表財務薪資權限。刪除須後端驗權、ID 關聯分析、影響預覽、確認、DB 原子交易、Storage 一致性及稽核。不得以開發 migration 清除正式業務資料。
維持 Online-only、Reply-only、封閉註冊；不新增環境/備份、不重播 ledger、不擅自合併或部署、不擴充無關功能。

## 初步對照矩陣
每列須補 UI、API/RPC、RLS、交易、附件及測試證據才能結案。部分為已找到程式但不證明完整；待查表示未核對全部入口及後端。

| 模組 | 已讀原始碼／現況 | 待完成 |
|---|---|---|
| 工地、指派 | useSites、SiteDetailPage、deleteSite、20261207153000 | 舊 RPC 拒絕歷史、解除帳務關聯、軟刪報價；不符合新規則，安全完整清除未完成 |
| 照片 | usePhotos、deletePhotoUploads、20261207155000 | prepare/confirm 拒絕回報引用；專屬及共用附件處理 |
| 施工回報 | ReportsPage、useReports、createConstructionReport | 建立原子化候選，缺刪除 |
| 出勤、更正 | useAttendance、AttendancePage | 打卡／申請刪除、跨工地班次及薪資相依待查 |
| 地點 | createLocationCheckin、LocationCheckinPage | 獨立刪除方法待補 |
| 暫存地點 | useTemporaryLocations | 新增、管理、合併；永久刪除及共用引用待查 |
| 支出、收款 | purgeExpenseReport、purgeCashReceipt | 只允許已作廢後永久刪除；核對 RLS、憑證、核銷及付款連結 |
| 代墊、核銷 | createEmployeeAdvance、cancelEmployeeAdvance | 取消非永久刪除；核對核銷、支出依賴 |
| 報價、版本、細項 | softDeleteQuotation、softDeleteQuotationVersion、removeQuotationItem | 軟刪非永久刪除；正式版本與財務依賴 |
| 追加減、成本 | createChangeOrder、addChangeOrderItem、removeChangeOrderItem、createCaseOperatingCost | 細項移除已有；整筆及成本刪除待查 |
| 請款、節點 | manageBillingRecord、20261208092900 | 草稿刪除、正式作廢、節點取消；正式永久刪除及付款相依 |
| 付款、預收、折讓、退款、分配 | createCustomerPayment/Advance/CreditNote/Refund、voidLinkedReceiptPayment | 共用款項與交易關聯待查 |
| 薪資、發放、更正 | useSalary、useSalaryStatements | 建立、確認、發放、取消；永久刪除及跨工地薪資處理 |
| 待辦、通知 | TodosPage、NotificationsPage、useNotices、deleteNotice | 本筆補個人待辦刪除入口；指派者/管理員管理、完成待辦與稽核待查 |
| 帳號 | createMemberAccount、deleteMemberAccount、admin-delete-member | 已有 Edge；Auth、Storage、共享歷史與薪資待查 |
| 權限、角色群組 | createRoleGroup、AccessPage | 自訂群組刪除、成員移轉待查 |
| 支出分類、設定 | useExpenseCategories、useOrgSpendSettings | 建立、排序、更新；刪除及歷史引用待查 |
| LINE 綁定、草稿 | createLineBindCode、line-unbind、line-webhook、20261207165000 | 解除及清理已有；附件、資料範圍與實機待查 |
| 工地缺失、日誌 | useDefects、useDailyLogs | 建立、發布及狀態操作；可達入口與刪除待查 |
| 稽核、法定資料 | audit_logs、正式快照防護 | 保留必要證據，依法保存部分須明確處理 |

## 工地清除實作順序（未完成）
1. 盤點正式 catalog、候選 SQL、直接 FK、間接報價/請款/付款/薪資、notices.href 及 Storage 路徑。不以名稱或 UI 可見數量為完整預覽。
2. 後端依資料敏感度驗權；預覽及確認時重算與鎖定。舊 purge RPC 保持撤權，不直接恢復不安全流程。
3. DB 與 Storage 無跨系統原子交易；分階段處理，部分失敗須人工核對，不自動補送、不直接 SQL 刪 storage.objects、不誤刪共用物件。
4. 移除專屬資料，保留共用人員及其他案件；共用財務／薪資須明確分配或更正，不任意改寫正式快照或法定紀錄。
5. CI 合成資料驗證角色、跨組織、完整 FK、共用引用、重複/並行、晚期失敗回滾；實機 Storage 及 R01–R16 仍需證據。不對正式資料執行測試寫入。

## 發布門檻
依序完成最新三套 CI、完整建立/刪除矩陣及工地清除、雙 PR 相容性、封閉帳號、UI、Online-only/Reply-only、正式 ledger/PG17/Edge/Storage、R01–R16、正式授權與部署。無可用還原點證據；任何可能破壞共用或法定資料的未驗證正式變更均停止。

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
