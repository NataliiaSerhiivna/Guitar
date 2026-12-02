// Перевірка precache-маніфесту (M13, ADR-0029): tools/lib/precache.mjs на штучних sw.js і списках файлів.
// На справжній збірці її запускає `npm run build` (tools/check-precache.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePrecache, isServiceWorkerFile, precacheUrls } from '../../tools/lib/precache.mjs';

const SW = 'define(["./workbox-2fbc6a65"],function(e){e.precacheAndRoute([{url:"index.html",revision:"1"},{url:"assets/index-a.js",revision:null},{url:"assets/pdf.worker-b.mjs",revision:null}],{}),e.cleanupOutdatedCaches()});';

test('адреси з мініфікованого precacheAndRoute', () => {
  assert.deepEqual(precacheUrls(SW), ['index.html', 'assets/index-a.js', 'assets/pdf.worker-b.mjs']);
});

test('sw.js без precacheAndRoute — помилка, а не порожній маніфест (інакше перевірка пройшла б завжди)', () => {
  assert.throws(() => precacheUrls('self.addEventListener("fetch", () => {})'), /precacheAndRoute/);
});

test('усі файли в маніфесті, файли SW не рахуються — нічого не бракує', () => {
  const files = ['index.html', 'assets/index-a.js', 'assets/pdf.worker-b.mjs', 'sw.js', 'workbox-2fbc6a65.js'];
  assert.deepEqual(comparePrecache(files, precacheUrls(SW)), { missing: [], unknown: [] });
});

test('файл збірки поза маніфестом (worker pdfjs без `mjs` у globPatterns) — у missing', () => {
  const files = ['index.html', 'assets/index-a.js', 'assets/pdf.worker-b.mjs', 'assets/pitch-worklet-c.js', 'sw.js'];
  const urls = ['index.html', 'assets/index-a.js'];
  assert.deepEqual(comparePrecache(files, urls).missing, ['assets/pdf.worker-b.mjs', 'assets/pitch-worklet-c.js']);
});

test('адреса в маніфесті без файлу — у unknown', () => {
  assert.deepEqual(comparePrecache(['index.html'], ['index.html', 'gone.js']).unknown, ['gone.js']);
});

test('файли SW: sw.js і рантайм Workbox; решта — ні', () => {
  assert.equal(isServiceWorkerFile('sw.js'), true);
  assert.equal(isServiceWorkerFile('workbox-2fbc6a65.js'), true);
  assert.equal(isServiceWorkerFile('assets/sw.js'), false);
  assert.equal(isServiceWorkerFile('assets/workbox-x.js'), false);
});
