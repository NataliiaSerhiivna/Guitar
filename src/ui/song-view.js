// Екран пісні (spec F3, F5): таб тактами (<tab-view>), виділення діапазону тактів і нотатки до нього.
// Сервіси передає бібліотека (`services`, `songId`); кнопка «До бібліотеки» шле подію `back`.
// Виділення: клік — такт, Shift+клік — діапазон (selectBars). Клік на нотатку виділяє її такти й відкриває її
// для редагування. Список нотаток перечитується з лічильником поколінь: старіша відповідь не перезапише новішу
// (CLAUDE.md, правило 11).
// Режим «слухаю» (M10, spec F6, F10, F11): фрагмент — виділені такти або весь таб; курсор чекає ноту,
// ноти фарбуються, після кінця фрагмента чи «Стоп» — підсумок. Мікрофон — лічильник поколінь, як у тюнері.
// Слухає через Practice (M11, ADR-0026): після зупинки спроба потрапляє в журнал занять, і рядок під підсумком
// каже, чи записано.
// Метроном і зациклення (M9, ADR-0007, ADR-0027): темп — базовий з табу × 50–100 %; метроном — орієнтир,
// темп гри не перевіряється (ADR-0006). «Повторювати фрагмент» — кожен прохід окремою спробою в журналі.
// Записи гри (M12, ADR-0028) — окремий компонент <song-recordings> унизу екрана, і для вкладення без табу теж.
import { MAX_NOTE_LENGTH } from '../app/manage-songs.js';
import { TEMPO_PERCENTS } from '../app/metronome.js';
import { h, labeled } from './dom.js';
import { selectBars } from './tab-view-layout.js';
import './tab-view.js';
import './song-recordings.js';

/** @param {{ fromBar: number, toBar: number }} n */
const barsText = (n) => (n.fromBar === n.toBar ? `Такт ${n.fromBar}` : `Такти ${n.fromBar}–${n.toBar}`);

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** Повідомлення на помилки мікрофона за `DOMException.name` (порт PitchStream). */
const MIC_ERRORS = Object.freeze({
  NotAllowedError: 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях сайту браузера і спробуйте ще раз.',
  NotFoundError: 'Мікрофон не знайдено. Під\'єднайте його і спробуйте ще раз.',
  NotReadableError: 'Мікрофон зайнятий іншою програмою.',
});
const MIC_ERROR_FALLBACK = 'Не вдалося увімкнути мікрофон.';

/** Межі базового темпу в полі (як у схемі табу: до 500). */
const BASE_BPM = Object.freeze({ min: 20, max: 500 });

/** @param {number | null} x частка 0…1 */
const percent = (x) => (x === null ? '—' : `${Math.round(100 * x)} %`);

/** Що сталося з журналом після спроби (PracticeResult.journal). */
const JOURNAL_TEXT = Object.freeze({
  saved: () => 'Спробу записано в журнал.',
  empty: () => 'Жодної ноти не почуто — у журнал не записано.',
  failed: (/** @type {unknown} */ error) => `Спробу не записано в журнал: ${messageOf(error)}`,
});

/**
 * Позначки для <tab-view> зі стану спроби.
 * @param {import('../domain/listening.js').ExpectedEvent[]} expected
 * @param {import('../domain/listening.js').Attempt | null} attempt `null` — ще не почали
 * @param {boolean} finished
 * @returns {import('./tab-view.js').PracticeMarks}
 */
function practiceMarks(expected, attempt, finished) {
  const cursorAt = attempt?.cursor ?? 0;
  const cursor = finished ? null : expected[cursorAt] ?? null;
  return {
    cursor: cursor && { bar: cursor.bar, event: cursor.event },
    events: expected.map((e, i) => ({ bar: e.bar, event: e.event, status: attempt?.statuses[i] ?? null, polyphonic: e.polyphonic })),
  };
}

export class SongView extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;
  songId = '';
  /** @type {import('./tab-view-layout.js').BarSelection | null} */
  selection = null;
  /** Нотатка, яку редагують, або `null` — форма додає нову. */
  editingId = /** @type {string | null} */ (null);
  /** @type {import('../domain/records.js').FragmentNote[]} */
  notes = [];
  /** Номер останнього запиту нотаток: відповідь на старіший запит не перезаписує новішу. */
  generation = 0;
  /** @type {import('../domain/tab-schema.js').Tab | null} */
  tab = null;
  /** @type {import('../app/practice.js').PracticeSession | null} */
  listening = null;
  /**
   * Номер поточного прослуховування. `stopListening` його збільшує, тож оновлення від старішого
   * (запізнілі повідомлення worklet-а) і старт, що завершився вже після «Стоп» чи виходу з пісні, відкидаються.
   */
  listenGeneration = 0;
  /** Мікрофон вмикається (браузер може питати дозвіл): повторні кліки ігноруються. */
  listenStarting = false;
  /** Номер останнього завершеного проходу, чий підсумок показано (зациклення); 0 — жодного. */
  shownPass = 0;
  /** Відписка від змін метронома (кнопка й підпис темпу йдуть за станом сервісу). */
  unsubscribeMetronome = () => {};

  disconnectedCallback() {
    // Пішли з пісні — мікрофон і метроном вимикаються, підсумок нікому не показувати.
    this.stopListening(false);
    this.unsubscribeMetronome();
    // Тести екрана без метронома (M7) передають сервіси без нього.
    this.services?.metronome?.stop().catch(() => {});
  }

  connectedCallback() {
    this.load();
  }

  async load() {
    if (!this.services) return;
    let opened;
    try {
      opened = await this.services.manageSongs.openSong(this.songId);
    } catch (error) {
      this.replaceChildren(this.header(null), h('p', { className: 'error', role: 'alert' }, `Пісню не відкрито: ${messageOf(error)}`));
      return;
    }
    const { song, tab, notes } = opened;
    this.notes = notes;
    this.tab = tab;
    if (!tab) {
      this.replaceChildren(this.header(song), h('p', { className: 'card muted' }, 'Табу немає: цей PDF збережено як вкладення (без тактів).'), ...this.recordingsPanel());
      return;
    }
    const view = /** @type {import('./tab-view.js').TabView} */ (document.createElement('tab-view'));
    view.tab = tab;
    view.addEventListener('bar-click', (e) => {
      const { bar, extend } = /** @type {CustomEvent<{ bar: number, extend: boolean }>} */ (e).detail;
      this.select(selectBars(this.selection, bar, extend));
    });

    const text = /** @type {HTMLTextAreaElement} */ (h('textarea', { name: 'text', rows: 3, maxLength: MAX_NOTE_LENGTH }));
    const submit = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', className: 'primary' }));
    const cancel = /** @type {HTMLButtonElement} */ (h('button', { type: 'button' }, 'Скасувати'));
    const form = /** @type {HTMLFormElement} */ (
      h(
        'form',
        { className: 'note-form' },
        h('p', { className: 'selection-info', role: 'status' }),
        labeled('Нотатка', text),
        h('div', { className: 'actions' }, submit, cancel),
        h('p', { className: 'error', role: 'alert' }),
      )
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.save();
    });
    cancel.addEventListener('click', () => this.edit(null));

    const listenButton = h('button', { type: 'button', className: 'primary listen-toggle', onclick: () => this.toggleListening() }, 'Слухаю');
    const loop = h('label', { className: 'check' }, h('input', { type: 'checkbox', className: 'listen-loop' }), h('span', {}, 'Повторювати фрагмент'));
    this.replaceChildren(
      this.header(song),
      h(
        'section',
        { className: 'card listen-card' },
        this.metronomeControls(tab),
        h('div', { className: 'actions' }, listenButton, loop, h('p', { className: 'listen-status', role: 'status' })),
        // ADR-0024: такти йдуть у порядку на папері, репризи й вольти не розпізнаються.
        h('p', { className: 'muted listen-order' }, 'Такти йдуть у порядку на папері: повтори (репризи) не враховуються — щоб зіграти повтор, послухайте фрагмент ще раз.'),
        h('p', { className: 'error listen-error', role: 'alert' }),
        h('div', { className: 'listen-summary', hidden: true }),
      ),
      h('section', { className: 'card tab-card' }, view),
      h('section', { className: 'card notes-card' }, h('h3', {}, 'Нотатки'), form, h('ul', { className: 'notes' })),
      ...this.recordingsPanel(),
    );
    this.renderNotes();
    this.select(null);
    this.renderListenIdle();
  }

  /**
   * Метроном (spec F7, F8): увімкнути, темп у % від базового, базовий темп (з табу або 90, якщо в табі немає).
   * Налаштування — у сервісі Metronome; кнопка й підпис оновлюються з його підписки.
   * @param {import('../domain/tab-schema.js').Tab} tab
   */
  metronomeControls(tab) {
    const metronome = this.services?.metronome;
    if (!metronome) return null;
    const base = metronome.useTab(tab);
    const current = metronome.status().percent;
    const toggle = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', className: 'metronome-toggle', 'aria-pressed': 'false' }, 'Метроном'));
    const percentSelect = /** @type {HTMLSelectElement} */ (
      h('select', { className: 'metronome-percent' }, ...TEMPO_PERCENTS.map((p) => h('option', { value: String(p), selected: p === current }, `${p} %`)))
    );
    const baseInput = /** @type {HTMLInputElement} */ (
      // Темп у табі є — базовий незмінний: `bpmPercent` у журналі — відсоток саме від темпу табу (`/code-review` M9).
      h('input', { type: 'number', className: 'metronome-base', min: BASE_BPM.min, max: BASE_BPM.max, step: 1, value: String(base.bpm), inputMode: 'numeric', disabled: !base.assumed })
    );
    const bpmText = h('p', { className: 'metronome-bpm', role: 'status' });
    const error = h('p', { className: 'error metronome-error', role: 'alert' });
    toggle.addEventListener('click', async () => {
      toggle.disabled = true;
      try {
        await (metronome.status().running ? metronome.stop() : metronome.start());
        error.textContent = '';
      } catch (e) {
        error.textContent = `Метроном не увімкнувся: ${messageOf(e)}`;
      } finally {
        toggle.disabled = false;
      }
    });
    percentSelect.addEventListener('change', () => metronome.configure({ percent: Number(percentSelect.value) }));
    baseInput.addEventListener('change', () => {
      const bpm = Number(baseInput.value);
      if (Number.isFinite(bpm) && bpm >= BASE_BPM.min && bpm <= BASE_BPM.max) metronome.configure({ baseBpm: bpm });
      else baseInput.value = String(metronome.status().baseBpm);
    });
    /** @param {import('../app/metronome.js').MetronomeStatusView} s */
    const render = (s) => {
      toggle.textContent = s.running ? 'Вимкнути метроном' : 'Метроном';
      toggle.setAttribute('aria-pressed', String(s.running));
      bpmText.textContent = `${Math.round(s.bpm)} ударів за хвилину (${s.percent} % від ${s.baseBpm}).`;
    };
    this.unsubscribeMetronome();
    this.unsubscribeMetronome = metronome.subscribe(render);
    render(metronome.status());
    return h(
      'div',
      { className: 'metronome' },
      h('div', { className: 'actions' }, toggle, labeled('Темп', percentSelect), labeled(base.assumed ? 'Базовий темп (у табі не вказано)' : 'Базовий темп (з табу)', baseInput), bpmText),
      // ADR-0006, ADR-0027: темп впливає на кліки й на запис у журналі, але не на перевірку.
      h('p', { className: 'muted metronome-note' }, 'Метроном — орієнтир: темп гри не перевіряється, лише ноти. Темп спроби записується в журнал, якщо метроном грав увесь прохід.'),
      error,
    );
  }

  /**
   * Записи гри до пісні (M12) — масив з панеллю або порожній. Тести екрана без записів (M7, M10) передають сервіси
   * без Record. Не `null`: `replaceChildren` зробив би з нього текст «null» (`/code-review` M12, як у П2).
   * @returns {HTMLElement[]}
   */
  recordingsPanel() {
    if (!this.services?.record) return [];
    const panel = /** @type {import('./song-recordings.js').SongRecordings} */ (document.createElement('song-recordings'));
    panel.services = this.services;
    panel.songId = this.songId;
    return [panel];
  }

  /** @param {import('../domain/records.js').Song | null} song */
  header(song) {
    const back = h('button', { type: 'button' }, '← До бібліотеки');
    back.addEventListener('click', () => this.dispatchEvent(new CustomEvent('back')));
    return h(
      'header',
      { className: 'page-header' },
      h('div', {}, h('h2', {}, song?.title ?? 'Пісня'), song?.artist ? h('p', { className: 'muted' }, song.artist) : null),
      back,
    );
  }

  get view() {
    return /** @type {import('./tab-view.js').TabView | null} */ (this.querySelector('tab-view'));
  }

  /** @param {import('./tab-view-layout.js').BarSelection | null} selection */
  select(selection) {
    this.selection = selection;
    if (this.view) this.view.selection = selection;
    this.renderForm();
  }

  /** Відкриває нотатку для редагування (`null` — повертає форму до нової нотатки). @param {import('../domain/records.js').FragmentNote | null} note */
  edit(note) {
    this.editingId = note?.id ?? null;
    const text = /** @type {HTMLTextAreaElement | null} */ (this.querySelector('textarea'));
    if (text) text.value = note?.text ?? '';
    this.select(note ? { anchor: note.fromBar, from: note.fromBar, to: note.toBar } : null);
  }

  /** Фрагмент для «слухаю»: виділені такти або весь таб. */
  fragment() {
    const s = this.selection;
    return s ? { fromBar: s.from, toBar: s.to } : {};
  }

  /** Стан до старту: що слухатимемо. */
  renderListenIdle() {
    const status = this.querySelector('.listen-status');
    if (!status || this.listening || this.listenStarting) return;
    const s = this.selection;
    status.textContent = s
      ? `Слухатиму ${barsText({ fromBar: s.from, toBar: s.to }).toLowerCase()}. Курсор чекає кожну ноту.`
      : 'Слухатиму весь таб (або виділіть такти). Курсор чекає кожну ноту.';
  }

  async toggleListening() {
    if (this.listenStarting) return;
    if (this.listening) return this.stopListening(true);
    if (!this.services || !this.tab) return;
    const { listen, practice } = this.services;
    const tab = this.tab;
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.listen-toggle'));
    const alert = /** @type {HTMLElement | null} */ (this.querySelector('.listen-error'));
    const summary = /** @type {HTMLElement | null} */ (this.querySelector('.listen-summary'));
    const range = this.fragment();
    const loop = /** @type {HTMLInputElement | null} */ (this.querySelector('.listen-loop'))?.checked ?? false;
    const expected = listen.prepare(tab, range);
    // Лише ноти в дужках (необов'язкові) — перевіряти нічого: спроба закінчилася б від першого звуку.
    if (!expected.some((e) => e.required.length)) {
      if (alert) alert.textContent = 'У цих тактах немає обов\'язкових нот, які можна почути.';
      return;
    }
    const generation = ++this.listenGeneration;
    this.listenStarting = true;
    this.shownPass = 0;
    // Повтор обирається до старту: зміна посеред слухання ні на що не вплинула б (`/code-review` M9).
    this.setLoopLocked(true);
    if (button) button.disabled = true;
    if (summary) summary.hidden = true;
    if (this.view) this.view.practice = practiceMarks(expected, null, false);
    try {
      const session = await practice.listen(
        this.songId,
        tab,
        range,
        (progress) => {
          if (generation !== this.listenGeneration) return;
          // При зацикленні завершений прохід не зупиняє слухання: курсор повертається на початок.
          const finished = progress.finished && !loop;
          if (this.view) this.view.practice = practiceMarks(expected, progress.finished && loop ? null : progress.attempt, finished);
          this.renderListenStatus(expected, progress.finished && loop ? null : progress.attempt, progress.summary, loop ? progress.pass + (progress.finished ? 1 : 0) : 0);
          if (finished) this.stopListening(true);
        },
        {
          loop,
          onPass: (result, pass) => {
            if (generation !== this.listenGeneration) return;
            this.shownPass = pass;
            this.renderSummary(result.summary, JOURNAL_TEXT[result.journal](result.error), pass);
          },
        },
      );
      // Поки чекали на мікрофон, натиснули «Стоп» або пішли з пісні: цей мікрофон нікому не потрібен.
      if (generation !== this.listenGeneration || !this.isConnected) {
        await session.stop();
        return;
      }
      this.listening = session;
      if (alert) alert.textContent = '';
      if (button) button.textContent = 'Стоп';
      this.renderListenStatus(expected, session.attempt, null, loop ? session.pass : 0);
    } catch (error) {
      if (generation !== this.listenGeneration) return;
      const name = /** @type {DOMException} */ (error)?.name;
      if (alert) alert.textContent = Object.hasOwn(MIC_ERRORS, name) ? MIC_ERRORS[/** @type {keyof typeof MIC_ERRORS} */ (name)] : MIC_ERROR_FALLBACK;
      if (this.view) this.view.practice = null;
    } finally {
      if (generation === this.listenGeneration) {
        this.listenStarting = false;
        if (button) button.disabled = false;
        if (!this.listening) {
          this.setLoopLocked(false);
          this.renderListenIdle();
        }
      }
    }
  }

  /** «Повторювати фрагмент» не змінюється під час слухання. @param {boolean} locked */
  setLoopLocked(locked) {
    const loop = /** @type {HTMLInputElement | null} */ (this.querySelector('.listen-loop'));
    if (loop) loop.disabled = locked;
  }

  /**
   * Рядок стану під час прослуховування: де курсор, скільки влучено, попередження про акорд (ADR-0011).
   * @param {import('../domain/listening.js').ExpectedEvent[]} expected
   * @param {import('../domain/listening.js').Attempt | null} attempt `null` — новий прохід, ще без нот
   * @param {import('../domain/listening.js').Summary | null} summary
   * @param {number} pass номер проходу при зацикленні (0 — без зациклення)
   */
  renderListenStatus(expected, attempt, summary, pass) {
    const status = this.querySelector('.listen-status');
    if (!status) return;
    const at = expected[attempt?.cursor ?? 0];
    const hits = attempt ? summary?.hits ?? 0 : 0;
    const required = summary?.required ?? expected.filter((e) => e.required.length).length;
    const where = at ? `Чекаю ноту: такт ${at.bar}, подія ${at.event + 1}.` : 'Фрагмент пройдено.';
    const chord = at?.polyphonic ? ' Акорд: перевірка приблизна, зараховується будь-яка з його нот.' : '';
    status.textContent = `${pass ? `Прохід ${pass}. ` : ''}${where}${chord} Влучено ${hits} з ${required}.`;
  }

  /**
   * Зупиняє мікрофон; `show` — показати підсумок (після «Стоп» чи кінця фрагмента, а не при виході з пісні).
   * @param {boolean} show
   */
  async stopListening(show) {
    const session = this.listening;
    this.listening = null;
    this.listenGeneration += 1;
    this.listenStarting = false;
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.listen-toggle'));
    if (button) {
      button.textContent = 'Слухаю';
      button.disabled = false;
    }
    this.setLoopLocked(false);
    if (!session) return;
    try {
      const result = await session.stop();
      if (!show) return;
      // Зациклення: «Стоп» до першої ноти нового проходу — лишаємо підсумок завершеного, а не порожній (`/code-review` M9).
      if (this.shownPass && result.journal === 'empty') {
        const status = this.querySelector('.listen-status');
        if (status) status.textContent = 'Прослуховування зупинено.';
        return;
      }
      this.renderSummary(result.summary, JOURNAL_TEXT[result.journal](result.error));
    } catch (error) {
      const alert = this.querySelector('.listen-error');
      if (alert) alert.textContent = `Мікрофон не вимкнувся як слід: ${messageOf(error)}`;
    }
  }

  /**
   * Підсумок спроби (spec F11) і чи записано її в журнал (F15).
   * @param {import('../domain/listening.js').Summary} s
   * @param {string} journal
   * @param {number} [pass] номер завершеного проходу при зацикленні: слухання триває, рядок стану не змінюється
   */
  renderSummary(s, journal, pass) {
    const panel = /** @type {HTMLElement | null} */ (this.querySelector('.listen-summary'));
    const status = this.querySelector('.listen-status');
    if (!panel) return;
    const problem = s.problemBars.map((b) => `${b.bar} (${b.mistakes})`).join(', ');
    panel.replaceChildren(
      h('h3', {}, pass ? `Підсумок проходу ${pass}` : 'Підсумок спроби'),
      h(
        'dl',
        {},
        h('dt', {}, 'Точність'),
        h('dd', { className: 'listen-accuracy' }, percent(s.accuracy)),
        h('dt', {}, 'Помилок'),
        h('dd', { className: 'listen-mistakes' }, `${s.mistakes} (пропущено ${s.skipped}, зайвих ${s.extras})`),
        h('dt', {}, 'Найпроблемніші такти'),
        h('dd', { className: 'listen-problem-bars' }, problem || '—'),
      ),
      s.completed ? null : h('p', { className: 'muted' }, `Фрагмент не дограно: ще ${s.unplayed} нот(и) — вони знижують точність, але не рахуються помилками.`),
      s.octaveHits ? h('p', { className: 'muted' }, `Зараховано на октаву вище чи нижче: ${s.octaveHits} — мікрофон міг почути обертон замість ноти.`) : null,
      h('p', { className: 'listen-journal muted', role: 'status' }, journal),
    );
    panel.hidden = false;
    if (pass) return;
    if (status) status.textContent = s.completed ? 'Фрагмент пройдено.' : 'Прослуховування зупинено.';
  }

  renderForm() {
    const info = this.querySelector('.selection-info');
    const submit = /** @type {HTMLButtonElement | null} */ (this.querySelector('.note-form button[type=submit]'));
    const cancel = /** @type {HTMLButtonElement | null} */ (this.querySelector('.note-form button[type=button]'));
    if (!info || !submit || !cancel) return;
    const s = this.selection;
    info.textContent = s
      ? `Виділено: ${barsText({ fromBar: s.from, toBar: s.to }).toLowerCase()}`
      : 'Виділіть такти: клік — такт, Shift+клік — діапазон.';
    submit.textContent = this.editingId ? 'Зберегти зміни' : 'Додати нотатку';
    submit.disabled = !s;
    cancel.hidden = !this.editingId;
    this.renderListenIdle();
  }

  async save() {
    const s = this.selection;
    const text = /** @type {HTMLTextAreaElement} */ (this.querySelector('textarea'));
    const alert = /** @type {HTMLElement} */ (this.querySelector('.note-form [role=alert]'));
    const submit = /** @type {HTMLButtonElement} */ (this.querySelector('.note-form button[type=submit]'));
    if (!this.services || !s) return;
    const { manageSongs } = this.services;
    // Кнопка неактивна, поки йде запис: подвійний клік не створить дві нотатки.
    submit.disabled = true;
    try {
      const fields = { fromBar: s.from, toBar: s.to, text: text.value };
      if (this.editingId) await manageSongs.updateNote(this.editingId, fields);
      else await manageSongs.addNote({ songId: this.songId, ...fields });
      alert.textContent = '';
      this.edit(null);
    } catch (error) {
      alert.textContent = `Нотатку не збережено: ${messageOf(error)}`;
      this.renderForm();
    }
    await this.refreshNotes();
  }

  /** @param {string} id */
  async remove(id) {
    const alert = /** @type {HTMLElement} */ (this.querySelector('.note-form [role=alert]'));
    try {
      await this.services?.manageSongs.deleteNote(id);
      alert.textContent = '';
      if (this.editingId === id) this.edit(null);
    } catch (error) {
      alert.textContent = `Нотатку не видалено: ${messageOf(error)}`;
    }
    await this.refreshNotes();
  }

  async refreshNotes() {
    if (!this.services) return;
    const generation = ++this.generation;
    const notes = await this.services.manageSongs.listNotes(this.songId);
    if (generation !== this.generation) return;
    this.notes = notes;
    this.renderNotes();
  }

  renderNotes() {
    const list = this.querySelector('ul.notes');
    if (!list) return;
    if (this.view) this.view.noteBars = new Set(this.notes.flatMap((n) => Array.from({ length: n.toBar - n.fromBar + 1 }, (_, i) => n.fromBar + i)));
    list.replaceChildren(
      ...this.notes.map((note) => {
        const open = h('button', { type: 'button', className: 'note-bars' }, barsText(note));
        open.addEventListener('click', () => this.edit(note));
        const remove = h('button', { type: 'button', 'aria-label': `Видалити нотатку: ${barsText(note).toLowerCase()}` }, 'Видалити');
        remove.addEventListener('click', () => this.remove(note.id));
        return h('li', { 'data-note-id': note.id }, open, h('p', { className: 'note-text' }, note.text), remove);
      }),
    );
    if (!this.notes.length) list.append(h('li', { className: 'muted' }, 'Нотаток ще немає.'));
  }
}

customElements.define('song-view', SongView);
