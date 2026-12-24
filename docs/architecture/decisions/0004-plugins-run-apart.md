# 4. Plugins run apart, with only the permissions they were given

December 2026. Decided.

People who build with PenEcho should be able to add to it without waiting for us, and people who use it should be able to say yes to a
plugin without giving away their computer. In most tools of this kind a plugin is code in the same process: it can read every file and
key the person has, and the only protection is a warning.

**A plugin gets a process of its own that can only compute and ask.** What it may ask for is written in its manifest and agreed to by the
person. PenEcho's own plugins live by the same rules, so the door stays good enough for real work.

What we looked at:

- **In our process, trusted.** Fastest and simplest. One bad plugin breaks PenEcho, and a permission list would only be a promise.
- **WebAssembly.** The strongest wall. Authors would need a build step and could not use the JavaScript they know. We can add it as a
  second kind of `main` later, because the manifest and the questions stay the same.
- **A Node process with permissions.** Chosen. About 50 ms to start on a new Mac, 192 MB at most, nothing while idle. Node's permission
  model keeps out files, programs and (from Node 25) the network. On older Node versions the kit's module rules keep the network out.

What it costs: a plugin cannot hand live objects to PenEcho, only data. Pages of its own inside PenEcho are not possible yet.
