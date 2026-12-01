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


---

## 角色選單路由（2026-12-01 定案）

LINE 身分與 Rich Menu：

| 身分 | Rich Menu |
|---|---|
| 未綁定訪客 | 訪客三格選單（Messaging API default） |
| 師傅 | 共用工作選單（per-user） |
| 主管 | 與師傅共用工作選單（per-user） |
| 管理員 | 管理員工作頁（per-user）＋管理頁雙頁切換 |

管理員雙頁使用 LINE Rich Menu Alias + `richmenuswitch`：
- `admin_work` → 管理員工作頁
- `admin_manage` → 管理員管理頁

權限仍由網站／後端驗證；Rich Menu 只作為入口，不作為權限判斷。

綁定成功時，Webhook 會依 profile：
- `boss / owner / access_template=owner` → 管理員工作頁
- 其餘已綁定內部人員（包含主管、師傅）→ 共用工作選單

若對應 Rich Menu 尚未設定，LINE 綁定本身仍成功，不會因選單設定缺失而阻擋帳號綁定。


---

## 手機建立內部 Rich Menu（2026-12-01）

設定頁 `/settings` →「LINE 圖文選單管理」可直接用手機建立：

1. 訪客（三格，2500×843）
2. 師傅／主管共用工作選單（2500×1686）
3. 管理員・工作頁（2500×1686）
4. 管理員・管理頁（2500×1686）

內部工作選單功能：
- 上傳照片
- 出勤打卡
- 紀錄地點
- 記帳
- 待辦事項
- 進入網站

管理員管理頁：
- 申請審核 → `/notifications`
- 團隊出勤 → `/team`
- 工地管理 → `/sites`
- 工程收支 → `/expenses`
- 報價管理 → `/quotes`
- 管理後台 → `/more`

管理員雙頁：
- 工作頁 Alias：`admin_work`
- 管理頁 Alias：`admin_manage`
- 使用 `richmenuswitch` 互相切換。

建立師傅／主管共用選單或管理員工作頁後，系統會立即嘗試同步目前已綁定的相對應 LINE 使用者。
