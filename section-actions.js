let sectionNumber=0;

export function sectionActionGroup(E,items) {
  const group=E('div',null,'hoa-section-actions');
  const row=E('div',null,'hoa-section-action-row');
  row.setAttribute('role','group');
  row.setAttribute('aria-label','Resident management');
  group.append(row);
  const controls=items.map(({label,icon,panel,badge})=>{
    const button=E('button',null,'hoa-section-action');
    button.type='button';
    panel.id='hoaActionSection'+(++sectionNumber);
    panel.querySelector('summary').hidden=true;
    button.setAttribute('aria-controls',panel.id);
    button.setAttribute('aria-expanded','false');
    const image=window.LLIcon?.(icon);
    if(image)button.append(image);
    button.append(E('span',label));
    if(badge)button.append(badge);
    row.append(button);
    group.append(panel);
    return {button,panel};
  });
  for(const {button,panel} of controls){
    button.addEventListener('click',()=>{
      const expand=!panel.open;
      for(const entry of controls){
        entry.panel.open=entry.panel===panel&&expand;
        entry.button.setAttribute('aria-expanded',String(entry.panel.open));
      }
    });
  }
  return group;
}
