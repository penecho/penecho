---
format: 1
id: ui-design
name: UI design
version: 1.0.1
description: Design or redesign a page, screen, component or prototype that people will use: layout, states, copy and look, as a working page or mockup.
not for: Pictures, posters and generative art (art), slide decks (slides), or wiring a finished design into an app's code (coding).
author: PenEcho
max works: 3
---

# UI design

Design it for this product and no other, in every state, and have it walked through once on desktop and phone.

## Step 1 · Design
- id: design
- type: normal
- role: design
- skills: follow-what-is-there, distinct-design, design-every-state

Use the template and any palette the person selected or named. If they left the template open, including AI picks, read the Docs folder's `.penecho/ui-templates.md` and choose exactly one preset that best fits the request. Inspect the chosen preset's reference HTML before designing. Use the preset as the starting point for the design and follow the product's established visual language where it applies. Name the preset in your result.

Design what the person asked for as a real page that opens and responds. Cover every state, and look at your own page at desktop and phone width before you finish.

## Step 2 · Walk through it
- id: review
- type: review
- role: review
- checks: design
- challengers: ui-review, memory

## Step 3 · Fix what the walk-through found
- id: fix-findings
- type: normal
- role: design
- when: review found P0 or P1
- continues: design
- skills: take-review-findings, prove-it

Deal with the P0 and P1 findings from the walk-through, and nothing else.

## Next
- Show another direction | Design one more direction for the same page that differs clearly in layout and tone, so I can compare.
- Build it into the app | Build the chosen design into the app's code, with its states and tests.
