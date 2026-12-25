# 工程管家平台化與維護計畫

基準：2026-12-21，main `1595c47adc2ff363927cd84c38ad08c07d432b35`。
本文件區分「分支完成」、「正式發布」和「實際環境驗收」，不以程式碼存在代替正式環境驗證。

## 階段一：程式盤點

- `src/lib/supabaseRepos.ts`：6,102 行，跨功能、含物件內部 this 呼叫；逐步拆分並保留既有 public API，而非全面重寫。
- LINE webhook handler：3,627 行，包含訊息路由、租約、語意、出勤、照片批次與帳務提交；先確認交易、冪等性及錯誤處理，再移動程式。
- `src/lib/localDb.ts`：3,434 行，原先由 21 個網站檔案和 10 個測試檔案引用；原有的模組初始化會建立假資料，不能直接刪除整份檔案。
- 基準回歸：84 個測試檔案、425 組通過。其他大型頁面包含 ExpensesPage、SiteDetailPage，暫不改 UI。

## 階段二：假資料模式退役（PR #158）

使用者已決定取消網站假資料示範模式，但保留自動化測試所需的合成資料。
- 將 localDb 移至 `src/testFixtures/`，移除三個沒有引用的 fixture 方法。
- 網站不再提供假帳號登入、假團隊切換、假收據或假資料庫寫入；未設定合法後端時拒絕操作。
- 保留原有 Supabase 客戶端、R2 正式檔案流程、唯讀預覽保護與 online-only 限制，不新增離線機制。
- Build Check 增加 `scripts/verify-no-runtime-fixtures.mjs`，防止網站重新引用測試資料。
- 本分支不清空使用者瀏覽器儲存、不遷移或刪除任何正式資料，不修改既有 Migration。

## 階段三：Supabase Repository 分模組

以階段二 PR #158（`1b1bf5602ce56cbb9f59a2d0edef905bdad618ba`）為基準，其四套 CI 已全數通過（Build #724、Database #602、LINE Webhook #564、Phone Reminder #65）。

- 原始 6,102 行入口改成 46 行相容入口，19 個領域模組、4 個共用型別／資料轉換／client 檔案；最大領域模組為 finance（786 行）。
- 保留 157 個公開方法，逐一比對方法原始碼及 42 個原始共用函式、常數與匯出型別。唯一方法內容字元差異為 workspaceSession 的相對匯入改為等效 alias 路徑。
- 32 個跨模組呼叫目標由獨立的 context 合約限制，每個領域只聲明自己需要的接收者方法。沿用同一 Supabase client、原有 this 呼叫、錯誤處理及查詢/寫入順序；不引入 runtime circular import。
- 新增 repositoryComposition.test.ts，核對公開方法完整性、重名覆蓋、實作引用及 context 型別；更新 ERP 退役檢查涵蓋所有 Repository 模組。
- 不調整任何網站頁面、Supabase schema/RLS/RPC、LINE Edge Function、R2 照片路徑或正式資料；此為程式碼重構，非網路載入最佳化。
- 本機回歸 85 檔、427 組通過。分支推送後仍需四套 CI 驗證並按原核准流程發布。

## 階段四：LINE Webhook 分模組

以階段三 PR #159（`ebebfbcdddb061d7c7832af940977e8d5cc19b24`）為基準，四套 CI 已全數通過（Build #725、Database #603、LINE Webhook #565、Phone Reminder #66）。

- 原本 3,627 行 handler.ts 改為 10 行相容入口，將既有宣告分配至 22 個依領域管理的模組；nlpEngine.ts、production index.ts 保持不變。
- 123 個原始宣告（函式、常數、型別）逐項比對內容完全一致，僅調整模組匯入及匯出位置。9 個原始入口匯出保持完整，22 個模組無循環依賴。
- 保留 Webhook 簽章、私人對話限制、帳號與團隊查詢、事件租約、草稿清理、照片批次與原子帳務提交、LIFF 確認及原有 LINE reply-only 流程。不增加推播或業務功能。
- 新增 composition_test.ts，驗證公開匯出及實作引用；加入既有 LINE Webhook Check。
- 本機容器沒有 Deno，使用 Node TypeScript runtime 及已安裝的 Supabase SDK 執行相同的 LINE 測試（29 組、17 個子步驟，全部通過）。這是相容性回歸，不取代使用原版 Deno 與指定 SDK 的 GitHub CI。
- 本階段不更動正式 Supabase Edge Function、Migration、LINE 選單或 R2 資料；正式部署須另行核准。

## 階段五：跨團隊安全驗收（進行中）

以階段四 PR #160（`b0350ebd67f7a136d1510492abb5845cbf9b79a9`）為基準，四套 CI 通過（Build #726、Database #604、LINE Webhook #566、Phone Reminder #67）。

### 已執行的正式庫唯讀查核（2026-12-21）

- public 56 張資料表均啟用 RLS；沒有可讀取但未啟用 RLS 的 public 資料表，沒有暴露的非 security-invoker view；private、r2_private、workspace_private 沒有 anon/authenticated 的資料表 SELECT 授權。
- READ ONLY transaction 中模擬沒有成員資格的 authenticated subject，11 類核心資料（成員、工地、出勤、地點、支出、收款、薪資、報價、請款、照片、通知）可見筆數皆為 0，沒有團隊或平台權限。未建立正式測試帳號，未取出私人資料。
- 安全 advisor：14 個 RLS 無 policy 資訊項、65 個 authenticated 可執行 SECURITY DEFINER 函式警告、1 個外洩密碼防護警告。這不代表 65 個已證實漏洞；須逐個查權限與負面測試，不能直接撤銷正常業務所需的 RPC。
- 新增 CI 專用含正向資料控制的雙團隊矩陣：兩位老闆、兩位管理員、兩位師傅、停權及無團隊帳號，驗證 11 類資料的跨團隊讀取、老闆本團隊正向讀取與跨團隊工地修改阻擋；交易完成後 rollback。
- 增加網站錯誤 actor、錯誤團隊、前一工作階段登出傳輸失敗、通知清理失敗測試；R2 混合團隊批次與 LINE 草稿歸屬拒絕測試。測試不是正式手機登入或 R2 網路實驗。

### 第五階段續作：單一 Auth 候選機制
- PR #161 的 Build #727、Database #605、LINE #567、Phone #68 全部通過。
- 正式庫唯讀確認直接引用 auth.uid() 的 107 個應用函式與 38 條 RLS policy，並建立逐項引用清單及切換設計 [canonical-workspace-identity.md](canonical-workspace-identity.md)。
- 在隔離 CI 新增候選 SQL：開通團隊只新增業務 profile、同一 Auth account 各 session 固定團隊、角色/停權/撤權即時查核，並利用既有工地 RLS 和出勤 RPC 進行回滾式驗證。尚非正式 Migration，不更動網站或 LINE 的現行登入方式。
- Database #606 失敗於裸 PG17 缺少 auth.sessions。僅在既有空白 CI 容器建立五欄 Auth catalog fixture（不模擬真正的 Auth API）；Database #607 的候選步驟已通過，剩餘回歸待 CI。
- 新增候選 Edge session 發行協調程式與 5 組測試（本機相容測試通過），不接入 production index。DB 綁定同時確認並鎖定 source/fresh session，同一 session 不得重新綁定；新增過期 source、舊 session 重用與 metadata 偽造拒絕測試。
- 上一筆 #608、#730、#570、#71 全部通過；本輪新增候選 service-only 目標 preflight 及 Auth SDK 轉接層，使用 SDK + 模擬 HTTP 驗證（本機 4 組通過），阻擋錯誤 link/JWT、MFA 或未授權團隊、綁定失敗時 local revoke。未接入 production index 或建立真正 Auth session。
- #609、#731、#571、#72 全部通過。查核官方 SDK 說明後，移除有新增 Auth user 副作用風險的 magiclink 發行方案，候選改用既有帳號密碼重新驗證並查核 MFA factors；新版 SDK 模擬 HTTP 測試本機 4 組通過。新增 disposable local Supabase Auth CI job，試驗真正 Auth 發行、refresh、local revoke、錯密碼與 email 變更競爭；LINE #572 原 webhook 子 job 通過、真實 Auth job 容器啟動後登入失敗；修正隔離 CLI 設定以關閉全域 signup 而保留 email provider，新增真實註冊拒絕測試，待重跑。
- #611、#733、#573、#74 全部通過，真實 Auth 測試含三個子測試皆成功。擴大候選 DB 明確 allowlist 15 個業務函式與 21 條新增 RLS policy，驗證同一 Auth 的 A 老闆/B 師傅在收支、代墊、薪資、待辦、出勤更正、稽核的隔離及 B 老闆審核操作；保留歷史 Migration 與正式環境，待 CI。
- 尚須逐項移轉現有授權與 Edge Function，驗證完整 Auth/RPC 端到端、MFA/初始改密及 UI 切換體驗，完成 LINE、R2 及手機驗收後才可結案。

### 對外開放阻礙（不得提前標記完成）

1. `workspace-session` 目前為加入團隊建立獨立的內部 Auth actor；正式 `workspace_private.account_actors` 目前 0 筆，因此尚無觀察到的內部 actor 資料需移轉。此方案只有一組人類登入憑證，並非一人一個 Auth 身分。須改成 canonical Auth ID + 伺服器驗證的團隊成員與工作階段範圍，逐一處理 RLS/RPC、UI、通知及 R2；不能只讓客戶端任意選擇 organization_id。
2. LINE 透過 active profile 的唯一 line_user_id 決定團隊，尚不能代表跨團隊操作選擇。需明確驗證團隊、切換時不跨用草稿，網站與 LINE 的選擇規則一致且不影響單團隊使用者。
3. R2 簽名 URL 壽命為 300 秒，已發出的連結不會因團隊切換或停權立即失效；驗收需確認實際 bucket 未公開以及撤權後不能重新簽發，並確認可接受的舊連結有效窗口。
4. 實際 A 老闆、A/B 不同授權角色、停權及陌生帳號交叉登入，包含手機、舊頁籤、通知、R2 檔案與刪除、邀請上限、薪資/核銷/請款/出勤結算授權和 RPC。必須經核准使用合成帳號及測試檔案，不以正式團隊私人資料做測試。正式實測及全部 CI 通過前不開放外部團隊。

本階段不改正式資料、歷史 Migration 或部署，不開始付費備份資源。

## 後續階段及完成條件

| 階段 | 工作 | 驗收條件 | 狀態 |
|---|---|---|---|
| 1 | 盤點 | 確認引用、基準測試、風險 | 已完成盤點 |
| 2 | 退役網站假資料 | 測試隔離、型別檢查、完整回歸、產物驗證、CI | PR #158 四套 CI 通過；待發布 |
| 3 | Repository 拆分 | 依領域分模組；保留 API 與查詢鍵，驗證方法內容與回歸 | PR #159 四套 CI 通過；待發布 |
| 4 | LINE 拆分 | Webhook 簽章、租約、防重複、對話流程、安全與照片批次測試全數通過 | PR #160 四套 CI 通過；待發布 |
| 5 | 多團隊安全 | 實測老闆、管理員、師傅、停權成員、跨團隊及無成員資格帳號；覆蓋 RLS/RPC/R2/LINE/切換後快取 | 候選 Auth／React／MFA／LINE 團隊路由與 RLS/RPC 自動化驗收已推進；正式接合、實際 R2、裝置驗收及切換回復仍待完成（[驗收紀錄](canonical-workspace-identity.md)） |
| 6 | 備份及復原 | 定義 RPO/RTO、資料庫與附件獨立安全備份、保護部署設定、非正式環境實際還原演練 | 進行中：加密 DB 快照工具、PG17 canary、R2／Storage 獨立加密清冊與協調快照工具；完整應用 DB 復原 CI 閘門已通過（Database #648），R2 獨立空桶復原候選已通過四套 CI（SHA 1e5eef0）；正式快照、真實 R2 空桶及 managed Storage 復原仍待驗（[備份文件](backup-recovery.md)） |
| 7 | 團隊生命週期 | 驗證新團隊、邀請、停權、匯出、退出、解散與刪除；避免影響其他團隊及歷史帳務 | 進行中：邀請／加入、停權／啟用、退出、業務資料與 R2 附件匯出、唯一團隊退出／重入候選均已通過相關 CI；老闆解散申請、7 天等待及取消候選已通過四套 CI；service-only 有界刪除清冊候選已通過四套 CI；逐物件回執與續跑候選已通過四套 CI；R2 worker 租約與失敗續跑候選已通過四套 CI；原子資料庫清除、Auth 保留及最終稽核候選待 CI，正式備份證據、Migration 與接合仍待完成（[驗收紀錄](canonical-workspace-identity.md)） |
| 8 | 對外開放 | 隱私政策、服務條款、操作稽核、資源/異常監控、申請與刪除流程、完整驗收與發布批准 | 進行中：公開隱私政策／服務條款 v0.1 候選頁與完整待補清單；未收集同意、未完成營運者資料／保存期限／法律審查，團隊解散、申請刪除、異常監控及發布驗收仍待完成（[文件](privacy-terms-readiness.md)） |

## 固定原則

- 不增加新業務功能，不重寫已穩定流程；不擅自合併 main 或部署。
- 一人一個驗證身分，最多擁有及加入各一個團隊；三個團隊角色，敏感功能按團隊授權。
- 平台管理權限與團隊權限分離；禁止以平台身分任意查看私人帳務。
- 每團隊 2 GB 配額及 R2 存取控制需以正式環境驗收結果為準；不因本次重構改變儲存策略。
- Git 歷史不是業務資料備份；R2 儲存也不是獨立備份。備份成本、保留期限與復原方式應在階段六確認，未確認前不啟用付費資源。
- 歷史 Migration 維持原樣；新資料庫調整使用新 Migration。
- 每批變更需記錄精確 commit、實測結果、待查事項；正式切換後更新相關 release 文件。
