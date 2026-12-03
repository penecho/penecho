<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/penecho-lines-logo-dark.svg">
      <img src="docs/assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">Not another AI agent. A better way to work with yours.</h3>

<p align="center">
  Multiple agents seamlessly on one Line with one-click review, real token reduction, a cost-efficient Orchestrator, and an interactive AI Canvas.<br>
  Works with the agents you already use. Open source, free on your computer, no account needed.
</p>

<p align="center">
  <a href="https://penecho.ai">Website</a> &nbsp;·&nbsp;
  <a href="#install">Download</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Try in browser</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Agent leaderboard</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Buy me a coffee</a>
</p>

<p align="center">
  <sub>
    <strong>English</strong> ·
    <a href="docs/readme/README.zh-CN.md">简体中文</a> ·
    <a href="docs/readme/README.ja.md">日本語</a> ·
    <a href="docs/readme/README.ko.md">한국어</a> ·
    <a href="docs/readme/README.ru.md">Русский</a> ·
    <a href="docs/readme/README.es.md">Español</a> ·
    <a href="docs/readme/README.pt-BR.md">Português</a> ·
    <a href="docs/readme/README.fr.md">Français</a> ·
    <a href="docs/readme/README.de.md">Deutsch</a>
  </sub>
</p>

---

## Why PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Multiple agents on one Line &amp; one-click review</strong><br><br>
      Let one agent design, another implement, and another review in one click. <em>Send fixes</em> hands findings right back on the same Line—no copying context across chat windows.
    </td>
    <td width="50%" valign="top">
      <strong>2. Real token reduction, with proof</strong><br><br>
      Automatically decides when to start fresh with compact context or continue a warm session—cutting long-task token usage roughly in half and showing why every job saved tokens.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Cost-efficient Orchestrator</strong><br><br>
      Splits big jobs, assigns each part to the best-value agent using real-task ratings and model pricing, and learns from every completed run to keep quality high at lower cost.
    </td>
    <td width="50%" valign="top">
      <strong>4. Interactive AI Canvas &amp; Templates</strong><br><br>
      Generate UI designs, 5-slide PPT decks, diagrams, and clickable prototypes from built-in templates—or annotate images on Canvas so your agents see your marks alongside your prompt and update in place.
    </td>
  </tr>
</table>

Works with Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp, and PenEcho's built-in runner.

---

## See it in 3 minutes

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="PenEcho Lines film: multiple agents on one Line, one-click review, send fixes, token savings with proof, cost-efficient Orchestrator, and interactive AI Canvas" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Watch the full film</a></p>

<p align="center">
  <img src="docs/assets/penecho-lines-architecture.svg" alt="How a job reaches your agents: direct to one agent, or split by the Orchestrator across multiple agents sharing one project record." width="880">
</p>

---

<a name="quick-start"></a>

## Install

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **Desktop app** | Download for macOS or Windows from [penecho.ai](https://penecho.ai/downloads.html). |
| **npm** | `npm install -g penecho`, then `penecho` (Node.js 22.19 or newer). |
| **Browser** | Open [penecho.ai](https://penecho.ai). Nothing to install. |

Choose an access code, open a project folder, and add your agents in **Settings → Agents**. Use the agent plans you already pay for, your own API key, or PenEcho models.

New in 1.5.1: 20 UI Design & 13 5-slide PPT templates (4 color palettes each) with live showcases in a redesigned Quick Start gallery, embedded desktop browser per Line, default-on Orchestrator & multi-folder projects, unified Projects homepage with instant interactive Canvas examples, Windows system tray & in-Settings update check, per-Work Stop, Copy to project & agent avatars in Line rails, LaTeX in Work results, Windows DeepSeek Harness detection with an Antigravity ACP/stream-json picker, Canvas View mode & streamlined top bar, and faster loading on large projects. See the [changelog](CHANGELOG.md#151).

### Run from source

You need Git and Node.js 22.19 or newer. The built pages are part of the repository, so there is no build step.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho opens at http://localhost:3888
```

For the desktop app from source, run `npm run desktop:deps` once, then `npm run desktop`. `npm run check` runs every check and test.

---

## Kimi Open Source Friends

<p align="center">
  <a href="https://www.kimi.com/code?aff=penecho">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/kimi-open-source-friends-dark.svg">
      <img src="docs/assets/kimi-open-source-friends-light.svg" alt="Kimi Open Source Friends" width="280">
    </picture>
  </a>
</p>

PenEcho is one of the Kimi Open Source Friends. Kimi Code runs in PenEcho like any other agent: add it in **Settings → Agents**, or [get Kimi Code](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## More

- **Community:** [Website](https://penecho.ai) · [Leaderboard](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Contributing](CONTRIBUTING.md)
- **Support:** if PenEcho saved you an afternoon, [buy us a coffee](https://buymeacoffee.com/penecho) or [sponsor on GitHub](https://github.com/sponsors/penecho). A star or a good bug report helps just as much.
- **Docs:** [Architecture](docs/architecture.md) · [Project Lines](docs/project-lines.md) · [MCP setup](docs/mcp-setup.md) · [Changelog](CHANGELOG.md)
- **License:** [AGPL-3.0-only](LICENSE), with a [commercial license](COMMERCIAL-LICENSE.md) available. See the [trademark policy](TRADEMARKS.md) and [CLA](CONTRIBUTOR-LICENSE-AGREEMENT.md). Diagram renderers adapt code from [Archify](https://github.com/tt-a1i/archify) by tt-a1i (MIT); see [NOTICE](NOTICE).

<details>
<summary><strong>Star history</strong></summary>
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
