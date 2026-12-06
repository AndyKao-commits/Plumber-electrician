# 2026-12-06 驗收修正清單

以實際手機驗收結果為基礎；尚未驗證的根因不得標記完成。保留所有測試資料至回歸驗收後，依作廢流程清理。每項須有角色、資料完整性及手機/桌面測試證據。

## P1
- [ ] 報價：統一有效合約，含已接受追加減；驗證 6825 / 已收3300 / 欠3525。
- [ ] 請款：作廢、節點編輯取消刪除、關聯收款保護及歷史保留；測試並套用 migration。
- [ ] 資料庫：比對缺失表、欄位、RPC、Trigger、RLS 與 migration；禁止直接重跑全部舊 SQL。
- [ ] 權限：驗證管理員、主管、師傅及跨組織資料隔離；敏感財務獨立授權。
- [ ] 收支：一般支出分類組織錯誤；代墊核准後工地關聯遺失；不得重複入帳。
- [ ] 出勤：首次打卡 GPS、未上班禁止定位、重複地點事件防護；沿用不跨日規則。
- [ ] 工程：收款簽名不列入施工照片；刪除案件須確認施工紀錄、待辦、報價、Storage 與其他關聯影響。

## P2
- [ ] 報價：手機品項排版，PDF 正式抬頭及可搜尋文字，多頁及繁中驗證。
- [ ] 工程：施工報告照片區塊重複、日期溢出、缺失狀態中文化、直接報價入口。
- [ ] 身分：管理員頁首錯誤顯示員工／師傅。
- [ ] LINE：訪客關鍵字無回應與照片誤提示綁定；保持 reply-only、固定歡迎詞及原有選單。
- [ ] 全站 UI：沿用設計 tokens、行動優先、無障礙、明確錯誤與載入狀態。

## 發布門檻
- [ ] TypeScript / Vite build / Vitest / lint。
- [ ] 正式環境 migration 備份及回復方案；先驗證測試環境。
- [ ] 手機、桌面、角色及既有功能回歸。
- [ ] 測試帳務依既有作廢程序清理，不刪正式資料。


## 已取得的驗證證據（截至 2026-12-06）
- Build Check #107：232/232 測試及建置成功；Database Check #31：隔離資料庫重播、授權及雙連線並行交易成功。證據僅適用該提交 89da0fe，不代表後續提交已通過。
- [x] 隔離 PostgreSQL：核銷/取消核銷、支出門檻、收款確認、請款作廢與歷史保護、預收抵充、三組雙連線交易。
- [x] 隔離 PostgreSQL：Storage metadata RLS 帳務附件、工地成員及跨組織隔離。尚未驗證實際 Storage HTTP API。
- [x] 文字型 PDF：Noto Sans TC 嵌入、Unicode、三種稅制、跨頁表頭及文字座標；CI 產物 15987110485。後續抬頭、字級及金額樣本變更須重新驗證。
- [x] 組織名稱及報價來源隔離、PDF 閱讀性修改：Build #137、Database #61 通過（3397187）。最新 PDF 逐頁視覺驗收仍待執行。
- [ ] 手機日期、報價操作區、工程頁、出勤、LINE 修正：已提交，待實機驗收。
- [x] 直接支出取消/刪除與核銷一致性、Storage UPDATE SQL RLS：Database #61 通過。
- [ ] 舊 LINE 收款附件專項測試、Storage HTTP API、LINE 群組 postback 實機驗收仍須完成.
- [ ] 案件有歷史資料一律禁止硬刪的策略須取得使用者確認；待辦等無 FK 關聯須另驗證。不得將隔離 CI 視為正式部署授權。

發布程序與實機清單見 [release-readiness-20261206.md](release-readiness-20261206.md)。

## 2026-12-06 需求變更：僅連線操作
- 不支援離線寫入、自動同步或補登。保留歷史草稿，不刪除。
- 已提交 f696439、08b7e20 停用同步及佇列寫入入口；待新版 CI 與入口檢查。
- 正常連線補打卡申請及審核仍須驗收；保留冪等性 Migration，不再擴充離線流程。

## 最新驗收證據（2026-12-06）
- Build #144、Database #68：5f922c4 通過，補打卡唯一性與審核權限測試通過。
- PDF Artifact 15989932678（Build #143）：13頁渲染總覽，未稅6300、含稅6000、零稅6000、45筆長明細47250；繁中擷取與字型、分頁檢查通過。正式抬頭與手機下載仍須實機驗收。
- 補打卡核准目前分兩次寫入，原子交易及並行核准仍為發布阻礙。
- 舊 LINE 附件無 receipt 前綴的關聯證據測試已新增，待新版 CI。

## 2026-12-06 集中修正增補
- 基準 3d57f230：PR #120 共149筆提交；Build #161、Database #85、LINE Webhook #5 均成功。證據僅適用該 SHA。
- 3d57f230：全域 Mutation networkMode always、retry false；2fa772c：所有操作要求連線，保留歷史識別碼；7db7409：分類回歸測試更新。新候選 CI 待確認。
- 離線路由已轉向出勤；新增佇列拒絕、同步 no-op、重連監聽不送出。Vite PWA 配置未見 Background Sync。個別 Mutation、全站寫入入口與舊版已安裝 Service Worker 尚未完整掃描，不能宣稱無重播。
- Database CI 為 localhost 獨立容器，migration 腳本限制 CI；LINE 測試無外部網路權限。Vercel Preview、Supabase 與 LINE 實機環境尚未核實，且 vite.config.ts 和 supabaseConfig.ts 存在正式 URL 回退；禁止實機寫入直到隔離核實。
- PDF 樣本及 webhook 安全測試沿用既有證據，不手動重跑；正式手機下載仍屬實機驗收。

## 2026-12-06 環境防護及 Mutation 回歸增補
- 基準 6a93213：PR 154 commits，Build #165、Database #89、LINE Webhook #9 全數通過。環境設定 guard 與單元測試已通過基準 CI；實際部署未驗證。
- 本次查閱 useAttendance、useFieldFinance、useReports、useQuotes、usePhotos 五個 hook（50 個 useMutation 呼叫），另查 queryClient、offlineQueue、formalOfflineDrafts、offlineSync。照片操作未見明確斷網 guard，故新增共用 MutationCache.onMutate 拒絕斷網操作，並新增實際 Mutation 執行、重連、人工重試及查詢測試；待本提交 CI。
- 全站掃描工具呼叫數上限仍存在，未完成其餘 hook、page、component、lib 的呼叫來源查核；不可宣稱全站無重播。舊草稿與佇列清理函式仍存在，本次不刪除歷史資料。
- Vercel 工程管家專案不可存取，Supabase / LINE 實機隔離尚無證據；禁止實機寫入，需核對正式 URL 別名、環境識別與實際部署相容性。M01–M18、schema 比對、備份回復及發布授權仍待完成。

## 2026-12-06 Online-only 最終清查增補
- 基準 553bb4f：156 commits、60 changed files；Build #167、Database #91、LINE Webhook #11 全數成功。前一基準 a58eff6 的 Build #166 亦成功，包含 QueryClient Mutation 斷網／重連測試。網站定位前及寫入前已加入斷網 guard；手機 GPS 仍待實測。
- 已完成 24 個 Hook 指定關鍵字掃描，計 114 個 useMutation 呼叫；另查 HomePage、ProfilePage、SettingsPage、TeamPage、AccessPage、TodosPage、LiffAttendancePage、LiffExpensePage、LiffLocationPage、LocationCheckinPage、AttendancePage、LiffHubPage、LineBindCallbackPage。此為部分靜態檢查，不代表全部寫入路徑行為驗證。
- package-lock.json：Supabase JS / PostgREST / Storage / Auth / Functions 2.119.0；vite-plugin-pwa 2.0.0、Workbox 7.4.1。官方 PostgREST 文件 https://supabase.com/docs/guides/api/automatic-retries-in-supabase-js 說明 GET/HEAD/OPTIONS 可重試，POST/PATCH/PUT/DELETE 不自動重試；Storage、Auth、直接 fetch、RPC 語意及精確版本原始碼尚待核對。
- 本提交移除 PWA offline navigation fallback、HTML precache 及廣泛的圖片 runtime cache（可能包含施工照片）；只保留靜態 build 資源與安裝設定。未主動刪除歷史資料或既有快取；舊版 SW 更新、線上深連結與安裝相容性須實機驗證。新提交 CI 待確認。
- 固定政策：不提供離線業務操作、暫存、補送或失敗寫入自動重試；未提交畫面表單可保留，正常連線補打卡仍可使用。剩餘頁面、元件、直接 HTTP、歷史草稿呼叫來源未完整查證。
- Vercel 工程管家專案無存取權；Supabase、Storage、LINE channel、Webhook、LIFF、Rich Menu 隔離未確認。需管理者授權正確 Vercel 專案、指定已存在且與正式分離的測試資源，否則禁止 M01–M18 實機寫入。不得新增付費服務或改正式環境。

## 2026-12-06 LINE 環境防護與 PWA 產出驗證
- 基準 2e73acf：158 commits、64 changed files；Build #169、Database #93、LINE Webhook #13 均成功。LINE Login 三組環境回歸測試隨 Build 通過；密碼修改與 LINE 綁定連線防護已提交。
- 新增 CI 建置產出檢查 scripts/verify-online-only-sw.mjs：直接執行產出 dist/sw.js 的 Workbox 註冊邏輯（隔離 stub），驗證 precache 僅靜態資源、無 runtime route 或 background sync，並驗證 manifest 安裝 metadata。新提交測試待 CI，不宣稱已通過。
- 手機舊版 SW 更新、安裝、深層連結仍須實機測試。舊佇列及 formalOfflineDrafts 函式仍存在，全部呼叫來源尚未完成掃描；禁止刪除歷史資料。
- Vercel/Supabase/LINE 測試環境隔離尚未確認，仍禁止實機寫入；其餘發布門檻不變。

## 2026-12-06 PWA 產出驗收及隔離環境證據
- 基準 0a075b70f1870932c9cd302ca6a9d3b777ac5779，PR #120 160 commits / 65 files。Build #171 (47667431778)、Database #95 (47667431792)、LINE Webhook #15 (47667431756) 全數 success。
- Build #170 的失敗僅為驗證腳本未允許 manifest.webmanifest；0a075b7 僅允許該安裝 manifest。Build #171 job 146138516632 實際日誌：69 test files、254 tests passed；queryClient.test.ts 2 tests、lineLogin.test.ts 3 tests；第 9 步 Verify generated online-only service worker success，輸出 Online-only Service Worker verified: 9 static precache entries, no runtime routes; manifest present. 產出檢查不替代舊 SW 更新、手機安裝、深連結實測。
- 本批讀取 PhotosPage、ReportsPage、QuoteDetailPage、SiteDetailPage、LiffFrame 指定關鍵字；直接照片下載及組織/案件查詢為讀取，工地成員寫入使用 Mutation；未發現本批重試覆寫。其餘頁面、元件、lib 呼叫來源及歷史離線資料完整性尚未完成，不能宣告全站清查完成。
- Supabase 唯讀專案清單僅有正式 andy electrician (rhpzvqvkmllbdtkpouwn)，未發現可存取的獨立測試專案。Vercel 工程管家專案不可存取，LINE 測試資源尚未確認。未對正式環境執行 SQL 或寫入。
- 現有 supabase/config.toml project_id 與 .env.example URL 指向正式專案，README 未見完整本機隔離流程；Database CI 使用 supabase/postgres:15.8.1.060 且 PGHOST=127.0.0.1。可規劃獨立目錄的本機 Supabase CLI/Docker，使用合成資料、明確本機 URL/key，沿用 migration/RLS/Storage/Edge Functions；不得 link/push/reset 遠端正式庫。手機 HTTPS、GPS、LINE 測試 channel/webhook/LIFF/Rich Menu 仍待配置及驗證。尚未啟動本機堆疊，禁止以可行性取代隔離證據。
- M01–M18 實機寫入仍不放行；候選程式碼完整清查未結束；其餘正式發布門檻不變。

## 2026-12-07 驗收政策更新與正式發布前證據
- 使用者已明確確認：沿用正式 Supabase、現有 LINE 官方帳號及 Vercel 工程管家專案；不需要本機驗收或獨立 Supabase/LINE 測試環境，不新增付費服務。本節取代先前文件中要求建立本機或隔離測試環境的門檻；不代表授權合併、部署、重大資料變更或重設正式資料庫。
- c079b3f：163 commits / 67 files，Build #174、Database #98、LINE #18 全數成功。69 test files、256 tests passed；221 tracked source files 掃描，legacy 25、lifecycle 35、transport 458、retry 20、environment 24 命中行。歷史離線函式命中僅相關模組及測試，領取及自動清除停用、正式歷史草稿唯讀，保留人工更正標記。關鍵字掃描不等同完整行為審查。
- d0ada4f 全站斷網時隱藏及 inert 業務畫面、保留已掛載表單；背景 Effect 不因此停止。886ad78：網站/LIFF 定位 Effect 改依身分與手動 nonce、圖文選單圖片驗證與呼叫期間提交鎖、RPC 通知連線檢查。Build #175 (47671086910) job 146150112881：69 files / 257 tests passed、lineNotify 2 tests、來源掃描及 PWA 產出檢查成功；LINE #19 success，Database #99 初次查詢執行中。定位與圖文選單尚需線上操作驗證；其餘 API/背景路徑判讀未完成。
- 正式 Supabase rhpzvqvkmllbdtkpouwn 唯讀 list_migrations 回傳 6 筆，最新 20261206090406 restore_finance_extension_tables_with_manager_guards；候選 Git Tree 共 77 個 migration SQL，最新 20261206134500 atomic_attendance_correction_approval。登記差異不等於未套用，禁止直接補跑全部 SQL；須以實際 schema/RPC/RLS/constraints/Storage policies 與 migration 逐項比對，備份與回復方案核准後另行授權必要變更。
- 發布順序：完成剩餘程式判讀與 CI → 候選 SHA 凍結 → 正式 Schema 差異與備份回復核對 → 取得明確發布授權 → 合併與部署 → 使用可辨識且經核准的測試紀錄進行 M01–M18 線上驗收。正式環境不得重設、刪除歷史或任意變更現有 LINE Rich Menu/推播；維持 Reply-only。破壞性驗收僅限經授權的測試資料，不操作真實業務紀錄。Vercel 工程管家專案存取仍待確認；尚未凍結、合併、部署或執行正式寫入。
