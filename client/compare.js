import {query} from './api.js';
import {actions, button, el, grams, h, option, p, panel} from './ui.js';

const d = v => v === null || v === undefined ? '—' : String(v);
const tr = (k, a, b, c) => el('tr', {class: c ? 'changed' : ''},
  el('th', {}, k), el('td', {}, d(a)), el('td', {}, d(b)));

export async function compareView(host, signal, l, r) {
  const x = await query('records/compare?' + new URLSearchParams({left: l, right: r}), {signal});
  if (signal.aborted) return;
  const head = panel(h(3, '菜单版本'), el('table', {class: 'cmp'}, el('tbody', {},
    tr('小组', x.left.label, x.right.label),
    tr('菜单', x.left.menu + ' v' + x.left.menuVersion, x.right.menu + ' v' + x.right.menuVersion),
    tr('人数', x.left.count, x.right.count),
    tr('签发', x.left.at, x.right.at))));
  const ing = panel(h(3, '每人配比与实发批次'),
    el('table', {class: 'cmp'}, el('tbody', {}, ...x.ingredients.map(i =>
      tr(i.name,
        '每人' + d(i.leftEach) + 'g 标准' + d(i.leftGrams) + 'g 实发' + d(i.leftIssued) + 'g',
        '每人' + d(i.rightEach) + 'g 标准' + d(i.rightGrams) + 'g 实发' + d(i.rightIssued) + 'g',
        i.changed)))),
    el('ul', {class: 'rows'},
      ...x.left.lots.map(o => el('li', {}, '左·' + o.name + ' ' + o.lot + ' 锁' + grams(o.grams) + ' 发' + grams(o.issued))),
      ...x.right.lots.map(o => el('li', {}, '右·' + o.name + ' ' + o.lot + ' 锁' + grams(o.grams) + ' 发' + grams(o.issued)))));
  const steps = panel(h(3, '环节讲解变化'),
    ...x.steps.map(s => el('div', {class: 'card'},
      h(3, d(s.leftTitle) + (s.changed ? ' · 有变化' : '')),
      el('table', {class: 'cmp'}, el('tbody', {},
        tr('分钟', s.leftMinutes, s.rightMinutes, s.changed),
        tr('中文', s.leftExplanation, s.rightExplanation, s.changed),
        tr('英文', s.leftEnglish, s.rightEnglish, s.changed))))));
  host.replaceChildren(h(2, '双录对照', {'data-compare': true}), head, ing, steps);
}

export function compareLauncher(host, signal, list) {
  const l = el('select', {}, ...list.map(i => option(i.id, i.label)));
  const r = el('select', {}, ...list.map(i => option(i.id, i.label)));
  if (list.length > 1) r.value = list[1].id;
  const note = p('', {class: 'note'});
  const box = el('div', {'aria-live': 'polite'});
  const run = button('开始对照', async () => {
    if (l.value === r.value) {
      note.className = 'error';
      note.textContent = '请选两份不同记录。';
      return;
    }
    note.className = 'note';
    note.textContent = '对照中…';
    try {
      await compareView(box, signal, l.value, r.value);
      note.textContent = '';
    } catch (e) {
      note.className = 'error';
      note.textContent = e.message;
    }
  }, {'data-compare-run': true});
  host.append(panel(h(3, '双录对照'), el('label', {}, '第一份', l),
    el('label', {}, '第二份', r), actions(run)), note, box);
}
