// Екран перевірки імпорту (spec F2): назва, виконавець, статус, розмір такту, згруповані помилки й попередження.
// Отримує чернетку від ImportTab.prepare і сервіс ImportTab; після збереження шле подію `imported`,
// після скасування — `cancelled`.
import { h, labeled } from './dom.js';
import { STATUS_LABELS } from './labels.js';

/** Знаменники розміру, які приймає схема табу (src/domain/tab-schema.js). */
const DENOMINATORS = [1, 2, 4, 8, 16, 32];

/**
 * Повідомлення про невдале збереження за `reason` результату ImportTab.confirm (правило 5 CLAUDE.md).
 * @type {Record<string, (result: any) => string>}
 */
const FAILURE_MESSAGES = {
  'invalid-fields': (r) => r.errors.map((/** @type {{ message: string }} */ e) => e.message).join('. '),
  'invalid-tab': (r) => `Таб не пройшов перевірку: ${r.errors.map((/** @type {{ label: string }} */ g) => g.label).join('; ')}`,
  'already-imported': () => 'Цей файл уже імпортовано. Відкрийте його ще раз, щоб замінити таб.',
};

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
    const submit = /** @type {HTMLButtonElement} */ (
      h('button', { type: 'submit', className: 'primary', disabled: blocked }, draft.existing ? 'Замінити таб' : 'Зберегти')
    );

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
          submit,
          h('button', { type: 'button', onclick: () => this.dispatchEvent(new CustomEvent('cancelled', { bubbles: true })) }, 'Скасувати'),
        ),
      )
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!this.importTab || submit.disabled) return;
      message.textContent = '';
      // Кнопка вимкнена на час збереження: повторний клік не запускає другий confirm.
      submit.disabled = true;
      try {
        const result = await this.importTab.confirm(draft, {
          title: title.value,
          artist: artist.value,
          status: /** @type {import('../domain/records.js').Song['status']} */ (status.value),
          timeSignature: draft.kind === 'tab' ? [Number(beats.value), Number(unit.value)] : undefined,
          replace: Boolean(draft.existing),
        });
        if (result.ok) {
          this.dispatchEvent(new CustomEvent('imported', { bubbles: true, detail: result.song }));
          return;
        }
        message.textContent = FAILURE_MESSAGES[result.reason](result);
      } catch (error) {
        // Збій сховища посеред запису (ADR-0019): повторний імпорт того самого файлу це доробить.
        message.textContent = `Не вдалося зберегти: ${error instanceof Error ? error.message : String(error)}. Спробуйте ще раз.`;
      }
      submit.disabled = false;
    });

    // Нативний replaceChildren перетворює null на текст «null», тож відсутні частини відкидаємо (на відміну від h()).
    const parts = [
      h('h2', {}, 'Перевірка імпорту'),
      draft.existing
        ? h('p', { className: 'warning', role: 'alert' }, `Цей файл уже імпортовано («${draft.existing.title}»). Замінити таб?`)
        : null,
      h(
        'section',
        { className: 'card' },
        h('p', {}, `Файл: ${draft.fileName}`),
        draft.kind === 'tab'
          ? h('p', { className: 'muted' }, `Розпізнано тактів: ${draft.barCount}`)
          : h('p', { className: 'muted' }, `${draft.message} Файл буде збережено як вкладення, без табу і рівня.`),
      ),
      draft.errors.length
        ? h('section', { className: 'card issues errors' }, h('h3', {}, 'Помилки (таб не можна зберегти)'), ...draft.errors.map(issueGroup))
        : null,
      draft.warnings.length
        ? h('section', { className: 'card issues warnings' }, h('h3', {}, 'Попередження'), ...draft.warnings.map(issueGroup))
        : null,
      h('section', { className: 'card' }, form),
    ];
    this.replaceChildren(...parts.filter((part) => part !== null));
  }
}

customElements.define('import-review', ImportReview);
