<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">不是又一个 AI Agent，而是与你的 Agent 协作的更好方式。</h3>

<p align="center">
  多个 Agent 在同一条 Line 上无缝协作，一键审阅，真实减少 token 用量，高性价比的 Orchestrator，以及可交互的 AI 画布。<br>
  直接接入你正在用的 Agent。开源、在你的电脑上免费使用、无需账号。
</p>

<p align="center">
  <a href="https://penecho.ai">官网</a> &nbsp;·&nbsp;
  <a href="#install">下载</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">浏览器试用</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Agent 排行榜</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">请我喝杯咖啡</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <strong>简体中文</strong> ·
    <a href="README.ja.md">日本語</a> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="README.ru.md">Русский</a> ·
    <a href="README.es.md">Español</a> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## 为什么选择 PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. 多个 Agent 共用一条 Line，一键审阅</strong><br><br>
      让一个 Agent 设计、另一个实现、再一个一键审阅。<em>发送修复</em>会把审阅发现直接交回同一条 Line——无需在聊天窗口之间复制上下文。
    </td>
    <td width="50%" valign="top">
      <strong>2. 真实减少 token 用量，且有据可查</strong><br><br>
      自动判断何时用精简上下文重新开始、何时续接热会话——把长任务的 token 用量大约减半，并说明每个任务为何省下了 token。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. 高性价比的 Orchestrator</strong><br><br>
      拆分大任务，依据真实任务评分和模型价格把每一部分交给最划算的 Agent，并从每次完成的运行中学习，以更低成本保持高质量。
    </td>
    <td width="50%" valign="top">
      <strong>4. 可交互的 AI 画布与模板</strong><br><br>
      用内置模板生成 UI 设计、5 页 PPT 演示文稿、图表和可点击原型——或在画布上直接标注图片，Agent 会同时看到你的标注与提示词并就地更新。
    </td>
  </tr>
</table>

支持 Claude Code、Codex、OpenCode、Antigravity、Kimi、Pi、DeepSeek Harness、omp，以及 PenEcho 内置运行器。

---

## 3 分钟看懂

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="PenEcho Lines 影片：多个 Agent 共用一条 Line、一键审阅、发送修复、有据可查的 token 节省、高性价比的 Orchestrator，以及可交互的 AI 画布" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ 观看完整影片</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="任务如何到达你的 Agent：直接交给一个 Agent，或由 Orchestrator 拆分给共享同一份项目记录的多个 Agent。" width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## 安装

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **桌面应用** | 前往 [penecho.ai](https://penecho.ai/downloads.html) 下载 macOS 或 Windows 版。 |
| **npm** | 运行 `npm install -g penecho`，再运行 `penecho`（需要 Node.js 22.19 或更高版本）。 |
| **浏览器** | 打开 [penecho.ai](https://penecho.ai)，无需安装。 |

设置一个访问码，打开项目文件夹，并在 **设置 → Agents** 中添加你的 Agent。可直接使用你已订阅的 Agent 套餐、你自己的 API key，或 PenEcho 模型。

1.5.1 新内容：20 套 UI 设计模板与 13 套 5 页 PPT 模板（各 4 套配色）及实时示例陈列、全新简洁的快速开始 `+` 模板画廊与流畅过渡、每条 Line 独立的桌面内嵌浏览器、默认开启的 Orchestrator 与多代码目录项目、统一的项目首页与即点即看的交互式画布示例、Windows 关闭隐藏至系统托盘与设置内检查更新、单条 Work 停止、复制到项目与 Line 节点 Agent 头像、Work 结果中的 LaTeX、Windows DeepSeek Harness 检测与 Antigravity ACP/stream-json 选择、画布浏览模式与精简顶栏，以及大型项目更快的加载速度。查看 [更新日志](../../CHANGELOG.md#151)。

### 从源码运行

需要 Git 和 Node.js 22.19 或更高版本。构建好的页面已包含在仓库中，无需构建步骤。

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho 会在 http://localhost:3888 打开
```

如需从源码运行桌面应用，先运行一次 `npm run desktop:deps`，再运行 `npm run desktop`。运行 `npm run check` 可执行全部检查和测试。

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

PenEcho 是 Kimi Open Source Friends 成员之一。Kimi Code 与其他 Agent 一样可在 PenEcho 中直接运行：在 **设置 → Agents** 中添加，或 [获取 Kimi Code](https://www.kimi.com/code?aff=penecho)。

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## 更多

- **社区：** [官网](https://penecho.ai) · [排行榜](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [参与贡献](../../CONTRIBUTING.md)
- **支持我们：** 如果 PenEcho 帮你省下了一个下午，欢迎 [请我们喝杯咖啡](https://buymeacoffee.com/penecho) 或在 [GitHub Sponsors](https://github.com/sponsors/penecho) 赞助我们。点一颗星或提交一个清晰的 bug 报告也同样珍贵。
- **文档：** [架构说明](../architecture.md) · [Project Lines](../project-lines.md) · [MCP 配置](../mcp-setup.md) · [更新日志](../../CHANGELOG.md)
- **许可协议：** 采用 [AGPL-3.0-only](../../LICENSE) 许可，同时提供 [商业许可](../../COMMERCIAL-LICENSE.md)。详见 [商标政策](../../TRADEMARKS.md) 和 [贡献者协议](../../CONTRIBUTOR-LICENSE-AGREEMENT.md)。图表渲染器改编自 tt-a1i 的 [Archify](https://github.com/tt-a1i/archify)（MIT），详见 [NOTICE](../../NOTICE)。

<details>
<summary><strong>Star 趋势</strong></summary>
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
