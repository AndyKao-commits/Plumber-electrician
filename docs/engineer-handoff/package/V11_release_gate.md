# 工程管家 V1.1｜正式發布驗收

## 最新發布清單（第 165 筆，取代舊階段判定）

| 項目 | 最新狀態 |
|---|---|
| ERP 移除 | 25 張專屬表的候選刪除已通過隔離測試；舊入口、程式、額度、型別及權限移除。第 141 筆刪除尚未部署的兩份過時唯讀 migration，直接走移除，不再保護或封存。最新 CI 待驗。 |
| 支出及代墊 | 第 140 筆 DB #255 通過逐筆手動核銷、拒絕批次、重複及跨權限操作；一般非代墊門檻維持。第 140 筆 59 檔 241 測試全過，編譯有一處舊採購自審權限引用，141 已修正待驗。 |
| 現行建立／永久刪除 | 工地整案候選交易及並行 CI 通過；第 149 筆施工回報獨立刪除網站與回歸 CI 通過；第 156 筆回報與專屬照片一併刪除通過三套 CI；第 157–165 筆施工地點足跡獨立刪除 RPC、出勤時間軸及今日團隊管理入口已提交待 CI。實機 Storage 尚未驗證。暫存地點、出勤、薪資、財務等獨立刪除待完成；其他員工歷史地點入口尚未完成。工地刪除仍僅解除出勤薪資地點關聯。 |
| 帳號 | 管理員網站後台開通；候選 RPC 已封閉，hosted Auth 需核對實際設定。 |
| 雙 PR | Owner 確認 #123 為唯一發布候選；#120 不整支合併，僅核對必要且尚未涵蓋的修正。#120 HEAD 5ba2fe7ce51eb6d3844f3a85d33c66a5a3321deb。 |
| 正式 ledger | 2026-12-09 唯讀核對 22 筆，最新 20261207015600；兩份 ERP 唯讀 migration 均未套用。仍需完成正式 schema 相依與部署順序。 |
| LINE | 不修改、不重複專項驗收；既有 CI 維持。 |
| 實機 | 網站核心角色、手機／桌面與實際 Storage API 尚未驗證。 |
| 發布 | 尚未部署；不得以舊開發 93.3% 代表已達發布門檻。 |

以下為歷史開發紀錄，若與最新規則衝突，以本節及 Owner 最新確認為準。

## 自動化證據及未完成項目

| 驗收類別 | 已有證據 | 發布前仍須驗證 |
|---|---|---|
| Online-only | Mutation、舊佇列唯讀、跨步驟中斷、重連、SW 自動化 | 手機及桌面實際斷網／復線，不自動補送 |
| 工地、出勤 | DB 成員權限、到訪、跨日規則、刪除回滾 | 網站／LIFF GPS、正常與自動下班、實際工地指派 |
| 收支、代墊、報價 | DB 原子審核、支付關聯、取消、歷史保護 | 完整業務情境、報價 PDF 繁中與金額 |
| 薪資 | DB 設定、更正、發放快照、並行交易 | 手機／桌面薪資確認、發放及匯出 |
| 施工照片、收據 | DB catalog、權限、刪除意圖、Webhook mock | 真實 Storage API、檔案內容、部分失敗後人工確認 |
| LINE | HTTP 測試、草稿提交與清理、reply-only | 實際綁定／解除、圖文選單、訪客歡迎詞、群組資料範圍 |
| 權限 | DB 多角色、同組織／跨組織 | 實際帳號登入、個別授權、撤權、停用、跨組織拒絕 |
| 設定、待辦、稽核 | 部分原子交易與 RLS | 殘留獨立稽核、通知、過期草稿、設定排序 |
| 發布相容性 | 既有 Database CI migration replay | PR #120/#123 相容性、正式設定及部署授權 |

## 人工測試紀錄（尚未執行）

使用既有獲授權帳號進行實際操作驗收；涉及寫入須避免影響正式資料，必要時另行取得授權。禁止正式資料庫 reset/push。每項填入測試日期、版本 SHA、裝置／瀏覽器、角色、操作結果及證據連結。

| 編號 | 操作與期望 | 狀態 |
|---|---|---|
| R01 | 管理員及同等管理員自審，主管／師傅不能繞過審核 | 待實機 |
| R02 | 個別授權及撤權，跨組織、未登入、停用拒絕 | 待實機 |
| R03 | 工地建立、詳細資料修改、結案、歷史保留、報價入口 | 待實機 |
| R04 | GPS 打卡、地點、工地切換、同日與跨日自動下班 | 待實機 |
| R05 | 多張施工照片／相機／相簿、上傳失敗、刪除確認 | 待實機 |
| R06 | 支出小額免審、大額審核、收款、代墊核銷／取消 | 待實機 |
| R07 | 報價、正式快照、請款、支付、退款、PDF | 待實機 |
| R08 | 薪資設定、日薪、薪資更正、付款、發放及匯出 | 待實機 |
| R09 | 待辦、通知、分類排序、暫存地點、個人中心 | 待實機 |
| R10 | LINE 訪客、綁定／解除、不同角色圖文選單、歡迎詞 | 待實機 |
| R11 | LINE 草稿 30 分鐘暫停、24 小時清除、附件與重複事件 | 待實機 |
| R12 | LINE 群組触發及敏感資料限制、reply-only | 待實機 |
| R13 | 網站／LIFF 送出前及送出中斷網，復線不續送，確認結果 | 待實機 |
| R14 | 手機／桌面錯誤、載入、空資料、權限、觸控及版面 | 待實機 |
| R15 | Storage API 失敗、部分成功、管理員人工核對；保留正式證據 | 待實機 |
| R16 | 正式發布 Migration 相容性、封閉註冊設定與發布授權核對 | 待執行 |

## Owner 待確認及發布阻擋

- 有正式歷史或施工回報引用之案件／照片拒絕永久刪除的新增限制。
- 舊記帳草稿需核對是否曾送出；新批次多張收據均保護，但既有 UI 僅第一張為主要附件。
- 上傳成功但 metadata 未確認的可能孤兒附件須人工核對，不自動刪除或補送。
- 尚未取得實機證據；資料庫 CI 不代表實際 Storage API 成功。不另建測試環境。
- 剩餘一般操作稽核、通知及過期草稿必須核對；不可把未測項目算通過。
- 三套最新 SHA CI、所有發布阻擋處理、人工驗收及 Owner 明確授權完成後才可結案。

## 第 81 筆角色驗收矩陣（隔離 CI，實機仍待驗）

| 身分 | 敏感財務／薪資及權限管理 | 一般業務與核准 | 驗證 |
|---|---|---|---|
| 管理員／同等管理員 | 允許；可自審 | 依既有功能 | 第 80 筆 DB 通過 |
| 主管 | 拒絕敏感財務、他人薪資、權限設定 | 依功能授權；不可自審 | 第 80 筆 DB 通過 |
| 師傅 | 拒絕 | 自身現場操作、依案件及個別授權 | 第 80 筆 DB 通過 |
| 未登入／跨組織 | 拒絕 | 不得存取未授權業務資料 | 第 80 筆 DB 已覆蓋主要 RPC |
| 停用帳號（含原同等管理員） | 拒絕 | 中央組織及角色 helper 拒絕，LINE 查詢拒絕 | 第 81 筆新增測試，CI 待驗 |

進階 ERP 八個路由維持停用，不重寫未啟用的採購／庫存交易；legacy API 權限另核對，不等於全部封鎖。舊公開註冊空白公司加入最早組織規則為待 Owner 確認的發布風險，不自行變更。所有實機 R01–R16 仍未取得實際證據。

## 第 82 筆發布風險處理

第 81 筆 DB #196、LINE #126 通過；Build #286 測試 313/313，TS2769 已修正待 CI。舊自動加入最早公司機制已修正候選 migration；同名公司仍獨立，既有成員由管理員開通。公開建立獨立公司保留以避免改變舊業務規則；正式 Auth 是否關閉公開 signup 須由 Owner 確認。四支 service-role Edge Function 新增停用帳號檢查（尚未實機部署）。進階 ERP legacy API 不因入口停用而自動視為安全：仍需確認採購、零用金、庫存等存取策略及既有資料依賴，未直接撤除共用資料表權限。R01–R16 人工驗收未完成。

## 第 83 筆：已確認封閉式帳號政策（取代第 82 筆暫定註冊策略）

- 僅啟用中的管理員／同等管理員可在網站後台開通新帳號，師傅、主管、訪客及僅獲 account 功能授權者不能開通。
- 公開註冊、空白公司加入既有組織、公開建立新公司均禁止；保留現有帳號、歷史及既有授權的其他操作。
- 正式 DB 唯讀查核：舊 complete_signup 尚有 EXECUTE 權限及最早組織邏輯。候選 migration 封鎖，但尚未部署。
- 本機 CLI config 已標記停用 signup 和匿名登入；hosted Supabase Auth 設定未能由現有工具直接核對，未變更。正式發布必要條件：關閉 Allow new users to sign up、關閉匿名登入，隔離驗證管理員開通、初次登入改密碼、非管理員拒絕及舊 RPC 拒絕。不得以正式環境建立陌生測試帳號。 
- R01–R16 仍未取得真實裝置及完整 Auth／Storage API 驗證證據。

## 第 85 筆：停用 ERP 第一批後端寫入防護

第 84 筆 Build #289 / Database #199 / LINE #129 均成功。新增候選 migration 限制 purchases、emergency_limit_events、materials 及四張 petty_cash 表直接 client INSERT/UPDATE/DELETE/TRUNCATE；以 restrictive policies 保護未來誤授權，歷史 SELECT 仍依舊政策且只允許有效同組織帳號。未縮減現有 active 帳號歷史讀取角色範圍，未授予新讀取權限。沒有改正式資料或 service-role 權限。新增 SQL role regression，未聲稱已測 PostgREST HTTP。此次 repository/SQL 靜態核對：採購及緊急額度事件為 legacy 採購方法；材料/庫存及零用金為各 legacy repository 方法。LINE flow_type purchase 實際是現行記帳，必須保留。現行報價的 customer_payments/advances/credit_notes/refunds 不屬停用客戶管理，保留。repair_cases 與報價歷史 FK、customers 與 sites FK 等須另核對；不得一律撤權。其他候選表 customers/customer_contacts/customer_site_links、repair_cases/assignments/visits、warranties/warranty_assessments、complaints/related_repair_cases、material_usages/units/serials、stock_locations/balances/reservations/movements、suppliers 及 analytics 讀取來源、RPC/Edge/service-role 依賴仍待完整核對。正式 catalog 未見多數擴充表，不代表候選環境不存在。

兩 PR 相對 main 共有 45 個重疊檔案，migration 檔名重疊為 0；須逐檔語意合併及完整回歸，不能視為可直接合併。第 84 筆 27 個候選 migration 加本筆共 28 個；前 27 未列正式 ledger，本筆尚未部署。現有 connector 沒有 hosted Auth 設定或備份管理讀取工具，仍須 Dashboard 確認 Disable signup/anonymous、備份保留期及真實回復證據。

隔離演練：使用獨立 Docker/Supabase CLI workspace（獨立 project_id、本機 URL/keys，禁止連結正式），合成資料及獨立 LINE 測試設定；先以 PostgreSQL 17 相容環境驗證歷史基線和依序 migration，再測真實 Auth/REST/Storage/Edge 與 R01–R16。備份需包含 DB schema/data、Auth 與 Storage metadata、Storage 物件內容，以及獨立安全保存部署版本與必要設定；不得把 secrets 放 repo。先在隔離環境製作、還原及驗證樣本筆數、檔案雜湊、關聯資料與角色功能，記錄 RPO/RTO（目標 1h/4h，尚無達標證據）；網站回退不能撤銷 DB migration，資料庫需 forward fix 或經授權的還原計畫。CI 不等同完整隔離演練。14/15，禁止正式發布。

## 第 86 筆：Owner 確認最終收尾範圍（取代此前驗收規劃）

第 85 筆 1a238101719504f267373a27c64fef3fb37c6f60：Build #290、Database #200、LINE #130 均通過。七張 legacy ERP 表候選唯讀防護已通過 CI。

最終七項：完整移除八項進階 ERP 功能；清除無用程式碼及相依；核心功能與角色；封閉式帳號註冊；PR #120/#123 相容性；三套 CI；正式發布前實際操作驗收。不另建測試環境、不新增備份系統、不執行備份回復演練；既有 CI 保留、既有備份不更動，重大資料變更仍遵守安全規範。此前文件內的獨立環境與備份演練要求不再是 V1.1 gate。

本筆移除八個專屬頁面、八個路由、AdvancedErpGate、showAdvancedErp 與舊路由 export；保留 fallback、核心路由及 LINE。新增 Build Check 路由/檔案移除與核心入口回歸檢查。Hooks、Repository、domain、歷史資料庫 schema 與專屬後端尚待依賴清查，不宣稱 ERP 已完整移除。GitHub code search 未返回匹配，不能證明全站無相依；以後續 CI 及實際原始碼清查補足。不得刪除歷史資料或因 ERP 移除破壞現行收支、報價、出勤、LINE。正式 Auth hosted 設定未查核；仍待確認。14/15，未合併、未部署。

## 第 87 筆：移除 ERP 專屬 Hooks 與第一批正式 Repository 業務方法

第 86 筆 c496495a1f29e6761a6b0ac9befdc8a43f200280：Build #291、Database #201、LINE #131 成功，79 檔／313 tests 通過。移除八個 ERP 專屬 Hooks、60 個 Supabase Repository 方法及其專屬 mapping/import；保留現行財務、報價、出勤、工程、照片、薪資及 LINE。報價頁另有建立維修案件入口，此筆移除建立表單及 Hook mutation；原有維修報價關聯選擇、歷史資料欄位與相容方法仍保留待核對，不刪歷史資料。既有 localDb 專屬方法與 domain/types/permissions、後端殘留待依賴確認；不得宣稱已全部清除。新增 CI 檢查已移除 Hooks 及 Repository 方法不復出。GitHub 批次全站檢索達工具呼叫上限，完整引用清查未完成；最新 CI 仍需驗證。14/15，不建立獨立環境或備份系統，不合併、不部署。

## 第 88 筆：localDb 與報價入口精簡

第 87 筆 bd37e21cd7d4956dda875d2ffc3c8400114e0673：Build #292、DB #202、LINE #132 均成功，79 檔／313 測試。移除 68 個 localDb legacy ERP 方法、停用舊 ERP demo seed 寫入（未呼叫 removeItem/clear，不刪任何歷史資料），移除兩個正式維修 Repository 方法及 mapping，報價新建表單僅保留原有正式工程關聯入口。保留歷史 repairCaseId 與 localDb.getRepairCases 唯讀相容 fixture（既有報價、請款、支付、退款、追加減、成本及軟刪除測試依賴），不得清除。移除 10 個專屬 ERP local tests 與五個專屬 Domain 及其測試，不刪核心測試；因退休功能測試被移除，測試數下降不能視為回歸失敗或完整覆蓋證明。權限 PURCHASE_SELF_APPROVE 與出勤更正自審仍有共用引用，不直接移除；其他 domain/types/permissions 及 API/RPC/Edge 待確認。LINE handler 靜態 .from/.rpc 清查未見採購、零用金、庫存或 repair_cases 資料表寫入；purchase 為現行記帳，保留訪客報修、詢價。尚未完整核對後端及所有引用，CI 待驗。14/15，維持 Draft、不部署、不另建環境、不新增備份系統。

## 第 89 筆：剩餘 ERP 直接存取與雙 PR 核對

第 88 筆 c10340804ec3b917dc5cc842f5a9c23b2e821307：Build #293、Database #203、LINE #133 均通過；64 檔／293 tests。候選 migration 擴充 18 個 ERP 專屬表的 client INSERT/UPDATE/DELETE/TRUNCATE 禁止與歷史 active 同組織 SELECT 限制；未安裝的 optional tables 不建立，CI 則要求完整 fixture，保留 FK 與既有 service-role。移除三個庫存 feature flags、三個庫存 permission codes 與退休盤點授權測試；不變更出勤、自審、報價與現行收支審核。其他舊 domain/types 與共用採購命名尚待逐項確認，不宣稱全部清理完成。
正式 catalog 唯讀：四個 public 函式本體匹配 legacy 表詞彙：get_site_purge_preview、purge_site_with_history、protect_issued_billing_document、protect_quotation_version_immutable。未找到 public/private 一般 view 定義匹配。需保留工程歷史清除及報價保護，不能一律撤銷；尚未完整核對動態 SQL、materialized views、其他 Edge 或所有 SECURITY DEFINER 行為。第 88 筆 LINE handler 靜態清查已確認 purchase 為現行記帳。不得宣稱歷史清除 RPC 不會改動資料，也不新增任何歷史清除操作。
PR #120 head 5ba2fe7ce51eb6d3844f3a85d33c66a5a3321deb，184 commits，open；與 #123 相對 main 45 個重疊檔案，migration 檔名重疊 0。首批 6 檔逐 blob 比對：supabaseConfig.ts、lineLogin.ts、salaryWriteGuards.ts、verify-online-only-sw.mjs、vite.config.ts 完全相同；queryClient.ts 在 #123 多 writeBearingQueryOptions（停用 write-bearing query 自動重試、復線重抓等），應保留，不以 #120 覆蓋。其餘 39 檔待核對，未合併。候選 migration 共 29 個（未部署），本筆透過 GitHub 建立，無本機 CLI 驗證，依既有 Database CI 驗證。正式 hosted Auth 與實機驗收待確認。14/15，無新增環境或備份、不部署。

## 第 90 筆：雙 PR 相容性與核心功能差異修正

第 89 筆 c3d66d5ea6fff4077ff60110cc23c9d86c42b2fe：Build #294、Database #204、LINE #134 全數成功；25 張 ERP 表直接業務寫入防護候選版本已通過 CI。PR #120 5ba2fe7ce51eb6d3844f3a85d33c66a5a3321deb 的 14 個 migration 檔名全部早於 #123 的 29 個候選 migration，無同名；仍須核對正式 ledger 內容及同名函式覆寫，不能直接重播或合併。兩 PR 重疊清單已逐檔比較 blob，原清單 45 實為 46 個（依本輪清單計數）；相同檔案不修改，差異檔案仍須語意核對。V1.1 的 writeBearingQueryOptions、斷線守衛、歷史 queue 唯讀、原子排序、封閉註冊及收款關聯不得被舊版覆蓋。
本筆補回 #120 的報價公司名稱查詢，額外驗證現行匯出權限與同組織，保留 #123 停用帳號防護；PDF/列印使用實際公司名稱，新增 HTML 跳脫測試。補回圖文選單同步提交鎖、圖片檔案與類型欄位 busy 防護，鎖涵蓋非同步尺寸檢查及 API，保留原斷線 guard；未操作正式 LINE。#120 的 PDF 文字型產生器、請款生命週期操作及 CI 測試檔（authorization.sql、concurrency.sh、webhook_test.ts、line_push_test.ts）在 #123 不同或缺少，不直接複製舊流程；下一輪優先逐項整合與驗證。正式 Auth Dashboard 未查核，實機待驗。維持 14/15，不部署、不合併、不新增環境或備份。

## 第 91 筆：最終七項收尾（不再重複已結案項目）
第 90 筆 Build #295、Database #205、LINE #135 全通過；公司名稱、匯出權限、LINE 選單提交鎖結案。本筆移植 #120 文字型 PDF、固定版本與雜湊校驗字型腳本、實際 PDF 擷取/分頁/金額/字型測試及合成測試產物 CI；保留 #123 HTML 公司名稱跳脫測試與 ERP 檢查。報價細項長字換行、44×48px 操作按鈕、窄螢幕兩欄與 iOS 日期欄位修正已移植。兩項待 CI，手機實機列第七項驗收；PDF 測試為第四項部分完成。其餘待執行：請款生命週期、必要核心測試、實際 migration 衝突、正式 Auth 設定、實機驗收。不得重新開啟已結案任務除非具體回歸；不部署、不合併、不改正式資料、不新增測試環境或備份。

## 第 92 筆：請款生命週期介面與業務層整合
第 91 筆 Build #296 失敗（companyPhone 型別），64 檔 296 tests 通過，DB #206、LINE #136 通過。修復型別，移植四項請款操作（草稿刪除、正式作廢、節點編輯與取消），不移植永久刪除節點。保留收款關聯檢查與歷史快照、同步操作鎖。新增 local 回歸。正式 RPC migration 尚待整合，禁止發布或聲稱任務02完成。第 92 筆 CI 待驗。

## 第 93 筆：請款生命週期 RPC
第 92 筆 Build #297、Database #207、LINE #137 全通過；任務01、03結案。新增四項操作 RPC（security invoker），沿用正式快照及依賴鎖；限制直接寫入角色與 quotes 授權，禁止 client 永久刪除節點，新增文件與取消節點共用鎖。新增隔離 CI 權限、草稿刪除、節點保留、作廢快照、收款及預收依賴測試。任務02待CI；04部分完成。未部署，無正式資料變更。既有開立正式請款的多步寫入不在本筆修正範圍。

## 第 94 筆：必要核心回歸測試（任務04）
第93筆 Build #298、Database #208、LINE #138 全通過，任務02結案，累計3/7。移植 #120 舊 LINE push 純 no-op（無資料庫或外部呼叫）、無權限測試、非私人事件矩陣、實際 HTTP 啟動 smoke test。新增請款作廢與收款/預收併發、出勤更正併發測試，沿用 #120 雙連線鎖驗證並改用 V1.1 RPC；不重複既有代墊核銷測試。待三套 CI；不部署、不合併、不變更正式環境。

## 第 96 筆：已證實的升級相容性修正
第95筆 Build #300、Database #210、LINE #140 通過；任務04結案，4/7。正式資料庫唯讀確認八個同名 policy 均存在，舊清除 RPC 三支 authenticated EXECUTE 仍開啟。候選 migration 先 drop 同名 policy/trigger 再建立原有 V1.1 定義，追加舊 purge RPC 權限撤除（保留函式與資料），CI 模擬已存在物件並驗證替換與撤權。此為針對已知衝突的升級測試，非完整正式 schema replay。未套用正式環境。任務05待CI及其餘實際相容性核對；任務07驗收手機操作順序、主要動作、錯誤回饋，不另開任務。

## 2026-12-08 發布前整合索引

最新的正式環境唯讀查核、PR #120/#123 差異、工地 → 本案報價入口修復、31 筆候選 migration 順序及停止條件，集中於 [V1.1 發布前整合查核](./V11_pre_release_2026-12-08.md)。本節不代表 R01–R16 實機驗收已完成，也不授權直接切換正式別名。


## Owner 2026-12-08 最新刪除規則
全站可建立業務資料須有刪除機制；工地永久刪除須清除專屬關聯與附件，保護共用、依法保存資料與安全稽核。完成／結案／審核／歷史不是一律禁止刪除理由。以 [V11_delete_matrix.md](./V11_delete_matrix.md) 為新增驗收門檻。其他既有角色、Online-only、Reply-only、封閉註冊及發布停止條件維持。新增功能與 R01–R16 未完成，禁止發布。第 114 筆 DB #229 失敗，修正候選待 CI。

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

## 第 135 筆：Owner 最終簡化範圍，ERP schema 移除候選
第 134 筆 Build #339、DB #249、LINE #179 全通過。正式唯讀確認 8 張舊 ERP 表共 15 筆，1 筆維修報價無有效工地。依最新需求，移除 25 張明確 ERP 專屬表與舊整案 purge RPC，不採 CASCADE；未知外部依賴須使 migration 失敗。保留報價內容及版本；有真實同組織工地才轉入 project_id，無工地的歷史報價不捏造案件，新增報價需工程案件。移除 repair_case_id 與正式 repository 存取，工地 purge 改為現行資料關聯，暫存地點、出勤薪資、財務、照片、LINE 核心保留。CI 升級 fixture 驗證兩種舊報價保留、25 表不存在與兩類角色寫入失敗；現行暫存地點測試保留。歷史已套用 migration 不改寫；全序重播後驗證不存在。第 135 筆待 CI；舊安裝腳本、殘留前端 domain/本機相容、LINE 記帳入口與客服行為仍待查。破壞性候選未部署、不合併 main。

## 第 136 筆：阻止舊安裝入口重新建立已移除 ERP
第 135 筆 Build #340、LINE #180 通過；DB #250 已通過 migration replay（25 表不存在、兩種舊報價保留及寫入拒絕）與核心工地 purge，查核當下並行測試仍執行中。依 Owner 最新指示 LINE 本身未改動，不另安排 LINE 專項實機驗收/重複開發，維持既有自動化 CI；現行 LINE 功能不改動。
發現 README、Supabase 接線及舊部署文件仍指示重跑 legacy apply/schema/seed。於未部署的第 33 筆候選加入私有 schema retirement marker（不是 ERP 業務資料），撤銷 client/service-role 存取；三支歷史安裝/seed 腳本起始以 marker 拒絕重新安裝，保留歷史 replay 基線，更新部署指示。新增 marker 權限與存在性 CI 測試；尚須驗證實際拒絕重跑、殘留本機 demo/Domain、雙 PR/正式 schema 與核心建立刪除矩陣。不改 LINE、不部署、不合併 main。

## 第 137 筆：直接移除舊安裝入口
Owner 指示：怕舊版被重裝就移除舊安裝功能，不再增加防護。從現行 tree 刪除 supabase/apply.sql、schema.sql、seed.sql，以及已無適用對象的兩份 ERP 唯讀測試。撤回第 136 筆尚未部署的 ERP marker 表及其測試，不增加 schema 標記。保留既有 CI 的隔離升級驗證：replay-isolated.sh 在 GitHub Actions localhost 限制內從固定 Git commit 0a4bb2267c48339e1182a2e0e579d29a1da1daf4 讀出歷史 schema/apply 到暫存目錄，測試後移除，無現行安裝入口；Build Check 及 replay 皆確認舊檔不存在。既有歷史 migration 及 Git 紀錄不改寫，正式部署只按 ledger 使用未套用候選。README/接線/部署說明更新。第 136 筆 Build #341、LINE #181 通過，DB #251 查核時執行中；第 137 筆待 CI。未修改 LINE、正式環境或合併 main。

## 第 138–139 筆：清除 ERP Domain、維修示範及權限
第 137 筆 Build #342、DB #252、LINE #182 全通過。第 138 筆直接移除 12 個 ERP 專屬檔案，財務測試改由工程案件建立報價；Build #343 失敗 3/246，根因現行 orgSpendSettings 仍引用已移除採購常數，令小額支出門檻 undefined。第 139 筆將現行支出審核預設 3000 直接留在現行設定，沒有復原採購規則；其餘舊額度欄位仍需與現行 RPC/設定頁共同清除（本輪不變更 LINE）。移除採購權限字典、專屬核准 helper、approvals 模組，現行出勤自核以既有 Owner 角色判斷，維持主管不得自核、師傅不得審核。移除 ERP 專屬資料型別及報價 repairCaseId 參數，保留現行工程/出勤分類和報價材料細項、財務權限。待 CI 及殘留引用檢查。不新增 ERP 保護，不部署、不合併 main。

## 第 140 筆：收支專項、逐筆手動核銷與廢除採購額度
第 139 筆 Database #254、LINE #184 通過；Build #344 四組舊採購權限測試失敗（239/243 通過），本輪移除已廢除測試或改為現行報價／出勤授權。移除 emergency_single_limit_ntd、emergency_daily_limit_ntd、daily_purchase_limit_ntd 與其前端型別、設定、查詢、更新、計算及測試；保留一般非代墊支出的既有審核門檻，不影響 LINE。依 Owner 明確需求，所有代墊維持 open 待核銷，網站只可選一筆、確認已還款後手動核銷；既有 RPC 與 domain 限定單一 ID，沿用既有一筆代墊對應一筆正式支出的原子交易，不再新增任何 ERP 相依。測試拒絕多筆、其他代墊不受影響、獨立支出及重複核銷；最新 CI 待驗，尚未完成全部殘留引用與正式發布相容性。未改 LINE、正式資料庫或 main。

## 第 141 筆
修復 useAttendance 最後已知 PURCHASE_SELF_APPROVE 編譯引用，沿用現行 canSelfApprove；本機代墊核銷保留原工地、金額與地點，測試對應正式 RPC。正式 ledger 唯讀確認兩份 ERP read-only migration 均未套用，從候選分支刪除，不再部署無用政策。第 140 筆 DB #255、LINE #185 通過，Build #345 單元測試 241/241 成功、編譯失敗已修正。最新 CI 尚待。未修改正式資料庫或 LINE。


## 第 142–149 筆：施工回報獨立刪除及網站入口
第 141 筆 Build #346、DB #256、LINE #186 通過；第 143 筆 Build #348、DB #258、LINE #188 通過。新增管理員同組織回報刪除預覽及確認 RPC，鎖定回報後核對版本、原子稽核、拒絕直接 authenticated DELETE，保留照片資料。網站以既有管理權限、原始伺服器預覽及 Online-only guard 提交；取消不寫入、失敗不重試，刷新回報及照片查詢。成功後提供該工地照片頁入口，另走現有照片刪除確認機制。新增 repository 回歸 9 組（含錯誤預覽、斷線、無 fallback、無 Storage 副作用），最新 CI 待驗。尚未完成專屬照片隨回報刪除的精確附件交易及實機 Storage／手機桌面測試；其餘獨立刪除待辦維持。不修改 LINE、正式資料庫或 main。


## 第 150–156 筆：施工回報專屬照片
第 149 筆 Build #354、Database #264、LINE #194 全數通過。新增選擇性回報及照片一併刪除 RPC：限制同組織、同工地、無批次的 app 施工照片；拒絕共用、財務附件及不明來源。回報刪除與既有照片刪除意圖同一 DB 交易提交，任一權限檢查失敗則回滾，不自動改為僅刪回報。網站維持原刪除回報入口，另提供明確確認一併清除；Storage 沿用既有線上 remove/confirm，失敗或斷線顯示回報已刪、照片尚待人工確認，無自動重試。新增 SQL 共享拒絕、過期預覽、原子意圖及照片確認回歸，repository 新增 3 組測試。最新 CI 待驗，未完成實際 Storage API、附件並行驗證與手機桌面驗收。下一階段施工地點獨立刪除；未改正式環境、LINE、main。


## 第 157–165 筆：施工地點足跡獨立刪除
第 156 筆 Build #361、Database #271、LINE #201 全數通過。新增管理員／同等權限的施工地點刪除預覽與確認 RPC；同組織、原始內容版本、row lock、稽核同交易提交，禁止直接 authenticated DELETE。僅刪除 location_checkins 指定 ID，不更動 attendance 上下班時間、現有工地指派、薪資及其他足跡。出勤時間軸與今日團隊提供既有頁面內的刪除入口；沿用 Online-only guard、明確確認、操作鎖及查詢更新。新增 SQL 角色、過期預覽、重複、出勤不變與稽核測試，另新增 7 組 repository 回歸。最新 CI 待驗。今日團隊入口僅當日出勤成員，其他員工歷史地點管理尚待銜接；暫存地點牽涉收支／代墊 FK 及既有帳務 trigger，須獨立處理，不能直接刪除或抹除歷史地點。未修改正式環境、LINE、main。

## 2026-12-09：第 170–176 筆整合進度與最新使用者決議

- 第 172 筆 258273e684ccce366010825028c9c292c1474abb：Build #375、Database #285、LINE #215 全數成功。第 170 筆三套 CI 亦已通過。依 2026-12-08《工程管家 介面調整示意.pdf》及《工程管家 配色規則 v1》統一網站淺色主題、師傅首頁、更多、我的薪資、收支及共用元件；使用全域 tokens，維持既有角色及操作。仍待其餘頁面及手機/桌面實際驗收。
- PDF 的離線草稿、背景同步等舊示意不適用；使用者已明確全面撤除離線功能，不恢復任何離線入口、操作、草稿、佇列、補送或專屬依賴。保留必要線上錯誤處理與 PWA 靜態資源。LINE 流程不因 PDF 的建議而改動。
- 第 173–176 筆：暫存地點永久刪除採一次預覽確認，連帶刪除直接關聯支出、收款、代墊及核銷、可確認的專屬附件。沿用現有 DB-first Storage cleanup receipt 與工地列表人工待清除附件入口（標示暫存地點名稱），不另建背景工作。共用附件保留；已合併正式工地後不再直接關聯暫存地點的帳務不受影響。管理員設定頁可選擇顯示已合併地點並刪除 alias；未確認的跨案件帳務或異常附件拒絕整筆操作。
- 新增隔離 SQL fixture：管理員確認、師傅及跨組織拒絕、過期預覽、真實核銷、專屬與共用附件、重複刪除及稽核。最新 CI 尚未核對，不能標示本任務結案；實際 Storage API、手機/桌面操作與附件中途失敗的 UI 驗收仍未完成。
- 下一階段：查第 176 筆 CI 並修正實際失敗；完成暫存地點驗收，接續出勤/薪資、收支/代墊、報價/請款獨立永久刪除及全站正式發布整合。PR #123 為唯一發布候選；不合併 main、不修改正式環境。
