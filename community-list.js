import { copy } from './language.js';
import { readListState, writeListState } from './list-controls.js';

export const words = value => String(value || '').replaceAll('_',' ').replace(/^\w/, char => char.toUpperCase());

export function communityPage(ui, root, { filters = [], load, render, summarize, stateKey, noun = 'records', size = 25 }) {
  const { E } = ui;
  const bar = E('div',null,'form-grid community-filters');
  const region = E('div',null,'community-results');
  const summary = E('p','','muted');
  const controls = E('div',null,'actions');
  const previous = E('button',copy("Previous"),'secondary'), next = E('button',copy("Next"),'secondary');
  previous.type=next.type='button';
  summary.setAttribute('role','status');
  controls.append(previous,next);
  bar.append(...filters.map(filter=>filter.wrap));
  root.append(bar,summary,region,controls);
  let page=0, version=0, timer;
  const stateFields=filters.filter(filter=>filter.key);
  if(stateKey){
    const defaults=Object.fromEntries(stateFields.map(({key,input})=>[key,input.value]));
    const saved=readListState({key:stateKey,defaults});
    for(const {key,input} of stateFields){
      input.value=saved[key];
      if(input.tagName==='SELECT'&&input.selectedIndex<0)input.value=defaults[key];
    }
  }
  async function refresh() {
    const request=++version;
    previous.disabled=next.disabled=true;
    region.setAttribute('aria-busy','true');
    summary.textContent='Loading '+noun+'…';
    try {
      const data=await load(page);
      if(request!==version || !region.isConnected)return;
      const content=document.createDocumentFragment();
      if(!data.rows.length) content.append(E('p','No '+noun+' match these filters.','muted'));
      else await render(content,data);
      if(request!==version || !region.isConnected)return;
      region.replaceChildren(content);
      summarize?.(data);
      summary.textContent=data.total
        ? (page*size+1)+'–'+Math.min(page*size+size,data.total)+' of '+data.total+' '+noun
        : '0 '+noun;
      previous.disabled=page===0;
      next.disabled=(page+1)*size>=data.total;
    } catch(error) {
      if(request!==version || !region.isConnected)return;
      region.replaceChildren();
      summary.textContent=error.message || 'Unable to load '+noun+'.';
      region.append(ui.action(copy("Retry"),refresh,'outline'));
      previous.disabled=page===0;
    } finally {
      if(request===version)region.removeAttribute('aria-busy');
    }
  }
  for(const {input} of filters) {
    const event=input.type==='search'?'input':'change';
    input.addEventListener(event,()=>{
      clearTimeout(timer);
      version++;
      page=0;
      if(stateKey)writeListState({key:stateKey,state:Object.fromEntries(stateFields.map(({key,input})=>[key,input.value]))});
      timer=setTimeout(refresh,event==='input'?250:0);
    });
  }
  previous.addEventListener('click',()=>{if(page>0){page--;refresh();}});
  next.addEventListener('click',()=>{page++;refresh();});
  return {refresh};
}

export function downloadFile(blob, name) {
  const url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

// Prefix potential spreadsheet formulas and escape each field as CSV text.
export function csvText(rows) {
  return rows.map(row=>row.map(value=>{
    let text=String(value ?? '');
    if (/^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
