"use strict";
// A class too large for one file is written in parts. Each part is a class of its own, about one subject, and its methods are put on the
// whole here, so `this` is the same everywhere. Two parts can never name the same method.
function withParts(Whole, parts) {
  for (const Part of parts) for (const name of Reflect.ownKeys(Part.prototype)) {
    if (name === "constructor") continue;
    if (Object.hasOwn(Whole.prototype, name)) throw new Error(`${Whole.name} has two methods named ${String(name)}`);
    Object.defineProperty(Whole.prototype, name, Object.getOwnPropertyDescriptor(Part.prototype, name));
  }
  return Whole;
}

module.exports = { withParts };
