---
line: ../../lines/phys-102-damped-oscillations.md
step: Work 2
who: "@antigravity"
started: {{when -1 15:40}}
took: 7 min
---

# Work 2: PHYS 102 · Harmonic & Damped Oscillations

[Back to phys-102-damped-oscillations.md](../../lines/phys-102-damped-oscillations.md)

## Asked

> Build an interactive 6-problem midterm practice exam on the Canvas combining MATH 201 and PHYS 102: 3 multivariable calculus problems and 3 damped-oscillator problems, with course filter pills, hints, step-by-step derivations, and a progress counter.

## Result

<!-- result: the agent's last message -->
The interactive 6-problem midterm practice lab is on the Canvas in `files/phys-102-damped-oscillations/midterm-practice.explorer.html`:

- **MATH 201 (3 problems):** gradient & steepest ascent rate, tangent plane equation, and directional derivative with explicit $\|\mathbf{u}\| = 1$ normalization.
- **PHYS 102 (3 problems):** natural frequency $\omega_0$ & period $T$, damping ratio $\zeta$ & damped frequency $\omega'$, and quality factor $Q$ & energy decay time constant $\tau_E$.
- **Interactive controls:** `All 6` / `MATH 201` / `PHYS 102` filter pills, per-problem Hint and Step-by-step derivation toggles, and a live solved progress counter (`0 / 6 solved`).
<!-- /result -->

## How it was done

- Reviewed `multivariable-notes.md`, `math-201-flashcards.note.json`, and `oscillations-notes.md` so every problem matches the taught material (including the $\|\mathbf{u}\| = 1$ Challenger note from MATH 201)
- Double-checked all six numerical solutions: $\langle 4, -2 \rangle$ ($2\sqrt{5}$), $z = 7 - 2x + 4y$, $D_{\mathbf{u}}f = -22/5 = -4.4$, $\omega_0 = 10\text{ rad/s}$ ($T = \pi/5\text{ s}$), $\zeta = 0.6$ ($\omega' = 8\text{ rad/s}$), and $Q = 20$ ($\tau_E = 1.0\text{ s}$)
- Built the self-contained page `files/phys-102-damped-oscillations/midterm-practice.explorer.html` with `px` wrapper sizing and zero external URLs
