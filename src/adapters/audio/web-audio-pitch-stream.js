// Адаптер PitchStream (src/ports/pitch-stream.js): мікрофон → AudioWorklet з YIN → PitchEvent (ADR-0005, ADR-0021).
// Перевіряється в Chrome з фейковим мікрофоном (e2e/tuner.spec.js); сам YIN — у Node (test/domain/yin.test.js).
import workletUrl from './pitch-worklet.js?worker&url';

/**
 * Обробку мікрофона браузера вимикаємо: шумозаглушення й автогучність спотворюють сталий тон струни,
 * а ехопоглинання розраховане на мову.
 */
export const RAW_AUDIO = Object.freeze({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });

/** @returns {import('../../ports/pitch-stream.js').PitchStream} */
export function createWebAudioPitchStream() {
  return {
    async start(onPitch) {
      const media = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
      const context = new AudioContext();
      const stopTracks = () => media.getTracks().forEach((track) => track.stop());
      try {
        await context.audioWorklet.addModule(workletUrl);
        const detector = new AudioWorkletNode(context, 'pitch-detector');
        detector.port.onmessage = (message) => onPitch(message.data);
        // Тиха гілка до виходу: так Chrome гарантовано обробляє вузол, а в динаміках нічого не чути.
        const mute = new GainNode(context, { gain: 0 });
        context.createMediaStreamSource(media).connect(detector).connect(mute).connect(context.destination);
        await context.resume();
      } catch (error) {
        stopTracks();
        await context.close();
        throw error;
      }
      let stopped = false;
      return {
        async stop() {
          if (stopped) return;
          stopped = true;
          stopTracks();
          await context.close();
        },
      };
    },
  };
}
