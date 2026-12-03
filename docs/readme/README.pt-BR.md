<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">Não é mais um agente de IA. É um jeito melhor de trabalhar com os seus.</h3>

<p align="center">
  Vários agentes trabalhando sem atrito em uma mesma Line com revisão em um clique, redução real de tokens, um Orchestrator econômico e um Canvas de IA interativo.<br>
  Funciona com os agentes que você já usa. Código aberto, grátis no seu computador, sem precisar de conta.
</p>

<p align="center">
  <a href="https://penecho.ai">Site</a> &nbsp;·&nbsp;
  <a href="#install">Download</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Testar no navegador</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Ranking de agentes</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Pague um café</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="README.ja.md">日本語</a> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="README.ru.md">Русский</a> ·
    <a href="README.es.md">Español</a> ·
    <strong>Português</strong> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## Por que PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Vários agentes em uma Line e revisão em um clique</strong><br><br>
      Deixe um agente projetar, outro implementar e outro revisar em um clique. <em>Send fixes</em> devolve os achados direto na mesma Line — sem copiar contexto entre janelas de chat.
    </td>
    <td width="50%" valign="top">
      <strong>2. Redução real de tokens, com provas</strong><br><br>
      Decide automaticamente quando recomeçar com contexto compacto ou continuar uma sessão aquecida — cortando o uso de tokens em tarefas longas quase pela metade e mostrando por que cada trabalho economizou tokens.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Orchestrator econômico</strong><br><br>
      Divide trabalhos grandes, atribui cada parte ao agente de melhor custo-benefício usando avaliações de tarefas reais e preços de modelos, e aprende com cada execução concluída para manter a qualidade com custo menor.
    </td>
    <td width="50%" valign="top">
      <strong>4. Canvas de IA interativo e modelos</strong><br><br>
      Gere designs de UI, apresentações PPT de 5 slides, diagramas e protótipos clicáveis a partir de modelos integrados — ou anote imagens no Canvas para que seus agentes vejam suas marcas junto com o prompt e atualizem no lugar.
    </td>
  </tr>
</table>

Funciona com Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp e o executor integrado do PenEcho.

---

## Veja em 3 minutos

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="Vídeo do PenEcho Lines: vários agentes em uma Line, revisão em um clique, envio de ajustes, economia de tokens comprovada, o Orchestrator econômico e o Canvas de IA interativo" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Assistir ao vídeo completo</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="Como uma tarefa chega aos seus agentes: direto para um agente ou dividida pelo Orchestrator entre vários agentes que compartilham o mesmo registro do projeto." width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## Instalar

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **App desktop** | Baixe para macOS ou Windows em [penecho.ai](https://penecho.ai/downloads.html). |
| **npm** | `npm install -g penecho`, depois `penecho` (Node.js 22.19 ou mais recente). |
| **Navegador** | Abra [penecho.ai](https://penecho.ai). Nada para instalar. |

Escolha um código de acesso, abra a pasta de um projeto e adicione seus agentes em **Configurações → Agents**. Use os planos de agentes que você já paga, sua própria chave de API ou os modelos do PenEcho.

Novidades na 1.5.1: 20 modelos de UI Design e 13 modelos PPT de 5 slides (4 paletas de cores cada) com vitrines interativas em uma galeria `+` redesenhada no Início rápido, navegador integrado por Line no app desktop, Orchestrator ativado por padrão e projetos com várias pastas de código, página inicial de Projetos unificada com exemplos interativos instantâneos no Canvas, bandeja do sistema no Windows e verificação de atualizações em Configurações, parada por Work, Copiar para projeto e avatares de agentes na trilha da Line, LaTeX nos resultados de Work, detecção do Windows DeepSeek Harness com seletor ACP/stream-json do Antigravity, modo Visualização e barra superior simplificada no Canvas, e carregamento mais rápido em projetos grandes. Veja o [changelog](../../CHANGELOG.md#151).

### Executar a partir do código-fonte

Você precisa de Git e Node.js 22.19 ou mais recente. As páginas prontas já estão no repositório, então não há etapa de build.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho abre em http://localhost:3888
```

Para rodar o app desktop a partir do código-fonte, execute `npm run desktop:deps` uma vez e depois `npm run desktop`. `npm run check` roda todas as verificações e testes.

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

O PenEcho faz parte do Kimi Open Source Friends. O Kimi Code roda no PenEcho como qualquer outro agente: adicione em **Configurações → Agents** ou [obtenha o Kimi Code](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## Mais

- **Comunidade:** [Site](https://penecho.ai) · [Ranking](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Contribuir](../../CONTRIBUTING.md)
- **Apoie:** se o PenEcho salvou sua tarde, [pague um café](https://buymeacoffee.com/penecho) ou [patrocine no GitHub](https://github.com/sponsors/penecho). Uma estrela ou um bom relato de bug ajuda na mesma medida.
- **Documentação:** [Arquitetura](../architecture.md) · [Project Lines](../project-lines.md) · [Configuração MCP](../mcp-setup.md) · [Changelog](../../CHANGELOG.md)
- **Licença:** [AGPL-3.0-only](../../LICENSE), com [licença comercial](../../COMMERCIAL-LICENSE.md) disponível. Veja a [política de marcas](../../TRADEMARKS.md) e o [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md). Os renderizadores de diagramas adaptam código do [Archify](https://github.com/tt-a1i/archify) de tt-a1i (MIT); veja [NOTICE](../../NOTICE).

<details>
<summary><strong>Histórico de estrelas</strong></summary>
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
