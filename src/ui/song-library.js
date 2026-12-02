// Бібліотека (spec F1, F4): список пісень, пошук, фільтр за статусом, сортування, зміна статусу,
// рівень («—» для вкладень). Звідси ж починається імпорт: вибір файлу → екран перевірки (<import-review>).
// Назва пісні — кнопка, що відкриває екран пісні з табом і нотатками (<song-view>, M7).
// Сервіси передає точка збирання через властивість `services` (UI викликає лише app, ADR-0010).
import { fill, h } from './dom.js';
import { messageOf } from './errors.js';
import { STATUS_LABELS } from './labels.js';
import './import-review.js';
import './song-view.js';

const SORT_LABELS = { title: 'за назвою', level: 'за рівнем', added: 'нові першими' };

export class SongLibrary extends HTMLElement {
  /** @type {import('../app/compose.js').Services | null} */
  services = null;
  /** @type {import('../app/manage-songs.js').SongQuery} */
  query = { query: '', status: 'all', sort: 'title' };
  /** Номер останнього запиту списку: відповідь на старіший запит не перезаписує новішу. */
  generation = 0;
  /**
   * Номер поточного екрана (бібліотека, пісня, імпорт; CLAUDE.md, правило 11). Розбір PDF триває секунди:
   * якщо тим часом відкрили пісню чи інший файл, запізнілий результат не замінює екрана — інакше перевірка
   * імпорту витіснила б пісню і зупинила б на ній запис чи «слухаю» (`/code-review` фінального огляду).
   */
  screen = 0;

  connectedCallback() {
    this.showLibrary();
  }

  disconnectedCallback() {
    this.screen += 1;
  }

  /** Екран бібліотеки з панеллю пошуку; список оновлюється окремо (`refresh`). */
  showLibrary() {
    if (!this.services) return;
    this.screen += 1;
    const { importTab } = this.services;
    const search = /** @type {HTMLInputElement} */ (
      h('input', { type: 'search', value: this.query.query, placeholder: 'Пошук за назвою або виконавцем', 'aria-label': 'Пошук' })
    );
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
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      // Скидаємо вибір: той самий файл (виправлений після помилки) можна обрати ще раз.
      file.value = '';
      if (chosen) this.startImport(chosen);
    });

    fill(this,
      h(
        'header',
        { className: 'page-header' },
        h('h2', {}, 'Бібліотека'),
        // Поле файлу сховане стилем, клікається мітка-кнопка; фокус з клавіатури лишається на полі.
        h('label', { className: 'button primary file-button' }, h('span', {}, 'Імпортувати таб'), file),
      ),
      h('section', { className: 'card toolbar' }, search, status, sort),
      // Хід роботи і помилки — окремі live-регіони: «Розбираю файл…» не оформлюється як помилка.
      h('p', { className: 'status', role: 'status' }),
      h('p', { className: 'error', role: 'alert' }),
      h(
        'div',
        { className: 'card table-card' },
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Назва'), h('th', {}, 'Виконавець'), h('th', {}, 'Рівень'), h('th', {}, 'Статус'))), h('tbody')),
      ),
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
    const generation = ++this.generation;
    const songs = await this.services.manageSongs.list(this.query);
    if (generation !== this.generation) return;
    fill(body,
      ...songs.map((song) => {
        const status = /** @type {HTMLSelectElement} */ (
          h(
            'select',
            { 'aria-label': `Статус: ${song.title}` },
            ...Object.entries(STATUS_LABELS).map(([value, text]) => h('option', { value, selected: value === song.status }, text)),
          )
        );
        status.addEventListener('change', async () => {
          const alert = /** @type {HTMLElement} */ (this.querySelector('[role=alert]'));
          try {
            await this.services?.manageSongs.update(song.id, { status: /** @type {any} */ (status.value) });
            alert.textContent = '';
          } catch (error) {
            alert.textContent = `Статус не змінено: ${messageOf(error)}`;
          }
          // І після збою: список знову показує те, що справді збережено.
          await this.refresh();
        });
        const open = h('button', { type: 'button', className: 'link' }, song.title);
        open.addEventListener('click', () => this.openSong(song.id));
        return h(
          'tr',
          { 'data-song-id': song.id },
          h('td', {}, open),
          h('td', {}, song.artist),
          h('td', { className: 'level' }, song.level === undefined ? '—' : String(song.level)),
          h('td', {}, status),
        );
      }),
    );
    if (!songs.length) body.append(h('tr', {}, h('td', { colSpan: 4 }, 'Нічого не знайдено')));
  }

  /** Екран пісні замість бібліотеки; «До бібліотеки» повертає список з тим самим пошуком. @param {string} songId */
  openSong(songId) {
    const view = /** @type {import('./song-view.js').SongView} */ (document.createElement('song-view'));
    view.services = this.services;
    view.songId = songId;
    view.addEventListener('back', () => this.showLibrary());
    this.screen += 1;
    fill(this, view);
  }

  /** @param {File} file */
  async startImport(file) {
    if (!this.services) return;
    const alert = /** @type {HTMLElement} */ (this.querySelector('[role=alert]'));
    const status = /** @type {HTMLElement} */ (this.querySelector('[role=status]'));
    alert.textContent = '';
    status.textContent = 'Розбираю файл…';
    // Новий екран ще не показано, але старіший розбір (інший файл) уже не актуальний.
    const screen = ++this.screen;
    let draft;
    try {
      draft = await this.services.importTab.prepare({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } catch (error) {
      if (screen !== this.screen) return;
      status.textContent = '';
      alert.textContent = `Не вдалося імпортувати: ${messageOf(error)}`;
      return;
    }
    if (screen !== this.screen) return;
    status.textContent = '';
    if (draft.kind === 'unsupported' || draft.kind === 'unreadable') {
      alert.textContent = draft.message;
      return;
    }
    const review = /** @type {import('./import-review.js').ImportReview} */ (document.createElement('import-review'));
    review.draft = draft;
    review.importTab = this.services.importTab;
    review.addEventListener('imported', () => this.showLibrary());
    review.addEventListener('cancelled', () => this.showLibrary());
    fill(this, review);
  }
}

customElements.define('song-library', SongLibrary);
