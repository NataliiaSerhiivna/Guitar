// Екран перевірки імпорту (spec F2): назва, виконавець, статус, розмір такту, згруповані помилки й попередження.
// Отримує чернетку від ImportTab.prepare і сервіс ImportTab; після збереження шле подію `imported`,
// після скасування — `cancelled`.
import { h, labeled } from './dom.js';

/** Знаменники розміру, які приймає схема табу (src/domain/tab-schema.js). */
const DENOMINATORS = [1, 2, 4, 8, 16, 32];
const STATUS_LABELS = { learning: 'вчу зараз', learned: 'вивчено' };

/**
 * Група помилок чи попереджень: заголовок із кількістю, приклади під ним.
 * @param {import('../app/issues.js').IssueGroup} group
 */
const issueGroup = (group) =>
  h(
    'details',
    { className: 'issue' },
    h('summary', {}, `${group.label} — ${group.count}`),
    h('ul', {}, ...group.examples.map((text) => h('li', {}, text))),
    group.count > group.examples.length ? h('p', {}, `…і ще ${group.count - group.examples.length}`) : null,
  );

export class ImportReview extends HTMLElement {
  /** @type {import('../app/import-tab.js').ImportDraft | null} */
  draft = null;
  /** @type {import('../app/import-tab.js').ImportTab | null} */
  importTab = null;

  connectedCallback() {
    this.render();
  }

  render() {
    const { draft } = this;
    if (!draft) return;
    const d = draft.defaults;
    const title = /** @type {HTMLInputElement} */ (h('input', { name: 'title', value: d.title, required: true, maxLength: 200 }));
    const artist = /** @type {HTMLInputElement} */ (h('input', { name: 'artist', value: d.artist, maxLength: 200 }));
    const status = /** @type {HTMLSelectElement} */ (
      h('select', { name: 'status' }, ...Object.entries(STATUS_LABELS).map(([value, text]) => h('option', { value, selected: value === d.status }, text)))
    );
    const ts = d.timeSignature ?? [4, 4];
    const beats = /** @type {HTMLInputElement} */ (h('input', { name: 'beats', type: 'number', min: 1, max: 32, value: String(ts[0]), 'aria-label': 'Долей у такті' }));
    const unit = /** @type {HTMLSelectElement} */ (
      h('select', { name: 'unit', 'aria-label': 'Тривалість долі' }, ...DENOMINATORS.map((n) => h('option', { value: String(n), selected: n === ts[1] }, String(n))))
    );
    const message = h('p', { className: 'error', role: 'alert' });
    const blocked = draft.kind === 'tab' && draft.errors.length > 0;

    const form = /** @type {HTMLFormElement} */ (
      h(
        'form',
        {},
        labeled('Назва', title),
        labeled('Виконавець', artist),
        labeled('Статус', status),
        draft.kind === 'tab' ? h('fieldset', {}, h('legend', {}, 'Розмір такту'), beats, ' / ', unit) : null,
        message,
        h(
          'div',
          { className: 'actions' },
          h('button', { type: 'submit', disabled: blocked }, draft.existing ? 'Замінити таб' : 'Зберегти'),
          h('button', { type: 'button', onclick: () => this.dispatchEvent(new CustomEvent('cancelled', { bubbles: true })) }, 'Скасувати'),
        ),
      )
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!this.importTab) return;
      message.textContent = '';
      const result = await this.importTab.confirm(draft, {
        title: title.value,
        artist: artist.value,
        status: /** @type {'learning' | 'learned'} */ (status.value),
        timeSignature: draft.kind === 'tab' ? [Number(beats.value), Number(unit.value)] : undefined,
        replace: Boolean(draft.existing),
      });
      if (result.ok) {
        this.dispatchEvent(new CustomEvent('imported', { bubbles: true, detail: result.song }));
      } else if (result.reason === 'invalid-fields') {
        message.textContent = result.errors.map((e) => e.message).join('. ');
      } else if (result.reason === 'invalid-tab') {
        message.textContent = `Таб не пройшов перевірку: ${result.errors.map((g) => g.label).join('; ')}`;
      } else {
        message.textContent = 'Цей файл уже імпортовано. Відкрийте його ще раз, щоб замінити таб.';
      }
    });

    this.replaceChildren(
      h('h2', {}, 'Перевірка імпорту'),
      draft.existing
        ? h('p', { className: 'warning', role: 'alert' }, `Цей файл уже імпортовано («${draft.existing.title}»). Замінити таб?`)
        : null,
      h('p', {}, `Файл: ${draft.fileName}`),
      draft.kind === 'tab'
        ? h('p', {}, `Розпізнано тактів: ${draft.barCount}`)
        : h('p', {}, `${draft.message} Файл буде збережено як вкладення, без табу і рівня.`),
      draft.errors.length
        ? h('section', { className: 'errors' }, h('h3', {}, 'Помилки (таб не можна зберегти)'), ...draft.errors.map(issueGroup))
        : null,
      draft.warnings.length ? h('section', { className: 'warnings' }, h('h3', {}, 'Попередження'), ...draft.warnings.map(issueGroup)) : null,
      form,
    );
  }
}

customElements.define('import-review', ImportReview);
