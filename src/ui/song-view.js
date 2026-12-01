// Екран пісні (spec F3, F5): таб тактами (<tab-view>), виділення діапазону тактів і нотатки до нього.
// Сервіси передає бібліотека (`services`, `songId`); кнопка «До бібліотеки» шле подію `back`.
// Виділення: клік — такт, Shift+клік — діапазон (selectBars). Клік на нотатку виділяє її такти й відкриває її
// для редагування. Список нотаток перечитується з лічильником поколінь: старіша відповідь не перезапише новішу
// (CLAUDE.md, правило 11).
import { MAX_NOTE_LENGTH } from '../app/manage-songs.js';
import { h, labeled } from './dom.js';
import { selectBars } from './tab-view-layout.js';
import './tab-view.js';

/** @param {{ fromBar: number, toBar: number }} n */
const barsText = (n) => (n.fromBar === n.toBar ? `Такт ${n.fromBar}` : `Такти ${n.fromBar}–${n.toBar}`);

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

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
    if (!tab) {
      this.replaceChildren(this.header(song), h('p', { className: 'card muted' }, 'Табу немає: цей PDF збережено як вкладення (без тактів).'));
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

    this.replaceChildren(
      this.header(song),
      h('section', { className: 'card tab-card' }, view),
      h('section', { className: 'card notes-card' }, h('h3', {}, 'Нотатки'), form, h('ul', { className: 'notes' })),
    );
    this.renderNotes();
    this.select(null);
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
