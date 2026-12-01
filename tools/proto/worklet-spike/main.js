// Прототип M8 (ADR-0021): чи працює модуль AudioWorklet з імпортом у dev і в production-збірці Vite.
/* global AudioContext, AudioWorkletNode, URL, setTimeout, window, document */
import viaWorkerUrl from './spike-worklet.js?worker&url';
const viaNewUrl = new URL('./spike-worklet.js', import.meta.url).href;
async function tryUrl(name, url) {
  const ctx = new AudioContext();
  try {
    await ctx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ctx, 'spike');
    const msg = await new Promise((r, j) => { node.port.onmessage = (e) => r(e.data); setTimeout(() => j(new Error('timeout')), 2000); });
    return `${name}: ok ${JSON.stringify(msg)}`;
  } catch (e) { return `${name}: FAIL ${e.message}`; } finally { ctx.close(); }
}
window.results = Promise.all([tryUrl('worker&url', viaWorkerUrl), tryUrl('new URL', viaNewUrl)]);
window.results.then((r) => { document.body.textContent = r.join(' | '); });
