---
format: 1
id: research
name: Research and decision
version: 1.0.0
description: Investigate a question, compare options or find why something happened, from sources, and end with a recommendation the person can act on.
not for: Questions about money and markets (finance), analysing a data file (data), or writing a long document (document).
author: PenEcho
max works: 3
---

# Research and decision

Find out from sources, look for the evidence against, and give one recommendation with how sure it is.

## Step 1 · Research
- id: research
- type: normal
- role: research
- skills: research-a-question, sources-for-facts, decision-memo

Answer the person's question from sources you open yourself, and write the result as a decision memo: the recommendation first, then why, the options compared, the best case against, and whether the evidence is enough.

## Step 2 · Challenger
- id: review
- type: review
- role: challenger
- checks: research
- challengers: source-check, counter-evidence, memory

## Step 3 · Revise
- id: fix-findings
- type: normal
- role: research
- when: review found P0 or P1
- continues: research
- skills: take-review-findings

Deal with the P0 and P1 findings from the challenger. Where they change the recommendation, change it and say so at the top.

## Next
- Go deeper on the top option | Look closer at the recommended option: what it costs, what it takes to start, and what others who chose it ran into.
- Start on it | Turn the recommendation into a first piece of work and begin it.
