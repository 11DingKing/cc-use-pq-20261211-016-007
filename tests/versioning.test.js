import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {counter} from '../counter/book.js';
import {fixture, operator, reject, conservation} from './helpers.js';

const foldsV2 = {
  title: '面团折叠示范', english: 'Dough folding',
  supplies: {flour: 90, water: 40, greens: 40, oil: 5},
  steps: {
    mix: {minutes: 5, explanation: '顺德水质偏软，醒面更快。', english: 'Shunde water softens dough faster.'},
    fold: {minutes: 6, explanation: '将示范材料分组摆放，观察折叠时的空间变化。', english: 'Observe how the fold changes its shape.'},
    tell: {minutes: 3, explanation: '用本组的用量和动作图解讲述一次示范。', english: 'Describe the demonstration.'},
  },
};

function publish(model, menu, input, key = 'publish-key-' + Math.random().toString(36).slice(2, 10)) {
  return model.publishMenu(menu, input, key);
}

test('publishing a revision increments the version and drafts adopt it on lock', t => {
  const model = fixture(t);
  const result = publish(model, 'folds', foldsV2);
  assert.equal(result.version, 2);
  assert.equal(model.menuHistory('folds').latest, 2);
  assert.equal(model.menuSnapshot('folds').version, 2);
  assert.equal(model.menuSnapshot('folds', 1).steps[0].explanation,
    '比较面粉和清水的称量标签，记录手感变化。');
  const action = operator(model);
  action.action('reserve');
  const work = model.group('morning');
  assert.equal(work.plan.menuVersion, 2);
  const flour = work.plan.rows.find(row => row.food === 'flour');
  const water = work.plan.rows.find(row => row.food === 'water');
  assert.equal(flour.each, 90);
  assert.equal(flour.grams, 270);
  assert.equal(water.grams, 120);
  assert.equal(model.stages('morning').steps.find(step => step.id === 'mix').minutes, 5);
  conservation(model);
});

test('locked and teaching groups stay on their bound revision after a new publication', t => {
  const model = fixture(t);
  const action = operator(model);
  action.action('reserve'); // v1
  action.action('issue', {lot: 'F-A'});
  publish(model, 'folds', foldsV2);
  const work = model.group('morning');
  assert.equal(work.plan.menuVersion, 1);
  assert.equal(work.plan.rows[0].grams, 240);
  assert.equal(model.explanation('morning', 'mix').explanation,
    '比较面粉和清水的称量标签，记录手感变化。');
  assert.equal(model.list().groups.find(g => g.id === 'morning').menuVersion, 1);
  conservation(model);
});

test('finished records keep the signed version name, ratios, lots and bilingual scripts forever', t => {
  const model = fixture(t);
  const first = operator(model);
  first.action('reserve');
  first.finish();
  const before = model.record('morning');
  publish(model, 'folds', {
    title: '面团折叠示范（精修）', english: 'Dough folding refined',
    supplies: {flour: 91, water: 41, greens: 41, oil: 6},
    steps: {
      mix: {minutes: 7, explanation: 'v3 中文', english: 'v3 english'},
      fold: {minutes: 8, explanation: 'fold v3', english: 'fold en v3'},
      tell: {minutes: 4, explanation: 'tell v3', english: 'tell en v3'},
    },
  });
  const after = model.record('morning');
  assert.deepEqual(after, before);
  assert.equal(after.menuVersion, 1);
  assert.equal(after.menu, '面团折叠示范');
  assert.equal(after.completed[0].explanation, '比较面粉和清水的称量标签，记录手感变化。');
  assert.equal(after.completed[0].english, 'Compare the labelled quantities.');
  const slip = model.printable('morning');
  assert.ok(slip.includes('面团折叠示范（第 1 版）'));
  assert.ok(slip.includes('Compare the labelled quantities.'));
  assert.ok(!slip.includes('v3'));
  const overview = model.records().find(row => row.id === 'morning');
  assert.equal(overview.menuVersion, 1);
  assert.equal(overview.menu, '面团折叠示范');
});

test('upgrade reuses unissued commitments, never returns over-issued food, and adds only the shortfall', t => {
  const model = fixture(t);
  const action = operator(model);
  action.action('reserve'); // v1: flour 240, water 135
  action.action('issue', {lot: 'F-A'}); // flour 240 issued
  action.action('issue', {lot: 'W-A'}); // water 135 issued
  publish(model, 'folds', foldsV2);
  const preview = model.upgrade('morning');
  assert.equal(preview.fromVersion, 1);
  assert.equal(preview.targetVersion, 2);
  assert.deepEqual(preview.blocked, []);
  assert.equal(preview.ready, true);
  const flour = preview.rows.find(row => row.food === 'flour');
  const water = preview.rows.find(row => row.food === 'water');
  assert.equal(flour.need, 30);
  assert.equal(water.need, 0);
  assert.equal(water.surplus, 15);
  action.action('upgrade');
  const work = model.group('morning');
  assert.equal(work.plan.menuVersion, 2);
  const materials = new Map(model.materials('morning').rows.map(row => [row.food, row]));
  assert.deepEqual([materials.get('flour').grams, materials.get('flour').issued,
    materials.get('flour').missing, materials.get('flour').ready], [270, 240, 30, false]);
  assert.deepEqual([materials.get('water').grams, materials.get('water').issued,
    materials.get('water').surplus, materials.get('water').ready], [120, 135, 15, true]);
  // Outstanding sums only positive shortfalls: the 15 g water surplus cannot offset the 30 g flour.
  assert.equal(model.stages('morning').summary.outstanding, 165);
  const mix = model.stages('morning').steps.find(step => step.id === 'mix');
  assert.equal(mix.allowed, false);
  assert.deepEqual(mix.missing, ['flour']);
  // The extra 30 g flour is a separate fresh lock; water gets no virtual return.
  const extra = work.allocation.filter(item => item.food === 'flour' && item.issued === 0);
  assert.equal(extra.reduce((sum, item) => sum + item.grams, 0), 30);
  for (const item of extra) action.action('issue', {lot: item.lot});
  assert.equal(model.stages('morning').steps.find(step => step.id === 'mix').allowed, true);
  assert.equal(model.stages('morning').summary.outstanding, 135);
  const waterSupply = model.supply().find(row => row.id === 'water');
  assert.equal(waterSupply.issued, 135);
  assert.equal(waterSupply.free, 1500 - 135);
  conservation(model);
});

test('upgraded finished record retains both the 135 g issued water and the 120 g standard', t => {
  const model = fixture(t);
  const action = operator(model);
  action.action('reserve');
  action.action('issue', {lot: 'F-A'});
  action.action('issue', {lot: 'W-A'});
  publish(model, 'folds', foldsV2);
  action.action('upgrade');
  action.finish();
  const record = model.record('morning');
  const water = record.materials.find(row => row.food === 'water');
  assert.equal(water.grams, 120);
  assert.equal(water.issuedTotal, 135);
  assert.equal(water.surplus, 15);
  assert.deepEqual(water.lots, [{lot: 'W-A', grams: 135, issued: 135}]);
  const flour = record.materials.find(row => row.food === 'flour');
  assert.equal(flour.grams, 270);
  assert.equal(flour.issuedTotal, 270);
  assert.equal(flour.surplus, 0);
  const slip = model.printable('morning');
  assert.ok(slip.includes('清水 · 每人 40 g · 新版标准 120 g · 实发 135 g（含多发 15 g，不退回）'));
  assert.ok(slip.includes('W-A · 135 g'));
  assert.ok(slip.includes('Shunde water softens dough faster.'));
  conservation(model);
});

test('upgrade is refused once any affected step is confirmed, keeping the old binding', t => {
  const model = fixture(t);
  const action = operator(model);
  action.action('reserve');
  action.issueAll();
  action.action('step', {step: 'mix'});
  publish(model, 'folds', foldsV2);
  const preview = model.upgrade('morning');
  assert.deepEqual(preview.blocked, ['mix']);
  assert.equal(preview.ready, false);
  reject('upgrade_blocked', () => action.action('upgrade'));
  assert.equal(model.group('morning').plan.menuVersion, 1);
  // An unaffected-only publication would still be upgradable.
  publish(model, 'folds', {
    ...foldsV2,
    supplies: {flour: 80, water: 45, greens: 40, oil: 5},
    steps: {
      mix: {...foldsV2.steps.mix, minutes: 4, explanation: '比较面粉和清水的称量标签，记录手感变化。',
        english: 'Compare the labelled quantities.'},
      fold: {minutes: 9, explanation: 'fold new', english: 'fold new en'},
      tell: foldsV2.steps.tell,
    },
  });
  // mix itself is now unchanged, but fold changed and is not done -> upgrade allowed
  const again = model.upgrade('morning');
  assert.deepEqual(again.blocked, []);
});

test('shortage during upgrade returns 409 and keeps the old lock promise exactly', t => {
  const model = fixture(t);
  const morning = operator(model);
  const family = operator(model, 'family');
  family.action('reserve');
  morning.action('reserve');
  publish(model, 'folds', {
    ...foldsV2,
    supplies: {flour: 1000, water: 40, greens: 40, oil: 5},
  });
  const before = JSON.stringify(model.group('morning'));
  reject('shortage', () => morning.action('upgrade'));
  assert.equal(JSON.stringify(model.group('morning')), before);
  assert.equal(model.group('morning').plan.menuVersion, 1);
  conservation(model);
});

test('reserved group with no issued lots can upgrade and re-locks against free stock', t => {
  const model = fixture(t);
  const action = operator(model);
  action.action('reserve');
  publish(model, 'folds', foldsV2);
  const preview = model.upgrade('morning');
  assert.equal(preview.ready, true);
  action.action('upgrade');
  const work = model.group('morning');
  assert.equal(work.state, 'reserved');
  assert.equal(work.plan.menuVersion, 2);
  const flour = work.allocation.filter(item => item.food === 'flour');
  assert.equal(flour.reduce((sum, item) => sum + item.grams, 0), 270);
  assert.ok(work.history.some(event => event.kind === 'upgrade'));
  assert.equal(model.history('morning').at(-1).label, '升级菜单修订版 v1 → v2');
  conservation(model);
});

test('re-publishing with an operation key is idempotent and validation rejects malformed revisions', t => {
  const model = fixture(t);
  const first = publish(model, 'folds', foldsV2, 'stable-publish-key-0001');
  const second = publish(model, 'folds', foldsV2, 'stable-publish-key-0001');
  assert.deepEqual(second, {...first, reused: true});
  assert.equal(model.menuHistory('folds').latest, 2);
  reject('bad_supplies', () => publish(model, 'folds', {...foldsV2, supplies: {flour: 90}}));
  reject('bad_steps', () => publish(model, 'folds', {...foldsV2, steps: {mix: foldsV2.steps.mix}}));
  reject('bad_number', () => publish(model, 'folds', {
    ...foldsV2, supplies: {...foldsV2.supplies, flour: 0},
  }));
  reject('bad_text', () => publish(model, 'folds', {...foldsV2, title: '  '}));
  reject('missing_menu', () => publish(model, 'nope', foldsV2));
});

test('catalog revisions survive a service restart and receipts still replay', t => {
  const directory = t.mock?.tmpdir?.() ?? null;
  return new Promise((resolve, rejectWith) => {
    mkdtemp(join(tmpdir(), 'workshop-rev-')).then(dir => {
      const db = join(dir, 'w.sqlite');
      const first = counter(db);
      first.publishMenu('folds', foldsV2, 'restart-publish-key-001');
      operator(first).action('reserve');
      first.close();
      const second = counter(db);
      try {
        assert.equal(second.menuSnapshot('folds').version, 2);
        assert.equal(second.menuSnapshot('folds').steps[0].explanation, foldsV2.steps.mix.explanation);
        assert.equal(second.group('morning').plan.menuVersion, 2);
        assert.deepEqual(
          second.publishMenu('folds', foldsV2, 'restart-publish-key-001').reused, true);
        second.close();
        rm(dir, {recursive: true, force: true}).then(resolve, rejectWith);
      } catch (error) {
        second.close();
        rm(dir, {recursive: true, force: true}).finally(() => rejectWith(error));
      }
    }, rejectWith);
  });
});

test('dual-record comparison reports version, per-person grams, lots and script changes', t => {
  const model = fixture(t);
  const morning = operator(model);
  morning.action('reserve');
  morning.finish();
  const market = operator(model, 'market');
  market.action('reserve');
  market.finish();
  const report = model.compare('morning', 'market');
  assert.equal(report.left.menuVersion, 1);
  assert.equal(report.right.id, 'market');
  const flour = report.ingredients.find(row => row.food === 'flour');
  assert.equal(flour.leftEach, 80);
  assert.equal(flour.rightEach, null);
  assert.equal(flour.changed, true);
  assert.ok(report.left.lots.some(lot => lot.lot === 'F-A'));
  assert.equal(report.steps.length, 6);
  reject('no_record', () => model.compare('morning', 'family'));
});
