# 工程管家｜現行資料庫結構基準

狀態：精簡後基準已與正式資料庫核對一致（2026-12-09）。禁止在正式資料庫執行初始化腳本。

## 原則

- 以 2026-12-09 正式 PostgreSQL 17.11 現行目錄為來源，僅擷取結構，不匯出業務資料。
- 歷史 Migration 不修改、不在正式環境重播；現有資料原地保留，不重建資料庫。
- 分類 SQL 不位於 migrations，不會自動套用。正式部署仍以 Migration ledger 為準，不以基準重新初始化正式資料庫。
- 後續資料庫變更以獨立 Migration 處理。

## 精簡後的結構

| 模組 | 資料表 |
| --- | ---: |
| 01_accounts.sql | 5 |
| 02_projects.sql | 8 |
| 03_attendance.sql | 3 |
| 04_finance.sql | 12 |
| 05_quotations.sql | 8 |
| 06_payroll.sql | 5 |
| 07_notifications.sql | 3 |
| 08_line.sql | 3 |
| 09_private.sql | 6 |

另有 09_types_storage.sql（9 個 Enum、8 條 Storage 政策）、10–14_routines_*.sql（150 個函式）、inventory.json、routine_inventory.json、security_inventory.json、object_attributes.json、platform_inventory.json、fingerprints.json。

精簡基準共 881 個校驗物件：53 張表、304 個約束、138 個索引、135 條 RLS 政策、150 個函式、9 個 Enum、2 個 Schema、90 個觸發器。原始 885 個校驗物件已在 Database Check #367 通過獨立初始化；Database Check #369 通過完整業務回歸；Database Check #372 通過四個 ERP 殘留物件的程式碼引用檢查、RESTRICT 清除、剩餘 881 個物件等價比對及完整回歸。

本基準直接排除 purchase_mode、purchase_status、emergency_limit_event_type、protect_purchase_approval_transition()，不在新版初始化後再刪除。基準截止 Migration：20261209231400_v11_retire_erp_types_and_guard。已正式套用一次，校驗值 881/881 一致；53 張表逐表筆數均未變動（398 → 398）。

## 建立順序與隔離驗證

- assemble-schema-baseline.mjs --check：校驗來源函式 MD5、分類清單及授權解析；--emit-app-sql 和 --emit-storage-sql 分別組裝應用與 Storage DDL。純讀取檔案，無資料庫連線。
- initialize-schema-baseline.sh：限定 GitHub Actions localhost 空資料庫，前置檢查後由 PostgreSQL 17 隔離 service 初始化，保留正式 RLS、所有權及授權。管理型 Storage DDL 由隔離容器管理者執行，不修改正式權限。
- schema-baseline-fingerprint.sql / compare-schema-fingerprints.mjs：逐物件比對，任何缺少、多餘或變更皆失敗。
- verify-baseline-platform.sh：比對預設 ACL、application publication、跨 Schema 應用觸發器及每日台北午夜自動下班排程註冊；排程測試交易回滾，不建立持續執行的測試工作。
- 一般 Database Check 採 PostgreSQL 17 獨立初始化，再由 replay-post-baseline.sh 依版本只套用截止點之後的新 Migration，最後執行既有業務回歸。歷史 PostgreSQL 15 升級驗證僅在 workflow_dispatch 選取 replay_legacy 時執行，不屬於新版初始化流程。
- 新 Migration 一律使用大於基準截止點的唯一 14 位版本（YYYYMMDDHHMMSS），已套用的 Migration 不修改；維持 ledger 歷史。基準日後更新時須重新取得正式結構校驗值及核對截止點，不自行移除歷史。

正式資料庫為 17.11，隔離 CI 為 17.12。CI Storage fixture 是 SQL 層測試前置，不代表完整 Storage API 服務或真實 LINE／登入驗收。未建立新的長期測試環境。

## 結案核對

- Database Check #379、Build Check #473、LINE Webhook Check #313 全數通過；881 個物件獨立初始化、預設 ACL、排程註冊、完整業務回歸成功。
- 正式 Migration 20261209231400 已套用一次，僅刪除四個廢棄結構物件。MCP 自動版本號已在 SQL 完全一致後對齊 GitHub 檔名，未重播 SQL；正式 ledger 56 筆。
- 正式資料庫 881 個校驗值全部一致、53 張表筆數完全一致。這是結構及筆數核對，不是逐筆資料內容校驗；沒有搬移或刪除業務資料。
- 新版初始化流程已提交；最後一輪 CI 需確認預設初始化及截止點後 Migration 流程，通過後才合併 PR。
- 正式資料庫不重建、不重播歷史 Migration，真實 Storage API、LINE 與登入服務不在隔離 SQL 回歸的驗證範圍內。

## 歷史 SQL 退出主要目錄

基準截止前及截止點的 101 份 SQL 已從主要目錄移除，原始內容保留於 Git commit `d8b26fd9611deaaffd10ac39f130024345471c3d`。選擇性的歷史升級測試只在隔離 CI 由該固定版本取得檔案。正式 ledger 原樣保留。主要 migrations 目錄只接受截止點後的新版本。不得直接使用 supabase db push 或 migration repair 消除歷史差異；正式部署前須人工核對遠端 ledger、待部署 SQL 與相依關係，依既有授權流程僅套用未執行的新版本並確認 ledger。此切換不對正式資料庫執行任何 SQL。
