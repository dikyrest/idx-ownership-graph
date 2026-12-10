// Salin hasil ETL (../data/processed/*.json) ke public/data supaya disajikan Vite.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../data/processed");
const dst = resolve(here, "../public/data");
if (!existsSync(resolve(src, "index.json"))) {
  console.error(`index.json tidak ditemukan di ${src}. Jalankan dulu: python -m etl`);
  process.exit(1);
}
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log(`Data disalin: ${src} -> ${dst}`);
