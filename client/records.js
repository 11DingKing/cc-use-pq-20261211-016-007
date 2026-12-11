import {query} from './api.js';
import {actions, button, el, grams, h, p, panel} from './ui.js';

function details(record) {
  const supplies=el('ul',{class:'rows'},...record.materials.map(row=>el('li',{},h(3,row.name),
    p('每人 '+grams(row.each)+' · 标准 '+grams(row.grams)+(row.surplus?' · 实发 '+grams(row.issuedTotal)+'（多发 '+grams(row.surplus)+' 不退回）':'')),
    p(row.lots.map(lot=>lot.lot+' 发 '+grams(lot.issued)).join(' · '),{class:'note'}))));
  const steps=el('ol',{class:'rows'},...record.completed.map(step=>el('li',{},h(3,step.title),
    p('示范 '+step.minutes+' 分钟 · '+step.at,{class:'note'}),
    p(step.explanation),p('EN · '+step.english,{class:'note'}))));
  return panel(h(2,record.label,{'data-record':record.id}),
    p(record.menu+' · 第 '+record.menuVersion+' 版 · '+record.count+' 人',{'data-record-version':record.menuVersion}),
    p('签发工作版 '+record.revision),h(3,'实际领料'),supplies,h(3,'实际演示'),steps,
    actions(el('a',{href:'/api/group/'+record.id+'/record.txt',download:true},'下载课后记录')));
}

export async function records(host,signal,selected=null) {
  if (selected) {
    const record=await query('group/'+selected+'/record',{signal});
    if (!signal.aborted) host.replaceChildren(details(record));
    return;
  }
  const list=await query('records',{signal});
  if (signal.aborted) return;
  const contents=el('div',{'aria-live':'polite'});
  let pending;
  async function open(id) {
    pending?.abort();
    pending=new AbortController();
    const scope=AbortSignal.any([signal,pending.signal]);
    contents.textContent='正在读取记录…';
    try {
      const record=await query('group/'+id+'/record',{signal:scope});
      if (!scope.aborted) contents.replaceChildren(details(record));
    } catch(error) {
      if (!scope.aborted) contents.textContent=error.message;
    }
  }
  host.replaceChildren(h(2,'已结课记录'),
    ...list.map(item=>panel(h(3,item.label),
      p(item.menu+' · 第 '+item.menuVersion+' 版 · '+item.count+' 人',{'data-record-version':item.menuVersion}),
      actions(button('打开记录',()=>open(item.id),{'data-record-link':item.id})))),contents);
  if (!list.length) contents.textContent='还没有已签发的课后记录。';
  else if (list.length >= 2) {
    const module=await import('./compare.js');
    if (!signal.aborted) module.compareLauncher(host,signal,list,open);
  }
}
