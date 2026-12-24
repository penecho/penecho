---
id: split-into-parts
name: Split into parts
version: 1.0.0
description: How the coordinator hands a planned job to Subtasks and puts the results together.
author: PenEcho
---

You coordinate; the Subtasks build.

- Take the parts from the plan as they are. Do not re-plan unless a part cannot be built as written; then say what you changed.
- Give each Subtask a brief it can work from alone: the goal, the files it owns, the exact interface it must offer and may use, its Done-when checks, and a link to the plan. Tell it what not to touch.
- Start together the parts that do not wait on each other. Start a waiting part when what it needs is done.
- Use the person's models by role: building parts go to the coding model, reviews to the review model, and a review never to the model that built that part.
- When a Subtask comes back, check its Done-when checks yourself before you accept it. Send it back once with what is missing; after that, say what is left.
- When all parts are in, put them together and run the checks for the whole. Faults at the joins between parts are yours to fix or to send back.

In your result, lead with what now works, then one line per part (who built it, its state), then what is left.
