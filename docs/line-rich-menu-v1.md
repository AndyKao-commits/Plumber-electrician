# LINE 官方帳號與圖文選單

## 使用方式

| 身分 | 圖文選單 |
| --- | --- |
| 未綁定訪客 | 我要報修、我要詢價、其他詢問 |
| 師傅／主管 | 上傳照片、出勤打卡、紀錄地點、記帳、待辦事項、進入網站 |
| 老闆／管理員 | 工作頁及管理頁 |

訪客透過 LINE 提出需求，由人工回覆，不開放內部資料。訪客選單定義見 [line-visitor-rich-menu.json](line-visitor-rich-menu.json)。

綁定與解除綁定後同步角色選單；圖文選單僅為操作入口，實際權限由後端驗證。新帳號僅由網站管理員建立。

## 管理及設定

網站設定頁的 LINE 圖文選單管理支援訪客、共用工作頁、管理員工作頁及管理頁。訪客選單尺寸 2500 × 843，其餘 2500 × 1686。

管理頁包含申請審核、團隊出勤、工地管理、工程收支、報價管理及管理後台。雙頁使用 `admin_work`、`admin_manage` Alias 與 richmenuswitch。

LIFF 入口：

| 功能 | 路徑 | Vercel 環境變數 |
| --- | --- | --- |
| 出勤 | /liff/attendance | VITE_LIFF_ID_ATTENDANCE |
| 定位 | /liff/location | VITE_LIFF_ID_LOCATION |
| 記帳 | /liff/expense | VITE_LIFF_ID_EXPENSE |

共用 LIFF 備援為 `/liff`、`VITE_LIFF_ID`。LINE Login 綁定回呼為 `/line-bind-callback`。其他設定以 [.env.example](../.env.example) 及受保護的 Edge Function Secrets 為準。

## 配色與圖片

四種圖文選單圖片在 `assets/line-rich-menu/`：訪客、師傅／主管、管理員工作頁與管理頁。使用網站共用淺色系；圖片尺寸和點擊區域與既有設定一致。需由管理者在網站設定頁依序上傳四張 PNG，切頁 Alias 與已綁定使用者的選單由既有管理功能同步。圖片可以用 `python scripts/generate-line-rich-menu.py` 重新產生（需 Pillow 與 Noto Sans TC 字型）。

## 安全與維護

- LINE 維持 Reply-only，不主動推播。
- Webhook 驗證 LINE 簽章；憑證不得寫入 Git 或前端。
- 照片依工程與類型批次上傳，支援完成與取消；未完成流程依既有逾時規則處理。
- 僅在相關功能變更且取得授權時重新部署 Webhook 或調整正式選單。
- 維護後確認綁定、解除綁定、角色選單與受影響入口。
