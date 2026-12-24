---
format: 1
id: art
name: Art
version: 1.0.0
description: Make an original visual piece: an illustration, poster, cover, pattern, logo sketch, or generative art made with code.
not for: App screens and pages people use (ui-design), slide decks (slides), or charts of data (data).
author: PenEcho
max works: 3
---

# Art

Decide what the piece is about and how it should feel, make it with care, and have a fresh eye look once.

## Step 1 · Make
- id: make
- type: normal
- role: design
- skills: art-direction, generative-art

Make the piece the person asked for. Write its direction first, in a few lines, then make it. Use the generative-art Skill only when the piece is made with code. Look at the real output file before you finish, and refine it at least once.

## Step 2 · Fresh eye
- id: review
- type: review
- role: challenger
- checks: make
- challengers: art-critique, memory

## Step 3 · Refine
- id: fix-findings
- type: normal
- role: design
- when: review found P0 or P1
- continues: make
- skills: take-review-findings

Deal with the P0 and P1 findings from the fresh eye. Keep the piece's direction; refine, do not restart.

## Next
- Make three variations | Make three variations of this piece that keep its idea and change one thing each: the colour, the composition, the mood.
- Export for use | Export the piece in the sizes and formats I am likely to need for print and screen, and list them.
