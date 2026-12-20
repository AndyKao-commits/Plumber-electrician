# R2 團隊附件遷移紀錄

**正式切換已完成（2026-12-21，台灣時間）。** 團隊工地照片、支出憑證與收款簽收附件的正式儲存來源為 Cloudflare R2。個人首頁背景仍在 Supabase 的私有 `personal-workspace-covers`，不在這次遷移範圍。

## 正式驗收紀錄

- PR [#156](https://github.com/AndyKao-commits/Plumber-electrician/pull/156) 已合併，Build、Database、LINE Webhook、Phone Reminder 四套 CI 通過。
- 正式 migration `r2_final_provider_cutover` 已套用；資料庫模式為 `r2`。
- 五份舊檔共 469,699 bytes，逐份核對來源與 R2 完整內容 SHA-256；確認 R2 資料後透過 Storage API 移除五份來源，並再次確認 R2 內容及來源目錄為空。
- 三份有業務關聯的附件已確認可由授權帳號取得 R2 locator；另兩份無業務紀錄的檔案保留在私有 R2 並計入容量，不補造歸屬、不任意刪除。
- Vercel 正式部署 READY、LINE Webhook v55 ACTIVE；遷移專用臨時 API 已停用，原短效憑證驗證回傳 401。
- 本次文件核查再次確認：正式模式仍為 `r2`、Supabase `site-photos` 物件數為 0、五份有效遷移副本仍共 469,699 bytes。以上為核查當時的數字，並非未來固定值。

## 仍需實機驗收

自動化測試、先前合成物件的 R2 寫入／讀取／刪除驗證及正式舊檔遷移已完成。尚未用真實員工帳號新增業務附件；外部團隊開放前須由授權帳號實際驗證網頁與 LINE 上傳、舊檔／新檔檢視、收支憑證、刪除、容量顯示及跨團隊隔離，避免污染正式帳務。

## 歷史階段（已完成）

1. 後端憑證及私有 R2 連線驗證。
2. 共用原子配額 ledger、保留／確認流程與併發測試。
3. 舊檔逐份複製、完整雜湊與不可變來源證據。
4. Provider-aware 業務目錄及權限驗證；保留原邏輯路徑與資料關聯。
5. 受驗證的網頁／LINE 傳輸、讀取及刪除。
6. 凍結舊寫入、啟用遷移別名、逐份移除已驗證來源、開啟正式 R2 寫入。

歷史 migration 保留，不重播。現行架構、配額、例外處理及交接規則以 [R2 正式傳輸規範](r2-transport-rollout.md) 為準。不得為了重做遷移而重新啟用臨時工具，或改回已退休的舊來源。
