# 📋 AIドキュメントメンテナンス & 開発自動化指示書

## 1. 目的と運用方針

本指示書は、`miyagey/discord-notifier` リポジトリにおける **ドキュメント更新・コード修正・設計維持を AI アシスタントへ委譲するための運用ルール** を定義します。

AI は作業を実施する際、本指示書および `AGENTS.md` に定められた規範を遵守し、ドキュメント同士の二重管理や構成との乖離を防止しなければなりません。

---

## 2. ドキュメントの配置と正本（役割分担）

リポジトリ内のドキュメントは以下の 9 ファイルで構成し、各トピックの**正本**を 1 箇所に定めます。他ドキュメントでは同じ内容を重複記述せず、リンク参照に寄せます。

```text
.
├── README.md                       # 1. 開発者ガイド (セットアップ・コマンド・CI/CD)
├── AGENTS.md                       # 2. AIエージェント用行動規範 & プロンプト制約
└── docs/
    ├── ARCHITECTURE.md             # 3. アーキテクチャ & モジュール構造設計書
    ├── SYSTEM_SPEC.md              # 4. 共通仕様書 (全体データフロー・DTO・Discord通知)
    ├── API_SPEC.md                 # 5. API インターフェース仕様書 (外部取込API・RPC)
    ├── DOCUMENTATION_GUIDE.md      # 6. ドキュメント運用・Mermaid 描き分け基準（本ファイル）
    └── design/                     # 機能別詳細設計
        ├── BATCH_DESIGN.md         # 7. 定期通知バッチ・メンテナンス詳細設計
        ├── API_DESIGN.md           # 8. API・重複判定・登録フロー詳細設計
        └── WEBAPP_DESIGN.md        # 9. Webアプリ画面・RPC連携詳細設計
```

### 📄 ファイル別編集ルール（正本定義）

* **`README.md`**: 環境構築・クレデンシャル設定・`clasp` / `npm` コマンド・CI/CD 設定など、開発者のオンボーディングに必要な手順のみを記述する。トリガー詳細は `docs/design/BATCH_DESIGN.md`、API 契約は `docs/API_SPEC.md`、設計・レイヤー構造は `docs/ARCHITECTURE.md` へのリンクで案内する。
* **`AGENTS.md`**（`.agents/AGENTS.md` と内容を同期、相対リンクのみ調整）: AI コーディング時に絶対遵守すべき「行動指針・制約ルール」のみを命令形で記述する。
* **`docs/ARCHITECTURE.md`**: `src/` 配下 5 ディレクトリ（`interface` / `application` / `domain` / `infrastructure` / `shared`）の層構造、モジュール依存関係、DTO パターン、共通エラーハンドリング方針の正本。
* **`docs/SYSTEM_SPEC.md`**: 全体データフロー、データモデル（`EventDto` / `ApplicationDto`・シート数式）、および全機能共通の Discord 通知仕様の正本。各機能の概要は数行にとどめ、`API_SPEC.md` と `docs/design/` 配下へリンクする。
* **`docs/API_SPEC.md`**: API 利用者が読む範囲（外部取込 API と Webアプリ RPC のエンドポイント・認証・入出力 JSON・フィールド制約・エラー形式・`dryRun`・互換性方針）を 1 ファイルに閉じる。内部処理は書かない。
* **`docs/design/` 配下（編集ルール）**:
  * 1 機能の内部処理・判定条件・シーケンス・画面連携など実装に密接な詳細のみを記述する。
  * 複数機能で共有する登録フロー本体（`EventRegistrationService`）は `docs/design/API_DESIGN.md` に集約し、`WEBAPP_DESIGN.md` や `BATCH_DESIGN.md` からは参照リンクで繋ぐ。
  * API 契約（リクエスト／レスポンス JSON・制約表）や `ARCHITECTURE.md` の共通設計原則は重複記述せず、各正本へリンクする。
* **`docs/DOCUMENTATION_GUIDE.md`**: ドキュメント構成ルールと Mermaid 図の描き分け基準を管理する。

### 🧭 配置判定の目安

迷った場合は以下の基準で配置先を決定します：

| 書きたい内容 | 配置先 |
| :--- | :--- |
| 利用者向けの約束（共通データ・通知／API 入出力契約） | `docs/SYSTEM_SPEC.md` / `docs/API_SPEC.md` |
| 共通の作り（レイヤー構造・命名・エラー処理・プロキシ対策） | `docs/ARCHITECTURE.md` |
| 1 機能の処理詳細（バッチ抽出・重複判定・画面制御） | `docs/design/` 配下 |
| AI への命令・制約 | `AGENTS.md`（`.agents/AGENTS.md` と同期） |
| 開発・構築・デプロイの手順 | `README.md` |

---

## 3. Mermaid 図の描き分け・構文チェック基準

AI がドキュメント内の Mermaid 図を作成・更新する場合は、以下の基準に従います。

1. **構文安全性**:
   * ノード ID には英数字とアンダースコアのみを使用し、空白・スラッシュ `/` を含めない（複合ノード参照を作らない）。
   * ノードや矢印のラベルに括弧 `()` などの記号を含む場合は必ずダブルクォートで囲む。
   * 矢印ラベルに処理順序を示す「数字（`1.`, `2.` 等）」を付けず、データ通信・呼び出し内容のみを記述する。
   * 編集後、すべてのエッジ参照先がノードまたはサブグラフとして定義済みであることを確認する。

2. **`docs/SYSTEM_SPEC.md` 用（機能・データフロー図）**:
   * 内部クラス名やファイル名には踏み込まず、3 階層（入力・トリガー ➔ アプリケーション処理 ➔ データストア・外部連携）の機能的繋がりを描画する。

3. **`docs/ARCHITECTURE.md` 用（モジュール・レイヤー構造図）**:
   * `src/` 配下のディレクトリ構造（`interface/`, `application/`, `domain/`, `infrastructure/`, `shared/`）および外部リソースに対応する層構造と依存関係（呼び出し方向）を明示する。
   * `EventRepository`、`ApplicationRepository`、`CalendarClient`、`DiscordClient`、`DiscordFormatter`、`EventRegistrationService`、`ImportService`、`DomainRules.js`、`EventMatching.js` など実在するオブジェクト・ファイル名と一致させる。

4. **`docs/design/API_DESIGN.md` 用（シーケンス図）**:
   * `sequenceDiagram` を用い、API 受付から認証・検証・排他制御・照合・登録・外部リソース作成・ID 書き戻し・レスポンス返却までの時系列のやり取りを描画する。
   * `participant` のエイリアス ID には英数字とアンダースコアのみを使用し、表示ラベルに記号を含む場合はダブルクォートで囲む。

---

## 4. 作業実行フロー（AI への指示手順）

今後 AI にドキュメント改修や更新を行わせる際は、以下のプロンプトテンプレートを用いて依頼してください。

```text
【指示内容】
本リポジトリの関連ドキュメント（docs/ARCHITECTURE.md, docs/SYSTEM_SPEC.md, docs/API_SPEC.md, docs/design/*.md）を最新のコード構成に基づいて更新してください。

【実行要件】
1. AGENTS.md および docs/DOCUMENTATION_GUIDE.md の正本ルール・配置判定・Mermaid 基準に従うこと。
2. Mermaid 図は SYSTEM_SPEC (機能データフロー) / ARCHITECTURE (モジュール依存関係) / design/API_DESIGN (シーケンス図) で観点を描き分け、全エッジ参照の整合性を確認すること。
3. 二重記述を避け、他ドキュメントの正本を参照リンクで案内すること。
```
