---
format: 1
id: finance
name: Finance
version: 1.0.0
description: Analyse a company, security, market, budget or financial statements, or build a valuation or forecast, where the figures must be sourced and must add up.
not for: Analysing a dataset that is not about money (data), or a general comparison of options (research).
author: PenEcho
max works: 3
---

# Finance

Take every figure from a filing or a file, compute with code, and have the figures and sources checked by another model before the person relies on them.

## Step 1 · Analyse
- id: analyse
- type: normal
- role: research
- skills: financial-data, sources-for-facts, analyse-data, decision-memo

Answer the person's financial question. Take each figure from a primary source or a project file, compute with code, show your assumptions, and end with a clear answer and how sure the evidence lets you be. This is analysis for the person's own decision, not personal financial advice; say so once, in one line.

## Step 2 · Check the figures
- id: review
- type: review
- role: review
- checks: analyse
- challengers: financial-figures, numbers-tie-out, source-check, memory

## Step 3 · Correct
- id: fix-findings
- type: normal
- role: research
- when: review found P0 or P1
- continues: analyse
- skills: take-review-findings, prove-it

Correct the P0 and P1 findings from the check. Where a corrected figure changes the conclusion, change the conclusion and say so at the top.

## Next
- Test the assumptions | Show how the answer changes when the three assumptions that matter most each move up and down, in one table.
- Make it a spreadsheet | Put this analysis into a spreadsheet with the inputs on one sheet and live formulas, so I can change the assumptions myself.
