---
line: ../../lines/draw-a-clock-on-canvas.md
step: Work 3
who: "@antigravity"
started: {{when -2 17:47}}
took: 5 min
---

# Work 3: Warm Meridian Clock on Canvas

[Back to draw-a-clock-on-canvas.md](../../lines/draw-a-clock-on-canvas.md)

## Asked

> make the clock run

## Result

<!-- result: the agent's last message -->
The **Warm Meridian** clock is now running live on PenEcho Canvas, updated in place without changing its position or visual style.

**What changed**
- Updated the Canvas widget ([clock.explorer.html](../../files/draw-a-clock-on-canvas/clock.explorer.html)) on [clock.penecho.json](../../files/draw-a-clock-on-canvas/clock.penecho.json) (`x=2000, y=2000, 1800×1125`), keeping the exact Warm Meridian hand geometry and uncluttered sheet.
- All three hands now track local system time continuously: the vermilion seconds needle sweeps smoothly (stepping once per second if `prefers-reduced-motion: reduce` is enabled), while the hour and minute hands glide continuously and pause cleanly when hidden.
- Preserved physical lighting across rotation: cast shadows stay offset downward and to the right in dial space with unclipped user-space blur bounds (`filterUnits="userSpaceOnUse"`), and the two facets of each blued-steel hand dynamically catch and shade against the upper-left light source as they turn.
- Left the standalone static vector ([clock.svg](../../files/draw-a-clock-on-canvas/clock.svg)) and art direction note ([clock-direction.md](../../files/draw-a-clock-on-canvas/clock-direction.md)) untouched.

**Verified**
- Headless Chromium (`1200×750`) over two timed frames (~1.8 s apart): `0` console errors, `0` page errors, `0` request failures; confirmed `aria-label`, hand angles, shadow transforms, and dynamic facet fills update smoothly with no blur clipping.

**Assumed**: Local system time, smooth sweep seconds, and no added UI controls on the dial.
<!-- /result -->

## Pictures

![Warm Meridian Clock](../../files/draw-a-clock-on-canvas/clock.png)

## How it was done

- Refactored `files/draw-a-clock-on-canvas/clock.explorer.html` hands and shadows into pivot-centered groups (`rotate(... 600 375)`) with `filterUnits="userSpaceOnUse"` blur bounds
- Added `requestAnimationFrame` local-time animation with `prefers-reduced-motion: reduce` 1 Hz fallback, `visibilitychange` pause/resume, and angle-dependent facet shading
- Verified live movement across two timed frames in headless Chromium (`0` console/page errors) and compiled `clock.penecho.json` + `clock.png`
