# 5. One list of capabilities behind every door

December 2026. Decided.

The same thing used to be written once for the page, once for MCP, once for the agents' helper programs and once for the Cloud, each
with its own checks. They drifted apart, and every new feature cost several times its size.

**A capability is written once** in the module that owns it: id, title, input shape, permission, effect. A door turns its own language
into a call and the answer back into its own language. It adds no behaviour. The kernel checks the input and the permission before the
capability runs and the time it may take while it runs.

The routes that existed before stay for the pages and for programs already out there. They move behind capabilities one at a time, when
they are touched.
