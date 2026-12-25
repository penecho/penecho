---
format: 1
id: document
name: Document
version: 1.0.0
description: Write or rework a document people will read: a report, proposal, spec, guide, README, article, paper or letter.
not for: Slides (slides), lessons and study material (study), or a short answer in the chat (no workflow).
author: PenEcho
max works: 3
---

# Document

Know the reader and the point, write it plainly with sourced facts, and have a cold reader go through it once.

## Step 1 · Write
- id: write
- type: normal
- role: writing
- skills: outline-first, plain-words, sources-for-facts

Write the document the person asked for. Settle the reader, the point and the order first, then write the whole thing in plain words, with a source for every fact a reader will rely on. Follow the format and the template the person or the project uses. Open the finished file as the reader would and check it comes out right.

## Step 2 · Cold read
- id: review
- type: review
- role: challenger
- checks: write
- challengers: cold-reader, source-check, memory

## Step 3 · Revise
- id: fix-findings
- type: normal
- role: writing
- when: review found P0 or P1
- continues: write
- skills: take-review-findings

Deal with the P0 and P1 findings from the cold read, and nothing else.

## Next
- Make it shorter | Cut this to half its length without losing the point or the facts the reader needs.
- Write the summary | Write a one-paragraph summary of this for someone who will read nothing else.
