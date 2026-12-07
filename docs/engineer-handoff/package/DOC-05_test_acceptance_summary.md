# DOC-05 Test & Acceptance (summary rebuild)

Conversation declared ~76 tests / E2E cases. Exact Word list unavailable; mandatory E2E set:

| ID | Scenario |
|---|---|
| E2E-01 | Project create → work → close |
| E2E-02 | Purchase → inventory consume/cost |
| E2E-03 | Emergency purchase continuous quota |
| E2E-04 | Quote → change orders → payments |
| E2E-05 | Repair → warranty → close |
| E2E-06 | Overnight shift + site switches |
| E2E-07 | Offline report/photo resubmit idempotency |
| E2E-08 | Permission revoke + cross-org denial |

Also required before go-live: backup restore drill evidence for RPO 1h / RTO 4h.

## V1.1 發布驗收增補（2026-12-07，Draft PR #123）

下列為現行 V1.1 口徑；歷史 E2E-06、E2E-07 的跨日及離線補送規格已由現行規格取代。禁止跨日打卡與離線業務操作，禁止復線自動補送、失敗寫入自動重試；歷史資料不得刪除。

已驗證基準：第 68 筆 `a9ef7265b805fd0b43399253e570b225594109d5`。Build #273（77 檔／299 案例）、Database #183、LINE Webhook #113 全數成功。生成 Service Worker：9 靜態預快取，無 runtime routes，Manifest 存在。第 67 筆案件並行交易及回滾測試已通過。以上僅為隔離 CI 證據，不代表正式環境實機驗收。

| 驗收項目 | 驗收方式 | 目前狀態 |
|---|---|---|
| 管理員／同等管理員自審與帳務、薪資 | 隔離 DB、網站實機 | CI 已有覆蓋；實機待驗 |
| 主管、師傅、個別授權、未登入、跨組織 | RLS/RPC 隔離 DB、網站與 LINE 實機 | CI 已有覆蓋；實機待驗 |
| 案件改名／地址／客戶資料與歷史快照 | DB、網站 | CI 已通過；實機待驗 |
| 有附件及歷史文件的案件 | 確認結案封存，永久刪除拒絕 | CI 已有覆蓋；業務限制待 Owner 確認 |
| 收支新增暫存地點／附件／正式寫入期間斷線 | 模擬斷線後復線，確認原操作不續送 | 本輪新增防護，CI 待驗 |
| 網站及 LIFF GPS 中斷、手動重做 | 自動化與手機實機 | 第 68 筆 CI 通過；實機待驗 |
| 正式環境設定、LINE 登入及圖文選單 | 隔離環境、手機 LINE | CI 部分覆蓋；實機待驗 |
| 上傳後斷線、附件未建立 metadata | 確認不續送、管理員人工確認殘留附件 | 本輪新增防護；待驗 |
| 全站手機、桌面、LINE 真實操作 | M01–M18 驗收、角色矩陣、錯誤及斷線狀態 | 待實機 |
| 回復及備份演練 | 隔離環境演練、核對既有資料及遷移順序 | 待驗 |

目前階段：13/15（86.7%）。Online-only 最終清查尚待本輪 CI 與其餘多步驟寫入稽核，不得提前標記 14/15。正式發布須確認所有 CI、實機驗收、資料備份與回復、正式環境 migration 相容性以及 PR #120/#123 重疊範圍；不得直接合併 main 或套用正式資料庫。

### 第 69 筆驗證及第 70 筆增補

已確認 `3f0524d2f31e4e052561c22bc98130a0a81e14bc`：Build #274（77 檔／300 案例）、Database #184、LINE #114 均通過；隔離 DB 角色授權與四類並行交易皆成功，SW 仍為 9 靜態預快取。第 70 筆新增 Repository 層附件及收支中斷測試、打卡查詢與 GPS 斷線防護、自動日薪批次與保固通知停止後續寫入；待新 SHA CI。

尚未結案：工地成員權限先刪除再新增、工地指派與地點歷史分開寫入、照片刪除跨 Storage/DB 交易、其餘多段寫入及通知稽核仍須核對，不得標記 Online-only 14/15。保留既有跨日自動下班及線上日薪／保固自動業務，不改為離線補送。實機手機、桌面、LINE 與正式備份回復仍待驗，不得宣稱正式發布完成。

### 第 70 筆驗證及第 71 筆增補

第 70 筆 `81b7c95109d3cfb41d57ea38a622afc9bce71ba5`：Build #275（78 檔／305 案例）、Database #185、LINE #115 全數通過；9 靜態預快取不變。第 71 筆新增工地成員原子更新、網站與 LINE 工地指派及到訪歷史原子交易，隔離測試覆蓋管理員／同等管理員／主管／師傅／未登入授權邊界、跨組織與後段失敗回滾。新 SHA CI 待驗。

照片刪除目前為 Storage remove 後刪除 metadata，跨服務無法宣稱同一 DB 交易；斷線或後段失敗可能留下缺少檔案的歷史 metadata，須設計明確人工確認與安全修復，不可自動重試或直接刪除 storage.objects。通知／稽核及其餘多段寫入仍須完成清查。進度維持 13/15，不得宣告 Online-only 完成。實機及正式備份回復未驗證。

### 第 71 筆驗證及第 72 筆增補

第 71 筆 `c79b4c929bf3a21c248d6db105d219fbf8679c48`：Build #276（78 檔／305 案例）、Database #186、LINE #116 全通過；原子化工地權限及到訪測試成功。第 72 筆加入照片刪除確認協定：先記錄線上人工刪除意圖，Storage API 刪除檔案，再由 RPC 檢查 Storage catalog 並在同一交易刪除 metadata 與寫入稽核。失敗保留 metadata，無自動補送；歷史施工回報關聯／財務附件拒絕刪除。此限制為資料保護新增，正式發布前須 Owner 確認。Storage 實體檔案操作不是 DB 原子交易，須另外實機驗證。既有工地 ACL 查詢錯誤改為拒絕操作；通知共用連線防護，維持 reply-only。新 SHA CI 待驗。其餘稽核完整性、LINE 草稿附件清理及多步驟寫入仍須確認，維持 13/15。

### 第 72 筆驗證及第 73 筆增補

第 72 筆 `feae320a16628ddfabaf751235cbf94b2310491b`：Build #277（79 檔／309 案例）、Database #187、LINE #117 全通過，照片刪除人工確認測試成功。第 73 筆：LINE 草稿清理改由 service_role 專用 RPC 核對批次、組織、所有者、正式帳務及施工回報引用；只清理未正式引用的 pending 照片，記錄刪除意圖，Storage API 後確認 catalog，再以交易刪除 metadata 與稽核。舊草稿缺批次識別時停止清理，保留資料。新增正式附件關聯防護（僅新建或變更的非空路徑；既有歷史不重寫），並拒絕審核門檻查詢失敗後以預設值寫入。新增 LINE mock 與隔離 DB 測試，待新 SHA CI。

尚未完成：正式帳務送出與 LINE 草稿 finalize 分開交易可能重複提交；多筆收據僅第一張正式關聯之既有規則須確認；部分前端 audit_logs 寫入仍在正式業務提交後執行（不可將稽核失敗視為業務未提交）；過期草稿被動清理及其他多步驟路徑仍需核對。不得宣稱 14/15，正式 Storage 實機與角色驗收待完成。

### 第 73 筆驗證及第 74 筆增補

第 73 筆 `cdcccbe8dc8f32170888734b2e5ccbd0a5adf099`：Build #278（79 檔／309 案例）、Database #188、LINE #118 全通過。第 74 筆：LINE 記帳由 service_role 專用 RPC 鎖定草稿、驗證綁定身分與工地授權、讀取審核門檻、建立正式帳務、附件批次保護、通知、稽核與完成草稿，全部同一 DB 交易。重複確認同一草稿回傳已保存的結果。確認按鈕綁定草稿 ID，避免舊按鈕送出新草稿。確認階段文字取消改走安全清理。歷史草稿無法判定是否曾提交，部署前既有草稿拒絕直接送出並要求管理員核對；不改寫歷史。新批次所有附件受帳務證據保護，第一張仍為現行主要關聯，其他附件顯示方式待 Owner 決定。待新 SHA CI；既有其他業務的非原子稽核、多階段操作、實機 Storage 與角色驗收仍待完成，維持 13/15。

### 第 74 筆驗證及第 75 筆增補

第 74 筆 `f5420e66b5865cead8fd87cabc5b1b7bb1129b12`：Build #279（79 檔／309 案例）、Database #189、LINE #119 全通過；Atomic LINE cash submission and rollback 實際執行成功。第 75 筆：網站及 LIFF 正式支出、收款、代墊新增／異動／刪除的 authenticated 寫入與 invoker 核銷交易由 DB trigger 同交易記錄稽核；移除十個 Repository 方法的第二段稽核寫入，已由 definer RPC 記錄的操作不重複。支出審核／取消、收款關聯報價增加狀態比對，永久刪除維持既有作廢限制且確認實際影響資料。AuditPage 查詢及 RLS 限有效管理員，新增稽核限制 actor_id=auth.uid()。既有非原子稽核暫保持 best-effort，失敗記錄警告、不補送、不將已完成業務誤報失敗。新 SHA CI 待驗。

未結案：其他薪資、帳號權限、設定、待辦之非原子稽核與直接 API 路徑仍需逐項核對；查明 LINE 過期草稿被動清理與已開始刪除意圖的處理、實機 Storage 及角色驗收未完成。維持 13/15，不得宣告 Online-only 最終通過。

### 第 75 筆驗證及第 76 筆增補

第 75 筆 `5a14c5827ffe39edaddeedc7b1ac2124ed374385`：Build #280（79 檔／309 案例）、Database #190、LINE #120 全通過；Atomic authenticated field finance audit 實際執行成功。第 76 筆針對真正多段業務寫入：薪資設定與個人薪資類型同步、已確認／已支付薪資更正與更正歷史，改由資料庫 RPC 交易處理，含稽核與角色驗證。薪資項目／付款直接 authenticated 寫入的稽核同交易完成；已確認薪資內容直接更新受限，原薪資單快照與月份交易鎖保留。新 SHA CI 待驗。

驗收範圍界線：Online-only 只判定無離線業務寫入、草稿佇列補送、恢復連線重播、失敗自動重試及斷線後繼續原業務。其他稽核完整性與原子化問題屬最終全站驗收，除非發現實際離線重播或安全阻擋，不以無限擴充稽核要求延後 Online-only。仍須完成 Online-only 最終清查及隔離實測，正式裝置/Storage/角色人工驗收待做；維持 13/15。

### 第 76 筆驗證及第 77 筆增補

第 76 筆 `67605da2373193907ad30b3ee1b0527a9105f495`：Build #281 的單元測試 308/309 通過，失敗為 salaryWriteGuards.repository.test.ts 仍要求已移至 DB trigger 的舊前端 appendAuditLog；LINE #121 通過；Database #191 的薪資設定、更正回滾及薪資並行測試已通過，最後整體結果須另查。第 77 筆修正舊測試預期（仍保留明確缺欄位相容與未知寫入結果不得重試的測試），出勤有寫入副作用之查詢不得暫停、重試、重連或 focus 重跑；薪資批次確認／發放和設定排序多階段操作共用中斷 guard。斷線後停止尚未處理成員並提示重新確認，不自動補送。日薪生成及跨日自動下班等既定業務規則不取消；一般唯讀查詢仍可更新。新增連線回復與批次中斷測試。新 SHA CI 待驗。

第 14 階段驗收須以最新 SHA 的三套 CI、歷史離線資料只讀、無重連重播、失敗不重試及跨步驟中斷測試為依據。排序目前仍是兩次寫入（已阻擋斷線後續送，整體原子性歸第 15 階段）；未完成正式環境 Storage、真實手機及角色人工驗收，不得宣告正式發布。

### 第 77 筆驗證：第 14 階段開發驗收完成（93.3%）

基準 SHA `f2c5f7a232a2023c532c3bb94198e68f4ebf7f56`；Build #282、Database #192、LINE #122 全數成功。79 檔／311 案例，掃描 238 個 tracked source files；SW 9 靜態預快取，無 runtime routes，manifest 存在。第 76 筆 Database #191 最終成功；第 77 筆已修復過時測試。已清查之 Online-only 操作及自動化驗收通過，第 14 階段完成。人工實機連線中斷驗收屬第 15 階段，不宣稱所有路徑已由真實瀏覽器驗證。

### 第 78 筆增補：第 15 階段開始

支出分類排序改為一次 RPC，鎖定同組織兩筆分類，核對畫面舊順序，交換及稽核同交易，前端防重複點擊；兩筆順序相同時停止而不自動重編其他分類，既有資料不變。新增角色與失敗回滾測試，待本次 SHA CI。最後驗收以 [V1.1 release gate](V11_release_gate.md) 為集中清單，保留所有歷史驗收紀錄。第 15 階段未完成，仍為 Draft PR；禁止正式環境變更。
