<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">Kein weiterer KI-Agent. Ein besserer Weg, mit Ihren zu arbeiten.</h3>

<p align="center">
  Mehrere Agenten arbeiten nahtlos auf einer Line zusammen, mit Ein-Klick-Review, echter Token-Ersparnis, einem kosteneffizienten Orchestrator und einem interaktiven KI-Canvas.<br>
  Funktioniert mit den Agenten, die Sie schon nutzen. Open Source, kostenlos auf Ihrem Computer, ohne Konto.
</p>

<p align="center">
  <a href="https://penecho.ai">Website</a> &nbsp;·&nbsp;
  <a href="#install">Download</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Im Browser testen</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Agenten-Rangliste</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Einen Kaffee spendieren</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="README.ja.md">日本語</a> ·
    <a href="README.ko.md">한국어</a> ·
    <a href="README.ru.md">Русский</a> ·
    <a href="README.es.md">Español</a> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <strong>Deutsch</strong>
  </sub>
</p>

---

## Warum PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Mehrere Agenten auf einer Line und Ein-Klick-Review</strong><br><br>
      Lassen Sie einen Agenten entwerfen, einen anderen umsetzen und einen dritten mit einem Klick prüfen. <em>Send fixes</em> gibt Befunde direkt auf derselben Line zurück – kein Kontext muss zwischen Chat-Fenstern kopiert werden.
    </td>
    <td width="50%" valign="top">
      <strong>2. Echte Token-Ersparnis, mit Nachweis</strong><br><br>
      Entscheidet automatisch, wann ein Neustart mit kompaktem Kontext oder eine warme Sitzung sinnvoller ist – halbiert den Token-Verbrauch langer Aufgaben ungefähr und zeigt, warum jede Aufgabe Token gespart hat.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Kosteneffizienter Orchestrator</strong><br><br>
      Teilt große Aufgaben auf, weist jeden Teil dem preislich besten Agenten zu – anhand echter Aufgabenbewertungen und Modellpreise – und lernt aus jedem abgeschlossenen Lauf, um Qualität zu geringeren Kosten zu halten.
    </td>
    <td width="50%" valign="top">
      <strong>4. Interaktives KI-Canvas &amp; Vorlagen</strong><br><br>
      Erstellen Sie UI-Designs, 5-Folien-PPT-Decks, Diagramme und klickbare Prototypen aus integrierten Vorlagen – oder annotieren Sie Bilder auf dem Canvas, damit Ihre Agenten Ihre Markierungen zusammen mit dem Prompt sehen und direkt vor Ort aktualisieren.
    </td>
  </tr>
</table>

Funktioniert mit Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp und dem eingebauten Runner von PenEcho.

---

## In 3 Minuten verstehen

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="PenEcho-Lines-Film: mehrere Agenten auf einer Line, Ein-Klick-Review, Korrekturen senden, belegte Token-Ersparnis, der kosteneffiziente Orchestrator und das interaktive KI-Canvas" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Vollständigen Film ansehen</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="Wie eine Aufgabe Ihre Agenten erreicht: direkt an einen Agenten oder vom Orchestrator auf mehrere Agenten verteilt, die dieselbe Projektakte teilen." width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## Installation

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **Desktop-App** | Für macOS oder Windows auf [penecho.ai](https://penecho.ai/downloads.html) herunterladen. |
| **npm** | `npm install -g penecho`, dann `penecho` (Node.js 22.19 oder neuer). |
| **Browser** | [penecho.ai](https://penecho.ai) öffnen. Nichts zu installieren. |

Wählen Sie einen Zugangscode, öffnen Sie einen Projektordner und fügen Sie Ihre Agenten unter **Einstellungen → Agents** hinzu. Nutzen Sie die Agenten-Abos, für die Sie bereits zahlen, Ihren eigenen API-Schlüssel oder PenEcho-Modelle.

Neu in 1.5.1: 20 UI-Design- & 13 5-Folien-PPT-Vorlagen (je 4 Farbpaletten) mit Live-Showcases in einer neu gestalteten Schnellstart-`+`-Galerie, integrierter Desktop-Browser pro Line, standardmäßig aktiver Orchestrator & Projekte mit mehreren Code-Ordnern, vereinheitlichte Projekt-Startseite mit sofort interaktiven Canvas-Beispielen, Windows-Systemtray & Update-Prüfung in den Einstellungen, Stoppen einzelner Works, Kopieren in ein Projekt & Agenten-Avatare in Line-Leisten, LaTeX in Work-Ergebnissen, Erkennung von Windows DeepSeek Harness mit Antigravity-Auswahl ACP/stream-json, Canvas-Ansichtsmodus & verschlankte obere Leiste sowie schnelleres Laden großer Projekte. Siehe [Änderungsprotokoll](../../CHANGELOG.md#151).

### Aus dem Quellcode starten

Sie benötigen Git und Node.js 22.19 oder neuer. Die gebauten Seiten liegen bereits im Repository, es gibt also keinen Build-Schritt.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho öffnet sich unter http://localhost:3888
```

Für die Desktop-App aus dem Quellcode führen Sie einmal `npm run desktop:deps` und dann `npm run desktop` aus. `npm run check` führt alle Prüfungen und Tests aus.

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

PenEcho gehört zu den Kimi Open Source Friends. Kimi Code läuft in PenEcho wie jeder andere Agent: unter **Einstellungen → Agents** hinzufügen oder [Kimi Code holen](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## Mehr

- **Community:** [Website](https://penecho.ai) · [Rangliste](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Mitwirken](../../CONTRIBUTING.md)
- **Unterstützen:** Wenn PenEcho Ihnen einen Nachmittag gespart hat, [spendieren Sie uns einen Kaffee](https://buymeacoffee.com/penecho) oder [sponsern Sie auf GitHub](https://github.com/sponsors/penecho). Ein Stern oder ein guter Fehlerbericht hilft genauso sehr.
- **Dokumentation:** [Architektur](../architecture.md) · [Project Lines](../project-lines.md) · [MCP-Einrichtung](../mcp-setup.md) · [Änderungsprotokoll](../../CHANGELOG.md)
- **Lizenz:** [AGPL-3.0-only](../../LICENSE), eine [kommerzielle Lizenz](../../COMMERCIAL-LICENSE.md) ist erhältlich. Siehe [Markenrichtlinie](../../TRADEMARKS.md) und [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md). Die Diagramm-Renderer passen Code aus [Archify](https://github.com/tt-a1i/archify) von tt-a1i (MIT) an; siehe [NOTICE](../../NOTICE).

<details>
<summary><strong>Star-Verlauf</strong></summary>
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
