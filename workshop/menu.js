const line = (food, each) => ({food, each});
const step = (id, title, minutes, uses, after, explanation, english) =>
  ({id, title, minutes, uses, after, explanation, english});
const dish = (id, title, english, supplies, steps) => ({id, title, english, supplies, steps});

// Version 1 seed menus. Later revisions live in the persistent catalog.
export const dishes = {
  folds: dish('folds', '面团折叠示范', 'Dough folding',
    [line('flour', 80), line('water', 45), line('greens', 40), line('oil', 5)],
    [
      step('mix', '辨识面团', 4, ['flour', 'water'], [], '比较面粉和清水的称量标签，记录手感变化。', 'Compare the labelled quantities.'),
      step('fold', '折叠观察', 6, ['greens', 'oil'], ['mix'], '将示范材料分组摆放，观察折叠时的空间变化。', 'Observe how the fold changes its shape.'),
      step('tell', '讲解呈现', 3, [], ['fold'], '用本组的用量和动作图解讲述一次示范。', 'Describe the demonstration.'),
    ]),
  cold: dish('cold', '豆腐拌料示范', 'Tofu seasoning',
    [line('tofu', 70), line('greens', 50), line('vinegar', 12), line('ginger', 5)],
    [
      step('identify', '认识配料', 3, ['tofu', 'greens'], [], '比较两类食材的质地，核对领料签。', 'Identify the two ingredients.'),
      step('balance', '调料辨识', 5, ['vinegar', 'ginger'], ['identify'], '讨论示范配料的香气和来源。', 'Compare the seasonings.'),
      step('caption', '记下风味', 3, [], ['balance'], '用容易理解的语言记录配料选择。', 'Describe the flavour choices.'),
    ]),
};

export const groups = [
  {id: 'morning', title: '晨间体验组', menu: 'folds', count: 3},
  {id: 'market', title: '市集体验组', menu: 'cold', count: 3},
  {id: 'family', title: '周末同行组', menu: 'folds', count: 4},
];
