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
