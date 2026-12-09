# 工程管家

水電工程及施工團隊專用的內部管理系統，整合施工紀錄、行政作業與 LINE 官方帳號。

## 核心功能

- 工程案件、施工照片與施工回報
- 出勤打卡、施工地點與薪資
- 工程收支、代墊核銷與審核
- 報價、請款及文件匯出
- 個人待辦、團隊公告與通知
- 帳號及角色權限管理
- LINE 官方帳號與 LIFF 操作入口

## 使用原則

僅限授權成員使用；新帳號由網站管理員建立。系統僅支援連線操作，不提供離線寫入或自動補送。LINE 維持 Reply-only。客戶資料歸屬工程案件，材料採買直接登記支出。

## 技術架構

React、TypeScript、Vite、Vercel、Supabase、LINE Messaging API。

## 維護

使用 Node.js 22，依 `.env.example` 設定授權環境。不得將敏感憑證提交至 Git。

```bash
npm ci
npm run dev
npm test
npm run build
```

## 文件

- [系統與維護規範](docs/system-maintenance.md)
- [網站視覺規範](docs/brand-visual-system.md)
- [LINE 圖文選單](docs/line-rich-menu-v1.md)
- [資料庫結構與 Migration](supabase/schema/README.md)

本系統供內部團隊使用，不提供公開註冊或第三方部署服務。
