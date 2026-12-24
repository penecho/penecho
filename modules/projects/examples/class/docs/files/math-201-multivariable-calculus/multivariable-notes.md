# MATH 201 · Partial Derivatives & Gradient

Study sheet distilled from the lecture board and Canvas AI interactive plots.

## 1. Partial Derivatives

For a scalar field $f(x,y)$, hold one variable constant and differentiate with respect to the other:

$$f_x(x,y) = \frac{\partial f}{\partial x} = \lim_{h \to 0} \frac{f(x+h, y) - f(x,y)}{h}, \qquad f_y(x,y) = \frac{\partial f}{\partial y} = \lim_{h \to 0} \frac{f(x, y+h) - f(x,y)}{h}$$

Geometrically, $f_x(x_0, y_0)$ is the slope of the surface slice in the $x$-direction, and $f_y(x_0, y_0)$ is the slope in the $y$-direction.

## 2. Gradient Vector & Level Curves

The gradient collects the partial derivatives into a vector:

$$\nabla f(x,y) = \langle f_x(x,y),\, f_y(x,y) \rangle$$

Key properties at any differentiable point $(x_0, y_0)$ where $\nabla f(x_0, y_0) \neq \mathbf{0}$:
- **Steepest ascent:** $\nabla f(x_0, y_0)$ points in the direction where $f$ increases fastest, at rate $\|\nabla f(x_0, y_0)\|$.
- **Steepest descent:** $-\nabla f(x_0, y_0)$ points in the direction where $f$ decreases fastest, at rate $-\|\nabla f(x_0, y_0)\|$.
- **Orthogonality:** $\nabla f(x_0, y_0)$ is perpendicular to the level curve $f(x,y) = c$ passing through $(x_0, y_0)$.

## 3. Directional Derivative

For a direction specified by a **unit vector** $\mathbf{u} = \langle u_1, u_2 \rangle$ with $\|\mathbf{u}\| = 1$:

$$D_{\mathbf{u}}f(x_0, y_0) = \nabla f(x_0, y_0) \cdot \mathbf{u} = \|\nabla f(x_0, y_0)\| \cos\theta$$

where $\theta$ is the angle between $\nabla f(x_0, y_0)$ and $\mathbf{u}$.

> **Exam guard ($\|\mathbf{u}\| = 1$):** If a question gives a non-unit vector $\mathbf{v}$, always normalize first: $\mathbf{u} = \frac{\mathbf{v}}{\|\mathbf{v}\|}$. Computing $\nabla f \cdot \mathbf{v}$ without normalizing scales the answer by $\|\mathbf{v}\|$.

## 4. Tangent Plane & Linear Approximation

If $f$ is differentiable at $(x_0, y_0)$ with $z_0 = f(x_0, y_0)$, the tangent plane to $z = f(x,y)$ is:

$$z - z_0 = f_x(x_0, y_0)(x - x_0) + f_y(x_0, y_0)(y - y_0)$$

The same expression gives the linear approximation $L(x,y) \approx f(x,y)$ for points $(x,y)$ close to $(x_0, y_0)$.

## 5. Worked Example: Elliptic Paraboloid

Consider $f(x,y) = 4 - x^2 - 2y^2$ at the point $(x_0, y_0) = (1, 1)$.

1. **Function value:** $z_0 = f(1,1) = 4 - 1^2 - 2(1)^2 = 1$.
2. **Partial derivatives:** $f_x(x,y) = -2x$ and $f_y(x,y) = -4y$.
3. **Gradient at $(1,1)$:**
   $$\nabla f(1,1) = \langle -2, -4 \rangle, \qquad \|\nabla f(1,1)\| = \sqrt{(-2)^2 + (-4)^2} = \sqrt{20} = 2\sqrt{5}$$
4. **Directional derivative toward $\mathbf{v} = \langle 3, 4 \rangle$:**
   - Normalize first: $\|\mathbf{v}\| = \sqrt{3^2 + 4^2} = 5$, so $\mathbf{u} = \langle \frac{3}{5}, \frac{4}{5} \rangle$ satisfies $\|\mathbf{u}\| = 1$.
   - Dot product: $D_{\mathbf{u}}f(1,1) = \langle -2, -4 \rangle \cdot \langle \frac{3}{5}, \frac{4}{5} \rangle = \frac{-6 - 16}{5} = -\frac{22}{5} = -4.4$.
5. **Tangent plane at $(1,1,1)$:**
   $$z - 1 = -2(x - 1) - 4(y - 1) \implies z = 7 - 2x - 4y$$
