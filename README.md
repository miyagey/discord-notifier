# Discord Notifier (GAS Project)

Google Apps Script (GAS) を活用し、チケット申込・イベントスケジュールの管理、Google カレンダーへの自動同期、Webアプリ（カンバンボード）による閲覧・登録、外部取込 API、および Discord へのリマインド通知を行う統合通知システムです。

---

## 📚 ドキュメント構成

プロジェクトの理解・開発・保守のためのドキュメントは以下の体系で整理されています。各トピックの**正本**は 1 箇所に集約されています。

| ドキュメント | 正本となる範囲・目的 |
| :--- | :--- |
| **[`README.md`](README.md)** | **開発者向け（本ドキュメント）**: 環境構築、クレデンシャル設定、clasp / npm コマンド、CI/CD 手順 |
| **[`AGENTS.md`](AGENTS.md)** | **AI エージェント向け**: コード生成制約、カプセル化ルール、Git 運用規約 |
| **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** | **設計・構造の正本**: レイヤー構造、モジュール依存関係（Mermaid）、DTO 規約、429 リトライ・プロキシ対策 |
| **[`docs/SYSTEM_SPEC.md`](docs/SYSTEM_SPEC.md)** | **共通仕様の正本**: 機能データフロー（Mermaid）、シートエンティティ、Discord 通知仕様 |
| **[`docs/API_SPEC.md`](docs/API_SPEC.md)** | **API 仕様の正本**: 外部取込 API（`upsertEventApplications`）・Webアプリ RPC の入出力・認証・エラー形式 |
| **[`docs/design/BATCH_DESIGN.md`](docs/design/BATCH_DESIGN.md)** | **バッチ詳細設計**: トリガー一覧、抽出条件（`DomainRules.js`）、`REMIND_CONFIGS`、カレンダー登録・メンテナンス |
| **[`docs/design/API_DESIGN.md`](docs/design/API_DESIGN.md)** | **API 詳細設計**: 登録フロー（シーケンス図・`EventRegistrationService`）、重複判定、排他制御・採番 |
| **[`docs/design/WEBAPP_DESIGN.md`](docs/design/WEBAPP_DESIGN.md)** | **Webアプリ詳細設計**: 画面・アーカイブ仕様、`doGet` 初期注入、Discord 3 択画面フロー、単一ファイル構成の制約 |
| **[`docs/DOCUMENTATION_GUIDE.md`](docs/DOCUMENTATION_GUIDE.md)** | **文書運用**: ドキュメント役割分担、配置判定、Mermaid 描き分け基準 |

---

## 📁 ディレクトリ構成

スプレッドシート側の GAS プロジェクトを `src/` 配下に 5 層ディレクトリ構成で配置しています（旧 Google フォーム連携は廃止済み。詳細は [docs/SYSTEM_SPEC.md](docs/SYSTEM_SPEC.md) を参照）。

```text
.
├── .github/
│   └── workflows/
│       └── deploy.yml                  # GitHub Actions 自動デプロイワークフロー (CI/CD)
├── AGENTS.md                           # AI エージェント用行動規範
├── .agents/AGENTS.md                   # 同上（サブツール参照用・相対リンク調整版）
├── docs/                               # 各種設計・仕様書
│   ├── ARCHITECTURE.md                 # アーキテクチャ & 設計方針書
│   ├── SYSTEM_SPEC.md                  # 共通システム & データ仕様書
│   ├── API_SPEC.md                     # API インターフェース仕様書
│   ├── DOCUMENTATION_GUIDE.md          # ドキュメント運用ガイド
│   └── design/                         # 機能別詳細設計書
│       ├── BATCH_DESIGN.md             # 定期通知バッチ・メンテナンス詳細設計
│       ├── API_DESIGN.md               # API・重複判定・登録フロー詳細設計
│       └── WEBAPP_DESIGN.md            # Webアプリ画面・RPC連携詳細設計
├── config.local.example.js             # ローカル設定テンプレート
├── package.json                        # clasp 操作・構文検証・テスト用スクリプト
├── jsconfig.json                       # JS 開発用エディタ設定
└── src/                                # GAS プロジェクト（clasp rootDir）
    ├── .clasp.json                     # clasp 設定ファイル
    ├── .claspignore                    # clasp 除外設定
    ├── appsscript.json                 # GAS マニフェスト (Webアプリ設定含む)
    ├── interface/                      # インターフェース層
    │   ├── WebApp.js                   # Webアプリ公開 (doGet/doPost) & RPC API
    │   ├── NotificationBatch.js        # 定期リマインド・カレンダー同期オーケストレーション
    │   └── index.html                  # Webアプリ SPA UI（単一ファイル構成）
    ├── application/                    # アプリケーション層
    │   ├── EventRegistrationService.js # イベント・申込の登録/更新ユースケース
    │   └── ImportService.js                # ImportService: 外部取込 HTTP POST API
    ├── domain/                         # ドメイン層 (純粋ロジック)
    │   ├── DomainRules.js              # ステータス計算・チャンネル規則・抽出判定
    │   └── EventMatching.js            # 重複判定・照合用正規化・日付範囲判定
    ├── infrastructure/                 # インフラ層
    │   ├── EventRepository.js          # イベント永続化・MASTER_COL 隠蔽
    │   ├── ApplicationRepository.js    # 申込永続化・APPLY_COL 隠蔽
    │   ├── CalendarClient.js           # Google カレンダー同期・更新処理
    │   ├── DiscordClient.js            # Discord Webhook / Bot REST API 送信・チャンネル生成
    │   └── DiscordFormatter.js         # Discord Embed 整形・REMIND_CONFIGS
    └── shared/                         # 共通
        ├── Config.js                   # 設定値・プロパティ取得管理
        ├── Types.js                    # JSDoc DTO 型定義
        ├── Utilities.js                # 日付整形・検証・採番・シート取得・エラーロガー
        └── Maintenance.js              # 手動実行用メンテナンススクリプト
```

---

## ✨ 機能概要

- **Webアプリ (`doGet` / `index.html`)**: イベント・申込の閲覧／登録／更新／アーカイブ表示。新規イベント登録時の Discord チャンネル 3 択（新規作成 / 作成しない / 既存と共有）、編集時のカレンダー自動同期に対応。
- **外部取込 API (`doPost` / `upsertEventApplications`)**: 監視エージェントからの JSON 一括登録（認証・重複判定・`dryRun`・`options.discordChannel` 3 択対応）。
- **定期通知バッチ**: 申込締切（通常 / 翌日先着 / リセール）、入金締切、未登録カレンダー同期、明日の予定通知をトリガーで自動実行。

API 入出力は **[`docs/API_SPEC.md`](docs/API_SPEC.md)**、データエンティティ・Discord 通知仕様は **[`docs/SYSTEM_SPEC.md`](docs/SYSTEM_SPEC.md)**、各機能の詳細設計は **[`docs/design/`](docs/design/API_DESIGN.md)**（[バッチ](docs/design/BATCH_DESIGN.md) / [API](docs/design/API_DESIGN.md) / [Webアプリ](docs/design/WEBAPP_DESIGN.md)）を参照してください。

---

## 🔐 クレデンシャル & 環境設定

機密情報（Webhook URL やスプレッドシート ID 等）を保護するため、ローカル環境と本番環境（GAS）で設定方法を分離しています。

### 方法 A: ローカル開発環境での設定 (推奨)

1. **設定ファイルの作成**  
   `config.local.example.js` をコピーして `src/config.local.js` を作成します（`.gitignore` により Git コミット対象外）。
   ```bash
   cp config.local.example.js src/config.local.js
   ```

2. **設定値の入力**  
   作成した `src/config.local.js` に実際の URL や ID を設定します。各キーの意味は下の「スクリプトのプロパティ」表を参照してください。

### 方法 B: GAS 本番環境での設定 (スクリプトのプロパティ)

GAS エディタの **`⚙️ プロジェクトの設定 > スクリプトのプロパティ`** に以下を登録します（対応定数は `src/shared/Config.js` を参照）。

| プロパティ名 (キー) | 必須 | 説明 | 設定例 |
| :--- | :---: | :--- | :--- |
| `COMMON_SHEET_URL` | 必須 | 管理用スプレッドシートの URL | `https://docs.google.com/spreadsheets/d/...` |
| `CALENDAR_ID` | 必須 | Google カレンダー ID | `xxxx@group.calendar.google.com` |
| `PROXY_BASE_URL` | 任意 | Discord 送信用リバースプロキシのベース URL（WAF 対策） | `https://my-discord-proxy.workers.dev` |
| `WEBHOOK_APPLY` | 必須 | 申込締切通知用 Discord Webhook URL | `https://discord.com/api/webhooks/...` |
| `WEBHOOK_PAYMENT` | 必須 | 入金締切通知用 Discord Webhook URL | `https://discord.com/api/webhooks/...` |
| `WEBHOOK_CALENDAR` | 必須 | カレンダー同期・予定通知用 Discord Webhook URL | `https://discord.com/api/webhooks/...` |
| `WEBAPP_URL` | 任意 | Webアプリ公開 URL（Cloudflare 等の短縮 URL） | `https://ticket.example.com` |
| `DISCORD_BOT_TOKEN` | 任意 | Discord Bot Token（イベントチャンネル自動作成用） | `（Bot トークン）` |
| `DISCORD_GUILD_ID` | 任意 | Discord サーバー ID (Guild ID) | `123456789012345678` |
| `DISCORD_CATEGORY_ID` | 任意 | Discord チャンネル作成先カテゴリ ID | `123456789012345678` |
| `IMPORT_API_TOKEN` | 任意 | 外部取込 API (`doPost`) 認証トークン（Script Properties 最優先） | `（ランダムな秘密文字列）` |

---

## 🚀 GitHub Actions 自動デプロイ (CI/CD)

`.github/workflows/deploy.yml` により、PR 検証（CI）と `main` マージ時の自動デプロイ（CD）を運用しています。

- **PR 作成・コミット時 (CI)**: `npm run lint` および `npm test` を実行（デプロイなし）。
- **`main` マージ時 (CD)**: `src/` または `package*.json` の変更を検知し、`clasp push --force` を実行。`WEBAPP_DEPLOYMENT_ID` が設定されている場合は `clasp deploy` で Webアプリバージョンも自動更新します。

### 必要な GitHub Secrets

リポジトリの **Settings > Secrets and variables > Actions** に以下を登録します：

| Secret 名 | 必須 | 内容 |
| :--- | :---: | :--- |
| `CLASPRC_JSON` | **必須** | ローカルの `~/.clasprc.json` の JSON 文字列全体（`cat ~/.clasprc.json \| pbcopy` で取得可能）。 |
| `WEBAPP_DEPLOYMENT_ID` | 任意 | スプレッドシート Web アプリのデプロイ ID。設定時は本番バージョンを自動更新。 |

---

## 🛠️ ローカル開発コマンド (`npm scripts`)

```bash
# 構文チェック (src/ 配下の全 .js を node --check 検証)
npm run lint

# 単体テスト (Vitest)
npm test

# 単体テスト (ウォッチモード)
npm run test:watch

# GAS からコードを取得 (clasp pull)
npm run pull

# GAS へコードを反映 (clasp push)
npm run push
```

---

## ⏰ 自動化トリガー

GAS エディタの「トリガー」（時間主導型）に設定する対象関数（`remindEndDate` / `remindPaymentEndDate` / `notifyTomorrowEvents` / `registerEventsToCalendar`）の推奨タイミング・抽出条件・0 件時挙動は **[`docs/design/BATCH_DESIGN.md`](docs/design/BATCH_DESIGN.md)** を参照してください。
