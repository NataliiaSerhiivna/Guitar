// Адаптер Recorder (src/ports/recorder.js): мікрофон → MediaRecorder → частини webm (M12, ADR-0028).
// Логіки збереження тут немає: частини віддаються сервісу Record, а той дописує їх в OPFS.
// Перевіряється в Chrome з фейковим мікрофоном (e2e/recordings.spec.js).

/**
 * Як часто віддавати частину, мс. При закритті вкладки губиться частина, яку MediaRecorder ще не віддав (≤ CHUNK_MS),
 * і та, що саме дописувалась у файл, — разом до ~2 с (F17, research/recording.md).
 */
export const CHUNK_MS = 1000;

/** Обробку мікрофона вимикаємо, як і для «слухаю»: шумозаглушення й автогучність псують звук гітари. */
const RAW_AUDIO = Object.freeze({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });

/** Opus у webm — типовий формат Chrome; якщо раптом не підтримано, хай браузер обере сам. */
const MIME_TYPE = 'audio/webm;codecs=opus';

/** @returns {import('../../ports/recorder.js').Recorder} */
export function createMediaRecorder() {
  return {
    async open() {
      const media = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        media.getTracks().forEach((track) => track.stop());
      };
      return {
        close,
        record(onChunk, onEnd) {
          let ended = false;
          /** Запис скінчився сам (не через `stop`) — повідомити раз. @param {Error} error */
          const end = (error) => {
            if (ended || closed) return;
            ended = true;
            onEnd(error);
          };
          let recorder;
          try {
            recorder = new MediaRecorder(media, MediaRecorder.isTypeSupported(MIME_TYPE) ? { mimeType: MIME_TYPE } : {});
            recorder.addEventListener('dataavailable', (event) => {
              if (event.data.size > 0) onChunk(event.data);
            });
            // Збій кодера чи пристрою: MediaRecorder зупиняється сам.
            recorder.addEventListener('error', (event) => {
              const error = /** @type {{ error?: unknown }} */ (event).error;
              end(error instanceof Error ? error : new DOMException('Збій запису MediaRecorder.', 'UnknownError'));
            });
            // Мікрофон від'єднали чи забрала система: `ended` (від `track.stop()` ця подія не приходить).
            for (const track of media.getAudioTracks()) {
              track.addEventListener('ended', () => end(new DOMException('Мікрофон від’єднано.', 'NotReadableError')), { once: true });
            }
            recorder.start(CHUNK_MS);
          } catch (error) {
            close();
            throw error;
          }
          // `stop` чекає подію `stop`: вона приходить після останнього `dataavailable` (специфікація MediaRecorder).
          /** @type {Promise<void> | null} */
          let stopping = null;
          const active = recorder;
          return {
            stop() {
              if (!stopping) {
                ended = true;
                stopping = new Promise((resolve) => {
                  if (active.state === 'inactive') return resolve();
                  active.addEventListener('stop', () => resolve(), { once: true });
                  active.stop();
                }).finally(close);
              }
              return stopping;
            },
          };
        },
      };
    },
  };
}
