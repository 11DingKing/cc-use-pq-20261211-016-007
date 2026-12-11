import {DatabaseSync} from 'node:sqlite';
import {groups} from '../workshop/menu.js';
import {
  menuList, groupPlan, lesson, exportState, hydrate, reset,
  publishRevision, menuHistory, snapshot, latestVersion,
} from '../workshop/catalog.js';
import {demand, expectRevision} from '../workshop/rules.js';
import {inventory, allocate, reserve, materialStatus} from '../ingredients/allocation.js';
import {forecast, remaining, foodDemand} from '../ingredients/forecast.js';
import {stageStatus, handout, demonstrated, finish} from '../workshop/progress.js';
import {detail, overview, printable, actionLog, compareRecords} from '../workshop/records.js';
import {teachingSummary} from '../workshop/summary.js';
import {upgradePreview, upgradeCommit} from '../workshop/upgrade.js';

const decode = row => row && JSON.parse(row.value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

const CATALOG_KEY = '__catalog__';

export function counter(path, clock = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, content TEXT NOT NULL, value TEXT NOT NULL);
  `);
  const write = db.prepare('INSERT INTO groups VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const read = db.prepare('SELECT value FROM groups WHERE id=?');
  const all = db.prepare('SELECT value FROM groups ORDER BY rowid');
  const receipt = db.prepare('SELECT content,value FROM receipts WHERE id=?');
  const save = db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const rows = all.all();
    const catalogRow = rows.find(row => JSON.parse(row.value).catalog === CATALOG_KEY);
    if (catalogRow) {
      // Each counter owns its database: re-hydrate from its own row so in-memory
      // workbenches and reopened files never inherit another workbench's revisions.
      hydrate(JSON.parse(catalogRow.value).data);
    } else {
      reset();
      write.run(CATALOG_KEY, JSON.stringify({catalog: CATALOG_KEY, data: exportState()}));
    }
    if (!rows.some(row => JSON.parse(row.value).catalog !== CATALOG_KEY)) {
      for (const group of groups) {
        const initial = {id: group.id, state: 'draft', revision: 0,
          plan: groupPlan({...group, label: group.title}),
          allocation: [], done: {}, record: null, history: []};
        write.run(group.id, JSON.stringify(initial));
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const works = () => all.all().map(decode)
    .filter(value => value.catalog !== CATALOG_KEY);
  function group(id) {
    const result = decode(read.get(id));
    demand(result && result.catalog !== CATALOG_KEY, 'missing_group', '找不到这个工坊小组', 404);
    return result;
  }
  function list() {
    return {menus: menuList(), groups: works().map(work => ({
      id: work.id, label: work.plan.label,
      menu: snapshot(work.plan.menu, work.plan.menuVersion).title,
      menuVersion: work.plan.menuVersion,
      count: work.plan.count, state: work.state, revision: work.revision,
    }))};
  }
  // A locked group keeps its bound revision while adjusting the same menu;
  // switching to another menu takes that menu's latest revision.
  function planVersion(work, input) {
    if (!input) return undefined;
    return work.state === 'reserved' && input.menu === work.plan.menu
      ? work.plan.menuVersion : undefined;
  }
  function preview(id, input = null) {
    const work = group(id);
    const plan = input ? groupPlan({...input, menuVersion: planVersion(work, input)}) : work.plan;
    const proposed = !input && work.state !== 'draft'
      ? {allocation: work.allocation, shortages: [], ready: true}
      : allocate(plan, inventory(works(), id));
    return {id, state: work.state, revision: work.revision,
      menuVersion: work.plan.menuVersion, latestVersion: plan.menuVersion, plan, ...proposed};
  }
  function submit(id, action, key, input) {
    demand(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key), 'bad_key', '需要提供办理编号', 400);
    const signature = JSON.stringify(canonical({id, action, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior = receipt.get(key);
      if (prior) {
        demand(prior.content === signature, 'different_request', '同一操作号的内容不一致');
        db.exec('COMMIT');
        return {...decode(prior), reused: true};
      }
      const work = group(id);
      expectRevision(work, input.revision);
      const at = clock().toISOString();
      let next;
      if (action === 'plan' || action === 'cancel' || action === 'reserve') {
        demand(['draft', 'reserved'].includes(work.state), 'inactive', '已经发料的小组不能改变准备稿');
        if (action === 'cancel') demand(work.state === 'reserved', 'not_reserved', '没有可取消的准备承诺');
        if (action === 'reserve') demand(work.state === 'draft', 'already_reserved', '已经锁定备料');
        // Reserved edits keep the bound revision; a fresh draft always takes the latest one.
        // A fresh lock always adopts the latest revision; reserved edits keep theirs.
        const plan = action === 'reserve'
          ? groupPlan({menu: work.plan.menu, count: work.plan.count, label: work.plan.label})
          : action === 'plan'
            ? groupPlan({...input, menuVersion: planVersion(work, input)})
            : work.plan;
        const state = action === 'cancel' ? 'draft'
          : action === 'reserve' || work.state === 'reserved' ? 'reserved' : 'draft';
        const allocation = state === 'reserved' ? reserve(plan, works(), id) : [];
        next = {...work, revision: work.revision + 1, plan, state, allocation,
          history: [...work.history, {kind: action, at}]};
      } else if (action === 'issue') next = handout(work, input.lot, at);
      else if (action === 'step') next = demonstrated(work, input.step, at);
      else if (action === 'upgrade') next = upgradeCommit({works}, id, at);
      else {
        demand(action === 'finish', 'unknown_action', '未知操作', 404);
        next = finish(work, at);
      }
      write.run(id, JSON.stringify(next));
      const output = {id, revision: next.revision, state: next.state, at};
      save.run(key, signature, JSON.stringify(output));
      db.exec('COMMIT');
      return {...output, reused: false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function publishMenu(menu, input, key) {
    demand(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key), 'bad_key', '需要提供办理编号', 400);
    const signature = JSON.stringify(canonical({action: 'publish', menu, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior = receipt.get(key);
      if (prior) {
        demand(prior.content === signature, 'different_request', '同一操作号的内容不一致');
        db.exec('COMMIT');
        return {...decode(prior), reused: true};
      }
      const at = clock().toISOString();
      const revised = publishRevision(menu, input, at);
      write.run(CATALOG_KEY, JSON.stringify({catalog: CATALOG_KEY, data: exportState()}));
      const output = {menu, version: revised.version, at};
      save.run(key, signature, JSON.stringify(output));
      db.exec('COMMIT');
      return {...output, reused: false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const model = {
    list, group, preview, submit, publishMenu, works,
    supply: () => remaining(works()),
    stockDetail: food => ({lots: inventory(works()).filter(row => row.food === food), demand: foodDemand(works(), food)}),
    forecast: (id, proposal) => forecast(group(id), proposal, works()),
    materials: id => {
      const work = group(id);
      return {id, state: work.state, revision: work.revision,
        menuVersion: work.plan.menuVersion, rows: materialStatus(work)};
    },
    stages: id => {
      const work = group(id);
      return {id, state: work.state, revision: work.revision,
        menuVersion: work.plan.menuVersion,
        latestMenuVersion: latestVersion(work.plan.menu),
        steps: stageStatus(work), summary: teachingSummary(work)};
    },
    explanation: (id, step) => lesson(group(id).plan.menu, step, group(id).plan.menuVersion),
    history: id => actionLog(group(id)),
    records: () => works().filter(work => work.record).map(work => overview(work.record)),
    record: id => detail(group(id).record),
    printable: id => printable(group(id).record),
    compare: (left, right) => compareRecords(
      works().find(work => work.id === left)?.record,
      works().find(work => work.id === right)?.record),
    menuHistory: menu => menuHistory(menu),
    menuSnapshot: (menu, version) => snapshot(menu,
      version === undefined || version === null || version === '' ? undefined : Number(version)),
    upgrade: id => upgradePreview(model, id),
    close: () => db.close(),
  };
  return model;
}
