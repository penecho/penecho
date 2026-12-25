---
line: ../../lines/fy2026-strategy-deck.md
step: Work 2
who: "@claude"
started: {{when -2 14:26}}
took: 4 min
reviewed: {{when -2 15:10}}
workflow run: 1
workflow step: review
workflow step checking: yes
review: P0=0 P1=1 P2=0 P3=0
---

# Work 2: Q4 FY26 strategy review deck

[Back to fy2026-strategy-deck.md](../../lines/fy2026-strategy-deck.md)

## Asked

> Workflow "Slides": Check.

## Result

<!-- result: the agent's last message -->
Found 1 P1 gap across the `story-check` and `numbers-tie-out` Challengers: the FY26 figures tie out cleanly, but the 5-slide draft omits the `FY27 Levers` roadmap sheet needed to bridge `$58.4M` to `$76.4M` and needs Slide 3 ranked by segment growth with Enterprise first.

### Story check

- [P1] `strategy-deck.slide-03.html` & missing Slide 6: The deck states a `$76.4M` FY27 ARR target (`+$18.0M` over Q4 FY26) on the cover and Slide 5 without showing the `FY27 Levers` sheet (`H1 +$7.5M`, `H2 +$6.5M`, `H3 +$4.0M` on `$2.4M + $1.8M + $1.2M = $5.4M` investment), and Slide 3 lists segments without ranking them by Q1–Q4 growth with Enterprise (`+50.0%`) highlighted first. Add Slide 6 (`FY27 Levers` 3-horizon roadmap) and update Slide 3 to lead with the ranked growth bar chart (`Enterprise +50.0%`, `Mid-Market +40.0%`, `SMB +17.0%`). (story-check)

### Numbers tie out

- Recomputed every Sheet 1–4 figure from `northstar-fy2026-ops.xlsx`: Q1 ARR `19.0 + 13.0 + 10.0 = 42.0`; Q4 ARR `28.5 + 18.2 + 11.7 = 58.4` and `31.4 + 14.6 + 7.6 + 4.8 = 58.4`; FY26 ARR growth `(58.4 - 42.0) / 42.0 = +39.0%`; operating margin change `8.2 - (-4.5) = +12.7 pts`; FY26 revenue `10.1 + 11.2 + 12.5 + 14.2 = 48.0`; add-on ARR `14.6 + 7.6 + 4.8 = 27.0`; tickets/100 accounts `18.4 -> 9.6` (`-47.8%`); FY27 bridge `58.4 + (7.5 + 6.5 + 4.0) = 76.4` (`+30.8%`). All displayed figures tie out once Slide 6 adds the `+$18.0M` lever bridge.

Not checked: Opening the exported `.pptx` file in desktop PowerPoint (checked slide HTML, `SC` chart calls, and workbook formulas).

Review: P0=0 P1=1 P2=0 P3=0
<!-- /result -->

## How it was done

- Ran the `story-check` Challenger across `strategy-deck.slide-01.html` through `strategy-deck.slide-05.html` and `first-version.png`
- Ran the `numbers-tie-out` Challenger recomputing all four sheets of `northstar-fy2026-ops.xlsx`
