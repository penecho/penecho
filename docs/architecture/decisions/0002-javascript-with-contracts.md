# 2. JavaScript with written contracts, no compile step for the server

December 2026. Decided.

Node can run TypeScript by removing the types, but refuses to do so for files under `node_modules`. PenEcho is installed there by
`npm install -g penecho`, so TypeScript sources would need a compile step, a second copy of the code, and maps to read an error.

**The server stays JavaScript.** What crosses a border is written down where a tool can check it: a module's needs and services, a
capability's input as JSON Schema, an event's version, and `.d.mts` types for the kernel and the plugin SDK. The same JSON Schema serves
the HTTP API, MCP and the command line, which types alone could not do.

We can change our mind for one package at a time: a package is used through its entry file, and that file may be compiled.
