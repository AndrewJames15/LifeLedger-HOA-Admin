import { copy, copyAttribute, writeCopy } from './language.js';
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
  const search=field(copy("Search announcements"),{type:'search'}), state=field(copy("Status"),{tag:'select',options:[['',copy("All statuses")],...stateOptions(states)]});
  const category=field(copy("Category"),{tag:'select',options:[['',copy("All categories")],...stateOptions(categories)]});
  const sort=field(copy("Sort"),{tag:'select',options:[['newest',copy("Latest publication")],['oldest',copy("Oldest publication")],['expiry',copy("Earliest expiry")]]});
  const selected=new Set();
  const choices=new Map();
  let archiving=false;
  const bulkBar=E('div',null,'card actions community-announcement-bulk');
  bulkBar.setAttribute('role','group');
  copyAttribute(bulkBar,"aria-label","Announcement bulk actions");
  const count=E('strong');
  count.setAttribute('role','status');
  const bulk=action(copy("Archive selected"),archiveSelected,'danger');
  const clear=action(copy("Clear selection"),clearSelection,'outline');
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
      writeCopy(button,pressed?copy("Selected"):copy("Select"));
      button.disabled=archiving;
      card.classList.toggle('community-announcement-selected',pressed);
    }
  }
  function clearSelection(){
    selected.clear();
    refreshSelection();
  }
  refreshSelection();
  root.append(editArea,E('h3',copy("Announcement history")),bulkBar);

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
    const title=field(copy("Title"),{required:true,maxLength:150});
    const body=field(copy("Message"),{tag:'textarea',required:true,maxLength:6000});
    const phase=field(copy("Audience"),{tag:'select',options:phaseOptions});
    const type=field(copy("Category"),{tag:'select',options:stateOptions(categories)});
    const priority=field(copy("Priority"),{tag:'select',options:stateOptions(['normal','important','urgent'])});
    const publish=field(copy("Publish time in Manila"),{type:'datetime-local'});
    const expires=field(copy("Expiry time in Manila"),{type:'datetime-local'});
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
      writeCopy(previewTitle,title.input.value.trim()||copy("Announcement title"));
      writeCopy(previewBody,body.input.value.trim()||copy("The message will appear here."));
      previewInfo.textContent=phaseName(phase.input.value)+' · '+words(type.input.value)+' · '+words(priority.input.value)
        +(publish.input.value?' · Publishes '+publish.input.value.replace('T',' ')+' Manila':'')
        +(expires.input.value?' · Expires '+expires.input.value.replace('T',' ')+' Manila':'');
    };
    form.addEventListener('input',updatePreview);
    updatePreview();
    preview.append(E('summary',copy("Preview announcement")),previewTitle,previewInfo,previewBody);
    form.append(preview);
    const buttons=E('div',null,'actions');
    function submit(label,mode,style='') {
      const button=E('button',label,style);
      button.type='submit';button.value=mode;
      return button;
    }
    if(!row||row.state==='draft')buttons.append(submit('Publish or schedule','publish'),submit('Save draft','draft','secondary'));
    else buttons.append(submit('Save changes','edit'));
    if(row)buttons.append(action(copy("Cancel"),()=>compose(null),'secondary'));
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
        notice(button.value==='draft'?copy("Draft saved."):copy("Announcement saved."));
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
    const expires=field(copy("New expiry in Manila"),{type:'datetime-local',required:true});
    fields.append(expires.wrap,action(copy("Save new expiry"),async()=>{
      if(!expires.input.reportValidity())return;
      await manage('extend',row,{p_expires_at:timestamp(expires.input.value)});
      await list.refresh();
      notice(copy("Expiry extended."));
    }),action(copy("Cancel"),()=>fields.remove(),'secondary'));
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
          const button=E('button',copy("Select"),'outline community-announcement-select');
          button.type='button';
          button.setAttribute('aria-label','Select '+row.title);
          button.addEventListener('click',()=>{
            if(selected.has(row.id))selected.delete(row.id);else selected.add(row.id);
            refreshSelection();
          });
          choices.set(row.id,{button,card});
          controls.append(button,action(copy("Edit"),()=>compose(row),'outline'),action(copy("Archive"),()=>reasoned(row,'archive'),'danger'));
        }else controls.append(action(copy("Restore"),()=>reasoned(row,'restore'),'outline'));
        controls.append(action(copy("Duplicate as draft"),async()=>{await manage('duplicate',row);state.input.value='draft';state.input.dispatchEvent(new Event('change'));notice(copy("Draft copy created."));},'outline'));
        if(row.state!=='draft')controls.append(action(copy("Extend expiry"),()=>showExtension(card,row),'outline'));
        if(['active','scheduled'].includes(row.state))controls.append(action(row.pinned?copy("Unpin"):copy("Pin"),async()=>{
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
