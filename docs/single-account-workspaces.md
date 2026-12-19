# 一人一個 Auth 帳號：跨團隊架構改造

狀態：第一階段草稿，尚未切換正式系統。禁止單獨發布 Migration 或開啟新 provisioning RPC。

## 目標

- 一位使用者僅擁有一個 Supabase Auth user ID、一組帳密。
- 一個自有團隊 ＋ 一個加入團隊；團隊角色與功能權限各自獨立。
- 保留每個團隊的既有業務 profile ID 作為成員紀錄。這些紀錄不是 Auth 帳號，不需要電子郵件、密碼或額外登入。
- 不擴大公開註冊、不重播舊 Migration、不修改既有出勤、薪資、報價和照片歷史。
- 同一帳號可有多個登入 session，切換只建立同一 Auth 帳號的新 session；每個 session 的團隊固定，禁止重綁。舊請求不會因切換而寫入新團隊。

## 安全邊界

- 使用 Supabase 已驗證的 JWT sub / session_id；不信任 browser 任意送出的團隊 header、user_metadata、profile ID。
- 驗證 Auth session 仍存在、user_id 相符、未過期，並重新檢查有效成員資格與角色。
- 只有後端可在新 session token 交付瀏覽器前寫入不可變的團隊綁定；舊 session 不更改，撤銷或停用時必須拒絕而非落回預設隊伍。
- 新團隊只插入 membership 與 team profile，不建立 Auth 身分。
- 個人背景、帳密與個人帳號的操作依 canonical Auth ID；薪資、出勤、照片路徑、通知、核銷、請款、LINE 成員角色依團隊 actor ID。
- 服務端管理員操作必須先驗證呼叫者的 Auth session 並解析團隊 actor，不允許使用 client 傳入的角色或 user ID 作為授權依據。
- 若未來啟用 MFA，切換必須保留同等驗證強度；不應透過 magic link 降低驗證強度。切換尚未整合，禁止直接接入正式站。

## 正式環境唯讀盤點（2026-12-19）

發布前資料：1 個組織、6 筆成員資格，0 個已建立的額外驗證 actor。
104 個應用 routine、38 條 RLS policies（含一條 Storage）直接引用 auth.uid()。
另有 web_push_subscriptions.user_id 使用 auth.uid() 為預設值。
沒有直接使用 auth.uid() 的現有應用 view 或 CHECK constraint。

## 次階段必須逐項完成

1. 逐一分類上述現有 routine/policy：真正的個人 Auth 操作繼續用 auth.uid()；團隊業務操作改用 workspace_session_actor_id()。不得全庫盲目取代，保留函式簽章、ACL、SECURITY 語意及歷史 Migration。
2. 修改 Storage、通知預設值、照片索引與路徑比對，實際驗證由原帳號簽發的 JWT 可在另一隊存取且不可跨隊。
3. 修改所有 Edge Functions：admin-create-member、admin-delete-member、line-unbind、line-rich-menu-admin、line-sync-rich-menu、web-push-events、workspace-session 等，確保 service role 查詢使用經驗證的團隊 actor。LINE webhook 本身仍採 per-team profile 綁定。
4. 新 workspace-session 只由原帳號產生新 session；在 server 內驗證 token、綁定新 session，驗證失敗不回傳 token。前端以新的 tab-local client 接收 tokens，驗證 actor 與 organization 後完整 reload。移除額外 Auth createUser 路徑。
5. 前端 getCurrentUser/身份確認改用解析出的 actor，而非 Auth UID 直取 profile；密碼仍由原 Auth 帳號管理。既有封閉註冊維持。
6. 完成 A 老闆/B 師傅、兩 session 併發、偽造 session/組織、失效 session、停用單一成員資格、邀請重複及上限、封閉註冊、個人背景、打卡/薪資/收支/報價/照片/推播/LINE 全站驗收。
7. 重新查詢正式資料：若期間已建立額外 Auth 身分，先制定保留業務歷史、撤銷 session 和轉移 Storage ownership 的安全移轉，不可直接刪 Auth user。不得在驗收前部署。

## 階段 1 實作

只增加 private session scope、帳號/成員資格解析、服務端新 session 綁定與不建立 Auth user 的 membership provision。正式站舊的 RLS、RPC、前端及 Edge Function 流程尚未改用此基礎；測試只證明新基礎的權限與身分路由，不能宣稱業務功能已遷移。
