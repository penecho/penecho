<p align="center">
  <a href="https://penecho.ai/lines.html">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/penecho-lines-logo-dark.svg">
      <img src="../assets/penecho-lines-logo.svg" alt="PenEcho Lines" width="340">
    </picture>
  </a>
</p>

<h3 align="center">또 하나의 AI 에이전트가 아닙니다. 내 에이전트와 일하는 더 나은 방식입니다.</h3>

<p align="center">
  여러 에이전트가 하나의 Line에서 매끄럽게 협업하고 원클릭으로 리뷰하며, 실제로 토큰을 줄이고, 비용 효율적인 Orchestrator와 인터랙티브 AI Canvas가 함께합니다.<br>
  이미 사용 중인 에이전트와 함께 동작합니다. 오픈소스, 내 컴퓨터에서 무료, 계정 불필요.
</p>

<p align="center">
  <a href="https://penecho.ai">웹사이트</a> &nbsp;·&nbsp;
  <a href="#install">다운로드</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/try.html">브라우저에서 체험</a> &nbsp;·&nbsp;
  <a href="https://penecho.ai/leaderboard">에이전트 리더보드</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/3jrPJ3mXdX">Discord</a> &nbsp;·&nbsp;
  <a href="https://buymeacoffee.com/penecho">커피 한 잔 사주기</a>
</p>

<p align="center">
  <sub>
    <a href="../../README.md">English</a> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="README.ja.md">日本語</a> ·
    <strong>한국어</strong> ·
    <a href="README.ru.md">Русский</a> ·
    <a href="README.es.md">Español</a> ·
    <a href="README.pt-BR.md">Português</a> ·
    <a href="README.fr.md">Français</a> ·
    <a href="README.de.md">Deutsch</a>
  </sub>
</p>

---

## PenEcho Lines를 선택하는 이유

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>1. 하나의 Line에서 여러 에이전트, 원클릭 리뷰</strong><br><br>
      한 에이전트가 설계하고 다른 에이전트가 구현하며 또 다른 에이전트가 원클릭으로 리뷰합니다. <em>Send fixes</em>는 지적 사항을 같은 Line으로 바로 돌려보내므로 채팅 창 사이에서 맥락을 복사할 필요가 없습니다.
    </td>
    <td width="50%" valign="top">
      <strong>2. 근거가 있는 실제 토큰 절감</strong><br><br>
      간결한 맥락으로 새로 시작할지 따뜻한 세션을 이어갈지 자동으로 판단해 긴 작업의 토큰 사용량을 약 절반으로 줄이고, 각 작업이 왜 토큰을 아꼈는지 보여줍니다.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>3. 비용 효율적인 Orchestrator</strong><br><br>
      큰 작업을 나누고 실제 작업 평가와 모델 가격을 기준으로 각 부분을 가장 경제적인 에이전트에 배정하며, 완료된 실행마다 학습해 더 낮은 비용으로 품질을 유지합니다.
    </td>
    <td width="50%" valign="top">
      <strong>4. 인터랙티브 AI Canvas 및 템플릿</strong><br><br>
      내장 템플릿으로 UI 디자인, 5장 구성 PPT 슬라이드, 다이어그램, 클릭 가능한 프로토타입을 생성하거나 Canvas에서 이미지에 직접 표시하세요. 에이전트가 프롬프트와 함께 표시를 보고 그 자리에서 업데이트합니다.
    </td>
  </tr>
</table>

Claude Code, Codex, OpenCode, Antigravity, Kimi, Pi, DeepSeek Harness, omp 및 PenEcho 내장 러너와 함께 동작합니다.

---

## 3분 만에 보기

<p align="center">
  <a href="https://penecho.ai/lines.html#film">
    <img src="https://github.com/penecho/penecho/releases/download/v0.1.0/penecho_lines.gif" alt="PenEcho Lines 영상: 하나의 Line에서 여러 에이전트, 원클릭 리뷰, 수정 요청 전달, 근거가 보이는 토큰 절감, 비용 효율적인 Orchestrator, 인터랙티브 AI Canvas" width="100%">
  </a>
</p>
<p align="center"><a href="https://penecho.ai/lines.html#film">▶ 전체 영상 보기</a></p>

<p align="center">
  <img src="../assets/penecho-lines-architecture.svg" alt="작업이 에이전트에 전달되는 방식: 하나의 에이전트에 직접 보내거나, Orchestrator가 같은 프로젝트 기록을 공유하는 여러 에이전트에 작업을 나누어 배정합니다." width="880">
</p>

---

<a name="quick-start"></a>
<a name="install"></a>

## 설치

<a href="https://github.com/penecho/penecho/releases/latest"><img src="https://img.shields.io/badge/release-v1.5.1-2563eb" alt="Release v1.5.1"></a>
<img src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-64748b" alt="macOS, Windows, Linux">
<a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-64748b" alt="AGPL-3.0"></a>

| | |
| :--- | :--- |
| **데스크톱 앱** | [penecho.ai](https://penecho.ai/downloads.html)에서 macOS 또는 Windows용 앱을 다운로드하세요. |
| **npm** | `npm install -g penecho` 후 `penecho` 실행 (Node.js 22.19 이상). |
| **브라우저** | [penecho.ai](https://penecho.ai)를 여세요. 설치가 필요 없습니다. |

액세스 코드를 정하고 프로젝트 폴더를 연 뒤, **설정 → Agents**에서 에이전트를 추가하세요. 이미 구독 중인 에이전트 플랜, 개인 API 키, 또는 PenEcho 모델을 사용할 수 있습니다.

1.5.1 새 기능: 새롭게 개편된 빠른 시작 `+` 갤러리의 20종 UI 디자인 템플릿 및 13종 5장 PPT 템플릿(각 4가지 색상 팔레트)과 라이브 쇼케이스, Line별 데스크톱 내장 브라우저, 기본 활성화 Orchestrator 및 다중 코드 폴더 프로젝트, 통합 프로젝트 홈과 즉시 실행되는 인터랙티브 Canvas 예제, Windows 시스템 트레이 및 설정 내 업데이트 확인, Work별 중지, 프로젝트로 복사 및 Line 레일의 에이전트 아바타, Work 결과의 LaTeX, Windows DeepSeek Harness 감지와 Antigravity ACP/stream-json 선택, Canvas 보기 모드 및 간소화된 상단 바, 대규모 프로젝트 로딩 속도 향상. 자세한 내용은 [변경 로그](../../CHANGELOG.md#151)를 확인하세요.

### 소스에서 실행하기

Git과 Node.js 22.19 이상이 필요합니다. 빌드된 페이지가 저장소에 포함되어 있어 별도 빌드 단계가 없습니다.

```bash
git clone https://github.com/penecho/penecho.git
cd penecho
npm install
npm start        # PenEcho가 http://localhost:3888 에서 열립니다
```

소스에서 데스크톱 앱을 실행하려면 `npm run desktop:deps`를 한 번 실행한 뒤 `npm run desktop`을 실행하세요. `npm run check`로 모든 검사와 테스트를 실행할 수 있습니다.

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

PenEcho는 Kimi Open Source Friends의 일원입니다. Kimi Code도 다른 에이전트처럼 PenEcho에서 바로 실행됩니다. **설정 → Agents**에서 추가하거나 [Kimi Code 받기](https://www.kimi.com/code?aff=penecho)를 이용해 보세요.

---

<a name="support-penecho"></a>
<a name="buy-us-a-coffee"></a>

## 더 보기

- **커뮤니티:** [웹사이트](https://penecho.ai) · [리더보드](https://penecho.ai/leaderboard) · [Discord](https://discord.gg/3jrPJ3mXdX) · [Discussions](https://github.com/penecho/penecho/discussions) · [Issues](https://github.com/penecho/penecho/issues) · [기여하기](../../CONTRIBUTING.md)
- **후원:** PenEcho가 오후 시간을 아껴 주었다면 [커피 한 잔 사주기](https://buymeacoffee.com/penecho)나 [GitHub Sponsors](https://github.com/sponsors/penecho)로 응원해 주세요. 스타나 좋은 버그 제보도 똑같이 큰 힘이 됩니다.
- **문서:** [아키텍처](../architecture.md) · [Project Lines](../project-lines.md) · [MCP 설정](../mcp-setup.md) · [변경 로그](../../CHANGELOG.md)
- **라이선스:** [AGPL-3.0-only](../../LICENSE)이며 [상업용 라이선스](../../COMMERCIAL-LICENSE.md)도 제공됩니다. [상표 정책](../../TRADEMARKS.md)과 [CLA](../../CONTRIBUTOR-LICENSE-AGREEMENT.md)를 확인하세요. 다이어그램 렌더러는 tt-a1i의 [Archify](https://github.com/tt-a1i/archify)(MIT) 코드를 바탕으로 하며 자세한 내용은 [NOTICE](../../NOTICE)를 참조하세요.

<details>
<summary><strong>Star 히스토리</strong></summary>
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
