import { communityPage, words } from './community-list.js';
import { operationPhotoPanel } from './operation-media.js';

const categories=['general','maintenance','billing','safety','event'];
const states=['draft','scheduled','active','expired','archived'];
const stateOptions = entries => entries.map(i=>[i,words(i)]);

function manilaInput(date) {
  if(!date)return '';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{
    timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(new Date(date)).map(x=>[x.type,x.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
}

function timestamp(value) {
  return value ? new Date(value+'+08:00').toISOString() : null;
}

export async function renderCommunityAnnouncements(ui,root,id) {
  const { E, db, field, rpc, action, notice, makeCard }=ui;
  const phases=await ui.query(db.from('hoa_phases').select('id,name').eq('subdivision_id',id).order('name'));
  const phaseOptions=[['','Entire subdivision'],...phases.data.map(p=>[p.id,p.name])];
  const phaseName=value=>phaseOptions.find(([key])=>key===value)?.[1]||phaseOptions[0][1];
  const editArea=E('div');
  const search=field('Search announcements',{type:'search'}), state=field('Status',{tag:'select',options:[['','All statuses'],...stateOptions(states)]});
  const category=field('Category',{tag:'select',options:[['','All categories'],...stateOptions(categories)]});
  const sort=field('Sort',{tag:'select',options:[['newest','Latest publication'],['oldest','Oldest publication'],['expiry','Earliest expiry']]});
  const selected=new Set();
  const choices=new Map();
  let archiving=false;
  const bulkBar=E('div',null,'card actions community-announcement-bulk');
  bulkBar.setAttribute('role','group');
  bulkBar.setAttribute('aria-label','Announcement bulk actions');
  const count=E('strong');
  count.setAttribute('role','status');
  const bulk=action('Archive selected',archiveSelected,'danger');
  const clear=action('Clear selection',clearSelection,'outline');
  const bulkActions=E('div',null,'actions');
  bulkActions.append(clear,bulk);
  bulkBar.append(count,bulkActions);
  function refreshSelection(){
    bulkBar.hidden=selected.size===0;
    count.textContent=selected.size+' selected';
    bulk.disabled=clear.disabled=archiving;
    for(const [key,{button,card}] of choices){
      const pressed=selected.has(key);
      button.setAttribute('aria-pressed',String(pressed));
      button.textContent=pressed?'Selected':'Select';
      button.disabled=archiving;
      card.classList.toggle('community-announcement-selected',pressed);
    }
  }
  function clearSelection(){
    selected.clear();
    refreshSelection();
  }
  refreshSelection();
  root.append(editArea,E('h3','Announcement history'),bulkBar);

  async function manage(actionName,row,fields={}) {
    return rpc('hoa_manage_community_announcement',{
      p_subdivision:id,p_action:actionName,p_id:row?.id||null,p_expected:row?.updated_at||null,...fields
    });
  }

  async function archiveSelected() {
    const ids=[...selected];
    if(!ids.length||archiving)return;
    const reason=window.prompt('Why are you archiving the selected announcements? Enter at least 10 characters.');
    if(!reason?.trim())return;
    if(!window.confirm('Archive '+ids.length+' selected announcement(s)?'))return;
    archiving=true;
    refreshSelection();
    try{
      await rpc('hoa_archive_community_announcements',{p_subdivision:id,p_ids:ids,p_reason:reason.trim()});
      await list.refresh();
      notice('Selected announcements archived.');
    }finally{
      archiving=false;
      refreshSelection();
    }
  }

  function compose(row) {
    const card=makeCard(row?'Edit announcement':'New announcement');
    const form=E('form',null,'stack');
    const timing=E('div',null,'form-grid');
    const title=field('Title',{required:true,maxLength:150});
    const body=field('Message',{tag:'textarea',required:true,maxLength:6000});
    const phase=field('Audience',{tag:'select',options:phaseOptions});
    const type=field('Category',{tag:'select',options:stateOptions(categories)});
    const priority=field('Priority',{tag:'select',options:stateOptions(['normal','important','urgent'])});
    const publish=field('Publish time in Manila',{type:'datetime-local'});
    const expires=field('Expiry time in Manila',{type:'datetime-local'});
    title.input.value=row?.title||'';body.input.value=row?.body||'';
    phase.input.value=row?.phase_id||'';type.input.value=row?.category||'general';priority.input.value=row?.priority||'normal';
    publish.input.value=row?.state==='draft'?'':manilaInput(row?.published_at);
    expires.input.value=manilaInput(row?.expires_at);
    const alreadyPublished=['active','expired'].includes(row?.state);
    phase.input.disabled=publish.input.disabled=alreadyPublished;
    timing.append(phase.wrap,type.wrap,priority.wrap,publish.wrap,expires.wrap);
    form.append(title.wrap,body.wrap,timing,E('p','Leave Publish time empty to publish immediately.','muted'));
    const preview=E('details',null,'card'), previewTitle=E('h4'), previewBody=E('p',null,'community-body'), previewInfo=E('p',null,'muted');
    const updatePreview=()=>{
      previewTitle.textContent=title.input.value.trim()||'Announcement title';
      previewBody.textContent=body.input.value.trim()||'The message will appear here.';
      previewInfo.textContent=phaseName(phase.input.value)+' · '+words(type.input.value)+' · '+words(priority.input.value)
        +(publish.input.value?' · Publishes '+publish.input.value.replace('T',' ')+' Manila':'')
        +(expires.input.value?' · Expires '+expires.input.value.replace('T',' ')+' Manila':'');
    };
    form.addEventListener('input',updatePreview);
    updatePreview();
    preview.append(E('summary','Preview announcement'),previewTitle,previewInfo,previewBody);
    form.append(preview);
    const buttons=E('div',null,'actions');
    function submit(label,mode,style='') {
      const button=E('button',label,style);
      button.type='submit';button.value=mode;
      return button;
    }
    if(!row||row.state==='draft')buttons.append(submit('Publish or schedule','publish'),submit('Save draft','draft','secondary'));
    else buttons.append(submit('Save changes','edit'));
    if(row)buttons.append(action('Cancel',()=>compose(null),'secondary'));
    form.append(buttons);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const button=event.submitter || buttons.querySelector('button[type=submit]');
      if(button.disabled)return;
      button.disabled=true;
      try {
        await manage(button.value,row,{
          p_title:title.input.value.trim(),p_body:body.input.value.trim(),p_phase:phase.input.value||null,
          p_category:type.input.value,p_priority:priority.input.value,
          p_published_at:alreadyPublished?row.published_at:timestamp(publish.input.value),
          p_expires_at:expires.input.value===manilaInput(row?.expires_at)?row?.expires_at||null:timestamp(expires.input.value)
        });
        compose(null);
        await list.refresh();
        notice(button.value==='draft'?'Draft saved.':'Announcement saved.');
      } catch(error){notice(error.message,true);} finally{button.disabled=false;}
    });
    card.append(form);editArea.replaceChildren(card);
    if(row){card.scrollIntoView({block:'nearest'});title.input.focus();}
  }

  async function reasoned(row,mode) {
    const reason=window.prompt('Enter a reason of at least 10 characters.');
    if(!reason?.trim())return;
    await manage(mode,row,{p_reason:reason.trim()});
    await list.refresh();
    notice('Announcement '+(mode==='restore'?'restored.':'archived.'));
  }

  function showExtension(card,row) {
    const existing=card.querySelector('.community-expiry-editor');
    if(existing){existing.querySelector('input').focus();return;}
    const fields=E('div',null,'community-expiry-editor actions');
    const expires=field('New expiry in Manila',{type:'datetime-local',required:true});
    fields.append(expires.wrap,action('Save new expiry',async()=>{
      if(!expires.input.reportValidity())return;
      await manage('extend',row,{p_expires_at:timestamp(expires.input.value)});
      await list.refresh();
      notice('Expiry extended.');
    }),action('Cancel',()=>fields.remove(),'secondary'));
    card.append(fields);expires.input.focus();
  }

  const list=communityPage(ui,root,{
    filters:[search,state,category,sort],noun:'announcements',
    load:page=>{
      clearSelection();
      return rpc('hoa_community_announcements',{
        p_subdivision:id,p_state:state.input.value||null,p_category:category.input.value||null,
        p_search:search.input.value.trim()||null,p_order:sort.input.value,p_page:page
      });
    },
    render:(target,data)=>{
      choices.clear();
      selected.clear();
      for(const row of data.rows){
        const card=makeCard(row.title,phaseName(row.phase_id)+' · '+words(row.category)+' · '+words(row.priority)+' priority');
        const stateLine=E('p',words(row.state)+(row.pinned?' · Pinned':''),'community-status');
        const body=E('p',row.body,'community-body');
        const date=E('p','Publication '+manilaInput(row.published_at).replace('T',' ')+' Manila'
          +(row.expires_at?' · Expires '+manilaInput(row.expires_at).replace('T',' ')+' Manila':''),'muted');
        const controls=E('div',null,'actions');
        if(row.state!=='archived'){
          const button=E('button','Select','outline community-announcement-select');
          button.type='button';
          button.setAttribute('aria-label','Select '+row.title);
          button.addEventListener('click',()=>{
            if(selected.has(row.id))selected.delete(row.id);else selected.add(row.id);
            refreshSelection();
          });
          choices.set(row.id,{button,card});
          controls.append(button,action('Edit',()=>compose(row),'outline'),action('Archive',()=>reasoned(row,'archive'),'danger'));
        }else controls.append(action('Restore',()=>reasoned(row,'restore'),'outline'));
        controls.append(action('Duplicate as draft',async()=>{await manage('duplicate',row);state.input.value='draft';state.input.dispatchEvent(new Event('change'));notice('Draft copy created.');},'outline'));
        if(row.state!=='draft')controls.append(action('Extend expiry',()=>showExtension(card,row),'outline'));
        if(['active','scheduled'].includes(row.state))controls.append(action(row.pinned?'Unpin':'Pin',async()=>{
          await manage('pin',row,{p_pinned:!row.pinned});await list.refresh();
        },'outline'));
        card.append(stateLine,date,body,controls,operationPhotoPanel(ui,id,'announcement_media',row.id,'Announcement photos',row.state!=='archived'));
        target.append(card);
      }
      refreshSelection();
    }
  });
  compose(null);
  await list.refresh();
}
