# 📋 AIドキュメントメンテナンス & 開発自動化指示書

## 1. 目的と運用方針

本指示書は、`miyagey/discord-notifier` リポジトリにおける **ドキュメント更新・コード修正・設計維持を AI アシスタントへ委譲するための運用ルール** を定義します。

AI は作業を実施する際、本指示書および `AGENTS.md` に定められた規範を遵守し、ドキュメント同士の二重管理や構成との乖離を防止しなければなりません。

---

## 2. ドキュメントの配置と正本（役割分担）

リポジトリ内のドキュメントは以下の 5 ファイルで構成し、各トピックの**正本**を 1 箇所に定めます。他ドキュメントでは同じ内容を重複記述せず、リンク参照に寄せます。

```text
.
├── README.md                     # 1. 開発者ガイド (セットアップ・コマンド・CI/CD)
├── AGENTS.md                     # 2. AIエージェント用行動規範 & プロンプト制約
└── docs/
    ├── ARCHITECTURE.md           # 3. アーキテクチャ & モジュール構造設計書
    ├── SYSTEM_SPEC.md            # 4. システム機能・データ構造・API・トリガー仕様書
    └── DOCUMENTATION_GUIDE.md    # 5. ドキュメント運用・Mermaid 描き分け基準（本ファイル）
```

### 📄 ファイル別編集ルール（正本定義）

* **`README.md`**: 環境構築・クレデンシャル設定・`clasp` / `npm` コマンド・CI/CD 設定など、開発者のオンボーディングに必要な情報のみを記述する。API 詳細やトリガー仕様は `docs/SYSTEM_SPEC.md`、設計・レイヤー構造の詳細は `docs/ARCHITECTURE.md` へのリンクで案内する。
* **`AGENTS.md`**（`.agents/AGENTS.md` と内容を同期、相対リンクのみ調整）: AI コーディング時に絶対遵守すべき「行動指針・制約ルール」のみを命令形で記述する。
* **`docs/ARCHITECTURE.md`**: `spreadsheet/` 配下 5 ディレクトリ（`interface` / `application` / `domain` / `infrastructure` / `shared`）の層構造、モジュール依存関係、DTO パターン、エラーハンドリング方針の正本。
* **`docs/SYSTEM_SPEC.md`**: 機能概要、データモデル（`EventDto` / `ApplicationDto`・シート数式）、Webアプリ API、外部取込 API、定期通知バッチ・トリガー、Discord 通知仕様の正本。
* **`docs/DOCUMENTATION_GUIDE.md`**: ドキュメント構成ルールと Mermaid 図の描き分け基準を管理する。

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
   * `spreadsheet/` 配下のディレクトリ構造（`interface/`, `application/`, `domain/`, `infrastructure/`, `shared/`）および外部リソースに対応する層構造と依存関係（呼び出し方向）を明示する。
   * `EventRepository`、`ApplicationRepository`、`CalendarClient`、`DiscordClient`、`DiscordFormatter`、`EventRegistrationService`、`ImportService`、`DomainRules.js`、`EventMatching.js` など実在するオブジェクト・ファイル名と一致させる。

---

## 4. 作業実行フロー（AI への指示手順）

今後 AI にドキュメント改修や更新を行わせる際は、以下のプロンプトテンプレートを用いて依頼してください。

```text
【指示内容】
本リポジトリの docs/ARCHITECTURE.md および docs/SYSTEM_SPEC.md を最新のコード構成に基づいて更新してください。

【実行要件】
1. AGENTS.md および docs/DOCUMENTATION_GUIDE.md の正本ルール・Mermaid 基準に従うこと。
2. Mermaid 図は SYSTEM_SPEC (機能データフロー) と ARCHITECTURE (モジュール依存関係) で観点を描き分け、全エッジ参照の整合性を確認すること。
3. 二重記述を避け、他ドキュメントの正本を参照リンクで案内すること。
```
