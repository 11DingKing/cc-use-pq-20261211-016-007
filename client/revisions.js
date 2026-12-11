import {query, post, Remote} from './api.js';
import {actions, button, el, form, h, option, p, panel} from './ui.js';

async function editor(host, signal, menu) {
  const data = await query('menu/' + menu);
  if (signal.aborted) return;
  const supplies = el('div', {}, ...data.supplies.map(r => el('label', {},
    r.food + ' 克/人',
    el('input', {name: 's-' + r.food, type: 'number', min: 1, max: 1e5, required: true,
      value: r.each, 'data-supply': r.food}))));
  const steps = el('div', {}, ...data.steps.map(s => el('fieldset', {},
    el('legend', {}, s.title),
    el('label', {}, '分钟',
      el('input', {name: 'm-' + s.id, type: 'number', min: 1, max: 600, required: true,
        value: s.minutes, 'data-minute': s.id})),
    el('textarea', {name: 'c-' + s.id, rows: 2, required: true, 'data-cn': s.id}, s.explanation),
    el('textarea', {name: 'e-' + s.id, rows: 2, required: true, 'data-en': s.id}, s.english))));
  const note = p('', {class: 'note', 'data-publish-note': true});
  const sheet = form(async v => {
    const input = {
      title: v.get('title'), english: v.get('english'),
      supplies: Object.fromEntries(data.supplies.map(r => [r.food, Number(v.get('s-' + r.food))])),
      steps: Object.fromEntries(data.steps.map(s => [s.id, {
        minutes: Number(v.get('m-' + s.id)),
        explanation: v.get('c-' + s.id), english: v.get('e-' + s.id)}])),
    };
    note.className = 'note';
    note.textContent = '发布中…';
    try {
      const out = await post('menu/' + menu + '/publish', crypto.randomUUID(), input);
      note.textContent = '已发布第 ' + out.version + ' 版。';
      await editor(host, signal, menu);
    } catch (e) {
      if (e instanceof Remote) note.className = 'error';
      note.textContent = e.message;
    }
  },
    el('label', {}, '菜单名', el('input', {name: 'title', maxlength: 42, required: true, value: data.title})),
    el('label', {}, '英文名', el('input', {name: 'english', maxlength: 80, required: true, value: data.english})),
    h(3, '每人克数'), supplies, h(3, '时长与双语讲解'), steps,
    actions(el('button', {type: 'submit', 'data-publish': menu}, '发布修订版')));
  host.replaceChildren(panel(h(2, data.title + ' · v' + data.version, {'data-menu-editor': menu}), sheet, note));
}

export async function revisions(host, signal, menus) {
  const pick = el('select', {}, ...menus.map(i => option(i.id, i.title + ' v' + i.version)));
  const note = p('', {class: 'note'});
  const box = el('div', {'aria-live': 'polite'});
  const open = async () => {
    note.textContent = '读取中…';
    try {
      await editor(box, signal, pick.value);
      note.textContent = '';
    } catch (e) {
      if (!signal.aborted) note.textContent = e.message;
    }
  };
  pick.addEventListener('change', open);
  host.replaceChildren(h(2, '菜单改版', {'data-revisions': true}),
    panel(el('label', {}, '选择菜单', pick), actions(button('编辑修订版', open, {class: 'alt'}))), note, box);
  await open();
}
