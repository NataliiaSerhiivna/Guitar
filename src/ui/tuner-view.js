// Тюнер (spec F12, ADR-0022): вибір строю й A4 (зберігає ManageSettings), мікрофон, найближча струна і центи.
// Сервіси передає точка збирання через властивість `services` (UI викликає лише app, ADR-0010).
import { h, labeled } from './dom.js';
import { TUNING_LABELS } from './labels.js';

/** Повідомлення на помилки мікрофона за `DOMException.name` (порт PitchStream). */
const MIC_ERRORS = Object.freeze({
  NotAllowedError: 'Немає доступу до мікрофона. Дозвольте його в налаштуваннях сайту браузера і спробуйте ще раз.',
  NotFoundError: 'Мікрофон не знайдено. Під\'єднайте його і спробуйте ще раз.',
  NotReadableError: 'Мікрофон зайнятий іншою програмою.',
});
const MIC_ERROR_FALLBACK = 'Не вдалося увімкнути мікрофон.';

/** Якщо звуку немає довше, показ скидається: стара нота не має висіти на екрані. */
const IDLE_MS = 1000;
/** Шкала відхилення, центів у кожен бік; більше — стрілка на краю. */
const METER_CENTS = 50;

/** @param {number} cents */
const formatCents = (cents) => `${cents > 0 ? '+' : cents < 0 ? '−' : '±'}${Math.abs(Math.round(cents))} центів`;

export class TunerView extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;
  /** @type {{ stop(): Promise<void>, reloadSettings(): Promise<unknown> } | null} */
  session = null;
  /** @type {import('../app/tuner.js').TunerReading | null} */
  latest = null;
  frame = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  idle;
  /**
   * Номер поточного прослуховування. `stop` його збільшує, тож показ, що прийшов від старішого
   * (запізнілі повідомлення worklet-а), і `start`, що завершився вже після виходу з розділу, відкидаються.
   */
  generation = 0;
  /** Мікрофон вмикається (браузер може питати дозвіл): повторні кліки ігноруються. */
  starting = false;

  async connectedCallback() {
    if (!this.services) return;
    const { manageSettings, tuner } = this.services;
    const settings = await manageSettings.get();

    const tuning = /** @type {HTMLSelectElement} */ (
      h(
        'select',
        {},
        ...tuner.tunings.map((id) => h('option', { value: id, selected: id === settings.tuningId }, `${TUNING_LABELS[id]} — ${[...tuner.tuning(id)].reverse().join(' ')}`)),
      )
    );
    tuning.addEventListener('change', () => this.saveSetting({ tuningId: /** @type {any} */ (tuning.value) }));
    const a4 = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: '415', max: '466', step: '0.1', value: String(settings.a4) }));
    // Неправильне значення теж іде в сервіс: правило A4 одне (домен), і помилку видно під полем.
    a4.addEventListener('change', () => this.saveSetting({ a4: a4.value.trim() === '' ? NaN : Number(a4.value) }, a4));
    const toggle = h('button', { type: 'button', className: 'primary', onclick: () => this.toggle() }, 'Увімкнути мікрофон');

    this.replaceChildren(
      h('header', { className: 'page-header' }, h('h2', {}, 'Тюнер')),
      h('section', { className: 'card toolbar' }, labeled('Стрій', tuning), labeled('Ля першої октави (A4), Гц', a4), h('div', { className: 'actions' }, toggle)),
      h('p', { className: 'error', role: 'alert' }),
      h(
        'section',
        { className: 'card tuner-display', 'aria-live': 'polite' },
        h('p', { className: 'tuner-note', 'data-state': 'idle' }, '—'),
        h('p', { className: 'tuner-string muted' }, 'Увімкніть мікрофон і зіграйте відкриту струну'),
        h('meter', { className: 'tuner-meter', min: -METER_CENTS, max: METER_CENTS, low: -tuner.inTuneCents, high: tuner.inTuneCents, optimum: 0, value: 0, 'aria-label': 'Відхилення' }),
        h('p', { className: 'tuner-cents' }),
      ),
      h('ol', { className: 'tuner-strings', 'aria-label': 'Струни' }),
    );
    this.renderStrings(settings.tuningId);
  }

  disconnectedCallback() {
    // Пішли з розділу — мікрофон вимикається.
    this.stop();
  }

  /**
   * @param {Partial<import('../domain/settings.js').Settings>} patch
   * @param {HTMLElement} [field] поле, яке позначити неправильним, якщо значення не прийнято
   */
  async saveSetting(patch, field) {
    if (!this.services) return;
    const alert = this.querySelector('[role=alert]');
    try {
      const saved = await this.services.manageSettings.update(patch);
      if (alert) alert.textContent = '';
      field?.removeAttribute('aria-invalid');
      this.renderStrings(saved.tuningId);
      await this.session?.reloadSettings();
    } catch (error) {
      field?.setAttribute('aria-invalid', 'true');
      if (alert) alert.textContent = `Налаштування не збережено: ${/** @type {Error} */ (error).message}`;
    }
  }

  /** Струни вибраного строю, від 6-ї до 1-ї, як на грифі зверху вниз у тюнерах. @param {import('../domain/tuner.js').TuningId} tuningId */
  renderStrings(tuningId) {
    const list = this.querySelector('.tuner-strings');
    if (!this.services || !list) return;
    const notes = this.services.tuner.tuning(tuningId);
    list.replaceChildren(
      ...notes
        .map((name, i) => h('li', { 'data-string': String(i + 1) }, h('span', { className: 'muted' }, `${i + 1}`), ` ${name}`))
        .reverse(),
    );
  }

  async toggle() {
    if (this.starting) return;
    if (this.session) return this.stop();
    if (!this.services) return;
    const alert = this.querySelector('[role=alert]');
    const button = /** @type {HTMLButtonElement | null} */ (this.querySelector('.actions button'));
    const generation = ++this.generation;
    this.starting = true;
    if (button) button.disabled = true;
    try {
      const session = await this.services.tuner.start((reading) => {
        if (generation === this.generation) this.onReading(reading);
      });
      // Поки чекали на мікрофон, з розділу пішли або натиснули «Вимкнути»: цей мікрофон нікому не потрібен.
      if (generation !== this.generation || !this.isConnected) {
        await session.stop();
        return;
      }
      this.session = session;
      if (alert) alert.textContent = '';
      if (button) button.textContent = 'Вимкнути мікрофон';
    } catch (error) {
      const name = /** @type {DOMException} */ (error)?.name;
      if (alert) alert.textContent = Object.hasOwn(MIC_ERRORS, name) ? MIC_ERRORS[/** @type {keyof typeof MIC_ERRORS} */ (name)] : MIC_ERROR_FALLBACK;
    } finally {
      this.starting = false;
      if (button) button.disabled = false;
    }
  }

  async stop() {
    const session = this.session;
    this.session = null;
    this.generation += 1;
    clearTimeout(this.idle);
    cancelAnimationFrame(this.frame);
    const button = this.querySelector('.actions button');
    if (button) button.textContent = 'Увімкнути мікрофон';
    this.show(null);
    await session?.stop();
  }

  /**
   * Подій ~50 на секунду, а екран оновлюється раз на кадр — показується остання.
   * @param {import('../app/tuner.js').TunerReading} reading
   */
  onReading(reading) {
    this.latest = reading;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.show(this.latest));
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.show(null), IDLE_MS);
  }

  /** @param {import('../app/tuner.js').TunerReading | null} reading */
  show(reading) {
    const note = this.querySelector('.tuner-note');
    const string = this.querySelector('.tuner-string');
    const meter = /** @type {HTMLMeterElement | null} */ (this.querySelector('.tuner-meter'));
    const cents = this.querySelector('.tuner-cents');
    if (!note || !string || !meter || !cents) return;
    this.querySelectorAll('.tuner-strings li').forEach((li) => li.removeAttribute('aria-current'));
    if (!reading) {
      note.textContent = '—';
      note.setAttribute('data-state', 'idle');
      string.textContent = this.session ? 'Слухаю…' : 'Увімкніть мікрофон і зіграйте відкриту струну';
      meter.value = 0;
      cents.textContent = '';
      return;
    }
    note.textContent = reading.target;
    note.setAttribute('data-state', reading.inTune ? 'in-tune' : 'off');
    string.textContent = `${reading.string}-та струна · ${reading.hz.toFixed(1)} Гц`;
    meter.value = Math.max(-METER_CENTS, Math.min(METER_CENTS, reading.cents));
    cents.textContent = reading.inTune ? `${formatCents(reading.cents)} — налаштовано` : `${formatCents(reading.cents)} — ${reading.cents < 0 ? 'підтягніть' : 'послабте'}`;
    this.querySelector(`.tuner-strings li[data-string="${reading.string}"]`)?.setAttribute('aria-current', 'true');
  }
}

customElements.define('tuner-view', TunerView);
