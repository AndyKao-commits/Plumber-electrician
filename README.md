# 工程管家（Plumber-electrician）

水電工程行管理系統：工程與施工、人員與出勤、財務與報價、日常協作。客戶資料屬於工程案件，購買材料直接記支出，不使用進階 ERP。

規劃來源：

- [對話 1](https://chatgpt.com/share/6af27b2e-31d8-83ee-9de3-c8287529caeb)
- [對話 2](https://chatgpt.com/share/6af28019-cfd0-83ec-bf49-738de06277ea)
- [對話 3](https://chatgpt.com/share/6af28a57-0b70-83ee-8496-f50778494099)（規劃結束／工程交付文件）

工程交付包（重建）：`docs/engineer-handoff/`  
規劃已結束擴充；正式開發需明確授權。

## V1.1 固定決策

- 工程案件直接包含客戶資料；不建立採購、材料庫存、零用金、獨立客戶或維修管理。
- 出勤與薪資為獨立個人紀錄，工地僅作地點關聯。
- Online-only、Reply-only；既有 LINE 行為維持，不另擴充。
- 新帳號僅由網站後台管理員開通；出勤不跨日，午休不自動扣除。

## 本機啟動

```bash
npm install
npm run dev
```

示範帳號：老闆、師傅阿明、師傅阿強。

## 接上 Supabase

專案：`https://rhpzvqvkmllbdtkpouwn.supabase.co`

1. 在 Cursor Secrets 填入 `SUPABASE_ANON_KEY`（或本機 `.env.local` 的 `VITE_SUPABASE_ANON_KEY`）
2. **舊版 apply/schema/seed 安裝入口已移除。** 正式環境僅依實際 migration ledger 審核並依序套用尚未部署的 V1.1 候選；不得重播舊版 migration。
3. 既有帳號保留；新增成員一律由網站管理員後台開通
4. 重啟 `npm run dev` → 登入頁改為 Email／密碼

新版現行結構基準見 [`supabase/schema/README.md`](supabase/schema/README.md)：一般 Database Check 直接初始化已核對的 881 個物件，再套用基準截止點之後的新 Migration；舊 Migration 僅保留歷史及選擇性的隔離升級測試用途。不得用初始化腳本重建正式資料庫。

詳見 `docs/engineer-handoff/supabase-setup.md`。

## 開發策略

全部主要功能完成並整合測試後，才正式交給團隊使用。目前為可操作的規格落地基礎，不是完整正式上線版。
