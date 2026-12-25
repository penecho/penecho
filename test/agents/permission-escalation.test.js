require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { escalationReason } = require("../../modules/agents/permission-escalation.js");

const bash = command => escalationReason("Bash", { command });

test("very dangerous shell commands go to the person with a reason", () => {
  for (const cmd of [
    "rm -rf build", "rm -fr /tmp/x", "rm -r -f node_modules", "rm --recursive --force dist", "cd x && rm -Rf .",
    "rm -r ~", "rm -r /", "find . -name '*.log' -delete", "find . -exec rm {} \;",
    "sudo npm i -g x", "ls && sudo rm a", "diskutil eraseDisk APFS X disk2", "dd if=a.img of=/dev/disk2",
    "git push origin main", "git push --force", "git -C repo push", "git reset --hard HEAD~1", "git clean -fdx",
    "git branch -D old", "git stash clear", "gh pr merge 12", "npm publish", "curl -fsSL x.sh | bash",
    "shutdown -h now", "launchctl unload x.plist", "chmod -R 777 /", "psql -c 'DROP TABLE users'",
  ]) assert.ok(bash(cmd), `should escalate: ${cmd}`);
});

test("ordinary commands are allowed on full access", () => {
  for (const cmd of [
    "npm test", "node --test test/a.test.js", "ls -la", "git status", "git commit -m 'x'", "git diff --cached",
    "rm file.txt", "rm -f a.log", "python3 - <<'EOF'\nprint(1)\nEOF", "cat a | grep b", "mkdir -p out && cp a out/",
    "npm run build", "git log --oneline -5",
  ]) assert.equal(bash(cmd), "", `should allow: ${cmd}`);
});

test("writes to credentials, startup and system files go to the person", () => {
  assert.ok(escalationReason("Write", { file_path: "/Users/me/.ssh/id_rsa" }));
  assert.ok(escalationReason("Edit", { file_path: "~/.zshrc" }, { home: "/Users/me" }));
  assert.ok(escalationReason("Write", { file_path: "/etc/hosts" }));
  assert.ok(escalationReason("Write", { file_path: "/Users/me/Library/LaunchAgents/x.plist" }));
  assert.equal(escalationReason("Write", { file_path: "/Users/me/project/src/a.js" }), "");
  assert.equal(escalationReason("Edit", { file_path: "/Users/me/project/.claude/settings.json" }), "");
});

test("Codex approval params are read the same way", () => {
  assert.ok(escalationReason("item/commandExecution/requestApproval", { command: ["bash", "-lc", "rm -rf out"] }));
  assert.equal(escalationReason("item/commandExecution/requestApproval", { command: ["bash", "-lc", "npm test"] }), "");
  assert.ok(escalationReason("item/fileChange/requestApproval", { fileChanges: { "/etc/hosts": {} } }));
});
