---
id: {{id 2}}
status: done
area: Work
labels: Work
priority: 2
created: {{when -2 10:05}}
who: "@antigravity"
finished: {{when -1 15:47}}
---

# PHYS 102 · Harmonic & Damped Oscillations

<!-- status: PenEcho keeps this current -->
> [!status] Done, in the docs folder
<!-- /status -->

## Canvas · {{when -2 10:05}}

![PHYS 102 · Harmonic & Damped Oscillations](../files/phys-102-damped-oscillations/phys-102-lecture.png)

## Ask · {{when -2 13:15}}

Turn today's physics lecture on simple harmonic & damped oscillators into clean study notes like MATH 201.

> On the Canvas [PHYS 102 · Harmonic & Damped Oscillations](../files/phys-102-damped-oscillations/phys-102-lecture.penecho.json)

> Refers to [Work 1](../works/math-201-multivariable-calculus/work-1.md): Your MATH 201 study sheet and 6 flashcards are ready, combining the lecture board with the two Canvas AI plots beside your notes.

## [x] Work 1 · @dsh · 4 min

Your PHYS 102 study notes are ready in the same exam-sheet format as MATH 201, combining the lecture derivations with the Canvas AI damping explorer.

**Equation of motion.** With mass $m$, viscous drag $b$, and spring constant $k$:
$$m\ddot{x} + b\dot{x} + kx = 0 \iff \ddot{x} + 2\gamma\dot{x} + \omega_0^2 x = 0$$
where $\omega_0 = \sqrt{k/m}$ is the undamped natural angular frequency and $\gamma = \frac{b}{2m}$ is the damping rate.

**Underdamped solution & quality factor.** When $\gamma < \omega_0$, the system oscillates with exponentially decaying envelope:
$$x(t) = A e^{-\gamma t}\cos(\omega' t + \phi), \qquad \omega' = \sqrt{\omega_0^2 - \gamma^2}, \qquad Q = \frac{\omega_0}{2\gamma}$$

**Damping regimes ($\zeta = \gamma / \omega_0$):**

| Regime | Condition | Characteristic Roots | Motion |
| :--- | :--- | :--- | :--- |
| Underdamped | $\zeta < 1$ ($\gamma < \omega_0$) | Complex conjugate $-\gamma \pm i\omega'$ | Decaying oscillation at $\omega'$ |
| Critically damped | $\zeta = 1$ ($\gamma = \omega_0$) | Repeated real $-\gamma$ | Fastest return without overshoot |
| Overdamped | $\zeta > 1$ ($\gamma > \omega_0$) | Two distinct negative real roots | Slow exponential return, no oscillation |

[oscillations-notes.md](../files/phys-102-damped-oscillations/oscillations-notes.md)

[Details](../works/phys-102-damped-oscillations/work-1.md)

## Ask · {{when -1 15:40}}

Build an interactive 6-problem midterm practice exam on the Canvas combining MATH 201 and PHYS 102: 3 multivariable calculus problems and 3 damped-oscillator problems, with course filter pills, hints, step-by-step derivations, and a progress counter.

> Refers to [Work 1](../works/math-201-multivariable-calculus/work-1.md): Your MATH 201 study sheet and 6 flashcards are ready, combining the lecture board with the two Canvas AI plots beside your notes.

## [x] Work 2 · @antigravity · 7 min

The interactive 6-problem midterm practice lab is on the Canvas: 3 MATH 201 problems (gradient, tangent plane, and a directional derivative with a non-unit vector check) and 3 PHYS 102 problems (natural frequency, damping regime & $\omega'$, and quality factor $Q$). Filter by `All 6`, `MATH 201`, or `PHYS 102`, reveal hints or step-by-step derivations one problem at a time, and check off solved problems.

![Midterm practice exam](../files/phys-102-damped-oscillations/midterm-practice.png)

[Details](../works/phys-102-damped-oscillations/work-2.md)
