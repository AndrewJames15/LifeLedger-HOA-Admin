import { copy, translate } from './language.js';
const make=(tag,text='',className='')=>{
  const node=document.createElement(tag);
  if(text!==null&&text!==undefined)node.textContent=String(text);
  if(className)node.className=className;
  return node;
};
const field=(label,options={})=>{
  const wrap=make('label',label);
  const input=make(options.tag||'input');
  if(options.type)input.type=options.type;
  if(options.required)input.required=true;
  if(options.maxLength)input.maxLength=options.maxLength;
  if(options.placeholder)input.placeholder=options.placeholder;
  wrap.append(input);
  return {wrap,input};
};
const button=(label,handler,className='secondary')=>{
  const value=make('button',label,className);
  value.type='button';
  value.addEventListener('click',async()=>{
    if(value.disabled)return;
    value.disabled=true;
    try{await handler();}catch(error){window.alert(error?.message||'The contact could not be updated.');}
    finally{value.disabled=false;}
  });
  return value;
};
const query=(promise)=>promise.then(({data,error})=>{if(error)throw error;return data||[];});
const CONTACT_CATEGORIES=[
  'HOA Members','HOA Office','Security Guards','Emergency Services',
  'Maintenance','Utilities','Barangay Office'
];

export async function renderContacts({db,subdivisionId,role}){
  const root=make('div');
  document.getElementById('content').replaceChildren(make('h2','Important contacts'),
    make('p','Publish emergency and subdivision service numbers for residents. Resident apps refresh automatically when this list changes.','muted'),root);
  if(role!=='admin'){
    root.append(make('p','Only an administrator can add, edit, delete, or reorder contacts.','muted'));
    root.append(make('p','Contact records remain visible to authorized resident and guard apps.','muted'));
    return;
  }

  const reload=()=>root.isConnected?renderContacts({db,subdivisionId,role}):undefined;
  const loading=make('p','Loading contacts…','muted');
  loading.setAttribute('role','status');
  root.append(loading);
  let contacts;
  try{
    contacts=await query(db.from('hoa_contacts').select('id,name,category,phone_number,sort_order,active')
      .eq('subdivision_id',subdivisionId).order('sort_order',{ascending:true}).order('name',{ascending:true}));
  }catch(error){
    const state=make('div',null,'card');
    const message=make('p',error?.message||'Try loading the contact list again.','muted');
    message.setAttribute('role','alert');
    state.append(make('h3','Contacts could not be loaded'),message,button('Retry',reload,'outline'));
    root.replaceChildren(state);
    return;
  }
  loading.remove();
  if(!root.isConnected)return;

  const suggestions=make('datalist');
  suggestions.id='hoa-contact-categories';
  const seenCategories=new Set();
  for(const category of [...CONTACT_CATEGORIES,...contacts.map(contact=>contact.category)]){
    const value=category?.trim();
    if(!value||seenCategories.has(value.toLowerCase()))continue;
    seenCategories.add(value.toLowerCase());
    suggestions.append(make('option',value));
  }
  root.append(suggestions);

  const addCard=make('div',null,'card');
  addCard.append(make('div','Add a contact','card-title'),make('p','Use a direct phone number that residents can call from the mobile app.','muted'));
  const name=field(copy("Name"),{required:true,maxLength:120,placeholder:'Barangay Hall'});
  const category=field(copy("Category"),{required:true,maxLength:80,placeholder:copy("Choose or type a category")});
  category.input.setAttribute('list',suggestions.id);
  const phone=field(copy("Phone number"),{required:true,maxLength:40,placeholder:'+63 912 345 6789'});
  const form=make('form',null,'form-grid'),save=make('button','Add contact');
  save.type='submit';form.append(name.wrap,category.wrap,phone.wrap,save);addCard.append(form);root.append(addCard);
  form.addEventListener('submit',async event=>{
    event.preventDefault();save.disabled=true;
    try{
      const last=contacts.reduce((max,item)=>Math.max(max,Number(item.sort_order)||0),-10);
      const {error}=await db.from('hoa_contacts').insert({
        subdivision_id:subdivisionId,name:name.input.value.trim(),category:category.input.value.trim(),
        phone_number:phone.input.value.trim(),sort_order:last+10,active:true
      });
      if(error)throw error;
      await reload();
    }catch(error){window.alert(error?.message||translate("The contact could not be added."));}
    finally{save.disabled=false;}
  });

  root.append(make('h3','Published contact order'));
  if(!contacts.length){
    root.append(make('p','No contacts have been added yet.','muted'));
    return;
  }
  const table=make('div',null,'table-wrap');
  const grid=make('table'),head=make('thead'),headRow=make('tr');
  ['Contact','Category','Phone','Order','Actions'].forEach(label=>{const cell=make('th',label);cell.scope='col';headRow.append(cell);});
  head.append(headRow);grid.append(head);
  const body=make('tbody');
  contacts.forEach((contact,index)=>{
    const row=make('tr');
    const nameCell=make('td'),nameInput=document.createElement('input');nameInput.value=contact.name;nameCell.append(nameInput);
    const categoryCell=make('td'),categoryInput=make('input');
    categoryInput.value=contact.category;
    categoryInput.maxLength=80;
    categoryInput.setAttribute('list',suggestions.id);
    categoryInput.setAttribute('aria-label',`Category for ${contact.name}`);
    categoryCell.append(categoryInput);
    const phoneCell=make('td'),phoneInput=document.createElement('input');phoneInput.value=contact.phone_number;phoneCell.append(phoneInput);
    const orderCell=make('td',String(index+1));
    const actions=make('td',null,'actions');
    actions.append(
      button('Save',async()=>{
        const {error}=await db.from('hoa_contacts').update({
          name:nameInput.value.trim(),category:categoryInput.value.trim(),phone_number:phoneInput.value.trim(),
          updated_by:(await db.auth.getUser()).data.user?.id||null
        }).eq('id',contact.id).eq('subdivision_id',subdivisionId);
        if(error)throw error;
        await reload();
      }),
      button('Move up',async()=>{
        if(index===0)return;
        const previous=contacts[index-1];
        const first=await db.from('hoa_contacts').update({sort_order:previous.sort_order}).eq('id',contact.id).eq('subdivision_id',subdivisionId);
        if(first.error)throw first.error;
        const second=await db.from('hoa_contacts').update({sort_order:contact.sort_order}).eq('id',previous.id).eq('subdivision_id',subdivisionId);
        if(second.error)throw second.error;
        await reload();
      }),
      button('Move down',async()=>{
        if(index===contacts.length-1)return;
        const next=contacts[index+1];
        const first=await db.from('hoa_contacts').update({sort_order:next.sort_order}).eq('id',contact.id).eq('subdivision_id',subdivisionId);
        if(first.error)throw first.error;
        const second=await db.from('hoa_contacts').update({sort_order:contact.sort_order}).eq('id',next.id).eq('subdivision_id',subdivisionId);
        if(second.error)throw second.error;
        await reload();
      }),
      button('Delete',async()=>{
        if(!window.confirm(`Delete ${contact.name}? Residents will no longer see this contact.`))return;
        const {error}=await db.from('hoa_contacts').delete().eq('id',contact.id).eq('subdivision_id',subdivisionId);
        if(error)throw error;
        await reload();
      },'danger')
    );
    row.append(nameCell,categoryCell,phoneCell,orderCell,actions);body.append(row);
  });
  grid.append(body);table.append(grid);root.append(table);
}
