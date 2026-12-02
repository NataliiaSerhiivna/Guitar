// Тимчасові файли браузера (OPFS swap `*.crswap`) — не файли застосунку: адаптер OPFS їх не показує в `list()`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBrowserTempFile } from '../../src/adapters/storage-rules.js';

test('isBrowserTempFile: swap-файл Chrome — так; файли застосунку — ні', () => {
  assert.equal(isBrowserTempFile('870a83fb-c4ce-41d5-8645-3980032a3355.webm.crswap'), true);
  assert.equal(isBrowserTempFile('870a83fb-c4ce-41d5-8645-3980032a3355.webm'), false);
  assert.equal(isBrowserTempFile('abc.pdf'), false);
  assert.equal(isBrowserTempFile('crswap'), false);
});
