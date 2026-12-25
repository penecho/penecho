---
id: build-a-spreadsheet
name: Build a spreadsheet
version: 1.0.0
description: A workbook someone else can read, change and trust: inputs apart, live formulas, checks that show when it breaks.
author: PenEcho
---

Follow PenEcho's own guide for making spreadsheet files when the request gives you one; this Skill is about what goes in them.

Layout:

- Inputs, calculations and results in separate, named areas or sheets. Everything the person may want to change is an input cell, marked the same way throughout.
- One table per range, one row per thing, one header row, no merged cells inside data, no blank rows splitting a table.
- Each column holds one kind of value, with its unit in the header.

Formulas:

- Every computed cell is a live formula. Never type in a number you calculated somewhere else.
- No number hidden inside a formula: a rate or a threshold is an input cell with a label.
- The same formula along a whole row or column, so nothing is silently different in the middle.
- Ranges cover all the data and nothing else. Check the first and last row.
- No errors left showing; where a blank is right, show a blank on purpose.

Trust:

- Add a few check cells: totals that must match, parts that must sum to the whole, a count of rows. Make them show clearly when they fail.
- Format numbers so they read at a glance: thousands separators, sensible decimals, dates as dates.
- A short note on the first sheet: what this is, where the data came from and when, and which cells to change.

Then open the saved file again, recalculate, and confirm that there are no errors, the checks pass, and three results match a calculation you did by hand or by script.
