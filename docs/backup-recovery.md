# 工程管家備份與復原候選（階段六）

## 目標與範圍

- 暫定資料庫及配套附件的 RPO 24 小時、正常工作日 RTO 一天；切換前額外取得同一維護窗口的一致快照。這是待驗證的目標，不是現行服務承諾。未決定保留週期／異地媒體前，不啟用付費服務、不安排自動覆蓋或刪除。
- 備份包含業務 DB、Auth（包含登入與 MFA 的敏感記錄）、私有權限／R2 ledger、Storage catalog、Migration ledger，**另需** R2 與 Supabase Storage 真實物件、部署版本及必要的服務設定和金鑰。不要把 catalog、Git 歷史或同一個 R2 bucket 自身當作附件備份。
- 正式快照需在運維人員控制的加密媒體、不同故障域另存一份；不傳送到 GitHub、CI artifacts、網站、LINE、一般共享雲端或聊天。私鑰與備份分離保管，至少有受權復原人員能取得，勿把 DB 密碼、金鑰或 dump 加入版本控制。不得以本機／CI 測試資料代替正式備份。
- 正式唯讀查核（2026-12-22）：七個目標 schema 都存在；auth 27、private 6、public 56、r2_private 4、storage 10、supabase_migrations 1、workspace_private 3 個資料表／分割表／materialized view，查詢身分未發現無 SELECT 的目標 relation 或 sequence。僅為目錄權限證據；未讀取 Auth/薪資等實際資料、未執行正式 dump，不能推論所有 managed DDL 都可直接還原。

## 已實作：加密資料庫邏輯快照

`scripts/backup-database.py` 是只供運維人員在 Linux／WSL 或同等 Unix 環境使用的工具（Python 3、PostgreSQL **17** client、支援 CMS AES-256-GCM 的 OpenSSL 3）。不在網站、Edge Function、GitHub runner 的正式 secrets 或 public API 執行。單一 pg_dump transaction 同時備份七個 schema，可保留 schema、資料、ACL、RLS、FK、函式及 Migration ledger；有缺 schema、權限問題、輸出中斷或加密失敗即停止，沒有成功目錄。非 loopback 要求 TLS verify-full；不接受 URI 形式的 PGDATABASE 或服務別名。需要實際 DB read/lock 權限，不能用 anon key 代替。

1. 由運維人員在安全的離線保管位置產生／管理 RSA 加密憑證及加密保護的私鑰，獨立核對憑證 SHA-256 指紋。備份執行機僅需公用憑證（不需要私鑰）。不要使用 CI 測試憑證。
2. 設定明確 PGHOST、PGPORT、PGUSER、PGDATABASE、PGSSLMODE=verify-full 及可信 PGSSLROOTCERT；用權限 0600 的外部 PGPASSFILE 提供密碼，禁止把密碼放進指令、repo、shell history 或 log。依控制台確認專案及直接連線／session pooler（非 transaction pooler）。
3. 建立 repository 外、運維人員擁有且 mode 0700 的專用目錄。在取得備份窗口及確認資料來源後執行：

```sh
python3 scripts/backup-database.py create \
  --directory "$BACKUP_DIRECTORY" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT"
```

輸出新目錄內只有 `database.pgdump.cms` 和 `manifest.json`；pg_dump 以 stream 直接輸入 CMS AES-256-GCM，不落地未加密 dump。同一 dump 的中斷不被當成備份。manifest 記錄資料來源（host、port、database，不含密碼或登入名）、七個 schema、時間、工具版本、憑證指紋、大小及密文 SHA256；將成功目錄及 SHA256 另行記錄到受保護的備份清冊。憑證是公開資訊，任何持有者都可加密，所以 AEAD 驗證 **不等於來源簽章**；只從可信保管鏈取回備份，不能信任外來替換目錄或可被同時改寫的 manifest。工具不自動刪舊備份；非正常終止留下的 `.incomplete-*` 不得視為有效。

4. 在有私鑰的隔離、受權復原機執行完整驗證：

```sh
python3 scripts/backup-database.py verify \
  --backup "$BACKUP_SNAPSHOT_DIRECTORY" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --private-key "$OFFLINE_PRIVATE_KEY"
```

驗證讀至整個密文結束、檢查 hash 與認證標記，明文輸出至 /dev/null。這只代表密文完整且能解密，**不代表 PostgreSQL 還原成功**。

## 已實作：R2 獨立加密附件快照（候選）

使用同一組離線保管憑證、明確 PG 連線及受保護的備份目錄。另需 AWS CLI v2 和僅限目標 bucket 的 R2 **Object Read only** 運維憑證（受保護的 AWS profile，勿沿用網站的可寫金鑰）。不在 GitHub 或 CI 放正式憑證。目標為最終 R2 provider mode，任何 unresolved reservation／delete、verified-only legacy copy、尚存 site-photos Storage 物件均停止；不改 catalog 或 R2。維護窗口必須先完成外部寫入停止、在途作業排空及 DB 快照，兩次清冊一致不能代替停寫。若不能確認維護窗口，不執行。

```sh
AWS_PROFILE="$R2_BACKUP_PROFILE" python3 scripts/backup-r2.py create \
  --directory "$BACKUP_DIRECTORY" \
  --endpoint "$R2_ACCOUNT_ENDPOINT" --bucket "$R2_BUCKET" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --maintenance-window-confirmed --encrypted-scratch-confirmed
```

標準 R2 account endpoint 不含 bucket 路徑。每次完整 ListObjectsV2 分頁，逐一比對 ledger stored 及 legacy active 物件的 key 與大小，使用 ETag 條件 GET，依 ledger SHA-256 驗證每個下載檔案，最後再比對兩份 DB 清冊與實體 R2 清冊（包含 ETag 及 LastModified）。漏檔、額外物件、重複 key、分頁不完整、大小或雜湊不同均失敗；不移除未知物件。AWS CLI 每次只暫存一個明文物件至 **已加密的本機磁碟**，之後立即 unlink，不等同安全抹除，異常斷電可能殘留，務必使用加密且私有的磁碟。此工具不驗證磁碟是否真的加密，旗標由運維人員確認。整份 tar 串流 CMS AES-256-GCM；物件 key、catalog 及逐檔 SHA-256 只在加密內部 manifest，外部 manifest 只記錄總數、密文 hash 與證書指紋。無自動上傳、覆蓋、刪除、還原或排程。此流程會消耗 R2 List/GET 操作與本地磁碟容量，先核對費用與維護窗口。

```sh
python3 scripts/backup-r2.py verify \
  --backup "$R2_SNAPSHOT_DIRECTORY" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --private-key "$OFFLINE_PRIVATE_KEY"
```

驗證不解壓到磁碟、不寫入 R2：檢查每個 tar member 的大小／SHA-256、內外 manifest 數量及完整 AEAD；必須等 OpenSSL 成功結束才信任結果。不能拿驗證當實際物件還原。外部 manifest 及密文 hash 需依 DB 快照相同方式獨立保存。R2 桶必須專屬此目標清冊；共用桶的非工程管家物件不得自動忽略。Supabase Storage（包含個人背景）只記錄未備份物件數量 **不包含在此加密 R2 archive**；另使用下節獨立工具，仍需實際還原及 DB／附件共用快照識別。未執行正式 R2 下載或復原，不解除發布閘門。

本機 5 組 synthetic catalog/AWS transport 測試配合真實 OpenSSL：加密解密、重算外部 hash 後仍拒絕篡改、分頁、目錄不一致、SHA/ETag 錯誤及未確認加密磁碟均 fail closed。Database CI 執行這些測試及在已遷移 PostgreSQL 17 上驗證唯讀清冊 SQL；不是 live R2 驗收。R2 與 Storage 的整組備份工具見下節；正式快照、實際復原與保存位置仍待確認。

官方參考：https://developers.cloudflare.com/r2/api/s3/api/ 、https://docs.aws.amazon.com/cli/latest/reference/s3api/list-objects-v2.html 。

## 已實作：Supabase Storage 剩餘附件獨立快照（候選）

2026-12-22 正式 catalog 唯讀統計：私人 `personal-workspace-covers` 1 筆、舊 `site-photos` 0 筆；兩個 bucket 均為 STANDARD、versioning DISABLED、private，背景物件有 size、ETag、版本與 JPEG 路徑。這不是下載／復原證據，沒有讀取檔名或照片內容。工具限目前已知的兩個桶，舊照片桶必須為空；遇新桶、版本控制、刪除標記、舊照片或未知物件即停止，不能省略任何物件後宣稱完成。

使用既有已授權專用 Supabase S3 profile（AWS CLI v2，profile 內設定 `s3.addressing_style = path`）、控制台提供的 region，以及與 PG 直接／session pooler 連線相同 project 的標準 `https://<ref>.storage.supabase.co/storage/v1/s3` endpoint。**不為了執行工具任意啟用 S3、建立或更換金鑰**。Supabase S3 access key 為跨 bucket 的全權憑證（bypass RLS），必須只由運維人員保管；本工具固定只呼叫 ListBuckets、ListObjectsV2、GetObject，不是將該憑證限權。若現有 S3 未啟用或無適當憑證，須確認可用的安全備份途徑。使用安全維護窗口與加密磁碟，與 DB、R2 相同保管鏈。

```sh
AWS_PROFILE="$SUPABASE_STORAGE_BACKUP_PROFILE" python3 scripts/backup-storage.py create \
  --directory "$BACKUP_DIRECTORY" --endpoint "$SUPABASE_STORAGE_S3_ENDPOINT" \
  --region "$SUPABASE_STORAGE_REGION" --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --maintenance-window-confirmed --encrypted-scratch-confirmed
python3 scripts/backup-storage.py verify \
  --backup "$STORAGE_SNAPSHOT_DIRECTORY" --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" --private-key "$OFFLINE_PRIVATE_KEY"
```

比對完整 bucket、SQL catalog、S3 分頁清冊、size／ETag；GET 限制為指定 ETag，逐檔 SHA-256 算出後存入加密 archive，最後重查 catalog 與 R2 相同的 S3 listing 形狀。Storage catalog 沒有已知 SHA-256，因此此處 **SHA-256 是下載後計算的復原基準**，不等同於 R2 ledger 預先保存的 SHA-256；ETag 不假設是內容 MD5。明文每次最多一個 200 KB JPEG 於加密 scratch，成功或失敗皆清理，異常斷電仍需運維處理。verify 全程不解壓、不寫入 cloud；逐檔核對雜湊及完整 AEAD。工具不會自動復原。正式備份前需要一致維護窗口，以免 DB、R2、Storage 先後快照不同；三份正式快照與實際復原均未完成；集中工具見下節。

新增 5 組 synthetic transport／catalog 測試搭配真實 OpenSSL，包含 key/scope、versioning、ETag mismatch、project binding、清冊變動、加密解密與 tamper。Database CI 在已遷移 PostgreSQL 17 執行清冊 SQL，不代表真實 S3 實測。

官方參考：https://supabase.com/docs/guides/storage/s3/authentication 、https://supabase.com/docs/guides/storage/s3/compatibility 。

## 已實作：同一維護窗口的三組備份（候選）

正式發布前使用 `scripts/backup-snapshot.py` 集中建立，不混用不同日期的手動快照。先由運維人員停止所有會造成寫入的入口（網站、LINE、Supabase API、Storage、R2 與排程），排空所有在途工作並記錄維護開始、來源專案及目標 R2 bucket。確認讀取用 DB／R2／Storage 權限及加密磁碟，確認不同 AWS profiles，移除會覆蓋 profile 的環境憑證。使用同一個已單獨核對的公開憑證。工具 **不替代停寫機制**，旗標僅為人員確認；資料庫、R2、Storage 沒有共同分散式 transaction，也不能以兩次清冊相等證明所有業務寫入皆停止。

```sh
python3 scripts/backup-snapshot.py create \
  --directory "$BACKUP_DIRECTORY" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" \
  --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --r2-endpoint "$R2_ACCOUNT_ENDPOINT" --r2-bucket "$R2_BUCKET" \
  --r2-profile "$R2_BACKUP_PROFILE" \
  --storage-endpoint "$SUPABASE_STORAGE_S3_ENDPOINT" --storage-region "$SUPABASE_STORAGE_REGION" \
  --storage-profile "$SUPABASE_STORAGE_BACKUP_PROFILE" \
  --maintenance-window-confirmed --encrypted-scratch-confirmed
```

將兩份 attachment catalog 合成單一唯讀 SQL statement，取得同一 PostgreSQL statement snapshot，前後比較兩份 catalog、實體 R2 及 Storage 完整清冊。資料庫使用既有一致 pg_dump；各附件工具在開始時再次核對協調清冊，且沿用逐檔條件讀、加密、雜湊及自身前後核對。任一失敗則不發布整組成功目錄。三組備份及清冊都完成且 fsync 後由 staging 原子 rename 到 `snapshot-<id>`；正常完成時輸出路徑，以及 `snapshot.json` SHA-256。將該 SHA-256 **獨立記錄至可信運維保管鏈**，不可在還原時從來源目錄自行重算取代原指紋。異常退出、未取得原指紋或未確認維護記錄的目錄一律不認作發布用備份。內部備份名稱固定（database、r2、storage），總清冊只保存識別、時間、數量、密文大小／hash 與各 manifest hash，不含照片 key／資料庫帳密。沒有使用正式私鑰在備份機。

```sh
python3 scripts/backup-snapshot.py verify \
  --backup "$COORDINATED_SNAPSHOT_DIRECTORY" \
  --manifest-sha256 "$INDEPENDENTLY_RECORDED_SNAPSHOT_SHA256" \
  --recipient-cert "$BACKUP_PUBLIC_CERT" --recipient-sha256 "$VERIFIED_CERT_FINGERPRINT" \
  --private-key "$OFFLINE_PRIVATE_KEY"
```

驗證組合指紋、組件清冊和密文 hash、共用證書、R2 與仍存 Storage 的數量，再完整執行三份原有 AEAD/附件雜湊驗證，任何錯誤都停止。指紋必須由受信任的人員保管，不是來源數位簽章；整組工具並沒有自動復原、開啟維護模式或更改任何正式設定。正式快照取得、異地保管、完整應用還原演練及維護窗口事實仍待完成。5 組 synthetic provider 合成資料測試搭配真實 OpenSSL 驗證完整流程、指紋與組件替換、開始／結束清冊變動、profile 衝突與跨 catalog 數量不一致；Database CI 另在 PostgreSQL 17 上驗證合成 SQL 的唯讀執行。這不是正式雲端一致性或 RPO/RTO 實測。

## 實際復原流程與邊界

1. 停止業務寫入、LINE 存取及各寫入工作，排空在途操作；保存當前狀態及最新資料，不就地覆蓋正在使用的資料庫。
2. 恢復到獨立、無正式憑證、無外部通知/webhook/R2 寫入的 PostgreSQL 17/Supabase 復原環境。先核對 platform extensions、內建 roles、資料庫 owner（七個 schema 的 dump 不包含 database-level owner；其差異會改變 pg_database_owner 的隱含權限）、managed Auth／Storage schema 及依存 DDL；此快照未備份全 cluster role 密碼、Vault master keys、extensions 或外部組件。依官方 Supabase 遷移文件做 managed 平台相容性準備；不能直接將含 managed DDL 的 pg_restore 套到現有 Supabase。完整解密驗證後才在加密磁碟上解出明文 archive，核對 TOC，針對乾淨目標資料庫執行經審查的 restore；不使用 --clean、--create 或指向正式資料庫的自動回復工具。演練完成依程序銷毀暫存明文。
3. 獨立恢復 R2 物件及現有 Storage 個人背景圖片；逐一比對 ledger／alias、物件 key、大小、SHA-256、團隊歸屬、配額及刪除狀態。不能以重新產生物件、假照片或只還原 catalog 替代。未完 reservation 不自動重試或釋放。
4. 驗證 account/session/MFA、資料數量及完整性、跨團隊權限、既有薪資出勤、報價請款、照片、LINE 路由、Migration ledger、部署版本、服務設定與金鑰相容。保護暫存的 Auth 敏感資料和 old sessions；正式重新開放前評估依法/經授權的 session 撤銷及重新登入，不把舊 token 當作復原成功。
5. 記錄 RPO、實際 RTO、驗收證據及後續切換／向前修復決策。正式切換 commit 前用 transaction rollback；commit 後若已有新資料，不可直接回到舊備份覆蓋新資料。

## 本輪驗收與缺口

- 三組本機 CLI/真實 OpenSSL 測試：加密與解密、修改密文且重算 manifest hash 仍拒絕、失敗 dump 不發布、非 TLS／不安全目錄拒絕。這裡的 pg_dump 是 synthetic byte stream，不是資料庫實測。
- Database CI 加入真正的 PostgreSQL 17 custom dump + CMS encryption + 解密驗證 + distinct disposable DB 的 pg_restore canary。合成資料覆蓋七個 schema、FK、ACL/RLS、Auth/歷史/ledger 資料及錯誤憑證、tamper、truncate 等拒絕。此為備份工具的 DB roundtrip，不是全工程管家正式 schema、真實 GoTrue 或 managed restore 驗收。Database #637 的 CI 啟動參數修正後，#638 已實際生成並驗證加密 dump，還原遇到 template0 既有空 public schema 與 archive CREATE SCHEMA 衝突。僅在明確檢查新建空白 CI target 後 DROP SCHEMA public RESTRICT，再完整 pg_restore；不使用 --clean 或接觸正式環境。Database #639 已還原全部 canary 資料列；authenticated 讀取受限於 template public 初始 ACL 未重建。改在合成來源明確設定 schema USAGE（先撤 PUBLIC，僅授 authenticated，先驗來源 RLS），要求 archive 還原相同 grants，禁止在還原目標額外補權掩蓋備份缺陷。正式流程仍需檢查 managed schema 預設 ACL 及明確 grants 差異。最終結果以該 commit 的 CI 為準。
- 新增完整應用資料庫復原 CI 閘門：在既有 PG17 baseline 及後續 Migration 完成後，以合成的兩團隊、三角色、報價、請款、薪資、出勤、照片 catalog、Auth session、R2 ledger 與 CI migration ledger 做加密快照，復原至同一 CI cluster 的全新 DB（共享既有平台 roles，僅預裝來源版本的 pgcrypto／uuid-ossp 不還原排程、Vault 或外部 HTTP），逐表比較列數與資料雜湊、應用 schema fingerprints、schema 有效權限及復原後的原始 RLS 正反例。Database #645 已完成完整 archive 加密、驗證、還原及列數／內容雜湊比對，但有效權限比對顯示來源 postgres 的 public CREATE 為 true、目標為 false，故閘門正確拒絕。修正新建目標 DB 時先查核並指定來源 database owner，新增 ownership fingerprint；不在還原後補 grant 或放寬差異檢查，Database #646 已通過列數、內容雜湊、database owner 與各應用角色有效 schema 權限等比對，但完整 schema fingerprint 仍有兩個差異：nlp_rules_rule_key_check 及 public schema。Database #647 診斷確認 CHECK 僅為同一組三個 AND 條件的括號結合順序不同，public ACL 則確實遺失原本的 PUBLIC USAGE（非 CREATE）。修正：保留 template0 原有的空 public schema，查核 owner 與初始 USAGE 後，僅註解 archive TOC 中唯一的 public CREATE SCHEMA 項目，其他 ACL／COMMENT／物件／資料全量復原，仍要求完整 ACL fingerprint 等值；CHECK 只將該表該 constraint 的精確已知括號形式正規化，其他定義及 validated 全保留比對。四個 helper 單元測試通過。Commit `0383aad10cd482cd4db4c2dc65e3bb25b1d251b3` 的 Database #648 完整通過（含應用 DB 還原閘門）；Build #770、LINE #610、Phone #111 亦全數通過。2026-12-22 正式唯讀 catalog 同樣確認 database owner=postgres、public schema owner=pg_database_owner、postgres CREATE=true、anon/authenticated/service_role CREATE=false；沒有讀取業務資料或修改任何權限。此不等於正式 managed schema、真實 Auth/R2 payload 或實體驗收。
- 下一步：取得 DB／R2／Storage 真實一致快照、部署設定及 secrets 的受保護復原清單，確認實際保存位置／憑證可用性、保留週期與正式快照及復原證據。目前未建立正式備份或啟用付費功能，不可解除發布閘門。

官方參考：
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore


## 已實作：R2 獨立復原桶演練（候選）

backup-r2.py 的 restore 指令只允許將已通過密文 SHA-256、CMS AEAD 與逐檔 SHA-256 驗證的備份，還原到另一個已確認為空白的復原 bucket。它禁止把原始 endpoint 與 bucket 當目標，不會覆寫正式 R2，也不會刪除或同步未知物件。解密後的 tar 只可放在運維人員確認已加密、mode 0700、repository 外的暫存目錄；必須先完整完成 OpenSSL 認證，再開始雲端寫入。

每筆上傳使用條件式建立，既有同名物件會使上傳失敗。上傳後依回傳的 ETag 下載原檔，核對實際大小與 SHA-256，再核對完整 key 與大小清冊。復原憑證應只授權指定復原桶。中途中斷時停止且不自動重試；復原桶視為失敗演練產物，由運維人員人工丟棄後以全新空桶重來，不能直接接回正式服務。CI 使用合成照片、實際 OpenSSL 加解密與假的空白 R2 transport 驗證流程；Build #806、Database #684、LINE #646、Phone #147 全數通過。這不是正式物件復原證據，正式演練仍需真實加密備份、獨立空桶及受保護私鑰。
