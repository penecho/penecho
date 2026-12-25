# 3. Page files are built, not committed

December 2026. Decided. Replaces the committed `app.js` and `bundle.js` in public/.

The built files were 7 MB of text in the repository, changed with nearly every commit, and made two people's work collide although
their sources did not. They were not made smaller either, so that a difference could be read, and the Canvas page still asked for about
forty files.

**`tooling/build/web.cjs` builds `public/build/`, which Git ignores.** A server started from a checkout builds when a source changed
(under two seconds, and 0.2 seconds to see that nothing did). The npm package and the desktop app carry the files built and minified.

What it costs: a checkout needs its development packages to show a page, and a tool that wants the built text asks the builder for it
(`readable("app.js")`).
