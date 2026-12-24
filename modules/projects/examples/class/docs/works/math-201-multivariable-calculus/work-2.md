---
line: ../../lines/math-201-multivariable-calculus.md
step: Work 2
who: "@claude"
started: {{when -4 11:36}}
took: 3 min
workflow id: study
workflow step: review
workflow step checking: yes
workflow run: 1
review: P0=0 P1=0 P2=1 P3=0
---

# Work 2: MATH 201 · Partial Derivatives & Gradient

[Back to math-201-multivariable-calculus.md](../../lines/math-201-multivariable-calculus.md)

## Asked

> Workflow "Study": Learner test.

## Result

<!-- result: the agent's last message -->
Challenger (`learner-test`) reviewed `multivariable-notes.md` and all 6 cards in `math-201-flashcards.note.json` from a first-time MATH 201 student's perspective.

### Verdict: P0=0, P1=0, P2=1, P3=0

- **Checked math accuracy:** Partial derivatives $f_x = -2x$, $f_y = -4y$, gradient $\nabla f(1,1) = \langle -2, -4 \rangle$, magnitude $2\sqrt{5}$, and tangent plane $z = 7 - 2x - 4y$ are all consistent across the summary, study guide, and flashcards.
- **[P2] Unit-vector guard before computing $D_{\mathbf{u}}f$:** When a problem gives a raw direction vector $\mathbf{v} = \langle 3, 4 \rangle$, learners frequently skip normalization and compute $\nabla f \cdot \mathbf{v}$ directly. Highlight the explicit pre-check $\|\mathbf{u}\| = 1$ (normalize via $\mathbf{u} = \mathbf{v}/\|\mathbf{v}\|$ first) right before applying $D_{\mathbf{u}}f = \nabla f \cdot \mathbf{u}$.
<!-- /result -->

## How it was done

- Ran the `learner-test` Challenger checklist against `multivariable-notes.md` and `math-201-flashcards.note.json`
- Tested each flashcard prompt for ambiguity and checked whether prerequisites (especially $\|\mathbf{u}\| = 1$) are stated up front
- Confirmed zero factual or arithmetic errors (`P0=0, P1=0`), leaving one `[P2]` clarity note for exam prep
