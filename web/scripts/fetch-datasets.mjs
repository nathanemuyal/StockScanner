#!/usr/bin/env node
/**
 * Download the public barcode test images used by the scan benchmark (npm run fetch:datasets).
 *
 * zxing-cpp test samples (Apache-2.0), pinned to one commit so the numbers stay comparable:
 * https://github.com/zxing-cpp/zxing-cpp/tree/<COMMIT>/test/samples
 * Saved to tests/fixtures/datasets/zxing-cpp/ (gitignored, ~3.5 MB). Re-running skips files already present.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "zxing-cpp/zxing-cpp";
const COMMIT = "cbf86af3aa289c042cf528b0ae195f40864f88d1";
const FOLDERS = [
  "ean13-1", "ean13-2", "ean8-1", "upca-1", "upca-2", "upce-1", "upce-2", "code128-1", "code128-2", "code39-1", "code39-2",
  "itf-1", "itf-2", "datamatrix-1", "datamatrix-2", "datamatrix-3", "datamatrix-4", "qrcode-1", "qrcode-2", "qrcode-3",
  "qrcode-4", "none-1", "none-2",
];
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../tests/fixtures/datasets/zxing-cpp");
const RAW = `https://raw.githubusercontent.com/${REPO}/${COMMIT}/`;

async function get(url, binary) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "barcode-benchmark-fetch" } });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return binary ? Buffer.from(await res.arrayBuffer()) : res.json();
    } catch (e) {
      if (attempt >= 4) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

const tree = await get(`https://api.github.com/repos/${REPO}/git/trees/${COMMIT}?recursive=1`);
if (tree.truncated) throw new Error("GitHub returned a truncated tree");
const wanted = tree.tree
  .filter((e) => e.type === "blob")
  .map((e) => e.path)
  .filter((p) => FOLDERS.some((f) => p.startsWith(`test/samples/${f}/`)));
const files = ["LICENSE", ...wanted];

let done = 0, skipped = 0, bytes = 0;
const queue = [...files];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let p; (p = queue.shift()); ) {
    const dest = path.join(OUT, p === "LICENSE" ? "LICENSE" : p.replace("test/samples/", ""));
    if (fs.existsSync(dest)) { skipped++; continue; }
    const buf = await get(RAW + p.split("/").map(encodeURIComponent).join("/"), true);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    done++; bytes += buf.length;
  }
}));

fs.writeFileSync(path.join(OUT, "README.md"), `# zxing-cpp test samples (subset)

- Source: https://github.com/${REPO}/tree/${COMMIT}/test/samples
- Commit: ${COMMIT}
- License: Apache License 2.0 (see LICENSE in this folder), copyright the zxing-cpp authors.
- Folders: ${FOLDERS.join(", ")}

Downloaded by \`npm run fetch:datasets\` (web/scripts/fetch-datasets.mjs). Not committed to this repository.
Expected text per image: \`<stem>.txt\` or \`<stem>.toml\` (TextPlain / [[symbol]] records), looked up by dropping
\`-N\` / \`!\` suffixes; an image whose name ends in \`!\` is one zxing-cpp itself is not expected to read.
`);
console.log(`zxing-cpp samples: ${done} downloaded (${(bytes / 1e6).toFixed(1)} MB), ${skipped} already present -> ${OUT}`);
