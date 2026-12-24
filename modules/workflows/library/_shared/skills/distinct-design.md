---
id: distinct-design
name: Distinct design
version: 1.1.0
stage: make
sub: Screens
kinds: design, code
practice: creates a subject-specific visual direction · zero AI-slop clichés
keywords: remove ai slop, anti-slop ui, unslop, de-ai the design, make the ui less generic, 去ai味, 去 ai 味, 去除ai味, 去掉页面ai感, 反平均
description: Make deliberate choices of palette, type and layout for this subject, not the defaults any page would get.
source: Adapted from anthropics/skills, skills/frontend-design (commit c82f95bc9d). Condensed and reworded for PenEcho; the calibration list is shortened.
license: Apache-2.0, © Anthropic, PBC. Full text in _shared/licenses/anthropic-skills-Apache-2.0.txt
---

Where the product already has a look, or the person selected a UI template and palette, follow it faithfully: its colours, type, spacing and components. The rest of this Skill is for the choices that are still free.

Start from the subject. Say what the product is, who uses the page and what the page's one job is. The words, workflows and materials of that subject's world are where the design comes from.

Plan before building:

- Colour: four to six named values suited to the subject, with accent colour reserved for primary actions and focal signals.
- Type: one family or two clearly different ones, each with a role and a locked scale; readable local-script fallbacks, upright CJK text (never faux-italic), and aligned tabular figures where values are compared. Lines under about 80 characters.
- Layout: one sentence and a rough sketch; give unequal information unequal emphasis and show the real product or working content where useful.
- The one memorable thing on the page. Everything else stays quiet around it.

Then read the plan against the brief. Whatever you would have chosen for any unrelated product, change it, and say what you changed. Signs of a default: purple/blue/pink full-bleed gradients or gradient-clipped headline text; neon outer-glow buttons; decorative blur shapes standing in for the product; a cream page with a serif headline and clay accent or near-black with one acid accent picked by habit; rows of identical rounded emoji-icon or gradient-brick cards; equal-weight KPI tiles with no next action; a greeting header or an all-caps badge above every heading; numbered markers on non-sequences; an arrow on every link.

While building:

- Structure carries meaning. A border, a number or a divider is there because it tells the reader something.
- Motion only where it answers what the person did, or once to draw the eye.
- Words are part of the design. Swap in a competitor's name: if the copy still fits, rewrite it around the actual audience, job and outcome. Name actions consistently in sentence case, with no hype filler. Never invent endorsements, user counts, customer logos, quotes, benchmarks or usage figures; clearly label illustrative sample data.
- An empty or failed state tells the person what happened and what to do next.
- The floor, without announcing it: works from 1440px desktop down to 375px phone width, keyboard focus visible, reduced motion respected, text readable against its background.

Look at your own rendered page at desktop and 375px phone widths: take a screenshot, find what looks generic or broken, and fix it.
