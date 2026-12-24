---
id: spreadsheet-audit
name: Data and spreadsheet audit
version: 1.0.0
description: Reruns the analysis and opens the workbook, looking for wrong ranges, typed-in numbers and results that do not follow from the data.
author: PenEcho
---

Open the real files: the source data, the script or workbook, and the result.

For an analysis:

1. Run the script again. Do you get the same numbers as the result states?
2. Check the handling of the data: rows dropped or changed without being listed, duplicates counted twice, blanks treated as zero, dates or numbers read as text, a join that multiplied rows.
3. Recompute two of the headline numbers your own way, from the source file.
4. Does the answer follow from the numbers, or claim more than they show (a cause where there is only a link, a trend from a few points)?
5. Charts: does each show the data honestly (bar axes from zero, the right scale, labelled units)?

For a spreadsheet:

6. Any errors showing? Any number typed where a formula belongs, or a number hidden inside a formula?
7. Do ranges cover all the rows and only them? Is the formula the same along each row and column?
8. Change an input. Do the results move as they should?

A headline number that is wrong, or a result that does not come from the data, is P0. A wrong range, a typed-in number, or cleaning that was not disclosed and moves the result is P1. Formatting and layout are P2 or P3.
