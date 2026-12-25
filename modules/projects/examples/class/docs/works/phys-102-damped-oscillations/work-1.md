---
line: ../../lines/phys-102-damped-oscillations.md
step: Work 1
who: "@dsh"
started: {{when -2 13:15}}
took: 4 min
reviewed: {{when -1 15:30}}
---

# Work 1: PHYS 102 · Harmonic & Damped Oscillations

[Back to phys-102-damped-oscillations.md](../../lines/phys-102-damped-oscillations.md)

## Asked

> Turn today's physics lecture on simple harmonic & damped oscillators into clean study notes like MATH 201.

## Result

<!-- result: the agent's last message -->
Your PHYS 102 study notes are ready in the same exam-sheet format as MATH 201, combining the lecture derivations with the Canvas AI damping explorer.

- Equation of motion: $m\ddot{x} + b\dot{x} + kx = 0$ with $\omega_0 = \sqrt{k/m}$ and $\gamma = \frac{b}{2m}$.
- Underdamped response: $x(t) = A e^{-\gamma t}\cos(\omega' t + \phi)$ with $\omega' = \sqrt{\omega_0^2 - \gamma^2}$ and quality factor $Q = \frac{\omega_0}{2\gamma}$.
- Regime classification by damping ratio $\zeta = \gamma/\omega_0$: underdamped ($\zeta < 1$), critically damped ($\zeta = 1$), and overdamped ($\zeta > 1$).

The full study guide is saved in `files/phys-102-damped-oscillations/oscillations-notes.md`.
<!-- /result -->

## How it was done

- Read your handwritten PHYS 102 lecture board and the Canvas AI damping regime widget
- Matched the section structure and LaTeX notation style of MATH 201's `multivariable-notes.md`
- Verified the worked spring-mass example ($m = 0.5\text{ kg}$, $k = 50\text{ N/m}$, $b = 6.0\text{ N}\cdot\text{s/m}$ gives $\omega_0 = 10\text{ rad/s}$, $\gamma = 6.0\text{ s}^{-1}$, $\zeta = 0.6$, $\omega' = 8\text{ rad/s}$)
- Saved `files/phys-102-damped-oscillations/oscillations-notes.md`
