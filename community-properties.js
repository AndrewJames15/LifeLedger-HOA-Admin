import { copy } from './language.js';
import { communityPage, words } from './community-list.js';
import { privateEvidence } from './community-residents.js';
import { renderCommunityReceipts } from './community-billing.js';
import { propertyPhotoPanel } from './property-photos.js';

const relationships=['household_head','spouse_partner','child','parent','relative','other_occupant'];
const roles=['owner','tenant','family','dependent','other'];

async function loadSettings(ui,id,prop) {
  const result=await ui.db.from('hoa_community_property_settings').select('*')
    .eq('subdivision_id',id).eq('property_id',prop).maybeSingle();
  if(result.error)throw result.error;
  return result.data;
}

function propertyPanel(ui,label,read) {
  const panel=ui.E('details',null,'community-panel'),view=ui.E('div');
  panel.append(ui.E('summary',label),view);
  let initialized=false;
  panel.addEventListener('toggle',async()=>{
    if(!panel.open||initialized)return;
    initialized=true;
    view.replaceChildren(ui.E('p',copy("Loading…"),'muted'));
    try{await read(view);}
    catch(error){initialized=false;view.replaceChildren(ui.E('p',error.message,'error'));}
  });
  return panel;
}

async function attachProof(ui,id,property,file) {
  const allowed={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
  const suffix=allowed[file?.type];
  if(!suffix||file.size<5||file.size>10*1024*1024)throw new Error('Choose a PDF, JPG, or PNG up to 10 MB.');
  const head=new Uint8Array(await file.slice(0,8).arrayBuffer());
  const valid=suffix==='pdf'?String.fromCharCode(...head.slice(0,5))==='%PDF-'
    :suffix==='jpg'?head[0]===255&&head[1]===216&&head[2]===255
    :[137,80,78,71,13,10,26,10].every((byte,i)=>head[i]===byte);
  if(!valid)throw new Error('The file content does not match its type.');
  const {data:{user},error}=await ui.db.auth.getUser();
  if(error||!user)throw new Error('Sign in to upload proof of ownership.');
  const filename=crypto.randomUUID()+'.'+suffix;
  const path=['owner_proof',id,user.id,property,filename].join('/');
  const uploaded=await ui.db.storage.from('hoa-private').upload(path,file,{upsert:false,contentType:file.type});
  if(uploaded.error)throw uploaded.error;
  const saved=await ui.db.from('hoa_private_attachments').insert({
    subdivision_id:id,uploader_id:user.id,kind:'owner_proof',reference_id:property,
    object_path:path,display_name:file.name.slice(0,200)
  }).select('id').single();
  if(saved.error)throw saved.error;
  return saved.data.id;
}

async function applicationOwnerProofs(ui,id,owners) {
  const paths=[...new Set(owners.map(owner=>owner.evidence_reference).filter(path=>path?.startsWith('residency/')))];
  if(!paths.length)return [];
  const {data}=await ui.query(ui.db.from('hoa_private_attachments').select('id,object_path,display_name,uploaded_at')
    .eq('subdivision_id',id).eq('kind','residency').in('object_path',paths));
  return data;
}

async function householdPanel(ui,root,id,p) {
  const {E,db,query,rpc,field,action,makeCard,table,isAdmin,fmt,notice}=ui;
  const [owners,household,proofs,settings,affiliations]=await Promise.all([
    query(db.from('hoa_property_owners').select('*').eq('subdivision_id',id).eq('property_id',p.id).order('verified_at',{ascending:false})),
    query(db.from('hoa_household_members').select('*').eq('subdivision_id',id).eq('property_id',p.id).order('status').order('created_at')),
    query(db.from('hoa_private_attachments').select('id,object_path,display_name,uploaded_at').eq('subdivision_id',id)
      .eq('kind','owner_proof').eq('reference_id',p.id).order('uploaded_at',{ascending:false})),
    loadSettings(ui,id,p.id),
    rpc('hoa_list_tenant_affiliations',{p_subdivision:id})
  ]);
  const applicationProofs=await applicationOwnerProofs(ui,id,owners.data);
  const proofByPath=new Map([...proofs.data,...applicationProofs].map(file=>[file.object_path,file]));
  const canEdit=isAdmin()&&!p.archived_at, current=household.data.filter(x=>x.status==='current');
  const editor=E('div'), refresh=()=>householdPanel(ui,root,id,p);
  const tag=E('p',current.length+' current household member(s)'+(settings?.occupancy_limit?' · Limit '+settings.occupancy_limit:''),'muted');
  root.replaceChildren(editor,E('h3',copy("Verified property owners")));
  if(canEdit)root.append(action(copy("Verify an owner"),()=>editOwner(null,'create'),'outline'));
  if(!owners.data.length)root.append(E('p','No verified owners are recorded.','muted'));
  for(const owner of owners.data){
    const card=makeCard(owner.owner_name,words(owner.status)+' · Verified '+fmt(owner.verified_at));
    if(owner.contact_phone)card.append(E('p',owner.contact_phone,'muted'));
    card.append(E('p',owner.verification_note,'muted'));
    const proof=proofByPath.get(owner.evidence_reference);
    if(proof)card.append(privateEvidence(ui,proof));
    if(!proof&&owner.evidence_reference)card.append(E('p','Recorded evidence: '+owner.evidence_reference,'muted'));
    if(canEdit&&owner.status==='verified'){
      const buttons=E('div',null,'actions');
      buttons.append(action(copy("Edit owner"),()=>editOwner(owner,'edit'),'outline'),
        action(copy("Transfer ownership"),()=>editOwner(owner,'transfer'),'outline'),
        action(copy("Archive owner"),async()=>{
          const reason=window.prompt('Enter an ownership archive reason of at least 10 characters.');
          if(!reason?.trim()||!window.confirm('Archive this owner record?'))return;
          await rpc('hoa_save_community_owner',{p_action:'archive',p_property:p.id,p_owner:owner.id,p_revision:owner.revision,
            p_name:null,p_phone:null,p_evidence:null,p_reason:reason.trim()});
          await refresh();notice('Owner archived.');
        },'outline'));
      card.append(buttons);
    }else if(canEdit)card.append(action(copy("Restore owner"),()=>editOwner(owner,'restore'),'outline'));
    root.append(card);
  }

  function editOwner(owner,mode) {
    const card=makeCard(mode==='transfer'?'Transfer verified ownership':owner?'Update owner evidence':'Verify a property owner');
    const name=field(copy("Owner name"),{required:true,maxLength:160}), phone=field(copy("Contact number"),{type:'tel',maxLength:30});
    const currentProof=owner&&mode!=='transfer'?proofByPath.get(owner.evidence_reference):null;
    const choices=currentProof?.object_path.startsWith('residency/')?[currentProof,...proofs.data]:proofs.data;
    const evidence=field(copy("Existing ownership proof"),{tag:'select',options:[['',copy("Upload evidence")],...choices.map(f=>[f.id,f.display_name])]});
    const file=field(copy("Upload proof of ownership"),{type:'file'}), reason=field(copy("Review reason"),{tag:'textarea',required:true,maxLength:1000});
    reason.input.minLength=10;file.input.accept='.pdf,.jpg,.jpeg,.png';
    if(owner&&mode!=='transfer'){
      name.input.value=owner.owner_name;phone.input.value=owner.contact_phone||'';
      evidence.input.value=currentProof?.id||'';
    }
    const form=E('form',null,'form-grid'), submit=E('button',mode==='transfer'?copy("Confirm transfer"):copy("Save verified owner"));
    submit.type='submit';form.append(name.wrap,phone.wrap,evidence.wrap,file.wrap,reason.wrap,submit,action(copy("Cancel"),()=>editor.replaceChildren(),'secondary'));
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(submit.disabled)return;
      if(mode==='transfer'&&!window.confirm('Archive the previous owner record and verify the new owner?'))return;
      submit.disabled=true;
      try{
        let proof=evidence.input.value;
        if(file.input.files[0]){
          proof=await attachProof(ui,id,p.id,file.input.files[0]);
          const option=E('option',file.input.files[0].name);option.value=proof;evidence.input.append(option);
          evidence.input.value=proof;file.input.value='';
        }
        if(!proof)throw new Error('Select or upload proof of ownership.');
        await rpc('hoa_save_community_owner',{p_action:mode,p_property:p.id,p_owner:owner?.id||null,p_revision:owner?.revision||null,
          p_name:name.input.value.trim(),p_phone:phone.input.value.trim()||null,p_evidence:proof,p_reason:reason.input.value.trim()});
        await refresh();notice(copy("Owner record saved."));
      }catch(error){notice(error.message,true);}finally{submit.disabled=false;}
    });
    card.append(form);editor.replaceChildren(card);card.scrollIntoView({block:'nearest'});name.input.focus();
  }

  root.append(E('h3',copy("Household")),tag);
  if(canEdit){
    const primary=field(copy("Primary household contact"),{tag:'select',options:[['',copy("Choose a member")],...current.map(m=>[m.id,m.full_name])]});
    const limit=field(copy("Occupancy limit"),{type:'number'});limit.input.min='1';limit.input.max='100';limit.input.step='1';
    primary.input.value=settings?.primary_contact||'';limit.input.value=settings?.occupancy_limit??'';
    const form=E('form',null,'form-grid');
    form.append(primary.wrap,limit.wrap,action(copy("Save household settings"),async()=>{
      if(!limit.input.reportValidity())return;
      await rpc('hoa_set_community_household',{p_property:p.id,p_primary:primary.input.value||null,
        p_limit:limit.input.value?Number(limit.input.value):null,p_expected:settings?.updated_at||null});
      await refresh();notice(copy("Household settings saved."));
    }),action(copy("Add member"),()=>editMember(null),'outline'));
    root.append(form);
  }
  const memberAction=async(m,mode)=>{
    const reason=window.prompt('Enter a household change reason of at least 10 characters.');
    if(!reason?.trim())return;
    const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Manila'});
    await rpc('hoa_save_community_household_member',{p_action:mode,p_property:p.id,p_member:m.id,p_revision:m.revision,
      p_name:m.full_name,p_relationship:m.relationship,p_role:m.occupancy_role,p_membership:m.membership_id,
      p_moved_in:m.moved_in_on,p_moved_out:mode==='depart'?today:null,p_reason:reason.trim()});
    await refresh();notice('Household membership updated.');
  };
  if(household.data.length)root.append(table(['Member','Occupancy role','Relationship','Status','Actions'],household.data.map(m=>{
    const controls=E('div',null,'actions');
    if(canEdit&&m.status==='current')controls.append(action(copy("Edit"),()=>editMember(m),'outline'),
      action(copy("Record move-out"),()=>memberAction(m,'depart'),'outline'));
    if(canEdit&&m.status!=='archived')controls.append(action(copy("Archive"),()=>memberAction(m,'archive'),'outline'));
    if(canEdit&&m.status!=='current')controls.append(action(copy("Restore"),()=>memberAction(m,'restore'),'outline'));
    return [m.full_name+(settings?.primary_contact===m.id?' · Primary contact':''),words(m.occupancy_role),words(m.relationship),words(m.status),controls];
  })));
  else root.append(E('p','No household members are recorded.','muted'));
  const tenants=(affiliations||[]).filter(row=>row.property_id===p.id);
  if(tenants.length)root.append(E('h3',copy("Tenant affiliations")),table(['Tenant','Status','Move-in','Move-out'],
    tenants.map(t=>[t.tenant_name,words(t.status),t.move_in_date||'—',t.move_out_date||'—'])));
  root.append(propertyPanel(ui,'Ownership and household history',async view=>{
    const [o,h]=await Promise.all([
      query(db.from('hoa_property_owner_history').select('action,reason,created_at,owner_id').eq('subdivision_id',id)
        .in('owner_id',owners.data.map(v=>v.id)).order('created_at',{ascending:false}).limit(100)),
      query(db.from('hoa_household_member_history').select('action,reason,created_at,member_id').eq('subdivision_id',id)
        .in('member_id',household.data.map(v=>v.id)).order('created_at',{ascending:false}).limit(100))
    ]);
    view.replaceChildren(table(['Record','Action','Reason','When'],
      [...o.data.map(x=>['Owner',x]),...h.data.map(x=>['Household member',x])].sort((a,b)=>b[1].created_at.localeCompare(a[1].created_at))
        .map(([kind,entry])=>[kind,words(entry.action),entry.reason,fmt(entry.created_at)])));
  }));

  function editMember(member) {
    const card=makeCard(member?'Edit household member':'Add household member');
    const name=field(copy("Full name"),{required:true,maxLength:160}), role=field(copy("Occupancy role"),{tag:'select',options:roles.map(x=>[x,words(x)])});
    const relationship=field(copy("Relationship"),{tag:'select',options:relationships.map(x=>[x,words(x)])});
    const move=field(copy("Move-in date"),{type:'date'}), reason=field(copy("Reason"),{tag:'textarea',required:true,maxLength:1000});
    reason.input.minLength=10;
    name.input.value=member?.full_name||'';role.input.value=member?.occupancy_role||'other';
    relationship.input.value=member?.relationship||'other_occupant';move.input.value=member?.moved_in_on||'';
    const form=E('form',null,'form-grid'),save=E('button',copy("Save household member"));save.type='submit';
    form.append(name.wrap,role.wrap,relationship.wrap,move.wrap,reason.wrap,save,action(copy("Cancel"),()=>editor.replaceChildren(),'outline'));
    form.addEventListener('submit',async event=>{
      event.preventDefault();save.disabled=true;
      try{
        await rpc('hoa_save_community_household_member',{p_action:member?'edit':'create',p_property:p.id,p_member:member?.id||null,
          p_revision:member?.revision||null,p_name:name.input.value.trim(),p_relationship:relationship.input.value,p_role:role.input.value,
          p_membership:member?.membership_id||null,p_moved_in:move.input.value||null,p_moved_out:null,p_reason:reason.input.value.trim()});
        await refresh();notice(copy("Household member saved."));
      }catch(error){notice(error.message,true);}finally{save.disabled=false;}
    });
    card.append(form);editor.replaceChildren(card);card.scrollIntoView({block:'nearest'});name.input.focus();
  }
}

export async function renderCommunityProperties(ui,root,id,phases,reopen) {
  const {E,db,rpc,query,field,action,table,detailPanel,makeCard,fmt,isAdmin,notice}=ui;
  const search=field(copy("Search properties"),{type:'search',placeholder:copy("Block, lot, or phase")});
  const lifecycle=field('Lifecycle',{tag:'select',options:[['active',copy("Active")],['archived',copy("Archived")],['',copy("All properties")]]});
  const phase=field('Phase',{tag:'select',options:[['',copy("All phases")],...phases.map(x=>[x.id,x.name])]});
  const sort=field(copy("Sort properties"),{tag:'select',options:[['','Block'],['lot','Lot'],['occupancy',copy("Occupancy")]]});
  const order=field(copy("Direction"),{tag:'select',options:[['asc',copy("Ascending")],['desc',copy("Descending")]]});
  const view=field(copy("List view"),{tag:'select',options:[['cards',copy("Cards")],['table',copy("Table")]]});
  view.input.value=localStorage.getItem('ll-community-property-view')||'cards';
  view.input.addEventListener('change',()=>localStorage.setItem('ll-community-property-view',view.input.value));
  function label(p){return 'Block '+p.block+', Lot '+p.lot;}
  async function lifecycleAction(p,mode){
    const reason=window.prompt('Enter a reason to '+mode+' '+label(p)+' (at least 10 characters).');
    if(!reason?.trim()||!window.confirm(words(mode)+' '+label(p)+'?'))return;
    await rpc('hoa_change_property_lifecycle',{p_property:p.id,p_action:mode,p_expected_revision:p.lifecycle_revision,p_reason:reason.trim()});
    await reopen();notice('Property '+(mode==='archive'?'archived.':'restored.'));
  }
  const list=communityPage(ui,root,{
    filters:[{...search,key:'q'},{...lifecycle,key:'lifecycle'},{...phase,key:'phase'},{...sort,key:'sort'},{...order,key:'direction'},{...view,key:'view'}],stateKey:'properties',noun:'properties',
    load:page=>rpc('hoa_community_property_page',{p_subdivision:id,p_search:search.input.value||null,
      p_lifecycle:lifecycle.input.value||null,p_phase:phase.input.value||null,p_sort:sort.input.value||null,p_page:page,p_direction:order.input.value}),
    render:async(target,data)=>{
      if(view.input.value==='table'){
        target.append(table(['Property','Phase','Occupancy','Status','Actions'],data.rows.map(p=>[
          label(p),p.phase||'—',words(p.occupancy),p.archived_at?'Archived':'Active',action(copy("Open property"),()=>viewProperty(p),'outline')
        ])));
        return;
      }
      const coverPaths=data.rows.map(p=>p.cover_path).filter(Boolean);
      const {data:links}=coverPaths.length?await db.storage.from('hoa-upload-approved').createSignedUrls(coverPaths,90):{data:[]};
      const covers=new Map((links||[]).map(l=>[l.path,l.signedUrl]));
      const grid=E('div',null,'community-property-grid');
      for(const p of data.rows){
        const card=makeCard(label(p),[p.phase,words(p.occupancy),p.archived_at?'Archived':'Active'].filter(Boolean).join(' · '));
        if(covers.has(p.cover_path)){
          const img=E('img',null,'community-property-cover');img.src=covers.get(p.cover_path);img.alt='Property photo for '+label(p);
          img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';card.prepend(img);
        }
        card.append(action(copy("Open property"),()=>viewProperty(p),'outline'));grid.append(card);
      }
      target.append(grid);
    }
  });

  function viewProperty(p) {
    const archived=Boolean(p.archived_at), canEdit=isAdmin()&&!archived;
    const overview=makeCard(label(p),[p.phase,words(p.occupancy),archived?'Archived':'Active'].filter(Boolean).join(' · '));
    const back=action(copy("Back to properties"),reopen,'outline');
    root.replaceChildren(back,E('h2',label(p)),overview);
    if(isAdmin())overview.append(action(archived?copy("Restore property"):copy("Archive property"),()=>lifecycleAction(p,archived?'restore':'archive'),archived?'outline':'danger'));
    overview.append(detailPanel('Property details',[['Phase',p.phase||'—'],['Occupancy',words(p.occupancy)],['Archived',fmt(p.archived_at)]]));
    if(canEdit){
      const occupancy=field(copy("Occupancy status"),{tag:'select',options:[['unverified',copy("Unverified")],['occupied',copy("Occupied")],['vacant',copy("Vacant")]]});
      occupancy.input.value=p.occupancy;
      const reason=field('Occupancy review reason',{required:true,maxLength:2000});reason.input.minLength=10;
      overview.append(propertyPanel(ui,'Change verified occupancy',async target=>{
        target.replaceChildren(occupancy.wrap,reason.wrap,action(copy("Save occupancy"),async()=>{
          if(!reason.input.reportValidity())return;
          await rpc('hoa_change_occupancy_checked',{p_property:p.id,p_status:occupancy.input.value,
            p_expected_updated_at:p.occupancy_updated_at,p_reason:reason.input.value.trim()});
          p.occupancy=occupancy.input.value;
          const updated=await query(db.from('hoa_property_occupancy').select('updated_at').eq('property_id',p.id));
          p.occupancy_updated_at=updated.data[0]?.updated_at||null;
          viewProperty(p);notice(copy("Occupancy updated."));
        },'outline'));
      }));
    }
    root.append(propertyPanel(ui,'Owners and household',target=>householdPanel(ui,target,id,p)));
    root.append(propertyPanel(ui,'Photos and location',async target=>{
      const location=await loadSettings(ui,id,p.id);
      const {propertyLocation}=await import('./community-property-map.js');
      const map=propertyLocation(ui,location,canEdit?url=>rpc('hoa_save_property_maps_url',{
        p_property:p.id,p_url:url,
      }):null);
      const panel=propertyPhotoPanel({
        E,action,db,rpc,notice,openApprovedImage:ui.openApprovedImage,isAdmin:isAdmin(),
        listPhotos:()=>rpc('hoa_list_property_photos',{p_subdivision_id:id,p_property_id:p.id}),
        loadGallery:()=>loadSettings(ui,id,p.id),
        saveGallery:(cover,order,expected)=>rpc('hoa_set_community_property_gallery',{
          p_property:p.id,p_cover:cover,p_order:order,p_expected:expected
        })
      },id,p);
      target.replaceChildren(panel,map);
    }));
    root.append(propertyPanel(ui,'Documents and payments',async target=>{
      const [proofs,owners]=await Promise.all([
        query(db.from('hoa_private_attachments').select('object_path,display_name,uploaded_at')
          .eq('subdivision_id',id).eq('kind','owner_proof').eq('reference_id',p.id).order('uploaded_at',{ascending:false})),
        query(db.from('hoa_property_owners').select('evidence_reference')
          .eq('subdivision_id',id).eq('property_id',p.id).eq('status','verified')),
      ]);
      const files=[...proofs.data,...await applicationOwnerProofs(ui,id,owners.data)];
      target.replaceChildren(E('h3',copy("Ownership proof")),...files.map(file=>privateEvidence(ui,file)));
      if(!files.length)target.append(E('p',copy("No ownership proof is linked."),'muted'));
      await renderCommunityReceipts(ui,target,id,p.id);
    }));
    root.append(propertyPanel(ui,'Corrections and archive history',async target=>{
      const [corrections,history]=await Promise.all([
        query(db.from('hoa_property_address_history').select('old_block,old_lot,new_block,new_lot,reason,created_at')
          .eq('subdivision_id',id).eq('property_id',p.id).order('created_at',{ascending:false}).limit(100)),
        query(db.from('hoa_property_lifecycle_history').select('action,reason,actor_id,created_at')
          .eq('subdivision_id',id).eq('property_id',p.id).order('created_at',{ascending:false}).limit(100))
      ]);
      target.replaceChildren(E('h3',copy("Address changes")),table(['Previous','Corrected','Reason','When'],corrections.data.map(c=>[
        'Block '+c.old_block+', Lot '+c.old_lot,'Block '+c.new_block+', Lot '+c.new_lot,c.reason,fmt(c.created_at)
      ])),E('h3',copy("Archive and restore")),table(['Action','Reason','When'],history.data.map(h=>[words(h.action),h.reason,fmt(h.created_at)])));
      if(canEdit)target.append(action('Open resident correction requests',()=>ui.openTab('members'),'outline'));
    }));
  }
  await list.refresh();
}
