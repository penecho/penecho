"use strict";
// Files longer than a person reads at one sitting. New code goes into files below LIMIT; the files here were longer when the rule was made.
// A number here may only go down: when a file shrinks, write the new number, and when it is below LIMIT, take the line out.
//   node tooling/architecture/large-files.cjs          what is over, or could be lowered
//   node tooling/architecture/large-files.cjs --write  lower the numbers to what the files are now (never raises one)
const fs = require("node:fs"), path = require("node:path");
const LIMIT = 900, FILE = path.join(__dirname, "large-files.json");
const counted = file => !/^(?:test|public|docs|proto|assets)\//.test(file);
const lines = file => { const text = fs.readFileSync(file, "utf8"); return text.split("\n").length - (text.endsWith("\n") ? 1 : 0); };

function check({ files, root }) {
  const known = JSON.parse(fs.readFileSync(FILE, "utf8")), over = [], lower = [];
  for (const file of files.filter(counted)) {
    const now = lines(path.join(root, file)), most = known[file] ?? LIMIT;
    if (now > most) over.push({ file, now, most });
    else if (known[file] && now < most) lower.push({ file, now, most });
  }
  return { over, lower, gone:Object.keys(known).filter(file => !files.includes(file)), known };
}

module.exports = { LIMIT, check, counted, lines };

if (require.main === module) {
  const { ROOT, listFiles } = require("./graph.cjs"), files = listFiles(), { over, lower, gone, known } = check({ files, root:ROOT });
  if (process.argv.includes("--write")) {
    for (const { file, now } of lower) if (now > LIMIT) known[file] = now; else delete known[file];
    for (const file of gone) delete known[file];
    fs.writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(Object.entries(known).sort((a, b) => b[1] - a[1])), null, 2)}\n`);
  }
  for (const { file, now, most } of over) console.log(`too long  ${file}: ${now} lines, ${most} allowed`);
  for (const { file, now, most } of lower) console.log(`shorter   ${file}: ${now} lines, ${most} written`);
  for (const file of gone) console.log(`gone      ${file}`);
  process.exitCode = over.length ? 1 : 0;
}
