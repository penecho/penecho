---
id: small-safe-change
name: Small safe change
version: 1.0.0
description: Change as little as the request needs, and leave the rest as it is.
author: PenEcho
---

Make the smallest change that fully does what was asked.

- Touch only the files and lines the fix needs. No renames, reformatting, tidying or upgrades on the way.
- Keep the style, names and patterns of the code around your change.
- Do not change behaviour nobody asked about. If you find another fault, name it in your result and leave it.
- Keep what is stored and what other code calls working as before: saved files, settings, public functions, routes, texts in every language the app ships.
- If the right fix is bigger than a small change (several modules, a data format, a design decision), say so and do the safe part only.

In your result, list each file you changed and why, in one line each.
