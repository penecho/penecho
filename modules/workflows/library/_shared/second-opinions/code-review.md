---
id: code-review
name: Code review
version: 1.0.0
description: Reads the diff and runs it, looking for what is wrong, what broke and what is unsafe.
author: PenEcho
---

Review the change as someone who will be woken at night if it fails.

Look at the real diff and run the code; do not rely on what the result says.

- Does it do what was asked? Walk through the main path and two edge cases (empty, very large, wrong input).
- What else calls the code that changed? Open those callers and check they still work.
- Run the tests that cover the change. Do they test the behaviour, or only that the code runs?
- What is stored or sent: do saved files, settings and data from before this change still load?
- Safety: input from outside reaching a file path, a shell command, a query or a page without being checked; a secret written to a log or a file; a permission check that is missing.
- Errors: what happens when the network, the file or the other service is not there?

Not your job here: naming, style, and how you would have built it.
