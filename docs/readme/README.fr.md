<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">Pas un agent IA de plus. Une meilleure façon de travailler avec les vôtres.</h3>

<p align="center">
  Plusieurs agents travaillent ensemble sur une même Line, avec revue en un clic, une vraie réduction des tokens, un Orchestrator économe et un Canvas IA interactif.<br>
  Fonctionne avec les agents que vous utilisez déjà. Open source, gratuit sur votre ordinateur, sans compte.
</p>

<p align="center">
  <a href="https://penecho.ai">Site web</a> &nbsp;·&nbsp;
  <a href="#install">Télécharger</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">Essayer dans le navigateur</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">Classement des agents</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">Offrir un café</a>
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
    <strong>Français</strong> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## Pourquoi PenEcho Lines

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. Plusieurs agents sur une même Line et revue en un clic</strong><br><br>
      Laissez un agent concevoir, un autre implémenter et un troisième relire en un clic. <em>Send fixes</em> renvoie les remarques directement sur la même Line, sans copier le contexte d’une fenêtre de chat à l’autre.
    </td>
    <td width="50%" valign="top">
      <strong>2. Une vraie réduction des tokens, preuves à l’appui</strong><br><br>
      Décide automatiquement quand repartir de zéro avec un contexte compact ou poursuivre une session chaude, en réduisant environ de moitié les tokens des tâches longues et en montrant pourquoi chaque travail a économisé des tokens.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. Un Orchestrator économe</strong><br><br>
      Découpe les gros chantiers, confie chaque partie à l’agent le plus rentable selon les notes sur tâches réelles et le prix des modèles, et apprend de chaque exécution terminée pour garder la qualité à moindre coût.
    </td>
    <td width="50%" valign="top">
      <strong>4. Canvas IA interactif et modèles</strong><br><br>
      Générez des designs UI, des présentations PPT de 5 diapositives, des diagrammes et des prototypes cliquables à partir de modèles intégrés, ou annotez des images sur le Canvas pour que vos agents voient vos tracés avec votre prompt et mettent à jour sur place.
    </td>
  </tr>
</table>

Fonctionne avec Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp et le moteur intégré de PenEcho.

---

## Voir en 3 minutes

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="Film PenEcho Lines : plusieurs agents sur une même Line, revue en un clic, envoi des corrections, économies de tokens prouvées, l’Orchestrator économe et le Canvas IA interactif" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ Regarder le film complet</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="Comment une tâche arrive à vos agents : directement à un agent, ou découpée par l’Orchestrator entre plusieurs agents qui partagent le même historique de projet." width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## Installer

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **Application de bureau** | Téléchargez pour macOS ou Windows sur [penecho.ai](https://penecho.ai/downloads.html). |
| **npm** | `npm install -g penecho`, puis `penecho` (Node.js 22.19 ou plus récent). |
| **Navigateur** | Ouvrez [penecho.ai](https://penecho.ai). Rien à installer. |

Choisissez un code d’accès, ouvrez un dossier de projet et ajoutez vos agents dans **Réglages → Agents**. Utilisez les abonnements d’agents que vous payez déjà, votre propre clé API ou les modèles PenEcho.

Nouveau dans la 1.5.1 : 20 modèles de design UI et 13 modèles PPT de 5 diapositives (4 palettes de couleurs chacun) avec vitrines interactives dans une galerie `+` repensée de Démarrage rapide, navigateur de bureau intégré par Line, Orchestrator activé par défaut et projets à plusieurs dossiers de code, page d’accueil Projets unifiée avec exemples Canvas interactifs instantanés, zone de notification Windows et recherche de mises à jour dans Réglages, arrêt par Work, Copier vers un projet et avatars d’agents dans le rail des Lines, LaTeX dans les résultats Work, détection de Windows DeepSeek Harness avec choix ACP/stream-json pour Antigravity, mode Vue et barre supérieure épurée du Canvas, et chargement accéléré des grands projets. Voir le [journal des modifications](../../CHANGELOG.md#151).

### Lancer depuis les sources

Il vous faut Git et Node.js 22.19 ou plus récent. Les pages compilées font déjà partie du dépôt, aucune étape de build n’est nécessaire.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho s’ouvre sur http://localhost:3888
```

Pour lancer l’application de bureau depuis les sources, exécutez `npm run desktop:deps` une fois, puis `npm run desktop`. `npm run check` lance toutes les vérifications et tous les tests.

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

PenEcho fait partie des Kimi Open Source Friends. Kimi Code fonctionne dans PenEcho comme n’importe quel autre agent : ajoutez-le dans **Réglages → Agents** ou [obtenez Kimi Code](https://www.kimi.com/code?aff=penecho).

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## Plus

- **Communauté :** [Site web](https://penecho.ai) · [Classement](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [Contribuer](../../CONTRIBUTING.md)
- **Soutenir :** si PenEcho vous a fait gagner un après-midi, [offrez-nous un café](https://buymeacoffee.com/penecho) ou [soutenez-nous sur GitHub](https://github.com/sponsors/penecho). Une étoile ou un bon rapport de bug aide tout autant.
- **Documentation :** [Architecture](../architecture.md) · [Project Lines](../project-lines.md) · [Configuration MCP](../mcp-setup.md) · [Journal des modifications](../../CHANGELOG.md)
- **Licence :** [AGPL-3.0-only](../../LICENSE), avec une [licence commerciale](../../COMMERCIAL-LICENSE.md) disponible. Voir la [politique de marque](../../TRADEMARKS.md) et le [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md). Les moteurs de rendu de diagrammes adaptent du code d’[Archify](https://github.com/tt-a1i/archify) par tt-a1i (MIT) ; voir [NOTICE](../../NOTICE).

<details>
<summary><strong>Historique des étoiles</strong></summary>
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
