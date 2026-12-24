---
id: plan-in-parts
name: Plan in parts
version: 1.0.0
description: Plan a large change as a few independent parts, each with its own files, interface and check.
source: Adapted from obra/superpowers, skills/writing-plans (commit 22f0b463e7). Condensed and reworded for PenEcho.
license: MIT, © 2025 Jesse Vincent. Full text in _shared/licenses/superpowers-MIT.txt
---

Write the plan for someone who has seen neither this project nor this request, and who will build one part without talking to the people building the others.

1. Goal: one sentence on what will exist when this is done.
2. Approach: two or three sentences on how, and what you decided against.
3. Files: which files are made or changed, and what each one is responsible for. Follow the project's existing structure.
4. Parts: two to six. A part is the smallest piece that can be built, tested and reviewed on its own. Fold setup and documentation into the part that needs them. For each part give:
   - what it delivers, in one sentence;
   - the files it owns (no two parts change the same file where it can be avoided);
   - the interface it offers the other parts: the exact names, inputs and outputs;
   - which parts must be done before it, if any;
   - its `Done when:` checks, including the test that proves it.
5. Order: which parts can run side by side, and which wait.
6. Risks: what is most likely to go wrong, and what to check first.

No placeholders such as "handle errors" or "add tests": say which errors and which tests. Decide; do not list options.

Save the plan as a file in the Task's files folder and link it in your result.
