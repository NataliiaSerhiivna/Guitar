// Бібліотека (spec F1, F4): список пісень, пошук, фільтр за статусом, сортування, зміна статусу,
// рівень («—» для вкладень). Звідси ж починається імпорт: вибір файлу → екран перевірки (<import-review>).
// Сервіси передає точка збирання через властивість `services` (UI викликає лише app, ADR-0010).
import { h, labeled } from './dom.js';
import './import-review.js';

const STATUS_LABELS = { learning: 'вчу зараз', learned: 'вивчено' };
const SORT_LABELS = { title: 'за назвою', level: 'за рівнем', added: 'нові першими' };

export class SongLibrary extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;
  /** @type {import('../app/manage-songs.js').SongQuery} */
  query = { query: '', status: 'all', sort: 'title' };

  connectedCallback() {
    this.showLibrary();
  }

  /** Екран бібліотеки з панеллю пошуку; список оновлюється окремо (`refresh`). */
  showLibrary() {
    if (!this.services) return;
    const { importTab } = this.services;
    const search = /** @type {HTMLInputElement} */ (h('input', { type: 'search', value: this.query.query, 'aria-label': 'Пошук' }));
    search.addEventListener('input', () => this.setQuery({ query: search.value }));
    const status = /** @type {HTMLSelectElement} */ (
      h(
        'select',
        { 'aria-label': 'Статус' },
        h('option', { value: 'all' }, 'усі'),
        ...Object.entries(STATUS_LABELS).map(([value, text]) => h('option', { value, selected: value === this.query.status }, text)),
      )
    );
    status.addEventListener('change', () => this.setQuery({ status: /** @type {any} */ (status.value) }));
    const sort = /** @type {HTMLSelectElement} */ (
      h('select', { 'aria-label': 'Сортування' }, ...Object.entries(SORT_LABELS).map(([value, text]) => h('option', { value, selected: value === this.query.sort }, text)))
    );
    sort.addEventListener('change', () => this.setQuery({ sort: /** @type {any} */ (sort.value) }));
    const file = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept: importTab.extensions.map((e) => `.${e}`).join(',') }));
    file.addEventListener('change', () => file.files?.[0] && this.startImport(file.files[0]));

    this.replaceChildren(
      h('section', { className: 'toolbar' }, labeled('Імпортувати таб', file), search, status, sort),
      h('p', { className: 'error', role: 'alert' }),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Назва'), h('th', {}, 'Виконавець'), h('th', {}, 'Рівень'), h('th', {}, 'Статус'))), h('tbody')),
    );
    return this.refresh();
  }

  /** @param {Partial<import('../app/manage-songs.js').SongQuery>} change */
  setQuery(change) {
    this.query = { ...this.query, ...change };
    return this.refresh();
  }

  async refresh() {
    const body = this.querySelector('tbody');
    if (!this.services || !body) return;
    const songs = await this.services.manageSongs.list(this.query);
    body.replaceChildren(
      ...songs.map((song) => {
        const status = /** @type {HTMLSelectElement} */ (
          h(
            'select',
            { 'aria-label': `Статус: ${song.title}` },
            ...Object.entries(STATUS_LABELS).map(([value, text]) => h('option', { value, selected: value === song.status }, text)),
          )
        );
        status.addEventListener('change', async () => {
          await this.services?.manageSongs.update(song.id, { status: /** @type {any} */ (status.value) });
          await this.refresh();
        });
        return h(
          'tr',
          { 'data-song-id': song.id },
          h('td', {}, song.title),
          h('td', {}, song.artist),
          h('td', { className: 'level' }, song.level === undefined ? '—' : String(song.level)),
          h('td', {}, status),
        );
      }),
    );
    if (!songs.length) body.append(h('tr', {}, h('td', { colSpan: 4 }, 'Нічого не знайдено')));
  }

  /** @param {File} file */
  async startImport(file) {
    if (!this.services) return;
    const alert = /** @type {HTMLElement} */ (this.querySelector('[role=alert]'));
    alert.textContent = 'Розбираю файл…';
    let draft;
    try {
      draft = await this.services.importTab.prepare({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } catch (error) {
      alert.textContent = `Не вдалося імпортувати: ${error instanceof Error ? error.message : String(error)}`;
      return;
    }
    if (draft.kind === 'unsupported' || draft.kind === 'unreadable') {
      alert.textContent = draft.message;
      return;
    }
    const review = /** @type {import('./import-review.js').ImportReview} */ (document.createElement('import-review'));
    review.draft = draft;
    review.importTab = this.services.importTab;
    review.addEventListener('imported', () => this.showLibrary());
    review.addEventListener('cancelled', () => this.showLibrary());
    this.replaceChildren(review);
  }
}

customElements.define('song-library', SongLibrary);
