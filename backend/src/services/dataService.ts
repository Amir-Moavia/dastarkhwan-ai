import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DatasetBundle } from "../types/data.js";
import { validateAllDatasets } from "../validation/validateData.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATA_DIR = path.resolve(__dirname, "../../../data");

function readJsonFile<T>(dir: string, filename: string): T {
  const filePath = path.join(dir, filename);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required dataset file not found: ${filename}`);
  }
  const raw = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(raw) as T;
}

export function loadDatasets(dataDir: string = DEFAULT_DATA_DIR): DatasetBundle {
  const bundle: DatasetBundle = {
    customers: readJsonFile(dataDir, "customers.json"),
    menu: readJsonFile(dataDir, "menu.json"),
    sales: readJsonFile(dataDir, "sales.json"),
    campaignRules: readJsonFile(dataDir, "campaign_rules.json"),
  };
  validateAllDatasets(bundle);
  return bundle;
}
