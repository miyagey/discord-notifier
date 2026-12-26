# AI エージェント行動規範 & 制約ルール (`AGENTS.md`)

本ドキュメントは、AI コーディングアシスタント（Antigravity, GitHub Copilot, Cursor, Claude 等）がコード生成・リファクタリング・修正を行う際の**絶対ルール・プロンプト制約および行動規範**を定義します。

---

## 1. 必読コンテキストポインタ（設計・仕様書の参照指示）

タスク着手前に、必ず以下のドキュメントを参照して仕様および設計方針を厳守してください。

| ドキュメント | 参照すべき目的・内容 |
| :--- | :--- |
| **[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)** | **【最重要】アーキテクチャ・レイヤー構造・設計原則（関心の分離・カプセル化・DTOパターン）** |
| **[`docs/SYSTEM_SPEC.md`](../docs/SYSTEM_SPEC.md)** | スプレッドシート側のデータ構造、定期通知バッチのトリガー仕様、Webアプリ API |
| **[`docs/DOCUMENTATION_GUIDE.md`](../docs/DOCUMENTATION_GUIDE.md)** | ドキュメント構造定義、Mermaid 図の描き分け基準、AI への指示手順 |
| **[`README.md`](../README.md)** | プロジェクト概要、開発環境セットアップ、clasp 操作、CI/CD 運用手順 |

---

## 2. 設計原則とコード生成制約（プロンプトルール）

### 2.1 レイヤー分離とオーケストレーションの徹底
- `spreadsheet/interface/NotificationBatch.js` などのオーケストレーション層では、**「データ取得」「メッセージ整形」「送信」のフロー制御のみ** を記述する。
- バッチ処理関数内に、直接 Discord メッセージの Markdown を長文連結したり、スプレッドシートの生データを加工するロジックを混在させてはならない。

### 2.2 定期通知バッチ (`spreadsheet/interface/NotificationBatch.js`) のコーディング規約
AI エージェントがバッチ処理スクリプトを作成・編集する場合は、以下の設計ルールを**厳格に遵守**すること。

1. **オーケストレーション層の単一責任原則**:
   - `NotificationBatch.js` 内のメイン関数は、データの取得・処理呼出・エラーハンドリング・ログ出力の**高レベルな司令塔（オーケストレーション）のみ**を担当すること。
   - メイン関数内で以下の処理を行ってはならない：
     - メッセージ（Discord Embed）の組み立てや文字列整形
     - シートの二次元配列に対するフィルタリングや直接ループ処理
     - `new Date()` や日付フォーマット処理（`yyyy-MM-dd` 変換等）の呼び出し
2. **ガード節（早期 return / アーリーリターン）の禁止と一本道フローの維持**:
   - メイン関数内で `if (items.length === 0) return;` のようなガード節（途中の早期離脱）を記述してはならない。
   - 取得データが 0 件の場合の「対象なし」ログ出力や通知送信スキップ処理は、**呼び出し先のサービス層（`DiscordClient` や `CalendarClient`）の内部で実装**すること。
   - メイン関数は必ず `try...catch` を通して、関数末尾の完了ログ（`Logger.log("=== ...が正常終了しました ===")`) まで到達する一本道の構造に保つこと。
3. **引数の暗黙的カプセル化と DTO パターン**:
   - バッチ処理で実行時の「現在日付」が必要な場合、メイン関数で生成してサービス層に引数として渡さないこと。日付生成はサービス層内部で完結させること（引数なしで呼び出せる設計）。
   - サービス層間で受け渡すデータは、配列インデックスに依存した生の配列ではなく、名前付きプロパティを持つオブジェクト（DTO）の配列として扱うこと。

### 2.3 データアクセス層の完全カプセル化
- スプレッドシートの列インデックス（`MASTER_COL`, `APPLY_COL`）は `spreadsheet/infrastructure/EventRepository.js / ApplicationRepository.js` 内に閉じた定数とする。外部ファイル（`Config.js` やバッチファイル）へ露出・定義してはならない。
- 呼び出し側では、配列の生インデックス（`row[0]` や `row[1]` 等）を直接参照せず、必ず `EventRepository / ApplicationRepository` から返却される名前付きプロパティを持つオブジェクト（DTO）を扱うこと。

### 2.4 DTO (Data Transfer Object) / Parameter Object パターンおよび型定義
- 3つ以上の引数や省略可能オプションを持つ関数・メソッドは、単一のオブジェクト引数形式（例: `{ title, startDate, endDate, location, summary }`）で受け取るように設計し、詳細な JSDoc コメントを付与すること。
- **型定義の一元管理（`spreadsheet/shared/Types.js`）**:
  - イベント情報（`EventDto`）、申込情報（`ApplicationDto`）、リマインド設定（`RemindConfigDto`）などの主要なデータオブジェクトの構造は、`spreadsheet/shared/Types.js` に JSDoc の `@typedef` として集約・定義する。
  - 各サービスやオーケストレーション層の関数シグネチャでは、インラインで長大なプロパティ定義を重複記述せず、`@param {EventDto} event` のように型名を直接参照してコードの可読性を保つこと。

### 2.5 マジックナンバー・直インデックスの禁止
- シートの列番号や設定値は直接数値で記述せず、内部定数やオブジェクト定数を経由すること。

### 2.6 関数の配置ルール（トップダウン記述）
- エントリーポイントとなる**メイン処理関数をファイルの最上部に配置**する。
- 呼び出されるヘルパー関数やデータ抽出関数は下部に配置し、ファイルの可読性と流れを明確に保つ。

### 2.7 ドキュメント内の図・ダイアグラム表現（Mermaid 記法の必須 & 描き分け基準）
- `docs/` 配下や README 等のドキュメント内でアーキテクチャ図、データフロー図、処理シーケンスなどの図解を用いる場合は、画像や ASCII アートではなく**必ず Mermaid 記法（` ```mermaid `）を使用すること**。
- パースエラー防止のため、ノードや矢印のラベル内に括弧 `()` などの記号を含める場合は、必ずダブルクォートでエスケープすること（例: `-->|"データ操作 (EventRepository / ApplicationRepository)"|`）。
- **Mermaid 描き分け基準**:
  - **交差・折れ曲がりの最小化**: データ・モジュール層を 3 階層（入力/UI ➔ バックエンド/処理 ➔ 外部連携/DB）に明確化し、矢印ラベルに数字（1., 2.等）を付けずデータ通信の内容のみを記述する。
  - **`docs/SYSTEM_SPEC.md` 用（機能・データフロー図）**: 内部コード名（`EventRepository / ApplicationRepository` 等）には踏み込まず、ユーザー操作・データストア（シート）・外部通知（Discord/カレンダー）の機能的繋がりを描画する。
  - **`docs/ARCHITECTURE.md` 用（モジュール・レイヤー構造図）**: `spreadsheet/` 配下のファイル構造（`WebApp.js`, `NotificationBatch.js`, `EventRegistrationService`, `ImportService`, `EventRepository / ApplicationRepository`, `CalendarClient`, `DiscordClient`, `DiscordFormatter`, `DomainRules.js`, `EventMatching.js`）に対応する層構造と依存関係（呼び出し方向）を明示する。

### 2.8 テスト適用範囲の制限
- オーケストレーション層（`NotificationBatch.js` のメイン関数等）に対する単体テストコードは作成しない（モック肥大化防止）。
- 単体テスト（Vitest）は `Utilities.js`、`DomainRules.js`、`EventMatching.js`、`DiscordFormatter.js`、`DiscordClient.js`、`CalendarClient`、`EventRegistrationService`、`ImportService`、`EventRepository / ApplicationRepository` の純粋ロジック・サービス層に集中して作成すること。

### 2.9 ドキュメント自動更新手順
- コード変更・リファクタリングを実施した場合は、必ず対になる `docs/ARCHITECTURE.md` または `docs/SYSTEM_SPEC.md` の記述・Mermaid図を同時に更新すること。

### 2.10 Discord 連携の棲み分け規約（Webhook vs Bot REST API）
- **全体ブロードキャスト・定期通知バッチ**: 原則として **Discord Webhook** を使用する（レートリミット独立・障害影響局所化・軽量性の維持）。
- **動的リソース作成・個別チャンネル管理・ライフサイクル操作**: 必ず **Bot REST API (`DiscordClient.fetchDiscordApi`)** を使用する。

### 2.11 GAS × Discord Bot REST API のプロキシ & User-Agent 規約（Cloudflare WAF 40333 対策）
- **GAS の仕様制約と WAF ブロック**: GAS (`UrlFetchApp`) は `User-Agent` が `Google-Apps-Script` に強制固定されるため、Discord の Cloudflare WAF により Bot API リクエストが `40333: internal network error` で遮断される。
- **プロキシ経由の必須化と UA 上書き**: Bot REST API 呼び出しは必ず `PROXY_BASE_URL`（Cloudflare Workers 等）を経由させ、プロキシ側で `User-Agent` を Discord Bot 仕様（`DiscordBot (...)`）に上書きして転送する構成を前提とすること。
- **クライアントの統一**: Bot API 呼び出し時に直接 `UrlFetchApp` を叩かず、必ず認証・プロキシ置換・JSON パース・エラーハンドリングが集約された `DiscordClient.fetchDiscordApi` を経由すること。

### 2.12 動的リソース生成時のサニタイズおよび外部 ID 永続化ルール
- **チャンネル名サニタイズ**: Discord チャンネル作成時は、HTTP 400（不正文字・文字数超過）を防止するため、必ず `DiscordClient.sanitizeChannelName` によるサニタイズ（小文字化・記号除去・ハイフン区切り・99文字制限）を通すこと。
- **外部 ID の即時永続化**: カレンダー予定（`calendarEventId`）や Discord チャンネル（`discordChannelId`）等の外部リソースを動的作成した場合は、生成成功直後に必ずスプレッドシートの該当レコード（専用列）へ書き戻し（永続化）を行うこと。

### 2.13 サービス層・整形層・ドメイン層・共通関数の設計規約
- **ファイルの配置基準**:
  - 特定の外部API（Discord, Calendar, Spreadsheet）および業務ドメインに依存しない、純粋なデータ変換・フォーマット・基礎検証処理（日付のフォーマット、タイトルの文字列結合など）は必ず `spreadsheet/shared/Utilities.js` に配置すること。
  - ステータス計算、定期バッチ抽出条件（締切・先着・リセール・入金・未登録カレンダー）、Discord チャンネルオプション規則などの業務判定ロジックは `spreadsheet/domain/DomainRules.js` に、重複照合ロジックは `spreadsheet/domain/EventMatching.js` に配置すること。
  - Discord 向け Embed 整形および `REMIND_CONFIGS` は `spreadsheet/infrastructure/DiscordFormatter.js` (`DiscordFormatter`) に配置し、I/O（通信・OGP取得・シート操作）を含めないこと。
  - 外部サービス層（`EventRepository / ApplicationRepository`, `CalendarClient`, `DiscordClient`）は各自の外部リソース操作・通信のみに限定し、汎用文字列整形や他インフラ層の操作（例: `CalendarClient` 内からのシート書き戻しや Discord 通知）を持たせてはならない。
- **イベントDTO受け渡しの原則**:
  - オーケストレーション層（`WebApp.js`, `NotificationBatch.js`）やアプリケーション層（`EventRegistrationService`）でタイトル文字列や日付範囲文字列（`dateStr`）などの表示用データを事前生成してはならない。
  - サービス層・整形層（`CalendarClient`, `DiscordClient`, `DiscordFormatter`）は、基本情報を持つイベントオブジェクト（DTO: `{ id, brand, eventName, startDate, endDate, location, description }`）を引数として直接受け取り、必要な加工は各モジュール内部で共通関数を用いて行うこと。
- **GAS グローバル名前空間制約**:
  - 新規ファイルのトップレベルでは他ファイルの定数を参照せず、必ず関数内または getter 内で参照すること（ファイル読込順に依存させない）。

### 2.14 後方互換用エイリアス・不要なフォールバックコードの原則禁止
- メソッドの統合やリファクタリング、仕様変更を行う際、**後方互換用のエイリアスメソッド（旧関数名から新関数名への委譲）や旧仕様用のフォールバック分岐を原則として追加してはならない**。
- 呼び出し元（オーケストレーション層、他サービス層、テストコード等）を新しいインターフェースに合わせて一括で更新・統一し、不要になった古いコードやインターフェースは完全に削除してコードベースの簡潔性を維持すること。
- ※ ユーザーから明示的な指示があった場合、または外部公開 API 等で廃止猶予が不可欠な場合を除き、無断で後方互換エイリアスを残してはならない。

---

## 3. セキュリティ & クレデンシャル管理

### 3.1 機密情報の直接記述の禁止
- Discord Webhook URL、スプレッドシート ID、カレンダー ID などの機密情報は **ソースコード上に直接ハードコードしない**。
- **ローカル環境**: `config.local.js` で定義する。（`.gitignore` によりコミット対象外）
- **本番環境 (GAS)**: スクリプトのプロパティ (`PropertiesService.getScriptProperties()`) から取得する。

### 3.2 Git 管理対象外ファイル
- 以下は絶対に Git にコミットしないこと：
  - `config.local.js`
  - `.clasprc.json`
  - `node_modules/`

---

## 4. Git ブランチ & コミット規約

### 4.1 ブランチ運用 & タスク開始時のワークフロー
新しい作業・タスクを開始する際は、**必ず以下の最新化・クリーンアップ手順を踏んだ上で、目的に応じた専用の新規ブランチを作成して作業を行う。**

1. **`main` の最新化とマージ済みブランチの整理**:
   - `git checkout main`
   - `git pull origin main`
   - `git fetch --prune`
   - マージ済みローカルブランチの一括削除:  
     `git branch --merged main | grep -v '^\*' | grep -v 'main' | xargs git branch -d`
2. **専用作業ブランチの作成と切り替え**:
   - `main`: 安定した本番・最新コードブランチ
   - `feature/*`: 機能追加用の作業ブランチ
   - `fix/*`: バグ修正用の作業ブランチ
   - `refactor/*`: リファクタリング用の作業ブランチ
   - `docs/*`: ドキュメント作成・修正用の作業ブランチ

### 4.2 コミットメッセージの接頭辞
コミットメッセージは以下のプレフィックスを使用する：
- `feat:` 新機能追加
- `fix:` バグ修正
- `refactor:` リファクタリング（機能追加・バグ修正を含まない設計改善）
- `docs:` ドキュメント類（README, AGENTS.md等）の修正
- `style:` コードの意味に影響を与えない変更（フォーマット、空白等）

---

## 5. エージェントの作業範囲とデプロイ権限

### 5.1 エージェントが自律的に実施してよい操作
- 新タスク開始時の `main` 最新化・`git fetch --prune`・マージ済みブランチ削除
- 目的に応じた新規作業ブランチの作成と切り替え (`git checkout -b ...`)
- ローカルファイルの編集・作成・削除
- `git add` / `git commit`（コミットメッセージは規約に従う）
- `clasp pull`（GASからのコード取得）
- **作業ブランチ（`main` 以外）のリモートへの `git push`**
- **GitHub での Pull Request 作成（`gh pr create` 等）**

### 5.2 ユーザーが手動で実施する操作（エージェントは実行しない）
- `main` ブランチへの直接 push、および Pull Request のマージ操作
  - ※ PR が `main` へマージされると、GitHub Actions により本番 GAS へ自動デプロイされます。

> **理由**: 本番環境（`main` ブランチおよび本番 GAS）への直接反映は、人間が最終確認・判断した上で PR マージを行う。  
> 作業ブランチへの push および PR 作成まではエージェントが自律的に行い、ユーザーへ PR のレビュー・マージを案内する。
