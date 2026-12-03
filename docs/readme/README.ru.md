<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">Не очередной ИИ-агент. Лучший способ работать с вашими.</h3>

<p align="center">
  Несколько агентов слаженно работают на одной Line, ревью в один клик, реальное сокращение токенов, экономичный Orchestrator и интерактивный AI Canvas.<br>
  Работает с агентами, которыми вы уже пользуетесь. Открытый код, бесплатно на вашем компьютере, без аккаунта.
</p>

<p align="center">
  <a href="https://penecho.ai">Сайт</a> &nbsp;·&nbsp;
  <a href="#install">Скачать</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Попробовать в браузере</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Рейтинг агентов</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Угостить кофе</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="README.ja.md">日本語</a> ·
    <a href="README.ko.md">한국어</a> ·
    <strong>Русский</strong> ·
    <a href="README.es.md">Español</a> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## Почему PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Несколько агентов на одной Line и ревью в один клик</strong><br><br>
      Один агент проектирует, другой реализует, третий проверяет в один клик. <em>Send fixes</em> возвращает замечания прямо в ту же Line — контекст не нужно переносить между окнами чата.
    </td>
    <td width="50%" valign="top">
      <strong>2. Реальное сокращение токенов с доказательствами</strong><br><br>
      Сам решает, когда начать заново с компактным контекстом, а когда продолжить тёплую сессию, — примерно вдвое сокращая расход токенов на длинных задачах и показывая, почему каждая задача сэкономила токены.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Экономичный Orchestrator</strong><br><br>
      Делит большие задачи, назначает каждую часть самому выгодному агенту по оценкам на реальных задачах и ценам моделей и учится на каждом завершённом запуске, сохраняя качество при меньших затратах.
    </td>
    <td width="50%" valign="top">
      <strong>4. Интерактивный AI Canvas и шаблоны</strong><br><br>
      Создавайте UI-дизайны, презентации PPT из 5 слайдов, диаграммы и кликабельные прототипы по встроенным шаблонам — или добавляйте пометки прямо на изображениях на Canvas, чтобы агенты видели их вместе с запросом и обновляли результат на месте.
    </td>
  </tr>
</table>

Работает с Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp и встроенным раннером PenEcho.

---

## За 3 минуты

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="Ролик PenEcho Lines: несколько агентов на одной Line, ревью в один клик, отправка правок, подтверждённая экономия токенов, экономичный Orchestrator и интерактивный AI Canvas" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Смотреть ролик целиком</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="Как задача попадает к вашим агентам: напрямую одному агенту или через Orchestrator, который делит её между несколькими агентами с общей записью проекта." width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## Установка

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **Десктопное приложение** | Скачайте версию для macOS или Windows на [penecho.ai](https://penecho.ai/downloads.html). |
| **npm** | `npm install -g penecho`, затем `penecho` (Node.js 22.19 или новее). |
| **Браузер** | Откройте [penecho.ai](https://penecho.ai). Ничего не нужно устанавливать. |

Задайте код доступа, откройте папку проекта и добавьте своих агентов в **Настройки → Agents**. Используйте подписки агентов, за которые уже платите, свой API-ключ или модели PenEcho.

Новое в 1.5.1: 20 шаблонов UI-дизайна и 13 шаблонов PPT из 5 слайдов (по 4 цветовые палитры в каждом) с живыми примерами в обновлённой галерее `+` быстрого старта, встроенный браузер для каждой Line в десктопном приложении, включённый по умолчанию Orchestrator и проекты с несколькими папками кода, единая домашняя страница Проектов с мгновенными интерактивными примерами Canvas, сворачивание в трей Windows и проверка обновлений в Настройках, остановка отдельной Work, копирование в проект и аватары агентов в ленте Line, LaTeX в результатах Work, обнаружение Windows DeepSeek Harness и выбор ACP/stream-json для Antigravity, режим просмотра и обновлённая верхняя панель Canvas, а также ускоренная загрузка крупных проектов. См. [список изменений](../../CHANGELOG.md#151).

### Запуск из исходников

Понадобятся Git и Node.js 22.19 или новее. Собранные страницы уже есть в репозитории, поэтому шаг сборки не нужен.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho откроется на http://localhost:3888
```

Для запуска десктопного приложения из исходников выполните один раз `npm run desktop:deps`, затем `npm run desktop`. Команда `npm run check` запускает все проверки и тесты.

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

PenEcho входит в Kimi Open Source Friends. Kimi Code работает в PenEcho как любой другой агент: добавьте его в **Настройки → Agents** или [получите Kimi Code](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## Ещё

- **Сообщество:** [Сайт](https://penecho.ai) · [Рейтинг](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Участие в разработке](../../CONTRIBUTING.md)
- **Поддержка:** если PenEcho сэкономил вам полдня, [угостите нас кофе](https://buymeacoffee.com/penecho) или поддержите на [GitHub Sponsors](https://github.com/sponsors/penecho). Звезда или хороший баг-репорт помогают не меньше.
- **Документация:** [Архитектура](../architecture.md) · [Project Lines](../project-lines.md) · [Настройка MCP](../mcp-setup.md) · [Список изменений](../../CHANGELOG.md)
- **Лицензия:** [AGPL-3.0-only](../../LICENSE), доступна [коммерческая лицензия](../../COMMERCIAL-LICENSE.md). См. [политику товарных знаков](../../TRADEMARKS.md) и [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md). Рендереры схем адаптируют код из [Archify](https://github.com/tt-a1i/archify) от tt-a1i (MIT); см. [NOTICE](../../NOTICE).

<details>
<summary><strong>История звёзд</strong></summary>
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
