<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">もうひとつの AI Agent ではなく、あなたの Agent と働くためのより良い方法。</h3>

<p align="center">
  複数の Agent が 1 本の Line でシームレスに連携し、ワンクリックでレビュー、実際のトークン削減、コスト効率の高い Orchestrator、そしてインタラクティブな AI Canvas。<br>
  今使っている Agent がそのまま使えます。オープンソース、ローカルで無料、アカウント不要。
</p>

<p align="center">
  <a href="https://penecho.ai">公式サイト</a> &nbsp;·&nbsp;
  <a href="#install">ダウンロード</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">ブラウザーで試す</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Agent リーダーボード</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">コーヒーをおごる</a>
</p>

<p align="center">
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

---

## PenEcho Lines を選ぶ理由

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. 複数の Agent を 1 本の Line で、ワンクリックレビュー</strong><br><br>
      ある Agent が設計し、別の Agent が実装し、さらに別の Agent がワンクリックでレビューします。<em>Send fixes</em> は指摘を同じ Line にそのまま返すので、チャット画面をまたいで文脈をコピーする必要はありません。
    </td>
    <td width="50%" valign="top">
      <strong>2. 実測できるトークン削減</strong><br><br>
      コンパクトな文脈で新しく始めるか、温かいセッションを続けるかを自動で判断し、長いタスクのトークン使用量をおよそ半分に。各ジョブがなぜトークンを節約できたかも表示します。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. コスト効率の高い Orchestrator</strong><br><br>
      大きな仕事を分割し、実タスクの評価とモデル価格をもとに各パートを最も得な Agent に割り当て、完了した実行から学んで低コストのまま品質を保ちます。
    </td>
    <td width="50%" valign="top">
      <strong>4. インタラクティブな AI Canvas</strong><br><br>
      クリックできるプロトタイプを操作し、画像に直接注釈や編集を加え、Canvas 上で AI と視覚的に作業できます。Agent はプロンプトと一緒にあなたの描き込みを見て、その場で更新します。
    </td>
  </tr>
</table>

Claude Code、Codex、OpenCode、Antigravity、Kimi、Pi、DeepSeek Harness、omp、および PenEcho 組み込みランナーに対応しています。

---

## 3 分でわかる

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="PenEcho Lines の映像：複数の Agent を 1 本の Line で、ワンクリックレビュー、修正の送信、根拠付きのトークン削減、コスト効率の高い Orchestrator、インタラクティブな AI Canvas" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ 本編を見る</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="タスクが Agent に届く仕組み：1 つの Agent に直接届けるか、Orchestrator が同じプロジェクト記録を共有する複数の Agent に分割して届けます。" width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## インストール

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **デスクトップアプリ** | [penecho.ai](https://penecho.ai/downloads.html) から macOS 版または Windows 版をダウンロード。 |
| **npm** | `npm install -g penecho` のあと `penecho` を実行（Node.js 22.19 以上）。 |
| **ブラウザー** | [penecho.ai](https://penecho.ai) を開くだけ。インストール不要。 |

アクセスコードを設定し、プロジェクトフォルダーを開いて、**設定 → Agents** からお使いの Agent を追加します。すでに契約中の Agent プラン、ご自身の API キー、または PenEcho モデルを利用できます。

1.5.1 の新機能：Line ごとのデスクトップ内蔵ブラウザ、既定でオンになり記憶される Orchestrator 付きのクイックスタート、複数コードフォルダ対応プロジェクト、Work 単位の停止と即時アーカイブ、プロジェクトへのコピーとドキュメントフォルダーごとの既読マーク、Work 結果の LaTeX、Windows DeepSeek Harness の検出と Antigravity の ACP/stream-json 選択、Canvas 閲覧モードと Cloud および Canvas/MCP の改善、大規模プロジェクトの高速読み込み。詳しくは [変更履歴](../../CHANGELOG.md#151) をご覧ください。

### ソースから実行する

Git と Node.js 22.19 以上が必要です。ビルド済みのページがリポジトリに含まれているため、ビルド手順は不要です。

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho が http://localhost:3888 で開きます
```

ソースからデスクトップアプリを実行する場合は、最初に一度 `npm run desktop:deps` を実行し、その後 `npm run desktop` を実行します。`npm run check` で全チェックとテストを実行できます。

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

PenEcho は Kimi Open Source Friends の一員です。Kimi Code も他の Agent と同様に PenEcho 上で動作します。**設定 → Agents** から追加するか、[Kimi Code を入手](https://www.kimi.com/code?aff=penecho) してください。

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## その他

- **コミュニティ：** [公式サイト](https://penecho.ai) · [リーダーボード](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [コントリビュート](../../CONTRIBUTING.md)
- **支援する：** PenEcho が午後の時間を節約してくれたなら、[コーヒーをおごる](https://buymeacoffee.com/penecho) か [GitHub Sponsors](https://github.com/sponsors/penecho) で応援していただけると嬉しいです。スターや丁寧なバグ報告も同じくらい力になります。
- **ドキュメント：** [アーキテクチャ](../architecture.md) · [Project Lines](../project-lines.md) · [MCP セットアップ](../mcp-setup.md) · [変更履歴](../../CHANGELOG.md)
- **ライセンス：** [AGPL-3.0-only](../../LICENSE)（[商用ライセンス](../../COMMERCIAL-LICENSE.md) もあります）。[商標ポリシー](../../TRADEMARKS.md) と [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md) をご覧ください。図表レンダラーは tt-a1i による [Archify](https://github.com/tt-a1i/archify)（MIT）のコードを改変しています。詳しくは [NOTICE](../../NOTICE) をご覧ください。

<details>
<summary><strong>Star の推移</strong></summary>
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
