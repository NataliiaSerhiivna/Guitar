// Записи гри до пісні (M12, spec F13, F14, F17; ADR-0028): «Записати» / «Стоп», список за днями, прослуховування,
// видалення. Усе робить сервіс Record; тут лише показ. Вставляється в <song-view>, сервіси — властивістю `services`.
// Стан — лічильники поколінь (CLAUDE.md, правило 11): `generation` для списку (старіша відповідь не перезапише
// новішу), `recordGeneration` для мікрофона (старт, що завершився вже після «Стоп» чи виходу з пісні, зупиняється).
// Вихід з пісні посеред запису зупиняє й зберігає запис.
import { h } from './dom.js';
import { micErrorText } from './mic-errors.js';

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** Тривалість запису: «0:07», «12:30», «1:05:00». @param {number} ms */
export function clockText(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const ss = String(seconds).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}

// День і час — у часовому поясі браузера, тому самому, з яким Calendar ділить записи на дні.
const DAY_FORMAT = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Чому запис скінчився не як слід (`RecordResult.error.name`): мікрофон від'єднано чи скінчилося місце.
 * Запис у таких випадках сервіс зупиняє сам і зберігає все, що встигло записатися (`/code-review` M12).
 */
const END_REASONS = Object.freeze({
  NotReadableError: 'Мікрофон від’єднано',
  QuotaExceededError: 'Скінчилося місце для записів',
});

/** @param {unknown} error */
function endText(error) {
  const name = /** @type {{ name?: unknown } | null} */ (error)?.name;
  const reason = typeof name === 'string' && Object.hasOwn(END_REASONS, name) ? END_REASONS[/** @type {keyof typeof END_REASONS} */ (name)] : `Збій запису: ${messageOf(error)}`;
  return `${reason} — запис зупинено, збережене до цього моменту є в списку.`;
}

/** Як часто оновлювати лічильник часу запису, мс. */
const TIMER_MS = 500;

export class SongRecordings extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;
  songId = '';
  /** Номер останнього запиту списку. */
  generation = 0;
  /** Номер поточного запису; `stop` його збільшує. */
  recordGeneration = 0;
  /** Мікрофон вмикається (браузер може питати дозвіл): повторні кліки ігноруються. */
  starting = false;
  /** @type {{ id: string, startedAt: number } | null} */
  recording = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  timer = undefined;
  /** Посилання на звук, створені для `<audio>`: звільняються з новим списком і при виході. @type {string[]} */
  urls = [];

  connectedCallback() {
    const toggle = h('button', { type: 'button', className: 'primary record-toggle', onclick: () => this.toggle() }, 'Записати');
    this.replaceChildren(
      h(
        'section',
        { className: 'card recordings-card' },
        h('h3', {}, 'Записи'),
        h('div', { className: 'actions' }, toggle, h('p', { className: 'record-status', role: 'status' })),
        h('p', { className: 'muted' }, 'Запис зберігається частинами щосекунди: якщо вкладку раптом закрито, він відновиться при наступному відкритті (без останніх 1–2 секунд).'),
        h('p', { className: 'error record-error', role: 'alert' }),
        h('div', { className: 'recordings' }),
      ),
    );
    this.refresh();
  }

  disconnectedCallback() {
    // Пішли з пісні — запис зупиняється й зберігається; показувати результат уже нікому.
    if (this.recording || this.starting) this.stop(false);
    this.freeUrls();
  }

  /** @param {string} text */
  showError(text) {
    const alert = this.querySelector('.record-error');
    if (alert) alert.textContent = text;
  }

  /** @param {string} text */
  showStatus(text) {
    const status = this.querySelector('.record-status');
    if (status) status.textContent = text;
  }

  async toggle() {
    if (this.starting) return;
    if (this.recording) return this.stop(true);
    if (!this.services) return;
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.record-toggle'));
    const generation = ++this.recordGeneration;
    this.starting = true;
    if (button) button.disabled = true;
    this.showStatus('Вмикаю мікрофон…');
    try {
      const started = await this.services.record.start(this.songId, { onEnded: (result) => this.ended(generation, result) });
      // Поки чекали на мікрофон, вийшли з пісні: запис нікому не потрібен, але зберегти його мусимо.
      if (generation !== this.recordGeneration || !this.isConnected) {
        await this.services.record.stop();
        return;
      }
      this.recording = started;
      this.showError('');
      if (button) button.textContent = 'Стоп';
      const begin = performance.now();
      const tickTimer = () => this.showStatus(`Іде запис: ${clockText(performance.now() - begin)}`);
      tickTimer();
      this.timer = setInterval(tickTimer, TIMER_MS);
    } catch (error) {
      if (generation !== this.recordGeneration) return;
      this.showError(micErrorText(error, `Запис не почався: ${messageOf(error)}`));
      this.showStatus('');
    } finally {
      if (generation === this.recordGeneration) {
        this.starting = false;
        if (button) button.disabled = false;
      }
    }
  }

  /** @param {boolean} show показати результат (після «Стоп», а не при виході з пісні) */
  async stop(show) {
    this.recordGeneration += 1;
    this.starting = false;
    this.recording = null;
    clearInterval(this.timer);
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.record-toggle'));
    if (button) {
      button.textContent = 'Записати';
      button.disabled = false;
    }
    if (!this.services) return;
    if (show) this.showStatus('Зберігаю запис…');
    try {
      const result = await this.services.record.stop();
      if (!show) return;
      if (result?.error) this.showError(endText(result.error));
      this.showStatus(result?.recording ? `Записано ${clockText(result.recording.durationMs)}.` : 'Нічого не записано.');
    } catch (error) {
      if (show) this.showError(`Запис не збережено: ${messageOf(error)}`);
    }
    if (show) await this.refresh();
  }

  /**
   * Запис скінчився сам (мікрофон від'єднано, скінчилося місце): сервіс уже зупинив і зберіг його.
   * Від старшого запису (після «Стоп» чи виходу з пісні) — нічого не показувати.
   * @param {number} generation
   * @param {import('../app/record.js').RecordResult} result
   */
  async ended(generation, result) {
    if (generation !== this.recordGeneration || !this.isConnected) return;
    this.recordGeneration += 1;
    // Запис міг скінчитися ще до того, як `toggle` дочекався старту: тоді `toggle` бачить нове покоління й виходить,
    // не скинувши `starting`, — і кнопка більше не реагувала б.
    this.starting = false;
    this.recording = null;
    clearInterval(this.timer);
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.record-toggle'));
    if (button) {
      button.textContent = 'Записати';
      button.disabled = false;
    }
    this.showError(result.error ? endText(result.error) : '');
    this.showStatus(result.recording ? `Записано ${clockText(result.recording.durationMs)}.` : 'Нічого не записано.');
    await this.refresh();
  }

  freeUrls() {
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls = [];
  }

  async refresh() {
    if (!this.services) return;
    const generation = ++this.generation;
    let days;
    try {
      days = await this.services.record.list(this.songId);
    } catch (error) {
      if (generation === this.generation) this.showError(`Записи не прочитано: ${messageOf(error)}`);
      return;
    }
    if (generation !== this.generation) return;
    this.freeUrls();
    const list = this.querySelector('.recordings');
    if (!list) return;
    if (!days.length) {
      list.replaceChildren(h('p', { className: 'muted' }, 'Записів ще немає.'));
      return;
    }
    list.replaceChildren(
      ...days.map((day) =>
        h(
          'section',
          { className: 'recordings-day', 'data-day': day.day },
          h('h4', {}, DAY_FORMAT.format(day.recordings[0].startedAt)),
          h('ul', { className: 'recordings-list' }, ...day.recordings.map((r) => this.item(r))),
        ),
      ),
    );
  }

  /** @param {import('../domain/records.js').Recording} r */
  item(r) {
    const when = TIME_FORMAT.format(r.startedAt);
    const play = h('button', { type: 'button', className: 'recording-play', 'aria-label': `Прослухати запис ${when}` }, 'Прослухати');
    play.addEventListener('click', () => this.play(r, li, play));
    const remove = h('button', { type: 'button', className: 'recording-delete', 'aria-label': `Видалити запис ${when}` }, 'Видалити');
    remove.addEventListener('click', () => this.deleteRecording(r, when));
    const li = h(
      'li',
      { 'data-recording-id': r.id },
      h('span', { className: 'recording-time' }, when),
      h('span', { className: 'recording-duration' }, clockText(r.durationMs)),
      // ADR-0028: завершено відновленням — остання секунда могла загубитися.
      r.recovered ? h('span', { className: 'recording-recovered muted', title: 'Вкладку було закрито посеред запису; остання секунда могла не зберегтися.' }, 'відновлено') : null,
      play,
      remove,
    );
    return li;
  }

  /**
   * Завантажує звук з OPFS лише на клік: у списку можуть бути довгі записи.
   * @param {import('../domain/records.js').Recording} r
   * @param {HTMLElement} li
   * @param {HTMLElement} play
   */
  async play(r, li, play) {
    const generation = this.generation;
    let audio;
    try {
      audio = await this.services?.record.audio(r.id);
    } catch (error) {
      this.showError(`Запис не відкрито: ${messageOf(error)}`);
      return;
    }
    // Список тим часом перемалювали — цей рядок уже не на екрані.
    if (generation !== this.generation || !li.isConnected) return;
    if (!audio) {
      this.showError('Файлу запису немає.');
      return;
    }
    const url = URL.createObjectURL(new Blob([audio.data], { type: audio.type }));
    this.urls.push(url);
    const player = /** @type {HTMLAudioElement} */ (h('audio', { controls: true, src: url, className: 'recording-audio' }));
    play.replaceWith(player);
    player.play().catch(() => {});
  }

  /** Не `remove`: та назва перекрила б `Element.remove()` (див. «Знахідки», `SongView.remove`). @param {import('../domain/records.js').Recording} r @param {string} when */
  async deleteRecording(r, when) {
    if (!confirm(`Видалити запис ${when} (${clockText(r.durationMs)})? Відновити його буде неможливо.`)) return;
    try {
      await this.services?.record.delete(r.id);
      this.showError('');
    } catch (error) {
      this.showError(`Запис не видалено: ${messageOf(error)}`);
    }
    await this.refresh();
  }
}

customElements.define('song-recordings', SongRecordings);
