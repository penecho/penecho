---
line: ../../lines/fy2026-strategy-deck.md
step: Work 1
who: "@penecho"
started: {{when -2 14:20}}
took: 6 min
reviewed: {{when -2 15:10}}
workflow run: 1
workflow step: build
---

# Work 1: Q4 FY26 strategy review deck

[Back to fy2026-strategy-deck.md](../../lines/fy2026-strategy-deck.md)

## Asked

> Turn our FY26 operating workbook into a board strategy deck for Monday's leadership review, covering quarterly ARR, margins, segments, product reliability, and the FY27 growth plan. Put it on the Canvas so I can download it as PPT.

## Result

<!-- result: the agent's last message -->
Built an initial 5-slide draft on the Canvas in the Executive Strategy (Boardroom Indigo) template from `northstar-fy2026-ops.xlsx`:

1. Cover: Northstar FY26 Operating Review & FY27 Plan — $58.4M Q4 ending ARR (+39.0% vs Q1), +8.2% Q4 operating margin (+12.7 pts), $76.4M FY27 target ARR.
2. ARR & Margins: Ending ARR rose 39% from $42.0M in Q1 to $58.4M in Q4 as operating margin climbed from −4.5% to +8.2% and gross margin reached 76.8%.
3. Segments: Enterprise ($28.5M, 48.8% share), Mid-Market ($18.2M, 31.2%), and SMB ($11.7M, 20.0%) compared against FY27 targets ($39.0M, $24.2M, $13.2M = $76.4M).
4. Product & Reliability: Add-on modules contribute $27.0M ARR ($14.6M Workflow Automation, $7.6M AI Triage Add-on, $4.8M Security & Audit) alongside $31.4M Core Platform while support load dropped 47.8% (18.4 to 9.6 tickets/100 accounts) and exit NRR reached 121%.
5. SCQA Synthesis: Shift FY27 investment toward Enterprise and Mid-Market AI attach while holding CAC payback at or below 14 months.

Download PPT on the deck's toolbar saves all slides as one PowerPoint file with editable native charts.
<!-- /result -->

## How it was done

- Read `northstar-fy2026-ops.xlsx` sheets (`ARR & P&L`, `Segments`, `Product & Reliability`, `FY27 Levers`)
- Verified tie-outs: Q1 ARR 19.0 + 13.0 + 10.0 = $42.0M; Q4 ARR 28.5 + 18.2 + 11.7 = $58.4M and 31.4 + 14.6 + 7.6 + 4.8 = $58.4M; FY26 revenue 10.1 + 11.2 + 12.5 + 14.2 = $48.0M; ticket drop (9.6 − 18.4) / 18.4 = −47.8%
- Authored `files/fy2026-strategy-deck/strategy-deck.slide-01.html` through `strategy-deck.slide-05.html` using `data-penecho-template="executive-strategy"` and `data-penecho-palette="boardroom-indigo"`
