/**
 * StrictAI Knowledge Base RAG Engine (Node.js Loader)
 *
 * Loads pedagogical standards and Socratic methodologies from /kb via node:fs
 * and constructs the pure-JS BM25 engine via worker/kb-core.js.
 *
 * Node 20+ ESM, zero external dependencies, ZERO Unicode emojis.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKbEngineFromData } from '../worker/kb-core.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_KB_ROOT = path.resolve(__dirname, '..', 'kb');

function loadKbFilesFromDisk(kbRoot) {
  const rootDir = path.resolve(kbRoot || DEFAULT_KB_ROOT);
  const standardsPath = path.join(rootDir, 'standards', 'index.json');
  const methodsDir = path.join(rootDir, 'methods');

  const standards = JSON.parse(fs.readFileSync(standardsPath, 'utf8'));
  const methodFiles = fs
    .readdirSync(methodsDir)
    .filter((name) => name.endsWith('.json'))
    .sort();

  const methods = [];
  for (const fileName of methodFiles) {
    const filePath = path.join(methodsDir, fileName);
    const arr = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(arr)) {
      throw new Error(`Invalid KB methods file ${fileName}: expected JSON array`);
    }
    for (const item of arr) {
      methods.push(item);
    }
  }

  return { standards, methods };
}

/**
 * Creates a Knowledge Base RAG engine instance from kbRoot.
 */
export function createKbEngine({ kbRoot = DEFAULT_KB_ROOT } = {}) {
  const { standards, methods } = loadKbFilesFromDisk(kbRoot);
  return createKbEngineFromData({ standards, methods });
}

let singletonEngine = null;

/**
 * Returns the process-wide cached Knowledge Base engine singleton.
 */
export function getKbEngine() {
  if (!singletonEngine) {
    singletonEngine = createKbEngine();
  }
  return singletonEngine;
}
