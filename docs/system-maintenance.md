# 系統與維護規範

## 系統架構

GitHub 管理原始碼，Vercel 部署網站及 API，Supabase 提供 PostgreSQL、Auth、Storage、RLS 與 Edge Functions。LINE 官方帳號透過 Webhook 和 LIFF 整合。

## 帳號及資料保護

- 老闆與管理員具最高管理權限；主管及師傅依現行授權範圍操作。
- 新帳號由網站管理員建立，不開放公開或匿名註冊。Hosted Auth 設定須與 `supabase/config.toml` 核對。
- 敏感操作由後端驗證，不以前端顯示作為授權依據。維持 RLS、RPC 權限及 Storage 隔離。
- 正式憑證存於受保護的環境變數或 Edge Function Secrets；Service Role Key 不得暴露於前端。
- LINE Webhook 必須驗證簽章並防止重複事件。

## 業務規則

- 工程使用唯一 ID 關聯資料；材料支出直接登記收支。
- 出勤不跨日，不自動扣除午休；GPS 僅作輔助紀錄。
- 收支、代墊與薪資遵守既有審核及原子交易規則；主管及師傅不得自行確認需管理者核准的款項。
- 永久刪除須驗證權限、預覽關聯影響、處理附件及稽核；工地刪除不得連帶刪除跨工地共用出勤及薪資資料。
- 網路中斷時停止業務操作，不離線寫入、不自動補送。
- LINE 維持 Reply-only；綁定及解除綁定應同步選單，不公開敏感業務資料。

## 部署及更新

1. 核對本次變更及授權範圍。
2. 通過 Build Check、Database Check、LINE Webhook Check。
3. 資料庫依 [現行結構基準與 Migration 規則](../supabase/schema/README.md) 核對 ledger，僅套用未執行的新 Migration。
4. 經授權部署網站；只有 LINE 相關變更才評估 Edge Function 部署。現有部署腳本位於 `scripts/`。
5. 確認正式環境登入、角色權限及受影響功能；必要時檢查 Webhook、附件存取與系統健康度。

## 環境設定

以根目錄 `.env.example`、Vercel 環境變數及 Supabase Edge Function Secrets 為準。LINE Channel Secret、Access Token 與 LINE Login Secret 不得寫入文件、前端或日誌。LINE Login 用於既有帳號綁定，保留現有登入及綁定流程。
