// Адаптери сховищ у пам'яті проти спільного контракту (ADR-0018).
// Ті самі випадки на IndexedDB/OPFS — e2e/storage.spec.js.
import { test } from 'node:test';
import { createMemoryFileStore, createMemoryStores } from '../../src/adapters/memory/memory-stores.js';
import { FILE_CASES, RECORD_CASES } from '../contracts/storage-contract.js';

for (const { name, run } of RECORD_CASES) {
  test(`пам'ять — ${name}`, () => run(createMemoryStores()));
}

for (const { name, run } of FILE_CASES) {
  test(`пам'ять — ${name}`, () => run(createMemoryFileStore()));
}
