<div align="center">

<a href="https://penecho.ai/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
    <img src="../assets/penecho-lines-logo.svg" alt="PenEcho" width="340">
  </picture>
</a>

<h3>Canvas で AI と一緒に考え、AI Team と一緒に形にする。</h3>

<p>
  視覚的思考とマルチエージェント開発をひとつに統合した、オープンソースのローカルファーストアプリ。<br>
  ローカル環境で無料・アカウント不要ですぐに使えます。
</p>

<p>
  <a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.2-2563eb?style=flat-square&labelColor=0f172a" alt="Release v1.5.2"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-334155?style=flat-square&labelColor=0f172a" alt="macOS, Windows, Linux">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-334155?style=flat-square&labelColor=0f172a" alt="AGPL-3.0"></a>
  <a href="https://discord.gg/3jrPJ3mXdX"><img src="https://img.shields.io/badge/discord-community-334155?style=flat-square&labelColor=0f172a&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p>
  <a href="#install"><strong>ダウンロード</strong></a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html"><strong>ブラウザで試す</strong></a> &nbsp;·&nbsp;
  <a href="https://penecho.ai">公式サイト</a> &nbsp;·&nbsp;
  <a href="#penecho-ai-team">AI Team</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">リーダーボード</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">コーヒーをおごる</a>
</p>

<p>
  <sub>対応エージェント: <strong>Claude Code</strong> · <strong>Codex</strong> · <strong>Antigravity</strong> · <strong>Kimi</strong> · <strong>DeepSeek Harness</strong> · <strong>OpenCode</strong> · <strong>Pi</strong> · <strong>omp</strong></sub>
</p>

<p>
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <strong>日本語</strong> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="README.ru.md">Русский</a> ·
    <a href="README.es.md">Español</a> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

</div>

---

| ワークスペース | 用途 |
| :--- | :--- |
| [**PenEcho&nbsp;Canvas**](#penecho-canvas)<br><sub>Desktop&nbsp;·&nbsp;npm&nbsp;·&nbsp;Web</sub> | スケッチ、数式、UI テンプレート、スライド作成、MCP リアルタイム共同編集のための無限キャンバス |
| [**PenEcho&nbsp;AI&nbsp;Team**](#penecho-ai-team)<br><sub>Canvas と同じアプリに同梱</sub> | クラウド同期、Bots、Routines、Workflows、Challengers、Code Map を備えたマルチエージェント作業環境 |

---

<a name="penecho-canvas"></a>

## PenEcho Canvas

アイデアのスケッチ、数式の可視化、UI やスライドの作成、AI とのリアルタイム協働を行うための無限空間ワークスペース。

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="../assets/canvas-maze.gif"><img src="../assets/canvas-maze.gif" width="100%" alt="手描き迷路にエージェントが青いルートを描画"></a>
      <br>
      <sub><strong>描いて解く</strong> — 手描き迷路にエージェントがルートを直接描画</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <a href="../assets/canvas-fix.gif"><img src="../assets/canvas-fix.gif" width="100%" alt="丸で囲んだ箇所にエージェントが修正案を提示"></a>
      <br>
      <sub><strong>囲んで直す</strong> — 問題箇所を囲むとその場で具体的な修正案を提示</sub>
    </td>
  </tr>
</table>

- **描画・注釈・解法** — 無限キャンバス上で自由にスケッチし、スクリーンショットを囲んで AI に直接フィードバックを求めたり、数式をインタラクティブなグラフや視覚的解説へ変換したりできます。
- **テンプレート・スライド・図表** — [29 種の UI テンプレートと 13 種のスライドデッキ](https://penecho.ai/#templates)からすぐ始められ、PowerPoint 形式での書き出しや編集可能なアーキテクチャ図の作成に対応します。
- **リアルタイム共同編集と MCP** — ロールベースの権限でキャンバスをライブ共有でき、[1 行のコマンドで任意のエージェントに MCP を接続](https://penecho.ai/agents.md)できます。

---

<a name="penecho-ai-team"></a>

## PenEcho AI Team

> [!NOTE]
> **ダウンロードは一度だけ。** PenEcho をインストールすると、Canvas と AI Team の両方が使えます。

Claude Code や Codex などのエージェントが、ひとつのタスクを分担して進めます。タスクは手元のパソコンで実行され、クラウド同期を有効にするとスマートフォンから指示を出したり、成果をチームのメンバーと共有したりできます。

<a name="cloud-and-teams"></a>

### クラウド同期・どこからでも操作・チーム共有

デフォルトでローカルファースト。クラウド同期を有効にするか共有リンクを作成するまで、データが外部へ送信されることはありません。

- **双方向クラウド同期** — ローカルの Task・Docs・ファイル・Canvas を [penecho.ai](https://penecho.ai) と毎分および各実行直後に自動同期。スマートマージと競合バックアップにより、ローカルの編集内容を確実に保護します。
- **どこからでもローカルプロジェクトを操作** — ブラウザ・スマートフォン・タブレットから [penecho.ai](https://penecho.ai) 上の同期済みプロジェクトを開き、Task の追加、質問への回答、*Run with an agent* による自宅や職場の PC での実行が可能。Task ロックが重複実行を防ぎます。
- **ワンクリックでチーム共有** — 共有リンクを発行すれば、メンバーはインストールやアカウント不要で Task・Docs・Canvas を閲覧しコメントを追加可能。共有されたプロジェクトは *Shared with you* にそのまま表示されます。

### Bots・Routines・Workflows・Challengers

| 機能 | 役割 |
| :--- | :--- |
| **Bots**<br><sub>プロジェクト<br>Canvas&nbsp;対応</sub> | プロジェクトや Canvas 専用のチャットインターフェース。本当に必要な確認事項だけを質問し、Task の作成・軌道修正・キュー追加を行い、追加の LLM 呼び出しなしでブロッカーを監視して返信を的確に橋渡しします。 |
| **Routines**<br><sub>ワンクリック<br>定期実行</sub> | 定型作業をワンクリックまたは定期実行 Task に変換（毎時・毎日・平日・毎週・任意間隔・1 回限り）。実行ごとに新しい Task を自動起動し、定期チェックやレポートを自動化します。 |
| **Workflows**<br><sub>16&nbsp;フロー<br>31&nbsp;スキル</sub> | バグ修正、コーディング、大型機能、UI 設計、調査、スライド、文書、データ、財務、学習、アート、目標ループを網羅するプレーン Markdown パイプライン。[penecho.ai/workflows](https://penecho.ai/workflows) でコミュニティパックを探すか、`create-workflow` で自作できます。 |
| **Challengers**<br><sub>29&nbsp;レビュアー<br>6&nbsp;ステージ</sub> | Idea・Plan・Make・Check・Finish・Changes の全工程をカバーする異種モデル独立レビュー（反証、コード正当性、セキュリティ、アクセシビリティ、回帰検証など）。P0/P1 の問題を検出し、同一 Task へ修正を差し戻します。 |

<p align="center">
  <a href="../assets/aibench-workflow.webp">
    <img src="../assets/aibench-workflow.webp" width="100%" alt="異種モデルの独立 Challenger と自動修正を行うワークフロー">
  </a>
  <br>
  <sub><strong>実装 → レビュー → 自動修正：</strong>Claude Code が実装し、Codex が独立 Challenger を実行して P0 1 件・P1 2 件を検出し、自動で修正へ差し戻します。</sub>
</p>

<details>
<summary><strong>並列サブタスク（Parallel Subtasks）</strong> — 大きな仕事を同一 Task 内の複数エージェントで同時進行</summary>
<br>
<p align="center">
  <a href="../assets/aibench-subtasks.webp">
    <img src="../assets/aibench-subtasks.webp" width="100%" alt="1 つの Task 内で並列実行されるサブタスク">
  </a>
  <br>
  <sub>1 つの Task 配下で 5 つのサブタスクが並列稼働し、進捗とレビュー状況をリアルタイム表示します。</sub>
</p>
</details>

### Code Map

リポジトリのアーキテクチャを一度マッピングすれば、各 Task がどのモジュールとファイルを変更しているかをリアルタイムに把握できます。

<p align="center">
  <a href="../assets/readme/card-code-map.webp">
    <img src="../assets/readme/card-code-map.webp" width="60%" alt="Code Map のプロジェクトモジュールマップ">
  </a>
  <br>
  <sub><strong>プロジェクトマップ：</strong>リポジトリ全体のサブシステム、モジュール構成、境界を越えた依存関係を俯瞰できます。</sub>
</p>

### プレーン Markdown 記録と Agent Index

- **ディスク上のプレーン Markdown** — すべての Task、実行ログ、メモリルール、Docs はワークスペース内のプレーン Markdown（`MEMORY.md`、`lines/`、`works/`、Docs）として保存され、検索・移植・Git 管理が容易です。
- **Agent Index** — 各エージェントの実測成果をローカルで記録し、[公開 Agent リーダーボード](https://penecho.ai/leaderboard)と同期します。

---

<a name="quick-start"></a><a name="install"></a>

## インストール

最新リリース: **[v1.5.2](https://github.com/penecho/penecho/releases/latest)** — 一度のダウンロードで **PenEcho Canvas** と **PenEcho AI Team** の両方が使えます。

| 方法 | 要件 | はじめ方 |
| :--- | :--- | :--- |
| **デスクトップアプリ** | macOS · Windows | [penecho.ai/downloads](https://penecho.ai/downloads.html) からダウンロード |
| **CLI (npm)** | Node.js 22.19+ | `npm install -g penecho` の後 `penecho` を実行 |
| **ブラウザ** | モダンブラウザ | [penecho.ai](https://penecho.ai) を開くだけ（インストール不要） |

アクセスコードを設定し、プロジェクトフォルダを開いて **Settings → Agents** からエージェントを追加してください。契約済みのエージェントプラン、独自の API キー、または PenEcho モデルをそのまま利用できます。

### ソースから実行

Git と Node.js 22.19+ が必要です。ビルド済みのフロントエンド資産がリポジトリに含まれているため、ビルド手順は不要です。

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # http://localhost:3888 で起動
```

ソースからデスクトップアプリを実行する場合は、初回のみ `npm run desktop:deps` を実行し、その後 `npm run desktop` を実行してください。`npm run check` で全チェックとテストを実行できます。

---

## Kimi Open Source Friends

<p align="center">
  <a href="https://www.kimi.com/code?aff=penecho">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/kimi-open-source-friends-dark.svg">
      <img src="../assets/kimi-open-source-friends-light.svg" alt="Kimi Open Source Friends" width="280">
    </picture>
  </a>
</p>

<p align="center">
  PenEcho は <strong>Kimi Open Source Friends</strong> のメンバーです。<strong>Settings → Agents</strong> から Kimi Code を追加するか、<a href="https://www.kimi.com/code?aff=penecho">Kimi Code を入手</a>してください。
</p>

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## その他

- **コミュニティ** — [公式サイト](https://penecho.ai) · [リーダーボード](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [コントリビュート](../../CONTRIBUTING.md)
- **ドキュメント** — [アーキテクチャ](../architecture.md) · [プロジェクトとタスク](../project-lines.md) · [MCP セットアップ](../mcp-setup.md) · [変更履歴](../../CHANGELOG.md)
- **支援する** — PenEcho が作業時間を節約できたら、[コーヒーをおごる](https://buymeacoffee.com/penecho) または [GitHub Sponsors](https://github.com/sponsors/penecho) で応援してください。Star や質の高いバグ報告も同じくらい励みになります。
- **ライセンス** — [AGPL-3.0-only](../../LICENSE)（[商用ライセンス](../../COMMERCIAL-LICENSE.md)あり）。[商標ポリシー](../../TRADEMARKS.md)および [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md)もご確認ください。図表レンダラーは tt-a1i 氏による [Archify](https://github.com/tt-a1i/archify)（MIT）のコードを改変して使用しています（[NOTICE](../../NOTICE) 参照）。

<details>
<summary><strong>Star 推移</strong></summary>
<br>
<p align="center">
  <a href="https://www.star-history.com/?repos=penecho%2Fpenecho&amp;type=date&amp;legend=top-left">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=penecho/penecho&amp;type=date&amp;theme=dark&amp;legend=top-left">
      <img src="https://api.star-history.com/chart?repos=penecho/penecho&amp;type=date&amp;legend=top-left" alt="PenEcho GitHub star history chart" width="760">
    </picture>
  </a>
</p>
</details>
