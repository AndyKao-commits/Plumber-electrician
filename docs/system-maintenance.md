# 系統與維護規範

## 系統架構

GitHub 管理原始碼，Vercel 部署網站及 API，Supabase 提供 PostgreSQL、Auth、RLS 與 Edge Functions，並保留個人首頁背景的私有 Storage；Cloudflare R2 為工地照片、收據與簽收附件的正式儲存來源。見 [R2 正式傳輸規範](r2-transport-rollout.md)。LINE 官方帳號透過 Webhook 和 LIFF 整合。

## 帳號及資料保護

- 團隊角色為團隊老闆、管理員、師傅；薪資、核銷、請款、出勤結算按團隊老闆及其指派授權控制。平台管理權限與團隊權限分開。
- 新帳號由具權限的管理者建立，不開放公開或匿名註冊；既有登入帳號可依規則受邀加入或建立團隊。Hosted Auth 設定須與 `supabase/config.toml` 核對。
- 敏感操作由後端驗證，不以前端顯示作為授權依據。維持 RLS、RPC 權限及 Storage 隔離。
- 正式憑證存於受保護的環境變數或 Edge Function Secrets；Service Role Key 不得暴露於前端。
- LINE Webhook 必須驗證簽章並防止重複事件。

## 業務規則

- 工程使用唯一 ID 關聯資料；材料支出直接登記收支。
- 出勤不跨日，不自動扣除午休；GPS 僅作輔助紀錄。
- 收支、代墊與薪資遵守既有審核及原子交易規則；未取得相應核准權限的成員不得自行確認需管理者核准的款項。
- 永久刪除須驗證權限、預覽關聯影響、處理附件及稽核；工地刪除不得連帶刪除跨工地共用出勤及薪資資料。
- 網路中斷時停止業務操作，不離線寫入、不自動補送。
- LINE 維持 Reply-only；綁定及解除綁定應同步選單，不公開敏感業務資料。

## 部署及更新

1. 核對本次變更及授權範圍。
2. 通過 Build Check、Database Check、LINE Webhook Check 及 Phone Reminder Check。
3. 資料庫依 [現行結構基準與 Migration 規則](../supabase/schema/README.md) 核對 ledger，僅套用未執行的新 Migration。
4. 經授權部署網站；依實際變更同步相關 Edge Function，不部署無關服務。現有部署腳本位於 `scripts/`。
5. 確認正式環境登入、角色權限及受影響功能；必要時檢查 Webhook、附件存取與系統健康度。
6. 同步 README 與 docs：分別記載合併、正式部署、正式資料切換及實機驗收狀態，附驗證日期及 PR／migration 依據；清除已失效的暫時開關說明，保留歷史事實。未完成的驗收不得寫成完成。

## 環境設定

以根目錄 `.env.example`、Vercel 環境變數及 Supabase Edge Function Secrets 為準。LINE Channel Secret、Access Token 與 LINE Login Secret 不得寫入文件、前端或日誌。LINE Login 用於既有帳號綁定，保留現有登入及綁定流程。

## 對外開放前的維護要求

目前正式部署供內部使用；[工作區整合狀態](workspace-capabilities-release.md) 記錄尚待實際跨團隊驗收的項目。獨立資料備份與復原演練、資料匯出／刪除及團隊退出流程、隱私政策與服務條款須於對外開放前確認，不應將 GitHub 原始碼、R2 主儲存或 CI 視為業務資料備份。
