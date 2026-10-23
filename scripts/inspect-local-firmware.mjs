// Local-only inspection. Prints metadata, never image payloads or partition labels.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash, webcrypto } from "node:crypto";
import ts from "typescript";
import SparkMD5 from "spark-md5";

const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const loaded = { exports: {} };
  new Function("module", "exports", "require", "crypto", outputText)(loaded, loaded.exports, id => id === "spark-md5" ? SparkMD5 : load(id.replace(/^\.\//, "")), webcrypto);
  cache.set(name, loaded.exports);
  return loaded.exports;
}
const [input, boardId, output] = process.argv.slice(2);
if (!input || !boardId) throw new Error("Usage: node scripts/inspect-local-firmware.mjs INPUT BOARD_ID [NEW_OUTPUT]");
const bytes = new Uint8Array(readFileSync(input));
const result = await load("firmware-deposit").exportFirmwareForDeposit(bytes, { boardId });
const sha256 = data => createHash("sha256").update(data).digest("hex");
console.log(JSON.stringify({ sourceBytes: bytes.length, sourceSha256: sha256(bytes), chip: result.info.chip, applicationOffset: result.sourceApplicationOffset, exportBytes: result.bytes.length, exportSha256: sha256(result.bytes), writeRanges: result.info.writeRanges, notice: "Local export only; excludes data partitions and alternate apps, not a full backup or a secret scanner." }, null, 2));
if (output) writeFileSync(output, result.bytes, { flag: "wx" });
