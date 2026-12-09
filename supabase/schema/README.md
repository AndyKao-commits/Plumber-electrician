# 工程管家｜現行資料庫結構基準

狀態：整理中，尚未成為可執行的獨立初始化基準。

## 原則

- 以正式資料庫 PostgreSQL 系統目錄的現行定義為來源，不匯出業務資料。
- 歷史 migrations 保留、不修改、不重播；正式部署仍沿用既有 Migration 流程。
- 此目錄是現行結構參考及後續 baseline 候選，不屬於自動執行的 migrations。
- 不在正式資料庫執行此目錄的 SQL，不重建正式資料庫。
- 新功能按業務分類建立獨立 Migration。

## 整理進度

| 模組 | 狀態 |
| --- | --- |
| inventory.json | 已擷取現行 47 張表及 151 個函式／程序簽章 |
| 01_accounts.sql | 已擷取帳號、組織、權限群組、額度設定及操作紀錄的表結構、約束、索引、RLS 政策及觸發器 |
| 02_projects.sql | 已擷取 8 張表的結構、約束、索引、RLS 政策及觸發器 |
| 03_attendance.sql | 已擷取 3 張表的結構、約束、索引、RLS 政策及觸發器 |
| 04_finance.sql | 已擷取 12 張表的結構、約束、索引、RLS 政策及觸發器 |
| 05_quotations.sql | 已擷取 8 張表的結構、約束、索引、RLS 政策及觸發器 |
| 06_payroll.sql | 已擷取 5 張表的結構、約束、索引、RLS 政策及觸發器 |
| 07_notifications.sql | 已擷取 3 張表的結構、約束、索引、RLS 政策及觸發器 |
| 08_line.sql | 已擷取 3 張表的結構、約束、索引、RLS 政策及觸發器 |
| 09_private.sql | 已擷取 6 張 private 交易輔助表 |
| 09_types_storage.sql | 已擷取 12 個 Enum、8 條 Storage RLS 政策 |
| 10–14_routines_*.sql | 已擷取 151 個函式／程序完整定義（18 private、133 public） |
| routine_inventory.json | 函式簽章、所有權、ACL、長度與來源 MD5 |
| security_inventory.json | 53 張表及欄位 ACL、schema ACL、預設 ACL、擴充功能及 Storage 政策 |
| platform_inventory.json | Storage bucket 設定、跨 schema app 觸發器、publication 與排程中繼資料、舊型別依賴清查 |
| 建立順序與等價驗證 | 待完成：由隔離 CI 驗證獨立安裝、授權及功能一致性 |

基準點：2026-12-09，正式 Migration 20261209202600_v11_retire_sync_and_push_outbox。

後續必須查驗自訂型別、擴充功能、序列、資料表與欄位屬性、函式及授權、Storage 政策、Supabase 管理物件與依賴。分類 SQL 中的外部依賴尚未完整整理，不可逐檔直接執行。完成後僅使用既有隔離 CI 驗證結構等價性、角色權限與回歸測試。未通過前不切換任何初始化或部署流程。

本目錄不保存業務資料或登入憑證；新增結構定義前仍需檢查敏感常數及環境特定設定。

## 第二階段核對

8 個分類檔案已包含全部 47 張 public 資料表，沒有重複。共 2096 行、297 條約束、127 條 public 表政策及 90 個表觸發器。跨 schema 政策、完整函式及 ACL 已接續擷取；建立順序、ACL 還原及等價性仍待驗證。此為現行結構參考，尚不可當作可執行的 baseline。

## 第三階段核對

共 151 個完整函式定義，來源簽章與 MD5 清單逐一配對；5 個函式 SQL 共 5,429 行。所有 47 張 public 表與 6 張 private 輔助表皆已分類擷取。現有 Storage bucket site-photos 為私有，大小上限及允許 MIME 類型已記錄；保留每日台北時間午夜自動下班排程。排程只記錄中繼資料，不擷取可能帶有憑證的命令。

另外發現舊 ERP 型別 purchase_mode、purchase_status、emergency_limit_event_type 在目前檢查範圍內均無欄位使用、外部型別依賴或函式文字引用。仍須查核程式碼及完整依賴；若確認可移除，以獨立 Migration 處理，不能從參考檔案直接刪掉並宣稱已清除正式資料庫。

## 下一階段：等價驗證

1. 補齊型別 ACL、必要物件屬性及資料庫物件依賴；確認完整參考檔與現行資料庫一致。
2. 建立僅限既有隔離 CI 的安裝順序及授權還原腳本：型別、表、主鍵與唯一約束、函式、外鍵、索引、觸發器、政策、ACL、Storage 配置及排程。
3. 對照歷史 Migration 在隔離 CI 的最終結果，執行完整結構及權限比較，再以現行基準獨立初始化、執行既有業務回歸。不得在正式環境重播歷史或初始化。
4. 未通過前，分類檔維持參考用途，不納入自動 Migration；保留既有正式部署方式。

## 第四階段：組裝候選與版本差異

- object_attributes.json：12 個型別的 ACL／所有權、53 張表的物理屬性、特殊欄位屬性及午夜自動下班排程命令比對結果（不保存命令）。
- supabase/tests/assemble-schema-baseline.mjs：依序組裝型別、表、函式、約束、索引、外鍵、RLS、觸發器、政策、個別物件 ACL 與 Storage bucket 設定。純檔案讀取，不連接資料庫。
- node supabase/tests/assemble-schema-baseline.mjs --check：檢查 53 張表、151 個函式的來源 MD5、304 個約束、90 個觸發器、135 條政策及授權解析。
- --emit-app-sql 與 --emit-storage-sql 分別輸出候選 SQL；尚非可部署或已驗證的初始化腳本。不得套用至正式資料庫。
- 正式 PostgreSQL 為 17.11；現行 Database Check 服務映像為 PostgreSQL 15.8。正式 ACL 包含 PG17 MAINTAIN 權限，因此不刪減權限以假裝等價。靜態檢查可先在既有 CI 執行；完整初始化需使用相容的 PostgreSQL 17 既有隔離 CI，並檢查 Supabase 管理 schema、預設 ACL、排程與功能回歸。
- 3 個無引用的舊 ERP 型別仍留在現行基準中，尚未執行正式刪除。待完成依賴及程式碼清查後使用獨立 Migration 移除，並重新擷取基準。

## 第五階段：獨立初始化與現行結構比對

- 原有 PostgreSQL 15 歷史升級 CI 保留；同一 Database Check workflow 增加短暫 PostgreSQL 17.12 隔離驗證工作（不建立任何額外長期測試環境）。正式資料庫 17.11 不變。
- initialize-schema-baseline.sh 只允許 GitHub Actions 本機隔離 service 且要求 application schema 為空。直接由現行分類 SQL 初始化，不重播歷史 Migration；不得用於正式環境。
- schema-baseline-fingerprint.sql 與 fingerprints.json：正式資料庫唯讀擷取 885 個物件的標準化校驗值，含 53 張表、304 個約束、138 個索引、135 條政策、151 個函式、12 個 Enum、2 個 Schema 及 90 個觸發器；表欄位、ACL 與 grantor、所有權、RLS、函式定義均納入相應校驗。
- compare-schema-fingerprints.mjs：逐項比對，缺少、多餘或變更即使 CI 失敗；不跳過 ACL 差異。
- 只有完整比對成功才進入既有業務回歸；目前待 CI 實際執行。預設 ACL、cron 排程及 Supabase 管理物件的完整平台等價仍須另行核對，不把此候選視為正式初始化器。
- 本輪未變更正式資料庫、任何歷史 Migration 或正式部署流程。

## PostgreSQL 17 前置修正

Database Check #362 確認原 PostgreSQL 15 回歸與新 Storage fixture 建立均通過；後續因一般 postgres 角色對 storage.buckets 沒有 DDL 所有權而失敗。修正後不再由應用角色修改 Storage 表，應用物件仍以 postgres 建立，Storage 政策與 bucket 設定以隔離容器內 supabase_admin 建立。新增獨立 preflight 步驟，檢查空應用 schema、PG17、Auth/Storage 物件、pgcrypto、角色、必要欄位、讀取／執行權限與 RLS。不降低既有權限比對標準、不改正式資料庫。不把 CI fixture 視為完整 Storage API 環境，仍須通過實際 CI。

## 獨立初始化首次通過（Database Check #367）

PostgreSQL 17 前置條件及獨立初始化已通過，885 個正式目錄校驗值全部相符（missing / unexpected / changed 均為空）。既有 PostgreSQL 15 歷史升級及業務回歸全部通過。

PG17 後續回歸在請款作廢與收款分配並行測試失敗：正式基準先由 guard_billing_allocation_target 拒絕已作廢文件，錯誤為「僅正式且未作廢的請款文件可分配收款」；另一個 v11_guard_payment_dependency 也存在，驗證同一案件、有效收款與正式請款。歷史 CI 測試原只接受後者的錯誤文字。測試修正僅接受兩條明確的拒絕訊息，仍要求交易確實等待、第二筆失敗及最終資料一致性；不更動正式函式或觸發器。最新修正待 CI 驗證。

額外發現 public.protect_purchase_approval_transition() 的正式函式仍存在，唯讀檢查未找到觸發器、pg_depend 外部引用或其他應用函式文字引用。與三個舊 ERP Enum 一併列為待清查及獨立 Migration 清除候選，不在本輪擅自修改正式資料庫。
