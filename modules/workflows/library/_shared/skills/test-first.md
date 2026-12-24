---
id: test-first
name: Test first
version: 1.0.0
description: Write the test that fails, see it fail, then write the code that makes it pass.
source: Adapted from obra/superpowers, skills/test-driven-development (commit 22f0b463e7). Condensed and reworded for PenEcho.
license: MIT, © 2025 Jesse Vincent. Full text in _shared/licenses/superpowers-MIT.txt
---

A test you never saw fail proves nothing: it may pass for the wrong reason.

For each behaviour you add or fix:

1. Write one small test that says what should happen. Give it a clear name; test real behaviour, not a mock of it.
2. Run it and watch it fail, for the reason you expect (the behaviour is missing, not a typo in the test).
3. Write the least code that makes it pass. Nothing the test does not ask for.
4. Run it again, with the tests around it. All pass, with no new warnings.
5. Tidy what you wrote while the tests stay green. Then the next behaviour.

For a bug, the first test reproduces the bug. It stays in the project so the bug cannot come back unseen.

Use the project's own test tools and its own way of running tests; read the project's notes on testing first and run only the test files you need. Where the project has no tests for this kind of thing (a settings file, a page layout, a one-off script), check the behaviour by running it, and say in your result that you did it by hand.

Never weaken or delete a test to get to green. If a test is wrong, say why before changing it.
