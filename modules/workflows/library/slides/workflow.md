---
format: 1
id: slides
name: Slides
version: 1.0.0
description: Make or rework a slide deck or presentation: the story, the slides and the speaker notes.
not for: A written report or article (document), or a single poster or picture (art).
author: PenEcho
max works: 3
---

# Slides

Settle the story, build the slides with checked figures, and have the story and the numbers looked at once.

## Step 1 · Build the deck
- id: build
- type: normal
- role: design
- skills: outline-first, make-a-deck, sources-for-facts

Make the deck the person asked for. Settle the audience, the one message and the order of slides first, then build every slide and its speaker notes. Look at each rendered slide before you finish.

## Step 2 · Check
- id: review
- type: review
- role: review
- checks: build
- challengers: story-check, numbers-tie-out, memory

## Step 3 · Fix what the check found
- id: fix-findings
- type: normal
- role: design
- when: review found P0 or P1
- continues: build
- skills: take-review-findings, prove-it

Deal with the P0 and P1 findings from the check, and nothing else.

## Next
- Shorten it | Make a version with half the slides for a five-minute slot, keeping the message.
- Prepare me for questions | List the ten questions this audience is most likely to ask, with a short answer and the slide to show for each.
