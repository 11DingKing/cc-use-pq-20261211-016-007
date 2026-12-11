import {title} from '../ingredients/pantry.js';
import {demand} from './rules.js';

function snapshotOf(record) {
  return record.menuRevision;
}

export function overview(record) {
  demand(record, 'no_record', '这个小组尚未结课', 404);
  const revision = snapshotOf(record);
  return {
    id: record.id, label: record.plan.label, count: record.plan.count,
    menu: revision.title, english: revision.english,
    menuId: revision.menu, menuVersion: revision.version,
    at: record.at, revision: record.revision,
    ingredients: record.plan.rows.length, steps: Object.keys(record.done).length,
  };
}

export function detail(record) {
  const head = overview(record);
  const revision = snapshotOf(record);
  return {...head,
    materials: record.plan.rows.map(row => {
      const lots = record.allocation.filter(item => item.food === row.food)
        .map(({lot, grams, issued}) => ({lot, grams, issued}));
      const issuedTotal = lots.reduce((sum, lot) => sum + lot.issued, 0);
      return {...row, lots,
        issuedTotal,
        surplus: Math.max(0, issuedTotal - row.grams)};
    }),
    completed: record.plan.steps.map(step => {
      const source = revision.steps.find(item => item.id === step.id);
      return {...step, at: record.done[step.id],
        explanation: source.explanation, english: source.english};
    }),
  };
}

export function printable(record) {
  const summary = detail(record);
  const lines = [
    '中餐工坊 · 课后记录', summary.label,
    summary.menu + '（第 ' + summary.menuVersion + ' 版） · ' + summary.count + ' 人',
    '工作版 ' + summary.revision, '签发 ' + summary.at, '', '备料明细',
  ];
  for (const row of summary.materials) {
    lines.push(row.name + ' · 每人 ' + row.each + ' g · 新版标准 ' + row.grams + ' g'
      + (row.surplus ? ' · 实发 ' + (row.grams + row.surplus) + ' g（含多发 ' + row.surplus + ' g，不退回）' : ''));
    for (const part of row.lots) {
      lines.push('  ' + part.lot + ' · ' + part.issued + ' g'
        + (part.grams !== part.issued ? '（锁定 ' + part.grams + ' g）' : ''));
    }
  }
  lines.push('', '演示记录');
  for (const step of summary.completed) {
    lines.push(step.title + ' · ' + step.minutes + ' 分钟 · ' + step.at,
      step.explanation, 'EN · ' + step.english);
  }
  return lines.join('\n') + '\n';
}

export function actionLog(work) {
  return work.history.map(event => {
    if (event.kind === 'issue') {
      const row = work.allocation.find(item => item.lot === event.lot);
      return {...event, label: '领料 ' + title(row.food) + ' · ' + row.grams + ' g'};
    }
    if (event.kind === 'step') {
      const source = work.record?.menuRevision?.steps.find(item => item.id === event.step);
      return {...event, label: '完成 ' + (source?.title ?? work.plan.steps.find(item => item.id === event.step)?.title ?? event.step)};
    }
    if (event.kind === 'upgrade') {
      return {...event, label: '升级菜单修订版 v' + event.fromVersion + ' → v' + event.targetVersion};
    }
    const labels = {plan: '调整准备稿', reserve: '锁定备料', cancel: '取消准备', finish: '签发课后记录'};
    return {...event, label: labels[event.kind]};
  });
}

function rowsOf(record) {
  return new Map(record.plan.rows.map(row => [row.food, row]));
}

// Dual-entry comparison of two signed records: versions, per-person grams, issued lots, scripts.
export function compareRecords(first, second) {
  demand(first && second, 'no_record', '需要选择两份已结课记录', 404);
  const left = detail(first);
  const right = detail(second);
  const foods = [...new Set([...left.materials, ...right.materials].map(row => row.food))].sort();
  const ingredients = foods.map(food => {
    const a = left.materials.find(row => row.food === food);
    const b = right.materials.find(row => row.food === food);
    return {
      food, name: a?.name ?? b?.name,
      leftEach: a?.each ?? null, rightEach: b?.each ?? null,
      leftGrams: a?.grams ?? null, rightGrams: b?.grams ?? null,
      leftIssued: a?.lots.reduce((sum, lot) => sum + lot.issued, 0) ?? null,
      rightIssued: b?.lots.reduce((sum, lot) => sum + lot.issued, 0) ?? null,
      changed: (a?.each ?? 0) !== (b?.each ?? 0),
    };
  });
  const stepIds = [...new Set([...left.completed, ...right.completed].map(step => step.id))];
  const steps = stepIds.map(id => {
    const a = left.completed.find(step => step.id === id);
    const b = right.completed.find(step => step.id === id);
    return {
      id, leftTitle: a?.title ?? null, rightTitle: b?.title ?? null,
      leftMinutes: a?.minutes ?? null, rightMinutes: b?.minutes ?? null,
      leftExplanation: a?.explanation ?? null, rightExplanation: b?.explanation ?? null,
      leftEnglish: a?.english ?? null, rightEnglish: b?.english ?? null,
      changed: Boolean(a && b && (a.minutes !== b.minutes ||
        a.explanation !== b.explanation || a.english !== b.english)),
    };
  });
  const lots = record => record.allocation.map(({food, lot, grams, issued}) =>
    ({food, name: title(food), lot, grams, issued}));
  return {
    left: {id: left.id, label: left.label, menu: left.menu, english: left.english,
      menuVersion: left.menuVersion, count: left.count, at: left.at, lots: lots(first)},
    right: {id: right.id, label: right.label, menu: right.menu, english: right.english,
      menuVersion: right.menuVersion, count: right.count, at: right.at, lots: lots(second)},
    ingredients, steps,
  };
}
