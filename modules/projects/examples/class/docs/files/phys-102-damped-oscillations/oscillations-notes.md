# PHYS 102 · Harmonic & Damped Oscillations

Study sheet distilled from the lecture board and Canvas AI damping regime explorer.

## 1. Equation of Motion

For a mass $m$ on a spring of stiffness $k$ subject to linear viscous damping $-b\dot{x}$:

$$m\ddot{x} + b\dot{x} + kx = 0$$

Dividing through by $m$ gives the standard form:

$$\ddot{x} + 2\gamma\dot{x} + \omega_0^2 x = 0, \qquad \omega_0 = \sqrt{\frac{k}{m}}, \qquad \gamma = \frac{b}{2m}$$

Define the dimensionless **damping ratio**:

$$\zeta = \frac{\gamma}{\omega_0} = \frac{b}{2\sqrt{mk}}$$

## 2. Characteristic Equation & Three Damping Regimes

Trying $x(t) = e^{rt}$ yields $r^2 + 2\gamma r + \omega_0^2 = 0$, with roots $r = -\gamma \pm \sqrt{\gamma^2 - \omega_0^2}$.

| Regime | Condition | Solution $x(t)$ | Physical Behavior |
| :--- | :--- | :--- | :--- |
| **Underdamped** | $\zeta < 1$ ($\gamma < \omega_0$) | $A e^{-\gamma t}\cos(\omega' t + \phi)$, $\omega' = \sqrt{\omega_0^2 - \gamma^2}$ | Oscillates with decaying amplitude $A e^{-\gamma t}$ |
| **Critically damped** | $\zeta = 1$ ($\gamma = \omega_0$) | $(C_1 + C_2 t)e^{-\gamma t}$ | Fastest return to equilibrium without overshoot |
| **Overdamped** | $\zeta > 1$ ($\gamma > \omega_0$) | $C_1 e^{r_1 t} + C_2 e^{r_2 t}$ ($r_1, r_2 < 0$) | Slow non-oscillatory decay |

## 3. Quality Factor & Energy Decay

For lightly damped oscillators ($\gamma \ll \omega_0$), mechanical energy decays exponentially at twice the amplitude decay rate:

$$E(t) \approx E_0 e^{-2\gamma t} = E_0 e^{-t/\tau_E}, \qquad \tau_E = \frac{1}{2\gamma}$$

The **quality factor** $Q$ measures how many radians of oscillation occur before energy falls by $1/e$:

$$Q = \frac{\omega_0}{2\gamma} = \frac{1}{2\zeta}$$

## 4. Worked Numerical Example

A block of mass $m = 0.5\text{ kg}$ is attached to a spring with $k = 50\text{ N/m}$ in a fluid with $b = 6.0\text{ N}\cdot\text{s/m}$.

1. **Natural angular frequency:** $\omega_0 = \sqrt{k/m} = \sqrt{50 / 0.5} = 10\text{ rad/s}$.
2. **Damping rate & ratio:** $\gamma = \frac{b}{2m} = \frac{6.0}{1.0} = 6.0\text{ s}^{-1}$, so $\zeta = \frac{\gamma}{\omega_0} = 0.6 < 1$ (**underdamped**).
3. **Damped angular frequency:** $\omega' = \sqrt{\omega_0^2 - \gamma^2} = \sqrt{100 - 36} = 8\text{ rad/s}$.
4. **Quality factor:** $Q = \frac{\omega_0}{2\gamma} = \frac{10}{12} \approx 0.833$.
