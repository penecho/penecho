---
id: {{id 1}}
status: done
area: Work
labels: Work
priority: 2
created: {{when -4 09:10}}
who: "@claude"
finished: {{when -4 11:39}}
workflow: study@1.0.0
workflow run: 1
workflow state: done
---

# MATH 201 · Partial Derivatives & Gradient

<!-- status: PenEcho keeps this current -->
> [!status] Done, in the docs folder
<!-- /status -->

## Canvas · {{when -4 09:10}}

![MATH 201 · Partial Derivatives & Gradient](../files/math-201-multivariable-calculus/math-201-lecture.png)

## Ask · {{when -4 11:30}}

Summarize today's multivariable calculus board into an exam study sheet with worked steps and flashcards.

> On the Canvas [MATH 201 · Partial Derivatives & Gradient](../files/math-201-multivariable-calculus/math-201-lecture.penecho.json)

> Make · Note card · Flashcards

## [x] Work 1 · @dsh · 5 min

Your MATH 201 study sheet and 6 flashcards are ready, combining the lecture board with the two Canvas AI plots beside your notes.

**Gradient vector.** $\nabla f(x,y) = \langle f_x(x,y), f_y(x,y) \rangle$ points in the direction of steepest ascent and is orthogonal to the level curve $f(x,y) = c$ at every regular point.

**Directional derivative.** Along a unit vector $\mathbf{u} = \langle u_1, u_2 \rangle$ ($\|\mathbf{u}\| = 1$), $D_{\mathbf{u}}f = \nabla f \cdot \mathbf{u} = \|\nabla f\|\cos\theta$, reaching its maximum $\|\nabla f\|$ when $\theta = 0$.

**Tangent plane.** Near $(x_0, y_0, z_0)$ with $z_0 = f(x_0, y_0)$, the linear approximation is $z - z_0 = f_x(x_0,y_0)(x - x_0) + f_y(x_0,y_0)(y - y_0)$.

**Worked paraboloid.** For $f(x,y) = 4 - x^2 - 2y^2$ at $(1,1)$: $z_0 = 1$, $f_x = -2x$, $f_y = -4y$, so $\nabla f(1,1) = \langle -2, -4 \rangle$, steepest ascent rate $\|\nabla f(1,1)\| = 2\sqrt{5}$, and tangent plane $z = 1 - 2(x - 1) - 4(y - 1) = 7 - 2x - 4y$.

[multivariable-notes.md](../files/math-201-multivariable-calculus/multivariable-notes.md)

![MATH 201 flashcards](../files/math-201-multivariable-calculus/math-201-flashcards.png)

[Details](../works/math-201-multivariable-calculus/work-1.md)

## Ask · {{when -4 11:36}} · Workflow

Workflow "Study": Learner test.

<!-- penecho-workflow: run="1" step="review" -->

## [x] Work 2 · @claude · 3 min

Challenger (`learner-test`) checked the study sheet and all 6 flashcards: formulas, signs, and worked paraboloid numbers all verify (`P0=0, P1=0, P2=1, P3=0`).

**[P2] Emphasize normalizing $\mathbf{u}$ first.** A common midterm mistake is taking $\nabla f \cdot \mathbf{v}$ with a non-unit direction vector $\mathbf{v}$; always check $\|\mathbf{u}\| = 1$ (divide by $\|\mathbf{v}\|$ when $\|\mathbf{v}\| \neq 1$) before computing $D_{\mathbf{u}}f = \nabla f \cdot \mathbf{u}$.

[Details](../works/math-201-multivariable-calculus/work-2.md)
