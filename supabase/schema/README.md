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
| 02_projects.sql | 待擷取 |
| 03_attendance.sql | 待擷取 |
| 04_finance.sql | 待擷取 |
| 05_quotations.sql | 待擷取 |
| 06_payroll.sql | 待擷取 |
| 07_notifications.sql | 待擷取 |
| 08_line.sql | 待擷取 |
| 09_security.sql | 待擷取：函式完整定義、ACL、跨 schema 政策、依賴與建立順序 |

基準點：2026-12-09，正式 Migration 20261209202600_v11_retire_sync_and_push_outbox。

後續必須查驗自訂型別、擴充功能、序列、資料表與欄位屬性、函式及授權、Storage 政策、Supabase 管理物件與依賴。分類 SQL 中的外部依賴尚未完整整理，不可逐檔直接執行。完成後僅使用既有隔離 CI 驗證結構等價性、角色權限與回歸測試。未通過前不切換任何初始化或部署流程。

本目錄不保存業務資料或登入憑證；新增結構定義前仍需檢查敏感常數及環境特定設定。
