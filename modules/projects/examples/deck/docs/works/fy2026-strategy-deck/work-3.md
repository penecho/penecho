---
line: ../../lines/fy2026-strategy-deck.md
step: Work 3
who: "@penecho"
started: {{when -2 14:30}}
took: 5 min
workflow run: 1
workflow step: fix-findings
workflow final: done
---

# Work 3: Q4 FY26 strategy review deck

[Back to fy2026-strategy-deck.md](../../lines/fy2026-strategy-deck.md)

## Asked

> Workflow "Slides": Fix what the check found.

## Result

<!-- result: the agent's last message -->
Resolved the P1 Challenger finding by updating Slide 3 and adding Slide 6 to the Canvas deck (`strategy-deck.penecho.json`):

- Updated `strategy-deck.slide-03.html`: ranked segments by Q1–Q4 growth with Enterprise highlighted first (`+50.0%`, `48.8%` of Q4 ARR), followed by Mid-Market (`+40.0%`) and SMB (`+17.0%`), paired with the Q4 FY26 vs FY27 target ARR grouped bar chart (`$58.4M` to `$76.4M`) and Q1/Q4/CAC payback tie-out table.
- Added `strategy-deck.slide-06.html`: 3-horizon FY27 execution roadmap matching Sheet 4 (`FY27 Levers`) verbatim — `H1 (Q1–Q2)` Enterprise multi-region & SSO pack (`$2.4M` investment, `+$7.5M` ARR, SOC2 Type II + EU residency GA), `H2 (Q2–Q3)` AI Triage bundle in Mid-Market (`$1.8M`, `+$6.5M`, 55% attach on renewals), and `H3 (Q3–Q4)` Self-serve workflow templates (`$1.2M`, `+$4.0M`, cut onboarding from 14d to 3d), totaling `$5.4M` investment and `+$18.0M` ARR to reach `$76.4M`.

Download PPT on the deck's toolbar exports all 6 slides as one PowerPoint file with editable native charts.
<!-- /result -->

## How it was done

- Rewrote `files/fy2026-strategy-deck/strategy-deck.slide-03.html` with ranked horizontal `SC.bar` growth chart (Enterprise highlighted) and grouped `SC.bar` Q4 vs FY27 target chart
- Created `files/fy2026-strategy-deck/strategy-deck.slide-06.html` using `.body.roadmap` and 3 `.phase` columns tied to `FY27 Levers` (`7.5 + 6.5 + 4.0 = 18.0`, `2.4 + 1.8 + 1.2 = 5.4`, `58.4 + 18.0 = 76.4`)
- Verified all 6 slides expand cleanly via `expandSlide` with `<= 72`-character action titles, valid `SC` chart targets, and zero external URLs
