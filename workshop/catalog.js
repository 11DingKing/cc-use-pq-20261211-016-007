import {dishes} from './menu.js';
import {title} from '../ingredients/pantry.js';
import {demand, quantity, text} from './rules.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function seedState() {
  return Object.fromEntries(Object.values(dishes).map(dish => [dish.id, {
    latest: 1,
    versions: [{
      menu: dish.id, version: 1, title: dish.title, english: dish.english,
      supplies: dish.supplies.map(item => ({...item})),
      steps: dish.steps.map(item => ({...item})),
      publishedAt: null,
    }],
  }]));
}

let state = seedState();

export function reset(saved) {
  state = saved ? clone(saved) : seedState();
  return exportState();
}

export function exportState() {
  return clone(state);
}

export function hydrate(saved) {
  state = clone(saved);
}

export function latestVersion(menu) {
  const entry = state[menu];
  demand(entry, 'missing_menu', '没有这个工坊示范', 404);
  return entry.latest;
}

export function snapshot(menu, version = null) {
  const entry = state[menu];
  demand(entry, 'missing_menu', '没有这个工坊示范', 404);
  const wanted = version ?? entry.latest;
  const found = entry.versions.find(item => item.version === wanted);
  demand(found, 'missing_version', '没有这个菜单修订版', 404);
  return clone(found);
}

export function recipe(menu, version = null) {
  return snapshot(menu, version);
}

export function lesson(menu, step, version = null) {
  const found = snapshot(menu, version).steps.find(item => item.id === step);
  demand(found, 'missing_step', '没有这个示范环节', 404);
  return found;
}

export function menuList() {
  return Object.values(state).map(entry => {
    const current = entry.versions[entry.latest - 1];
    return {id: current.menu, title: current.title, english: current.english,
      version: entry.latest, steps: current.steps.length};
  });
}

export function menuHistory(menu) {
  const entry = state[menu];
  demand(entry, 'missing_menu', '没有这个工坊示范', 404);
  return {menu, latest: entry.latest, versions: entry.versions.map(item => ({
    version: item.version, title: item.title, english: item.english, publishedAt: item.publishedAt,
  }))};
}

export function groupPlan(input) {
  const menuId = typeof input.menu === 'string' ? input.menu : '';
  demand(Object.hasOwn(state, menuId), 'missing_menu', '没有这个工坊示范', 404);
  const version = input.menuVersion ?? latestVersion(menuId);
  const selected = snapshot(menuId, version);
  const count = quantity(input.count, 1, 10, '学员人数');
  const label = text(input.label, '小组名称', 42);
  return {
    label, menu: selected.menu, menuVersion: selected.version, count,
    rows: selected.supplies.map(item => ({
      food: item.food, name: title(item.food), each: item.each, grams: item.each * count,
    })),
    steps: selected.steps.map(({id, title, minutes, uses, after}) =>
      ({id, title, minutes, uses, after})),
  };
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function sameKeys(value, expected) {
  return plainObject(value) &&
    Object.keys(value).sort().join(',') === expected.slice().sort().join(',');
}

export function publishRevision(menu, input, at) {
  const entry = state[menu];
  demand(entry, 'missing_menu', '没有这个工坊示范', 404);
  const current = entry.versions[entry.latest - 1];
  const name = text(input.title, '菜单显示名', 42);
  const english = text(input.english, '英文菜单名', 80);
  demand(sameKeys(input.supplies, current.supplies.map(item => item.food)),
    'bad_supplies', '食材清单需与现有食材完全一致', 422);
  demand(sameKeys(input.steps, current.steps.map(item => item.id)),
    'bad_steps', '环节清单需与现有环节完全一致', 422);
  const supplies = current.supplies.map(item => ({
    food: item.food,
    each: quantity(Number(input.supplies[item.food]), 1, 100000, item.food + '每人克数'),
  }));
  const steps = current.steps.map(item => {
    const change = input.steps[item.id];
    demand(plainObject(change), 'bad_steps', '环节讲解填写不完整', 422);
    return {
      id: item.id, title: item.title, uses: item.uses.map(food => food), after: item.after.slice(),
      minutes: quantity(Number(change.minutes), 1, 600, item.title + '示范时长'),
      explanation: text(change.explanation, item.title + '中文讲解', 500),
      english: text(change.english, item.title + '英文讲解', 500),
    };
  });
  const version = entry.latest + 1;
  const revised = {menu, version, title: name, english, supplies, steps, publishedAt: at};
  entry.versions.push(revised);
  entry.latest = version;
  return clone(revised);
}

// Steps whose minutes, bilingual script, or used ingredient per-person grams changed.
export function affectedSteps(fromVersion, toVersion, menu) {
  const before = snapshot(menu, fromVersion);
  const after = snapshot(menu, toVersion);
  const oldGrams = new Map(before.supplies.map(item => [item.food, item.each]));
  const newGrams = new Map(after.supplies.map(item => [item.food, item.each]));
  const oldSteps = new Map(before.steps.map(item => [item.id, item]));
  return after.steps.filter(step => {
    const old = oldSteps.get(step.id);
    if (!old || old.title !== step.title || old.minutes !== step.minutes ||
      old.explanation !== step.explanation || old.english !== step.english) return true;
    return step.uses.some(food => oldGrams.get(food) !== newGrams.get(food));
  }).map(step => step.id);
}
