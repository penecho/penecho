# 1. One program in parts, not many services

December 2026. Decided.

PenEcho runs on people's own computers. It has to start in a second, work without a network, and be one thing to install. Until 1.5.2
the server was one folder of about 300 files where anything could use anything, and the largest file had 17,674 lines.

**We split it into modules inside one process.** Each owns one part of the business and is used through what it provides. A small kernel
starts them, carries events and keeps the list of capabilities.

We did not choose separate services: they would add processes, ports and failures on a person's computer and make every call slower,
for a freedom to scale that a program for one person does not need. The Cloud runs the same modules and can move one to its own process
later, because nothing reaches past what a module provides.

What it costs: the order between modules has to be kept, and a shared thing sometimes has to be moved down before it can be used. A test
does the keeping.
