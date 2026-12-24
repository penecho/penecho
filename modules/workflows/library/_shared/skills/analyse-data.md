---
id: analyse-data
name: Analyse data
version: 1.0.0
description: Look at the data before trusting it, and compute every number with code.
author: PenEcho
---

1. Profile first: for each file or table, the rows, columns, types, date range, blanks, duplicates and values that cannot be right. Say what one row stands for.
2. State the question as something the data can answer, and which columns answer it.
3. Compute with code (a script, a query, a formula), never in your head. Keep the script next to the output so it can be run again.
4. Clean in the open: list each row you dropped or value you changed, how many, and why. Never change the source file; work on a copy.
5. Check the result: totals tie back to the source, parts add up to the whole, a few rows checked by hand, and the answer is of a believable size.
6. Say what the data cannot show: too few rows, a missing period, a link that is not a cause.

For a chart, pick the form that fits the question (a line for change over time, bars to compare, a table when exact values matter), start bar axes at zero, label units, and give the chart a title that states what it shows.

In your result, lead with the answer, then how you got it, then what limits it.
