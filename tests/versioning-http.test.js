import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fixture, operator} from './helpers.js';
import {serve} from '../counter/http.js';

const foldsV2 = {
  title: '面团折叠示范', english: 'Dough folding',
  supplies: {flour: 90, water: 40, greens: 40, oil: 5},
  steps: {
    mix: {minutes: 5, explanation: '顺德水质偏软，醒面更快。', english: 'Shunde water softens dough faster.'},
    fold: {minutes: 6, explanation: '将示范材料分组摆放，观察折叠时的空间变化。', english: 'Observe how the fold changes its shape.'},
    tell: {minutes: 3, explanation: '用本组的用量和动作图解讲述一次示范。', english: 'Describe the demonstration.'},
  },
};

async function app(t) {
  const model = fixture(t);
  const server = serve(model, 'dist/split');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(error => resolve(error))));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (path, key, input) => fetch(origin + path, {
    method: 'POST', headers: {'content-type': 'application/json', 'x-operation': key},
    body: JSON.stringify(input),
  }).then(async response => ({status: response.status, data: await response.json()}));
  const get = path => fetch(origin + path).then(async response =>
    ({status: response.status, data: await response.json()}));
  return {model, origin, get, post};
}

test('menu publication, snapshot and history endpoints', async t => {
  const {get, post} = await app(t);
  const menus = await get('/api/menus');
  assert.equal(menus.status, 200);
  assert.deepEqual(menus.data.menus.map(item => [item.id, item.version]),
    [['folds', 1], ['cold', 1]]);
  const published = await post('/api/menu/folds/publish', 'http-publish-key-01', foldsV2);
  assert.equal(published.status, 201);
  assert.equal(published.data.version, 2);
  const replay = await post('/api/menu/folds/publish', 'http-publish-key-01', foldsV2);
  assert.equal(replay.status, 200);
  assert.equal(replay.data.reused, true);
  const latest = await get('/api/menu/folds');
  assert.equal(latest.data.version, 2);
  const first = await get('/api/menu/folds?version=1');
  assert.equal(first.data.supplies[0].each, 80);
  const history = await get('/api/menu/folds');
  assert.equal(history.data.steps[0].explanation, foldsV2.steps.mix.explanation);
  const bad = await post('/api/menu/folds/publish', 'http-publish-bad-01', {...foldsV2, supplies: {flour: 90}});
  assert.equal(bad.status, 422);
  assert.equal(bad.data.code, 'bad_supplies');
});

test('group upgrade endpoint blocks affected steps and serves the bound bilingual lesson', async t => {
  const {model, get, post} = await app(t);
  const action = operator(model);
  action.action('reserve');
  action.issueAll();
  // Confirm an affected step before publishing: the group must then stay on v1.
  action.action('step', {step: 'mix'});
  // family locks the same menu on v1 before the revision and receives water early.
  const family = operator(model, 'family');
  family.action('reserve');
  family.action('issue', {lot: 'W-A'});
  // Flour stays at 80 g/person so the upgrade only needs the water reallocation.
  const waterOnly = {
    ...foldsV2,
    supplies: {flour: 80, water: 40, greens: 40, oil: 5},
  };
  await post('/api/menu/folds/publish', 'http-publish-key-02', waterOnly);
  const preview = await get('/api/group/morning/upgrade');
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.data.blocked, ['mix']);
  const refused = await post('/api/group/morning/upgrade', 'http-upgrade-blocked1',
    {revision: model.group('morning').revision});
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'upgrade_blocked');
  assert.equal(model.group('morning').plan.menuVersion, 1);
  const familyPreview = await get('/api/group/family/upgrade');
  const water = familyPreview.data.rows.find(row => row.food === 'water');
  assert.equal(water.surplus, 20); // 4 people x 45 g = 180 issued vs 160 standard
  const up = await post('/api/group/family/upgrade', 'http-upgrade-key-01',
    {revision: model.group('family').revision});
  assert.equal(up.status, 201);
  assert.equal(model.group('family').plan.menuVersion, 2);
  const waterRow = model.materials('family').rows.find(row => row.food === 'water');
  assert.deepEqual([waterRow.grams, waterRow.issued, waterRow.surplus], [160, 180, 20]);
  const again = await post('/api/group/family/upgrade', 'http-upgrade-key-02',
    {revision: model.group('family').revision});
  assert.equal(again.status, 409);
  assert.equal(again.data.code, 'already_latest');
  const lesson = await get('/api/group/family/lesson/mix');
  assert.equal(lesson.data.english, foldsV2.steps.mix.english);
});

test('record comparison endpoint stays compact and returns structured differences', async t => {
  const model = fixture(t);
  const server = serve(model, 'dist/split');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(origin + path).then(async response =>
    ({status: response.status, data: await response.json()}));
  const a = operator(model);
  a.action('reserve');
  a.finish();
  const b = operator(model, 'market');
  b.action('reserve');
  b.finish();
  const result = await get('/api/records/compare?left=morning&right=market');
  assert.equal(result.status, 200);
  assert.equal(result.data.left.menuVersion, 1);
  assert.ok(result.data.ingredients.length >= 4);
  assert.equal(result.data.steps.length, 6);
  const missing = await get('/api/records/compare?left=morning&right=family');
  assert.equal(missing.status, 404);
  assert.equal(missing.data.code, 'no_record');
  // The records index remains a small payload once two records exist.
  const index = await get('/api/records');
  assert.ok(JSON.stringify(index.data).length <= 2400, JSON.stringify(index.data).length);
  assert.ok(index.data.every(item => typeof item.menuVersion === 'number'));
});
