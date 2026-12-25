---
id: {{id 1}}
status: done
workflow: slides@1.0.0
workflow run: 1
workflow state: done
area: Work
labels: Work
priority: 2
created: {{when -2 14:20}}
who: "@penecho"
finished: {{when -2 14:35}}
---

# Q4 FY26 strategy review deck

<!-- status: PenEcho keeps this current -->
> [!status] Done, in the docs folder
<!-- /status -->

## Ask · {{when -2 14:20}}

Turn our FY26 operating workbook into a board strategy deck for Monday's leadership review, covering quarterly ARR, margins, segments, product reliability, and the FY27 growth plan. Put it on the Canvas so I can download it as PPT.

> Make · Slides · Executive Strategy · Boardroom Indigo

[northstar-fy2026-ops.xlsx](../files/fy2026-strategy-deck/northstar-fy2026-ops.xlsx)

## [x] Work 1 · @penecho · 6 min

Built an initial 5-slide draft on the Canvas in the Executive Strategy (Boardroom Indigo) template covering the cover, quarterly ARR and margins ($42.0M to $58.4M, +8.2% operating margin), segments, add-on module mix ($27.0M) with support reliability (−47.8% tickets), and SCQA executive synthesis.

![First draft](../files/fy2026-strategy-deck/first-version.png)

[Details](../works/fy2026-strategy-deck/work-1.md)

## Ask · {{when -2 14:26}} · Workflow

Workflow "Slides": Check.

<!-- penecho-workflow: run="1" step="review" -->

## [x] Work 2 · @claude · 4 min

Found 1 P1 issue across the `story-check` and `numbers-tie-out` Challengers: the 5-slide draft omits the `FY27 Levers` roadmap sheet ($5.4M investment adding $18.0M ARR to bridge $58.4M to $76.4M) and Slide 3 needs segments ranked by growth with Enterprise (+50.0%) highlighted first.

[Details](../works/fy2026-strategy-deck/work-2.md)

## Ask · {{when -2 14:30}} · Workflow

Workflow "Slides": Fix what the check found.

<!-- penecho-workflow: run="1" step="fix-findings" -->

## [x] Work 3 · @penecho · 5 min

Updated Slide 3 to rank segments by Q1–Q4 growth with Enterprise (+50.0%, 48.8% of Q4 ARR) highlighted first and added Slide 6 with the three FY27 execution horizons (+$7.5M, +$6.5M, +$4.0M = +$18.0M ARR on $5.4M investment). Download PPT on the deck's toolbar exports all 6 slides as one PowerPoint file with editable native charts.

![Strategy deck](../files/fy2026-strategy-deck/strategy-deck.png)

[Details](../works/fy2026-strategy-deck/work-3.md)
