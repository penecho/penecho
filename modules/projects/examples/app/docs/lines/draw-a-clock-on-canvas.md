---
id: {{id 4}}
status: done
area: Work
labels: Design, Canvas
priority: 2
created: {{when -2 17:12}}
workflow: art@1.0.0
workflow run: 1
workflow state: done
who: "@antigravity"
finished: {{when -2 17:52}}
---

# Warm Meridian Clock on Canvas

<!-- status: PenEcho keeps this current -->
> [!status] Done, in the docs folder
<!-- /status -->

## Brief

**Goal**: Maintain the *Warm Meridian* observatory wall clock on PenEcho Canvas with live running time alongside its standalone SVG and art direction note.

**Done when**:
- ✓ Art direction note (`files/draw-a-clock-on-canvas/clock-direction.md`) and static standalone vector (`files/draw-a-clock-on-canvas/clock.svg`) saved
- ✓ Live Canvas widget (`files/draw-a-clock-on-canvas/clock.explorer.html`) compiled into `files/draw-a-clock-on-canvas/clock.penecho.json` (`1800×1125`) with local-time movement
- ✓ Verified across timed frames in headless Chromium (`0` console/page errors; hands and shadows advance smoothly with live time)

**Decided**:
- Direction **Warm Meridian**: sunlit cotton-rag wall, turned brushed-brass case, recessed porcelain enamel dial, railway minute track, faceted blued-steel hands, and vermilion sweep seconds needle on an uncluttered visual sheet.
- Live movement driven by local system time (`new Date()`) via `requestAnimationFrame` with smooth continuous sweep seconds (falling back to 1 Hz discrete ticks under `prefers-reduced-motion: reduce`) and pausing cleanly when hidden.
- Dynamic directional shading on the blued-steel hand facets and world-space downward-right cast shadows (`filterUnits="userSpaceOnUse"`) so lighting stays consistent with the upper-left light source at every angle without filter clipping.
- Kept standalone `clock.svg` untouched as a clean static vector illustration (`10:07:27`).

**Assumed**: Local system time with smooth sweep seconds and no added UI chrome on the dial as the default for "make the clock run".

**Files**: `files/draw-a-clock-on-canvas/clock.penecho.json` (Canvas), `files/draw-a-clock-on-canvas/clock.explorer.html` (live Canvas widget), `files/draw-a-clock-on-canvas/clock.png`, `files/draw-a-clock-on-canvas/clock.svg` (static vector), `files/draw-a-clock-on-canvas/clock-direction.md`.

## Ask · {{when -2 17:12}}

draw a clock on canvas

## [x] Work 1 · @antigravity · 8 min

Drew an original observatory wall clock (**Warm Meridian**) on PenEcho Canvas alongside its standalone vector artwork ([clock.svg](../files/draw-a-clock-on-canvas/clock.svg)) and art direction note ([clock-direction.md](../files/draw-a-clock-on-canvas/clock-direction.md)).

![Warm Meridian Clock](../files/draw-a-clock-on-canvas/clock.png)

[Details](../works/draw-a-clock-on-canvas/work-1.md)

## Ask · {{when -2 17:20}} · Workflow

Workflow "Art": Fresh eye.

<!-- penecho-workflow: run="1" step="review" -->

## [x] Work 2 · @codex · 1 min

I found no issues with the clock drawing or its Canvas output (`P0=0 P1=0 P2=0 P3=0`).

[Details](../works/draw-a-clock-on-canvas/work-2.md)

## Ask · {{when -2 17:47}}

make the clock run

> On the Canvas [Warm Meridian Clock](../files/draw-a-clock-on-canvas/clock.penecho.json)

## [x] Work 3 · @antigravity · 5 min

The **Warm Meridian** clock is now running live on PenEcho Canvas via [clock.explorer.html](../files/draw-a-clock-on-canvas/clock.explorer.html), tracking local system time continuously while preserving its turned-brass geometry, downward-right shadows, and dynamic facet lighting alongside [clock.svg](../files/draw-a-clock-on-canvas/clock.svg) and [clock-direction.md](../files/draw-a-clock-on-canvas/clock-direction.md).

![Warm Meridian Clock](../files/draw-a-clock-on-canvas/clock.png)

[Details](../works/draw-a-clock-on-canvas/work-3.md)
