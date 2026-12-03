<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">No es otro agente de IA. Es una mejor forma de trabajar con los tuyos.</h3>

<p align="center">
  Varios agentes trabajan sin fricción en una misma Line con revisión en un clic, reducción real de tokens, un Orchestrator rentable y un Canvas de IA interactivo.<br>
  Funciona con los agentes que ya usas. Código abierto, gratis en tu ordenador, sin necesidad de cuenta.
</p>

<p align="center">
  <a href="https://penecho.ai">Sitio web</a> &nbsp;·&nbsp;
  <a href="#install">Descargar</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Probar en el navegador</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Clasificación de agentes</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Invítame a un café</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="README.ja.md">日本語</a> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="README.ru.md">Русский</a> ·
    <strong>Español</strong> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## Por qué PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Varios agentes en una Line y revisión en un clic</strong><br><br>
      Deja que un agente diseñe, otro implemente y otro revise en un clic. <em>Send fixes</em> devuelve los hallazgos a la misma Line, sin copiar contexto entre ventanas de chat.
    </td>
    <td width="50%" valign="top">
      <strong>2. Reducción real de tokens, con pruebas</strong><br><br>
      Decide automáticamente cuándo empezar de cero con contexto compacto o continuar una sesión cálida, recortando aproximadamente a la mitad el uso de tokens en tareas largas y mostrando por qué cada trabajo ahorró tokens.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Orchestrator rentable</strong><br><br>
      Divide los trabajos grandes, asigna cada parte al agente con mejor relación calidad-precio usando valoraciones de tareas reales y precios de modelos, y aprende de cada ejecución completada para mantener la calidad a menor coste.
    </td>
    <td width="50%" valign="top">
      <strong>4. Canvas de IA interactivo y plantillas</strong><br><br>
      Genera diseños de UI, presentaciones PPT de 5 diapositivas, diagramas y prototipos clicables desde plantillas integradas, o anota imágenes en el Canvas para que tus agentes vean tus marcas junto con tu prompt y actualicen sobre la marcha.
    </td>
  </tr>
</table>

Funciona con Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp y el ejecutor integrado de PenEcho.

---

## Míralo en 3 minutos

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="Vídeo de PenEcho Lines: varios agentes en una Line, revisión en un clic, envío de correcciones, ahorro de tokens demostrado, el Orchestrator rentable y el Canvas de IA interactivo" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Ver el vídeo completo</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="Cómo llega un trabajo a tus agentes: directo a un agente o repartido por el Orchestrator entre varios agentes que comparten el mismo registro de proyecto." width="880">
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
| **App de escritorio** | Descarga para macOS o Windows desde [penecho.ai](https://penecho.ai/downloads.html). |
| **npm** | `npm install -g penecho` y luego `penecho` (Node.js 22.19 o superior). |
| **Navegador** | Abre [penecho.ai](https://penecho.ai). Sin instalar nada. |

Elige un código de acceso, abre una carpeta de proyecto y añade tus agentes en **Ajustes → Agents**. Usa los planes de agentes que ya pagas, tu propia clave de API o los modelos de PenEcho.

Novedades en 1.5.1: 20 plantillas de diseño UI y 13 plantillas PPT de 5 diapositivas (4 paletas de color cada una) con muestras interactivas en una galería `+` rediseñada de Inicio rápido, navegador de escritorio integrado por Line, Orchestrator activado por defecto y proyectos con varias carpetas de código, página de inicio de Proyectos unificada con ejemplos interactivos instantáneos en Canvas, bandeja del sistema en Windows y comprobación de actualizaciones en Ajustes, detención por Work, Copiar a proyecto y avatares de agentes en el riel de Line, LaTeX en los resultados de Work, detección de Windows DeepSeek Harness con selector ACP/stream-json de Antigravity, modo Vista en Canvas y barra superior simplificada, y carga más rápida en proyectos grandes. Consulta el [registro de cambios](../../CHANGELOG.md#151).

### Ejecutar desde el código fuente

Necesitas Git y Node.js 22.19 o superior. Las páginas compiladas ya forman parte del repositorio, así que no hay paso de compilación.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho se abre en http://localhost:3888
```

Para la app de escritorio desde el código fuente, ejecuta `npm run desktop:deps` una vez y luego `npm run desktop`. `npm run check` ejecuta todas las comprobaciones y pruebas.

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

PenEcho forma parte de Kimi Open Source Friends. Kimi Code funciona en PenEcho como cualquier otro agente: añádelo en **Ajustes → Agents** o [consigue Kimi Code](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## Más

- **Comunidad:** [Sitio web](https://penecho.ai) · [Clasificación](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Contribuir](../../CONTRIBUTING.md)
- **Apoyo:** si PenEcho te ahorró una tarde, [invítanos a un café](https://buymeacoffee.com/penecho) o [patrocina en GitHub](https://github.com/sponsors/penecho). Una estrella o un buen informe de error ayuda igual.
- **Documentación:** [Arquitectura](../architecture.md) · [Project Lines](../project-lines.md) · [Configuración MCP](../mcp-setup.md) · [Registro de cambios](../../CHANGELOG.md)
- **Licencia:** [AGPL-3.0-only](../../LICENSE), con [licencia comercial](../../COMMERCIAL-LICENSE.md) disponible. Consulta la [política de marcas](../../TRADEMARKS.md) y el [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md). Los renderizadores de diagramas adaptan código de [Archify](https://github.com/tt-a1i/archify) de tt-a1i (MIT); consulta [NOTICE](../../NOTICE).

<details>
<summary><strong>Historial de estrellas</strong></summary>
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
