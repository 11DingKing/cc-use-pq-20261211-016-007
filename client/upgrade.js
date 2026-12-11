import {query, act, Remote} from './api.js';
import {actions, button, el, grams, h, p, panel} from './ui.js';

export async function upgradeCard(host, id, revision, signal, onDone) {
  let data;
  try {
    data = await query('group/' + id + '/upgrade', {signal});
  } catch (error) {
    if (error instanceof Remote && error.code === 'already_latest') return;
    throw error;
  }
  if (signal.aborted || data.targetVersion === data.fromVersion) return;
  const rows = el('ul', {class: 'rows'}, ...data.rows.map(row => el('li', {},
    h(3, row.name),
    p('每人 ' + row.previousEach + ' → ' + row.each + ' g · 本组 ' + row.previousGrams + ' → ' + row.grams + ' g'),
    p('已领 ' + grams(row.issued) + (row.surplus ? ' · 多发 ' + grams(row.surplus) + ' 不退回' : '')
      + ' · 尚需补领 ' + grams(row.need), {class: row.need ? 'error' : 'note'}))));
  const note = p('', {'data-upgrade-note': true});
  if (data.blocked.length) {
    host.append(panel(h(3, '菜单已发布新版 v' + data.targetVersion),
      p('当前绑定 v' + data.fromVersion + '。受影响环节 ' + data.blocked.join('、') +
        ' 已确认完成，本组维持原版本直至结课。', {class: 'error', 'data-upgrade-blocked': true})));
    return;
  }
  const confirm = button('确认升级至 v' + data.targetVersion, async () => {
    confirm.disabled = true;
    note.className = 'note';
    note.textContent = '正在升级…';
    try {
      await act(id, 'upgrade', crypto.randomUUID(), {revision});
      note.textContent = '已升级到第 ' + data.targetVersion + ' 修订版。';
      await onDone();
    } catch (error) {
      confirm.disabled = false;
      if (error instanceof Remote) note.className = 'error';
      note.textContent = error.message;
    }
  }, {'data-upgrade-confirm': true, disabled: !data.ready});
  host.append(panel(h(3, '菜单修订版可升级', {'data-upgrade': true}),
    p('v' + data.fromVersion + ' → v' + data.targetVersion), rows,
    data.ready ? p('库存可满足新版补锁。') : p('自由余量不足，暂不能升级。', {class: 'error'}),
    actions(confirm), note));
}
