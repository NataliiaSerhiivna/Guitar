// Екран «Журнал» (M11, spec F15; ADR-0008, ADR-0026): заняття за днями й статистика по піснях.
// Усе рахує сервіс Progress з журналу; тут лише показ. Записи робить Practice після спроби «слухаю».
// Сервіси передає точка збирання через властивість `services` (UI викликає лише app, ADR-0010).
import { h } from './dom.js';

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** @param {number} x частка 0…1 */
const percent = (x) => `${Math.round(100 * x)} %`;

/** Тривалість: «45 с», «12 хв», «1 год 05 хв». @param {number} ms */
function duration(ms) {
  if (ms < 59_500) return `${Math.round(ms / 1000)} с`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} хв`;
  return `${Math.floor(minutes / 60)} год ${String(minutes % 60).padStart(2, '0')} хв`;
}

/** @param {{ fromBar: number, toBar: number }} e */
const bars = (e) => (e.fromBar === e.toBar ? `${e.fromBar}` : `${e.fromBar}–${e.toBar}`);

// День і час показуються в часовому поясі браузера — тому самому, з яким Calendar ділить журнал на дні.
const DAY_FORMAT = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' });
const DATE_FORMAT = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' });

/** Назва пісні, якої вже немає в бібліотеці. */
const UNKNOWN_SONG = 'Пісня поза бібліотекою';

export class SessionJournal extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;

  async connectedCallback() {
    if (!this.services) return;
    this.replaceChildren(this.header(), h('p', { className: 'muted', role: 'status' }, 'Завантажую журнал…'));
    /** @type {import('../app/progress.js').Journal} */
    let journal;
    try {
      journal = await this.services.progress.journal();
    } catch (error) {
      this.replaceChildren(this.header(), h('p', { className: 'error', role: 'alert' }, `Журнал не відкрито: ${messageOf(error)}`));
      return;
    }
    if (!journal.attempts) {
      this.replaceChildren(
        this.header(),
        h('p', { className: 'card muted journal-empty' }, 'Занять ще немає. Відкрийте пісню в бібліотеці й натисніть «Слухаю» — спроба запишеться сюди сама.'),
      );
      return;
    }
    this.replaceChildren(this.header(), this.overall(journal), this.songs(journal), this.days(journal));
  }

  header() {
    return h('header', { className: 'page-header' }, h('h2', {}, 'Журнал'));
  }

  /** @param {import('../app/progress.js').Journal} j */
  overall(j) {
    return h(
      'section',
      { className: 'card journal-overall', 'aria-label': 'Загалом' },
      h(
        'dl',
        {},
        h('div', {}, h('dt', {}, 'Спроб'), h('dd', { className: 'journal-attempts' }, String(j.attempts))),
        h('div', {}, h('dt', {}, 'Час'), h('dd', { className: 'journal-time' }, duration(j.totalMs))),
        h('div', {}, h('dt', {}, 'Днів із заняттями'), h('dd', { className: 'journal-days' }, String(j.days))),
      ),
    );
  }

  /** @param {import('../app/progress.js').Journal} j */
  songs(j) {
    return h(
      'section',
      { className: 'card journal-songs' },
      h('h3', {}, 'По піснях'),
      h(
        'table',
        {},
        h(
          'thead',
          {},
          h('tr', {}, ...['Пісня', 'Спроб', 'Час', 'Остання точність', 'Найкраща', 'Проблемні такти', 'Востаннє'].map((t) => h('th', {}, t))),
        ),
        h(
          'tbody',
          {},
          ...j.songs.map((s) =>
            h(
              'tr',
              { 'data-song-id': s.songId },
              h('td', {}, s.title ?? UNKNOWN_SONG),
              h('td', {}, String(s.attempts)),
              h('td', {}, duration(s.totalMs)),
              h('td', { className: 'journal-last' }, percent(s.lastAccuracy)),
              h('td', { className: 'journal-best' }, percent(s.bestAccuracy)),
              h('td', {}, s.problemBars.map((b) => `${b.bar} (${b.attempts})`).join(', ') || '—'),
              h('td', {}, DATE_FORMAT.format(s.lastAt)),
            ),
          ),
        ),
      ),
      h('p', { className: 'muted' }, 'Проблемні такти — у скількох спробах такт мав помилки. Темп поки завжди 100 %: сповільнення ще немає.'),
    );
  }

  /** @param {import('../app/progress.js').Journal} j */
  days(j) {
    return h(
      'section',
      { className: 'journal-days-list', 'aria-label': 'Заняття за днями' },
      ...j.byDay.map((day) =>
        h(
          'section',
          { className: 'card journal-day', 'data-day': day.day },
          h('h3', {}, `${DAY_FORMAT.format(/** @type {number} */ (day.events[0]?.at))} — ${duration(day.totalMs)}`),
          h(
            'ul',
            { className: 'journal-entries' },
            ...day.events.map((e) =>
              h(
                'li',
                { 'data-event-id': e.id },
                h('span', { className: 'journal-at' }, TIME_FORMAT.format(e.at)),
                h('span', { className: 'journal-song' }, j.titleOf(e.songId) ?? UNKNOWN_SONG),
                h('span', {}, `такти ${bars(e)}`),
                h('span', {}, duration(e.durationMs)),
                h('span', {}, e.bpmPercent === null ? 'без метронома' : `темп ${e.bpmPercent} %`),
                h('span', { className: 'journal-accuracy' }, `точність ${percent(e.accuracy)}`),
                h('span', {}, `помилок ${e.mistakes}`),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

customElements.define('session-journal', SessionJournal);
