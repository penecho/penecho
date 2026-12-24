"use strict";
// Grounds the masters draw themselves (a poster, a landscape, a drawing sheet): an SVG as a CSS background, in the palette's colours.
const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
// `share` of colour a over colour b, as a plain hex colour: charts and PowerPoint read no color-mix().
const mix = (a, b, share) => { const [x, y] = [rgb(a), rgb(b)]; return `#${x.map((v, i) => Math.round(v * share + y[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`.toUpperCase(); };
const ground = (width, height, marks, fill = "") => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${fill ? `<rect width="${width}" height="${height}" fill="${fill}"/>` : ""}${marks}</svg>`).replace(/%20/g, " ").replace(/%3D/g, "=").replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%2C/g, ",").replace(/%22/g, "'")}")`;
// The same picture every time: small steps that look drawn by hand or by nature.
const noise = seed => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
module.exports = { mix, ground, noise };
