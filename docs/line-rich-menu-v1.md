# LINE 圖文選單（V1 · LIFF）

上排：上傳照片｜出勤打卡｜紀錄地點  
下排：記帳｜待辦事項｜開啟網站

**行為**
- **紀錄地點** → 開定位頁 → 自動定位  
- **出勤打卡** → 開打卡頁  
- **記帳** → 開一頁式記帳（支出／收款一次填完送出）  
- 仍用 LIFF（可關閉回聊天室）  
- **不主動推播**（DEC-007）  
- **上傳照片／待辦** 暫留聊天室（多圖／列表較適合）

---

## 建議：一頁一個 LIFF（避免跳兩次）

在 **LINE Login** 頻道新增：

| LIFF | Endpoint URL | 圖文選單 URI |
|---|---|---|
| 出勤 | `https://plumber-electrician-seven.vercel.app/liff/attendance` | `https://liff.line.me/{出勤ID}` |
| 定位 | `https://plumber-electrician-seven.vercel.app/liff/location` | `https://liff.line.me/{定位ID}` |
| 記帳 | `https://plumber-electrician-seven.vercel.app/liff/expense` | `https://liff.line.me/{記帳ID}` |

Size=Full、Scope=`profile`、Add friend=Off。

### Vercel（Redeploy）
```
VITE_LIFF_ID_ATTENDANCE={出勤ID}
VITE_LIFF_ID_LOCATION={定位ID}
VITE_LIFF_ID_EXPENSE={記帳ID}
```

### （可選）Supabase Edge secrets
```
LIFF_ID_ATTENDANCE=…
LIFF_ID_LOCATION=…
LIFF_ID_EXPENSE=…
APP_BASE_URL=https://plumber-electrician-seven.vercel.app
```

### 其餘選單
| 按鈕 | 類型 | 內容 |
|---|---|---|
| 開啟網站 | 連結 | `https://plumber-electrician-seven.vercel.app/` |
| 上傳照片 | 文字 | `上傳照片` |
| 待辦事項 | 文字 | `待辦事項` |

聊天室傳「記帳」也會回短卡片開 `/liff/expense`。

---

## 備援：共用一個 LIFF
Endpoint：`https://plumber-electrician-seven.vercel.app/liff`  
選單：`…/{ID}/attendance`、`…/location`、`…/expense`  
Vercel：`VITE_LIFF_ID={ID}`


---

## 訪客圖文選單（定案）

未綁定 LINE 帳號一律顯示為「訪客」。

訪客不進網站、不查案件、不顯示案件編號；只透過 LINE 提出需求後等待人工回覆。

版型：橫向小版 3 格（2500 × 843）

| 按鈕 | Action | 預填文字 |
|---|---|---|
| 我要報修 | postback + openKeyboard | `時間：\n地點：\n維修內容：` |
| 我要詢價 | postback + openKeyboard | `施工地點：\n需求內容：\n方便聯絡時間：` |
| 其他詢問 | postback + openKeyboard | `我想詢問：` |

三個 postback 只負責開啟鍵盤與填入文字，不回覆任何系統訊息。訪客實際送出文字後，Webhook 統一回覆：

> 已收到您的訊息，我們確認後會直接透過 LINE 回覆您。

內部人員仍可在聊天室輸入「註冊」取得 LINE 綁定說明；完成綁定後再切換為對應的內部 Rich Menu。

正式 Rich Menu JSON：`docs/line-visitor-rich-menu.json`


### 建立訪客 Rich Menu（Messaging API）

專案提供：
`scripts/setup-line-visitor-rich-menu.sh`

此腳本會依序：
1. 驗證 `docs/line-visitor-rich-menu.json`
2. 建立 API Rich Menu
3. 上傳 PNG / JPEG 圖片
4. 輸出 `richMenuId`

預設**不會**把訪客選單設成全體 default，以免蓋掉既有員工選單。

執行：

```bash
export LINE_CHANNEL_ACCESS_TOKEN='你的 Channel access token'
chmod +x scripts/setup-line-visitor-rich-menu.sh
./scripts/setup-line-visitor-rich-menu.sh "/完整路徑/訪客選單.png"
```

確認員工 per-user Rich Menu 已處理後，才可加上：

```bash
SET_DEFAULT=1 ./scripts/setup-line-visitor-rich-menu.sh "/完整路徑/訪客選單.png"
```

LINE 圖片限制：PNG/JPEG、寬 800–2500 px、高至少 250 px、寬高比至少 1.45、檔案最大 1 MB。
