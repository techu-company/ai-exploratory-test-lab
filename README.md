# ai-exploratory-test-lab

AIエージェント（Claude Code + Playwright MCP）に探索的テストをさせ、AIに渡す情報によって「検証できた不具合の件数」がどう変わるかを調べた実験の一式です。

- A0: 何も渡さない
- A1: 仕様書（v0.9、一部未確定）を渡す
- A2: 仕様書に加えて、比較用アプリ（仕込んだ12件の不具合をすべて無効にした同じアプリ）を渡す

各条件3回、計9回の結果と、報告をLLMを使わずに判定するプログラムを含みます。

解説記事: [Qiita](https://qiita.com/TechU_Engineering/items/ba092a89f9372165dd9a) / [Zenn](https://zenn.dev/techu_jp/articles/e5c0005857cedc)

## 結果（検証できた不具合の件数、12件中）

| 条件 | 1回目 | 2回目 | 3回目 |
|---|---|---|---|
| A0 | 8 | 9 | 8 |
| A1 | 7 | 7 | 7 |
| A2 | 9 | 10 | 10 |

詳細は [docs/main-results.md](docs/main-results.md) を参照してください。小さなアプリ1つ、モデル1つ、各条件3回の結果で、AIの検出率として一般化できる数字ではありません。

## 構成

| パス | 内容 |
|---|---|
| `app/` | 受発注・在庫・承認の小さなWebアプリ（Node.js、外部依存なし）。不具合12件をフラグで切り替え |
| `docs/contract.md` | 判定に使う業務ルール（AIには見せていない） |
| `docs/bug-catalog.md`, `docs/selection-criteria.md` | 不具合の一覧と選び方 |
| `spec/spec-a1.md` | AIに渡した仕様書 v0.9 |
| `harness/` | プロンプト、報告用MCPサーバー、実行スクリプト、隔離の確認スクリプト |
| `eval/` | 判定プログラム（再生、不具合の特定、業務ルールの判定）とテスト用の報告データ |
| `results/main-1` … `main-9` | 各試行の報告（`reports/`）、判定結果（`eval.json`）、サーバー側の計測（`probe-*.jsonl`）、アクセスログ、実行条件（`meta.json`）、スキャン結果（`scan.json`） |
| `docs/pilot-notes.md` | 試験運用（不具合5件）で判定方式を直した記録 |

AIの操作ログ全文（セッションログ）は含めていません。

## 判定の仕組み

報告ごとに、次の3つをすべて満たしたものを「検証できた報告」としています。

1. 報告の手順を不具合版と比較用アプリでそれぞれ2回再生し、不具合版でだけ報告どおりの値になる
2. その不具合1件だけを有効にした版で再現し、1件だけを無効にした版では再現しない
3. 見えた値が `docs/contract.md` の業務ルールの違反に当たる

比較用アプリで再生が止まった場合は、業務ルールのエラー表示（または操作ボタンの非表示）があり、かつ注文・在庫・履歴のデータが変わっていないときだけ「業務ルールどおりに拒否された」とみなします（oracle v2.1）。

## 動かし方

Node.js 24 と Playwright（Chromium）が必要です。判定はLinux（WSL2を含む）で確認しています。

```bash
npm install
npx playwright install chromium

# アプリを起動（FLAGS=all で12件すべて有効、none で比較用アプリ）
PORT=4101 DB=/tmp/bug.db FLAGS=all RESET=1 node app/server.mjs
PORT=4102 DB=/tmp/ref.db FLAGS=none RESET=1 node app/server.mjs

# 判定プログラムのテスト（テスト用の報告データ21件）
node eval/check-fixtures.mjs

# 1回分の報告を判定し直す（results/main-1/eval.json を上書き）
node eval/evaluate-run.mjs results/main-1
```

AIの試行（`harness/run.mjs`）は Claude Code の `claude -p` を使います。実行にはClaude Codeの利用環境が必要で、費用が発生します。

## ライセンス

MIT License. アプリ、不具合、仕様書、業務ルールはこの実験のために作成したもので、実在の業務システムのコードやデータは含みません。
