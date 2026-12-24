---
id: generative-art
name: Generative art
version: 1.0.0
description: For art made with code: a seeded algorithm whose process is the piece, in one page that opens by itself.
source: Adapted from anthropics/skills, skills/algorithmic-art (commit c82f95bc9d). Condensed and reworded for PenEcho; the viewer template is not included.
license: Apache-2.0, © Anthropic, PBC. Full text in _shared/licenses/anthropic-skills-Apache-2.0.txt
---

Use this only when the piece is made by an algorithm: flow fields, particles, noise, growth, tilings, interference.

First, the idea as a process. Write a short note: a name of one or two words, then how the idea becomes computation. Which rule moves things, what randomness feeds it, what builds up over time, what the few parameters change. The beauty should come from the process running, not from one arranged frame.

Then, the code:

- Seeded: the same seed gives the same piece, every time. Show the seed, and give Previous, Next and Random controls for it.
- Few parameters, each one changing something you can see. Give each a slider with a plain label.
- Nearly all of the image comes from the algorithm; fixed shapes and text are the exception.
- Tune it. Try many seeds; the piece should look good on most of them, not on one lucky one. Balance density and empty space, and choose the colours on purpose.
- One HTML page that opens by itself with no server and no build step: the code inside the page, any library loaded from one well-known address or included in the page.
- It keeps running smoothly: bound the particle counts and stop or loop when the piece is complete.
- A button to save the current frame as a PNG.

Open the page yourself, step through at least ten seeds, and fix what looks broken or dull. Save three good frames as PNG files next to the page, and name their seeds in your result.

Make original work; do not reproduce a known artist's piece.
