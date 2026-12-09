# 現行資料庫結構基準

本目錄為 PostgreSQL 17 應用結構基準，不含業務資料，不是正式環境安裝或重建腳本。

## 結構及版本

- 分類 SQL、inventory 與 fingerprints 共同描述現行基準。
- 基準截止 Migration：`20261209231400_v11_retire_erp_types_and_guard`。
- 基準涵蓋 881 個校驗物件：53 張表、304 個約束、138 個索引、135 條 RLS 政策、150 個函式、9 個 Enum、2 個 Schema、90 個觸發器。截止點後的變更以新 Migration 為準。
- 分類 SQL 不在 migrations 目錄，不會自動套用。

## 正式部署規則

- 保留正式資料及 Migration ledger，不重建、不重播已執行 SQL。
- 新 Migration 使用大於基準截止點的唯一 14 位版本（YYYYMMDDHHMMSS）。
- 正式部署前核對 ledger、待部署 SQL 及相依關係，依授權僅執行尚未套用的新版本。
- 不直接使用 supabase db push 或 migration repair 消除歷史差異。
- 基準更新須重新核對正式結構校驗值與截止點。

## CI 驗證

- `assemble-schema-baseline.mjs --check`：驗證分類、函式與授權；可組裝應用及 Storage DDL。
- `initialize-schema-baseline.sh`：僅限 GitHub Actions localhost 空資料庫初始化。
- `schema-baseline-fingerprint.sql` 與 `compare-schema-fingerprints.mjs`：逐物件比對。
- `verify-baseline-platform.sh`：核對 ACL、publication、觸發器及自動下班排程。
- `replay-post-baseline.sh`：僅套用基準截止點之後的新 Migration，再執行業務回歸。

歷史 SQL 保留於 Git commit `d8b26fd9611deaaffd10ac39f130024345471c3d`，供選擇性的隔離歷史升級測試使用，不得在正式環境重播。CI Storage fixture 僅提供 SQL 層驗證，不代表真實 Storage、LINE 或登入服務驗收。
