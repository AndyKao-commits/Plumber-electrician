# 工程管家｜Construction Management System

專為水電工程及施工團隊打造的內部管理系統，整合現場施工、工程帳務、人員管理及 LINE 官方帳號，讓工作紀錄與行政作業集中於同一平台。

![React](https://img.shields.io/badge/React-19-17303D)
![TypeScript](https://img.shields.io/badge/TypeScript-1F7A74)
![Supabase](https://img.shields.io/badge/Database-Supabase-1F7A74)
![Vercel](https://img.shields.io/badge/Deployment-Vercel-17303D)

## 手機操作介面

以下為依正式系統實機畫面重製的手機展示圖；已移除姓名、客戶及工地地址，畫面數字僅供示意。

![工程管家：首頁、工程案件及收支管理](docs/screenshots/daily-work.svg)

![工程管家：核銷、出勤及更多功能](docs/screenshots/team-management.svg)

## 系統功能

| 功能 | 說明 |
| --- | --- |
| 首頁總覽 | 集中查看工作入口、待辦事項及團隊公告。 |
| 工程管理 | 建立工程案件、管理客戶與施工地點，整合案件相關紀錄。 |
| 施工照片與回報 | 上傳多張施工照片，依工程案件整理施工紀錄及報告。 |
| 出勤與地點 | 上下班打卡、GPS 輔助地點紀錄及出勤管理。 |
| 工程收支 | 紀錄收入、支出與員工代墊，依權限進行審核及核銷。 |
| 報價與請款 | 依工程建立報價、管理細項、請款及匯出文件。 |
| 薪資管理 | 管理薪資資料，成員依權限查看個人紀錄。 |
| 待辦與公告 | 管理個人待辦、團隊公告及站內通知。 |
| 帳號與權限 | 管理團隊成員，依角色限制資料存取及操作。 |
| LINE 官方帳號 | 整合照片、打卡、定位、記帳、待辦及網站入口。 |

## 使用方式

系統採手機優先的響應式設計，支援手機、平板及桌面瀏覽器。內部成員透過網站登入，並可綁定既有帳號使用 LINE 功能。

- **團隊老闆：** 管理團隊、成員及授權。
- **管理員與師傅：** 依團隊老闆指派的權限處理工程、出勤、收支及其他工作。
- **LINE 訪客：** 透過官方帳號提出報修、詢價或其他需求，由人工回覆。

新帳號由具權限的管理者建立，不開放公開註冊；既有帳號可依團隊規則建立或受邀加入團隊。系統僅支援連線操作，不離線寫入或自動補送；LINE 維持 Reply-only。

## 技術架構

| 技術 | 用途 |
| --- | --- |
| React / TypeScript / Vite | 網站介面及應用程式 |
| Vercel | 網站及 API 部署 |
| Supabase | PostgreSQL、Auth、個人背景 Storage、RLS 及 Edge Functions |
| Cloudflare R2 | 工地照片、收據及簽收附件（每團隊 2 GB） |
| LINE Messaging API / LIFF | 官方帳號及行動操作入口 |
| GitHub Actions | 建置、資料庫及 Webhook 驗證 |

## 維護文件

- [系統與維護規範](docs/system-maintenance.md)
- [網站視覺規範](docs/brand-visual-system.md)
- [LINE 官方帳號與圖文選單](docs/line-rich-menu-v1.md)
- [團隊工作區與對外開放驗收](docs/workspace-capabilities-release.md)
- [R2 正式遷移紀錄](docs/r2-migration.md) / [傳輸及維護規範](docs/r2-transport-rollout.md)
- [資料庫結構與 Migration](supabase/schema/README.md)

本機維護使用 Node.js 22，依 `.env.example` 設定授權環境：

```bash
npm ci
npm run dev
npm test
npm run build
```

本系統供內部團隊使用，不提供公開註冊或第三方部署服務。敏感憑證及業務資料不得提交至 Git。
