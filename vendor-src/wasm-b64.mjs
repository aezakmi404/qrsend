import { readFileSync, writeFileSync } from "node:fs";

const [src, out] = process.argv.slice(2);
const b64 = readFileSync(src).toString("base64");
writeFileSync(out, `export default "${b64}";\n`);
