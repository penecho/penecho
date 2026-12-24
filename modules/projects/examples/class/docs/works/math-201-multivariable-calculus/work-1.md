---
line: ../../lines/math-201-multivariable-calculus.md
step: Work 1
who: "@dsh"
started: {{when -4 11:30}}
took: 5 min
reviewed: {{when -4 11:45}}
workflow id: study
workflow step: teach
workflow run: 1
---

# Work 1: MATH 201 · Partial Derivatives & Gradient

[Back to math-201-multivariable-calculus.md](../../lines/math-201-multivariable-calculus.md)

## Asked

> Summarize today's multivariable calculus board into an exam study sheet with worked steps and flashcards.

## Result

<!-- result: the agent's last message -->
Your MATH 201 study sheet and 6 flashcards are ready, combining the lecture board with the two Canvas AI plots beside your notes.

**Gradient vector.** $\nabla f(x,y) = \langle f_x(x,y), f_y(x,y) \rangle$ points in the direction of steepest ascent and is orthogonal to the level curve $f(x,y) = c$ at every regular point.

**Directional derivative.** Along a unit vector $\mathbf{u} = \langle u_1, u_2 \rangle$ ($\|\mathbf{u}\| = 1$), $D_{\mathbf{u}}f = \nabla f \cdot \mathbf{u} = \|\nabla f\|\cos\theta$, reaching its maximum $\|\nabla f\|$ when $\theta = 0$.

**Tangent plane.** Near $(x_0, y_0, z_0)$ with $z_0 = f(x_0, y_0)$, the linear approximation is $z - z_0 = f_x(x_0,y_0)(x - x_0) + f_y(x_0,y_0)(y - y_0)$.

**Worked paraboloid.** For $f(x,y) = 4 - x^2 - 2y^2$ at $(1,1)$: $z_0 = 1$, $f_x = -2x$, $f_y = -4y$, so $\nabla f(1,1) = \langle -2, -4 \rangle$, steepest ascent rate $\|\nabla f(1,1)\| = 2\sqrt{5}$, and tangent plane $z = 1 - 2(x - 1) - 4(y - 1) = 7 - 2x - 4y$.

The complete study guide is saved in `files/math-201-multivariable-calculus/multivariable-notes.md`, and the 6 flashcards are in `files/math-201-multivariable-calculus/math-201-flashcards.note.json`.
<!-- /result -->

## How it was done

- Read your handwritten lecture board and the two Canvas AI widgets (level curves orthogonality and directional derivative explorer)
- Verified every partial derivative and sign on $f(x,y) = 4 - x^2 - 2y^2$ at $(1,1)$: $f(1,1) = 1$, $\nabla f(1,1) = \langle -2, -4 \rangle$, $\|\nabla f(1,1)\| = \sqrt{(-2)^2 + (-4)^2} = 2\sqrt{5}$
- Wrote `files/math-201-multivariable-calculus/multivariable-notes.md` with LaTeX formulas and worked examples
- Wrote 6 study flashcards in `files/math-201-multivariable-calculus/math-201-flashcards.note.json` for Canvas rendering
