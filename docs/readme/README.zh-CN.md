<div align="center">

<a href="https://penecho.ai/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
    <img src="../assets/penecho-lines-logo.svg" alt="PenEcho" width="340">
  </picture>
</a>

<h3>在 Canvas 上与 AI 一起思考，让 AI Team 把想法变成现实。</h3>

<p>
  集视觉思考与多 Agent 工程协作于一体的开源、本地优先应用。<br>
  本地免费运行，无需账号。
</p>

<p>
  <a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.2-2563eb?style=flat-square&labelColor=0f172a" alt="Release v1.5.2"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-334155?style=flat-square&labelColor=0f172a" alt="macOS, Windows, Linux">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-334155?style=flat-square&labelColor=0f172a" alt="AGPL-3.0"></a>
  <a href="https://discord.gg/3jrPJ3mXdX"><img src="https://img.shields.io/badge/discord-community-334155?style=flat-square&labelColor=0f172a&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p>
  <a href="#install"><strong>立即下载</strong></a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html"><strong>浏览器试用</strong></a> &nbsp;·&nbsp;
  <a href="https://penecho.ai">官网</a> &nbsp;·&nbsp;
  <a href="#penecho-ai-team">AI Team</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">排行榜</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">请我们喝杯咖啡</a>
</p>

<p>
  <sub>支持 <strong>Claude Code</strong> · <strong>Codex</strong> · <strong>Antigravity</strong> · <strong>Kimi</strong> · <strong>DeepSeek Harness</strong> · <strong>OpenCode</strong> · <strong>Pi</strong> · <strong>omp</strong></sub>
</p>

<p>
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

</div>

---

| 工作区 | 适用场景 |
| :--- | :--- |
| [**PenEcho&nbsp;Canvas**](#penecho-canvas)<br><sub>Desktop&nbsp;·&nbsp;npm&nbsp;·&nbsp;Web</sub> | 无限画布：手绘草图、数学推导、UI 模板、幻灯片与实时 MCP 协作 |
| [**PenEcho&nbsp;AI&nbsp;Team**](#penecho-ai-team)<br><sub>与 Canvas 同一安装包</sub> | 多 Agent 协作空间，支持云端同步、Bots、Routines、Workflows、Challengers 和 Code Map |

---

<a name="penecho-canvas"></a>

## PenEcho Canvas

在无限空间画布上随手勾勒灵感、推导数学、制作 UI 与幻灯片，并与 AI 实时协作。

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="../assets/canvas-maze.gif"><img src="../assets/canvas-maze.gif" width="100%" alt="智能体用蓝线标出手绘迷宫的路线"></a>
      <br>
      <sub><strong>绘制与求解</strong> — 随手画一个迷宫，智能体直接标出路线</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <a href="../assets/canvas-fix.gif"><img src="../assets/canvas-fix.gif" width="100%" alt="圈出断点后，智能体在旁边写出修复方案"></a>
      <br>
      <sub><strong>批注与修复</strong> — 圈出问题位置，智能体就地给出修复方案</sub>
    </td>
  </tr>
</table>

- **绘制、批注与求解** — 在无限画布上自由涂鸦、圈注截图获取 AI 就地反馈，或将公式转化为可交互函数图像与可视化讲解。
- **模板、幻灯片与架构图** — 内置 [29 套 UI 模板和 13 套演示文稿](https://penecho.ai/#templates)，支持一键导出为 PowerPoint，或生成可编辑架构图。
- **实时协作与 MCP** — 按角色权限实时分享画布，并可[一行命令为任意 Agent 接入 MCP](https://penecho.ai/agents.md)。

---

<a name="penecho-ai-team"></a>

## PenEcho AI Team

> [!NOTE]
> **一个应用，一次下载。** 安装 PenEcho 即可同时使用 Canvas 和 AI Team。

让 Claude Code、Codex 等多个 Agent 在同一个任务中分工协作。任务在你的电脑上运行，开启云端同步后，你可以用手机跟进任务、下达指令，也可以把成果分享给同事。

<a name="cloud-and-teams"></a>

### 云端同步、远程操控与团队分享

默认本地优先：除非你主动开启云端同步或创建分享链接，否则没有任何内容会离开你的电脑。

- **双向云端同步** — 自动每分钟及每次运行完成后，将本地任务、文档、文件与画布与 [penecho.ai](https://penecho.ai) 双向同步。支持智能合并与冲突备份，所有编辑始终完整保留在本地磁盘上。
- **随时随地操作本地项目** — 在任意浏览器、手机或平板上打开 [penecho.ai](https://penecho.ai) 即可查看已同步项目、排队任务、回答 Agent 追问，或点击*用 Agent 运行*直接在家里或办公室的电脑上执行；任务锁机制可避免多端重复执行。
- **一键分享给团队协作** — 生成分享链接即可让团队成员浏览任务、文档和画布并添加批注，无需安装或登录。他人分享给你的项目会直接显示在 *Shared with you* 中。

### Bots、Routines、Workflows 与 Challengers

| 核心能力 | 工作方式 |
| :--- | :--- |
| **Bots**<br><sub>项目与画布</sub> | 为单个项目或你的画布配备专属对话入口。仅在存在真实歧义时追问，自动创建、调整方向或排队任务，持续监听运行中任务并在阻塞时实时提醒（零额外 LLM 调用），还会把你的回复准确转达回对应任务。 |
| **Routines**<br><sub>一键与定时</sub> | 将重复性工作转化为一键运行或定时任务——支持每小时、每天、工作日、每周、自定义间隔或单次执行。每次触发都会自动新建独立任务，日常巡检和汇报全程无人值守。 |
| **Workflows**<br><sub>16&nbsp;套工作流<br>31&nbsp;项技能</sub> | 纯 Markdown 流水线，覆盖修 Bug、编码、大功能开发、UI 设计、研究、幻灯片、文档、数据、财务、学习、艺术与目标循环。可前往 [penecho.ai/workflows](https://penecho.ai/workflows) 获取社区工作流，或用 `create-workflow` 编写自己的工作流。 |
| **Challengers**<br><sub>29&nbsp;个审查器<br>6&nbsp;大阶段</sub> | 跨模型独立审查覆盖构思、规划、制作、检查、收尾与变更全阶段——涵盖反方论证、代码正确性、安全、无障碍与回归审查。自动挑出 P0/P1 问题并直接发回同一任务完成修复。 |

<p align="center">
  <a href="../assets/aibench-workflow.webp">
    <img src="../assets/aibench-workflow.webp" width="100%" alt="包含跨模型独立 Challenger 与自动修复的工作流">
  </a>
  <br>
  <sub><strong>实现 → 审查 → 自动修复：</strong>Claude Code 实现功能，Codex 运行独立 Challenger 挑出 1 个 P0 和 2 个 P1 问题并自动发回修复。</sub>
</p>

<details>
<summary><strong>并行子任务（Parallel Subtasks）</strong> — 将大型任务拆分为多路 Agent 同步推进</summary>
<br>
<p align="center">
  <a href="../assets/aibench-subtasks.webp">
    <img src="../assets/aibench-subtasks.webp" width="100%" alt="同一任务下并行执行的子任务">
  </a>
  <br>
  <sub>同一任务下的 5 个子任务并行运行，实时展示执行进度与审阅状态。</sub>
</p>
</details>

### Code Map 代码地图

一次生成项目架构地图，实时追踪每个任务正在修改哪些模块与文件。

<p align="center">
  <a href="../assets/readme/card-code-map.webp">
    <img src="../assets/readme/card-code-map.webp" width="60%" alt="Code Map 中的项目模块地图">
  </a>
  <br>
  <sub><strong>项目地图：</strong>清晰浏览仓库中的子系统划分、模块结构与跨边界依赖关系。</sub>
</p>

### 纯 Markdown 记录与 Agent Index

- **纯 Markdown 本地存储** — 每条任务、运行记录、记忆规则与文档均以纯 Markdown 保存在本地工作区（`MEMORY.md`、`lines/`、`works/` 及 Docs），随时可读、可检索、便于 Git 管理。
- **Agent Index** — 在本地持续记录各 Agent 的真实执行表现，并与[公开智能体排行榜](https://penecho.ai/leaderboard)同步。

---

<a name="quick-start"></a><a name="install"></a>

## 安装

最新版本：**[v1.5.2](https://github.com/penecho/penecho/releases/latest)** — 一次下载即可同时使用 **PenEcho Canvas** 与 **PenEcho AI Team**。

| 方式 | 运行环境 | 快速开始 |
| :--- | :--- | :--- |
| **桌面应用** | macOS · Windows | 前往 [penecho.ai/downloads](https://penecho.ai/downloads.html) 下载安装包 |
| **npm CLI** | Node.js 22.19+ | 运行 `npm install -g penecho` 后执行 `penecho` |
| **浏览器** | 任意现代浏览器 | 打开 [penecho.ai](https://penecho.ai) 即可使用，无需安装 |

设置访问码，打开项目文件夹，并在 **设置 → Agents** 中配置你的 Agent。可直接使用你已有的 Agent 订阅、自有 API Key 或 PenEcho 模型。

### 从源码运行

需要 Git 和 Node.js 22.19+。构建好的前端页面已包含在仓库中，无需额外构建步骤。

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # 自动在 http://localhost:3888 打开
```

如需从源码运行桌面端，先执行一次 `npm run desktop:deps`，再运行 `npm run desktop`。执行 `npm run check` 可运行全部检查与测试。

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
  PenEcho 是 <strong>Kimi Open Source Friends</strong> 成员 — 可在 <strong>设置 → Agents</strong> 中添加 Kimi Code，或<a href="https://www.kimi.com/code?aff=penecho">获取 Kimi Code</a>。
</p>

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## 更多

- **社区** — [官网](https://penecho.ai) · [排行榜](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [参与贡献](../../CONTRIBUTING.md)
- **文档** — [架构说明](../architecture.md) · [项目与任务](../project-lines.md) · [MCP 配置](../mcp-setup.md) · [更新日志](../../CHANGELOG.md)
- **支持项目** — 如果 PenEcho 帮你省下了一个下午，欢迎[请我们喝杯咖啡](https://buymeacoffee.com/penecho)或在 [GitHub Sponsors](https://github.com/sponsors/penecho) 赞助我们。点一颗 Star 或提交高质量的 Bug 反馈同样珍贵。
- **许可协议** — 采用 [AGPL-3.0-only](../../LICENSE) 开源许可，同时提供[商业许可](../../COMMERCIAL-LICENSE.md)。详见[商标政策](../../TRADEMARKS.md)和[贡献者协议](../../CONTRIBUTOR-LICENSE-AGREEMENT.md)。图表渲染器改编自 tt-a1i 的 [Archify](https://github.com/tt-a1i/archify)（MIT），详见 [NOTICE](../../NOTICE)。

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
