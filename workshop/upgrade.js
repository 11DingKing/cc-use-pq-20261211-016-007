import {inventory, allocate} from '../ingredients/allocation.js';
import {snapshot, groupPlan, affectedSteps, latestVersion} from './catalog.js';
import {demand, Refusal} from './rules.js';

// Recompute lot commitments for a new revision without ever touching issued food.
function reallocate(work, plan, works) {
  const available = inventory(works, work.id).map(lot => ({...lot}));
  // Issued food is physically out of the warehouse: those lots can never be reclaimed.
  const issuedEntries = work.allocation.filter(entry => entry.issued > 0);
  const issuedLots = new Set(issuedEntries.map(entry => entry.lot));
  // Unissued old commitments stay reserved in place; their lots remain visible so the
  // allocator may extend the same lot when the new standard needs a few more grams.
  const pool = available.filter(lot => !issuedLots.has(lot.id));
  const rest = allocate(plan, pool);
  // Already-issued food covers part of the plan; trim generic allocation to the rest.
  const covered = new Map();
  for (const item of issuedEntries) {
    covered.set(item.food, (covered.get(item.food) ?? 0) + item.issued);
  }
  const fresh = [];
  for (const item of rest.allocation) {
    const planned = plan.rows.find(row => row.food === item.food).grams;
    const grams = Math.min(item.grams, Math.max(0, planned - (covered.get(item.food) ?? 0)));
    if (grams > 0) {
      fresh.push({...item, grams, issued: 0});
      covered.set(item.food, (covered.get(item.food) ?? 0) + grams);
    }
  }
  const allocation = [...issuedEntries.map(entry => ({...entry})), ...fresh];
  const shortages = [];
  for (const row of plan.rows) {
    const total = allocation.filter(item => item.food === row.food)
      .reduce((sum, item) => sum + item.grams, 0);
    if (total < row.grams) {
      shortages.push({food: row.food, name: row.name, missing: row.grams - total});
    }
  }
  return {allocation, shortages, ready: shortages.length === 0};
}

function upgradeCheck(work) {
  demand(['reserved', 'teaching'].includes(work.state), 'inactive',
    '只有已锁定备料或正在演示的小组可以升级修订版', 409);
  const target = latestVersion(work.plan.menu);
  if (work.plan.menuVersion === target) return {target, blocked: [], changed: false};
  const blocked = affectedSteps(work.plan.menuVersion, target, work.plan.menu)
    .filter(id => work.done[id]);
  return {target, blocked, changed: true};
}

export function upgradePreview(model, id) {
  const works = model.works();
  const work = works.find(item => item.id === id);
  demand(work, 'missing_group', '找不到这个工坊小组', 404);
  const {target, blocked, changed} = upgradeCheck(work);
  const latest = snapshot(work.plan.menu, target);
  if (!changed) {
    throw new Refusal('already_latest', '小组已经绑定该菜单的最新修订版', 409,
      {version: target});
  }
  if (blocked.length) {
    return {id, state: work.state, revision: work.revision, menu: work.plan.menu,
      fromVersion: work.plan.menuVersion, targetVersion: target, blocked,
      ready: false, rows: [], shortages: [], allocation: work.allocation};
  }
  const plan = groupPlan({menu: work.plan.menu, menuVersion: target,
    count: work.plan.count, label: work.plan.label});
  const result = reallocate(work, plan, works);
  const rows = plan.rows.map(row => {
    const before = work.plan.rows.find(item => item.food === row.food);
    const issued = work.allocation.filter(item => item.food === row.food)
      .reduce((sum, item) => sum + item.issued, 0);
    const newHold = result.allocation.filter(item => item.food === row.food && item.issued === 0)
      .reduce((sum, item) => sum + item.grams, 0);
    return {food: row.food, name: row.name, each: row.each, grams: row.grams,
      previousEach: before?.each ?? 0, previousGrams: before?.grams ?? 0,
      issued, need: Math.max(0, row.grams - issued), additionalHold: newHold,
      surplus: Math.max(0, issued - row.grams)};
  });
  return {id, state: work.state, revision: work.revision, menu: work.plan.menu,
    fromVersion: work.plan.menuVersion, targetVersion: target, blocked: [],
    ready: result.ready, rows, shortages: result.shortages,
    allocation: result.allocation, latest};
}

export function upgradeCommit(model, id, at) {
  const works = model.works();
  const work = works.find(item => item.id === id);
  demand(work, 'missing_group', '找不到这个工坊小组', 404);
  const {target, blocked, changed} = upgradeCheck(work);
  if (!changed) {
    throw new Refusal('already_latest', '小组已经绑定该菜单的最新修订版', 409,
      {version: target});
  }
  demand(blocked.length === 0, 'upgrade_blocked',
    '受改版影响的环节已经确认完成，本组维持原修订版直至结课', 409,
    {blocked, fromVersion: work.plan.menuVersion, targetVersion: target});
  const plan = groupPlan({menu: work.plan.menu, menuVersion: target,
    count: work.plan.count, label: work.plan.label});
  const result = reallocate(work, plan, works);
  demand(result.ready, 'shortage',
    '自由余量不足以补齐新版新增克数，原锁定承诺完整保留', 409,
    {shortages: result.shortages, fromVersion: work.plan.menuVersion, targetVersion: target});
  return {...work, plan, allocation: result.allocation, revision: work.revision + 1,
    history: [...work.history, {kind: 'upgrade', at,
      fromVersion: work.plan.menuVersion, targetVersion: target}]};
}
