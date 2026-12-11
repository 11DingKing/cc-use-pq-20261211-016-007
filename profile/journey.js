import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page, logger, origin, model) {
  const select = selector => page.locator(selector);
  const click = selector => select(selector).click();
  const see = selector => select(selector).waitFor({state: 'visible'});
  async function text(selector, expected) {
    await page.waitForFunction(({selector, expected}) =>
      document.querySelector(selector)?.textContent.includes(expected), {selector, expected});
  }
  async function view(name, marker, phase) {
    if (phase) logger.boundary(phase);
    await click('[data-view="' + name + '"]');
    await see(marker);
  }
  async function operation(selector, revision, group='morning') {
    await click(selector);
    await text('#notice', '办理完成。');
    assert.equal(model.group(group).revision, revision);
  }
  await page.goto(origin);
  await see('[data-group="morning"]');
  await page.waitForLoadState('networkidle');
  const initial = await logger.metrics();

  logger.boundary('preparation');
  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await select('[name="count"]').fill('4');
  assert.equal(await select('[data-reserve]').isDisabled(), true);

  logger.boundary('forecast');
  await click('[data-forecast]');
  await see('[data-forecast-ready="true"]');
  assert.equal(model.group('morning').revision, 0);
  await operation('[data-save]', 1);
  await text('[data-prep-version]', '1');
  await operation('[data-reserve]', 2);
  await text('[data-prep-version]', '2');
  assert.deepEqual(model.group('morning').allocation.filter(item => item.food === 'flour').map(item => [item.lot, item.grams]),
    [['F-A', 280], ['F-B', 40]]);
  const original = model.group('morning');

  logger.boundary('competing-plan');
  await click('[data-group="family"]');
  await see('[data-prep="family"]');
  await select('[name="count"]').fill('10');
  await click('[data-forecast]');
  await see('[data-forecast-ready="false"]');
  await operation('[data-save]', 1, 'family');
  await text('[data-prep-version]', '1');
  assert.equal(await select('[data-reserve]').isDisabled(), true);
  assert.deepEqual(model.group('morning'), original);
  assert.equal(model.group('family').state, 'draft');

  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]', 'stages');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await text('[data-step-status="mix"]', '待领取食材');
  logger.boundary('explanation');
  await click('[data-lesson="mix"]');
  await see('[data-explanation="mix"]');
  await page.getByRole('button', {name:'查看英文'}).click();
  await page.getByText('Compare the labelled quantities.').waitFor();
  await page.getByRole('button', {name:'收起讲解'}).click();

  await view('materials', '[data-materials]', 'materials');
  const issueUrl = origin + '/api/group/morning/issue';
  let intercepted = 0;
  await page.route(issueUrl, async route => {
    if (intercepted++) return route.continue();
    const reply = await route.fetch();
    assert.equal(reply.status(), 201);
    await route.abort('failed');
  });
  await click('[data-issue="F-A"]');
  await text('#notice', '办理回执暂未收到。');
  assert.equal(model.group('morning').revision, 3);
  await page.getByRole('button', {name:'重新确认'}).click();
  await text('#notice', '已取回原办理结果。');
  await page.unroute(issueUrl);
  assert.equal(model.group('morning').history.filter(event => event.kind === 'issue').length, 1);
  assert.equal(model.group('morning').revision, 3);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="F-B"]', 4);
  await operation('[data-issue="W-A"]', 5);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await operation('[data-step="mix"]', 6);
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="G-A"]', 7);
  await operation('[data-issue="O-A"]', 8);
  await view('teaching', '[data-teaching]');
  await operation('[data-step="fold"]', 9);
  await operation('[data-step="tell"]', 10);
  logger.boundary('record');
  await operation('[data-finish]', 11);
  await see('[data-record="morning"]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', {name:'下载课后记录'}).click(),
  ]);
  const slip = await readFile(await download.path(), 'utf8');
  assert.ok(slip.includes('F-A · 280 g'));
  assert.ok(slip.includes('F-B · 40 g'));
  assert.ok(slip.includes('讲解呈现'));

  await view('history', '[data-history]', 'history');
  await page.getByText('领料 面粉 · 280 g').waitFor();
  logger.boundary('pantry');
  await click('#pantry');
  await see('[data-pantry]');
  logger.boundary('stock-detail');
  await click('[data-food-detail="flour"]');
  await see('[data-food="flour"]');
  const flour = model.supply().find(row => row.id === 'flour');
  assert.deepEqual([flour.held, flour.issued, flour.free], [0, 320, 660]);

  // Lock the family group on the still-current v1 folds menu before publishing v2,
  // then open its teaching view so the in-flight upgrade card and its chunk load.
  logger.boundary('family-lock');
  model.submit('family', 'plan', 'journey-family-plan-1',
    {revision: model.group('family').revision, menu: 'folds', count: 4, label: model.group('family').plan.label});
  model.submit('family', 'reserve', 'journey-family-reserve-1',
    {revision: model.group('family').revision});
  assert.equal(model.group('family').plan.menuVersion, 1);

  logger.boundary('records-index');
  await click('#records');
  await page.waitForLoadState('networkidle');
  const indexCall = logger.rows().filter(row => row.phase === 'records-index' && row.path === '/api/records');
  assert.ok(indexCall.every(row => row.wire <= 2400), '结课列表接口传输应不超过 2400 字节');
  await click('[data-record-link="morning"]');
  await see('[data-record="morning"]');

  // A second signed record is needed for the dual-entry comparison.
  logger.boundary('second-record');
  await finishGroup(model, 'market');

  // Menu revision publishing on the folds menu (morning already signed its v1 record).
  logger.boundary('revisions');
  await click('#menus');
  await see('[data-revisions]');
  await page.waitForLoadState('networkidle');
  const foldsMenu = model.list().menus.find(item => item.id === 'folds');
  await publishFoldsRevision(page);
  await page.waitForFunction(version =>
    document.querySelector('[data-menu-editor="folds"]')?.textContent.includes('v' + version),
    foldsMenu.version + 1);
  assert.equal(model.menuSnapshot('folds').version, foldsMenu.version + 1);
  // The already-signed morning record must remain on its original revision.
  assert.equal(model.record('morning').menuVersion, 1);
  assert.ok(model.printable('morning').includes('面团折叠示范（第 1 版）'));

  // The family group stayed bound to v1; its teaching view now offers the upgrade.
  logger.boundary('stages');
  await page.goto(origin);
  await see('[data-group="family"]');
  await click('[data-group="family"]');
  await see('[data-prep="family"]');
  await view('teaching', '[data-teaching="family"]', 'stages');
  await see('[data-upgrade]');
  const upgradePreview = model.upgrade('family');
  assert.equal(upgradePreview.fromVersion, 1);
  assert.equal(upgradePreview.targetVersion, foldsMenu.version + 1);
  // Confirm the upgrade through the workbench and verify the binding moves forward.
  model.submit('family', 'upgrade', 'journey-family-upgrade-1',
    {revision: model.group('family').revision});
  assert.equal(model.group('family').plan.menuVersion, foldsMenu.version + 1);

  // Dual-entry comparison of the two signed records.
  logger.boundary('compare');
  await click('#records');
  await page.waitForLoadState('networkidle');
  await see('[data-compare-run]');
  await click('[data-compare-run]');
  await see('[data-compare]');
  await page.getByText('每人配比与实发批次').waitFor();

  await page.waitForLoadState('networkidle');
  const end = await logger.metrics();
  return {
    requests: logger.rows(),
    initial,
    end,
    result: {
      group: model.group('morning'),
      record: model.record('morning'),
      slip,
      supply: model.supply(),
      competitor: model.group('family'),
      history: model.history('morning'),
      comparison: model.compare('morning', 'market'),
      foldsVersion: model.menuSnapshot('folds').version,
    },
  };
}

async function finishGroup(model, id) {
  // Drive the full lock → issue → demonstrate → finish loop directly on the workbench.
  const run = (action, fields = {}) => {
    const revision = model.group(id).revision;
    return model.submit(id, action, 'journey-' + id + '-' + action + '-' + revision,
      {revision, ...fields});
  };
  if (model.group(id).state === 'draft') run('reserve');
  for (const lot of model.group(id).allocation) {
    if (!lot.issued) run('issue', {lot: lot.lot});
  }
  for (const step of model.group(id).plan.steps) run('step', {step: step.id});
  run('finish');
  assert.equal(model.group(id).state, 'finished');
}

async function publishFoldsRevision(page) {
  const select = selector => page.locator(selector);
  // Choose the folds menu if the editor opened on another one.
  const menu = select('#work select');
  await menu.selectOption('folds');
  await page.waitForSelector('[data-menu-editor="folds"]');
  await select('[data-supply="flour"]').fill('90');
  await select('[data-supply="water"]').fill('40');
  await select('[data-minute="mix"]').fill('5');
  await select('[data-cn="mix"]').fill('顺德与江南水质软硬不同，醒面手感需现场比较。');
  await select('[data-en="mix"]').fill('Water in Shunde and Jiangnan changes how the dough rests.');
  await select('[data-publish="folds"]').click();
  await page.waitForSelector('[data-publish-note]');
}
