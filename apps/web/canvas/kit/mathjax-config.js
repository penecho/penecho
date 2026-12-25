"use strict";
// MathJax draws the formulas. It is 2 MB and most Canvases have none, so it comes with the first one.
window.MathJax = { startup:{ typeset:false }, svg:{ fontCache:"none" } };
window.loadMathJax = () => window.loadMathJax.coming ||= new Promise((ready, failed) => {
  const script = document.createElement("script");
  script.src = "vendor/mathjax-3.2.2/es5/tex-svg.js";
  script.integrity = "sha384-KKWa9jJ1MZvssLeOoXG6FiOAZfAgmzsIIfw8BXwI9+kYm0lPCbC6yTQPBC00F1/L";
  script.crossOrigin = "anonymous";
  script.onload = () => Promise.resolve(window.MathJax?.startup?.promise).then(ready, failed);
  script.onerror = () => { window.loadMathJax.coming = null; script.remove(); failed(new Error("MathJax could not be loaded")); };
  document.head.append(script);
});
