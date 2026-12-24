---
format: 1
id: data
name: Data
version: 1.0.0
description: Analyse a data file or build a spreadsheet: CSV, Excel or JSON analysis, metrics, charts, a budget or a tracker with working formulas.
not for: Company and market analysis from filings (finance), or building a data feature into an app (coding).
author: PenEcho
max works: 3
---

# Data

Look at the data first, compute every number with code or formulas, and have the numbers and formulas audited once.

## Step 1 · Analyse
- id: analyse
- type: normal
- role: data
- skills: analyse-data, build-a-spreadsheet, sources-for-facts

Answer the person's question from their data, or build the spreadsheet they asked for. Profile the data first, compute everything with code or live formulas, and lead your result with the answer, then how you got it and what limits it. Use the build-a-spreadsheet Skill only when a spreadsheet is the thing to deliver.

## Step 2 · Audit
- id: review
- type: review
- role: review
- checks: analyse
- challengers: spreadsheet-audit, numbers-tie-out, memory

## Step 3 · Correct
- id: fix-findings
- type: normal
- role: data
- when: review found P0 or P1
- continues: analyse
- skills: take-review-findings, prove-it

Correct the P0 and P1 findings from the audit. Where a corrected number changes the answer, change the answer and say so at the top.

## Next
- Chart the main result | Make one clear chart of the main result, with a title that states what it shows.
- Explain it to my team | Write a short note for people new to the data: what we found, how sure we are, and what to do.
