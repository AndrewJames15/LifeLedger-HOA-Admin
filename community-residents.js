import { copy, writeCopy } from './language.js';
import { communityPage, csvText, downloadFile, words } from './community-list.js';
import { appendResidentProfile } from './resident-profile-detail.js';
import { sectionActionGroup } from './section-actions.js';

export function privateEvidence(ui,file,label=file.display_name) {
  const { E,action,db,fmt }=ui;
  const block=E('div',null,'community-evidence card');
  const extension=String(file.object_path||'').split('.').pop().toLowerCase();
  const mime={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}[extension];
  const preview=E('div');
  async function fileUrl(download=false){
    const options=download?{download:label}:undefined;
    const {data,error}=await db.storage.from('hoa-private').createSignedUrl(file.object_path,60,options);
    if(error||!data?.signedUrl)throw new Error('The private file is unavailable. Refresh your access and try again.');
    return data.signedUrl;
  }
  const buttons=E('div',null,'actions');
  buttons.append(action(copy("Download"),async()=>{
    const href=await fileUrl(true);
    const link=E('a');
    link.href=href;link.referrerPolicy='no-referrer';link.rel='noopener noreferrer';link.click();
  },'outline'));
  if(mime){
    const open=E('button',copy("Preview"),'outline');
    open.type='button';open.setAttribute('aria-expanded','false');
    open.addEventListener('click',async()=>{
      if(preview.childElementCount){
        preview.replaceChildren();writeCopy(open,copy("Preview"));open.setAttribute('aria-expanded','false');
        return;
      }
      open.disabled=true;open.setAttribute('aria-busy','true');
      try{
        const src=await fileUrl();
        if(!preview.isConnected)return;
        const element=E(mime==='application/pdf'?'iframe':'img',null,'community-file-preview');
        element.referrerPolicy='no-referrer';
        if(mime==='application/pdf'){element.title=label;element.setAttribute('sandbox','allow-same-origin');}
        else element.alt=label;
        element.src=src;preview.append(element);
        writeCopy(open,copy("Hide preview"));open.setAttribute('aria-expanded','true');
      }catch(error){ui.notice(error.message,true);}
      finally{open.disabled=false;open.removeAttribute('aria-busy');}
    });
    buttons.prepend(open);
  }
  block.append(E('strong',label),E('p','Uploaded '+fmt(file.uploaded_at),'muted'),buttons,preview);
  return block;
}

function lazyDetails(ui,label,load) {
  const panel=ui.E('details'), body=ui.E('div');
  panel.append(ui.E('summary',label),body);
  let requested=false;
  panel.addEventListener('toggle',async()=>{
    if(!panel.open||requested)return;
    requested=true;
    body.replaceChildren(ui.E('p',copy("Loading…"),'muted'));
    try{await load(body);}
    catch(error){
      body.replaceChildren(ui.E('p',error.message,'error'),ui.action(copy("Retry"),async()=>{
        await load(body);requested=true;
      },'outline'));
    }
  });
  return panel;
}

async function residencyFiles(ui,subdivision,membership) {
  const {data}=await ui.query(ui.db.from('hoa_private_attachments').select('id,display_name,object_path,uploaded_at')
    .eq('subdivision_id',subdivision).eq('kind','residency').eq('reference_id',membership).order('uploaded_at',{ascending:false}));
  return data;
}

function ownerApprovalPanel(ui,subdivision,applicant,refresh) {
  const {E,field,rpc,notice}=ui;
  return lazyDetails(ui,copy("Approve as property owner"),async body=>{
    const files=(await residencyFiles(ui,subdivision,applicant.id))
      .filter(file=>!file.object_path.split('/').pop().startsWith('photo-id-'));
    if(!files.length){
      body.replaceChildren(E('p',copy("Ask the applicant to upload a deed, title, or other accepted ownership document."),'muted'));
      return;
    }

    const evidence=field(copy("Ownership document"),{tag:'select',required:true,
      options:[['',copy("Choose ownership proof")],...files.map(file=>[file.id,file.display_name])]});
    const note=field(copy("Review reason"),{tag:'textarea',required:true,maxLength:1000});
    note.input.minLength=10;
    const preview=E('div');
    evidence.input.addEventListener('change',()=>{
      const selected=files.find(file=>file.id===evidence.input.value);
      preview.replaceChildren(...(selected?[privateEvidence(ui,selected)]:[]));
    });
    const form=E('form',null,'form-grid');
    const submit=E('button',copy("Approve and record owner"));
    submit.type='submit';
    form.append(evidence.wrap,note.wrap,submit);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(submit.disabled||!form.reportValidity())return;
      submit.disabled=true;
      try{
        await rpc('hoa_approve_resident_as_owner',{
          p_membership:applicant.id,p_property:applicant.property_id,p_evidence:evidence.input.value,
          p_verification_note:note.input.value.trim(),
        });
        await refresh();
        notice(copy("Residency approved. Owner recorded on the property."));
      }catch(error){notice(error.message,true);}
      finally{submit.disabled=false;}
    });
    body.replaceChildren(E('p',copy("Choose the document that confirms this applicant owns the linked property."),'muted'),form,preview);
  });
}

const statusOptions=[['','All statuses'],['pending','Pending'],['active','Active'],['rejected','Rejected'],['suspended','Suspended']];

function residentHistory(ui,id) {
  const {E,field,rpc,table,fmt}=ui;
  const panel=lazyDetails(ui,'Verification history',async body=>{
    const search=field(copy("Search history"),{type:'search'});
    const status=field(copy("Decision"),{tag:'select',options:statusOptions});
    const reviewer=field(copy("Reviewer"),{tag:'select',options:[['',copy("All reviewers")]]});
    const from=field(copy("Reviewed from"),{type:'date'}), to=field(copy("Reviewed through"),{type:'date'});
    const file=field(copy("Evidence type"),{tag:'select',options:[['',copy("All evidence")],['pdf','PDF'],['image',copy("Image")],['other',copy("Other")]]});
    const sort=field(copy("Sort history"),{tag:'select',options:[['',copy("Latest reviewed")],['oldest',copy("Oldest reviewed")],['submitted',copy("Latest submitted")],['name',copy("Resident")],['status',copy("Decision")]]});
    const staff=await ui.query(ui.db.from('hoa_memberships').select('user_id,full_name,role')
      .eq('subdivision_id',id).in('role',['admin','secretary']).order('full_name'));
    for(const item of new Map(staff.data.map(row=>[row.user_id,row])).values()){
      const o=E('option',item.full_name||words(item.role)+' '+item.user_id.slice(0,8));o.value=item.user_id;reviewer.input.append(o);
    }
    const args=()=>({
      p_subdivision:id,p_search:search.input.value||null,p_status:status.input.value||null,
      p_reviewer:reviewer.input.value||null,p_from:from.input.value||null,p_to:to.input.value||null,
      p_file:file.input.value||null,p_sort:sort.input.value||null
    });
    const values=r=>[r.resident,r.email,r.property,fmt(r.applied_at),fmt(r.created_at),r.previous_status,
      r.new_status,r.reviewer||'Archived staff record',r.reason,(r.file_types||[]).join(', ')];
    const columns=['Resident','Email','Property','Submitted','Reviewed','Previous status','Decision','Reviewer','Reason','Evidence types'];
    const exportButton=ui.action(copy("Export filtered CSV"),async()=>{
      const filters=args();
      const first=await rpc('hoa_community_verification_history',{...filters,p_page:0});
      const records=[...first.rows];
      for(let page=1;page*25<first.total;page++){
        const data=await rpc('hoa_community_verification_history',{...filters,p_page:page,p_as_of:first.as_of});
        records.push(...data.rows);
      }
      downloadFile(new Blob(['\uFEFF'+csvText([columns,...records.map(values)])],{type:'text/csv;charset=utf-8'}),'hoa-verification-history.csv');
    },'outline');
    body.replaceChildren(exportButton);
    await communityPage(ui,body,{
      filters:[search,status,reviewer,from,to,file,sort],noun:'decisions',
      load:page=>rpc('hoa_community_verification_history',{...args(),p_page:page}),
      render:(target,data)=>target.append(table(columns,data.rows.map(values)))
    }).refresh();
  });
  return panel;
}

const requestKinds={verification_evidence:'Verification evidence',resident_profile:'Resident profile correction',property_address:'Property address correction'};

export function communityRequestCard(ui,row,id,refresh) {
  const {E,makeCard,field,rpc,query,db,action,fmt,detailPanel,notice}=ui;
  const card=makeCard(requestKinds[row.kind],words(row.status)+' · '+fmt(row.submitted_at));
  card.append(E('p',row.reason));
  if(row.staff_note)card.append(E('p',row.staff_note,'muted'));
  const keys=row.kind==='resident_profile'?[['full_name','Name'],['phone','Contact number']]
    :row.kind==='property_address'?[['block','Block'],['lot','Lot']]:[];
  if(keys.length)card.append(ui.table(['Field','Current at submission','Requested'],
    keys.map(([key,label])=>[label,row.before_values[key]??'—',row.proposed_values[key]??'—'])));
  card.append(lazyDetails(ui,'Supporting files and decisions',async target=>{
    const [files,history]=await Promise.all([
      query(db.from('hoa_private_attachments').select('display_name,object_path,uploaded_at')
        .eq('subdivision_id',id).eq('kind','community_request').eq('reference_id',row.id).order('uploaded_at')),
      query(db.from('hoa_community_request_history').select('actor_id,action,reason,occurred_at')
        .eq('request_id',row.id).order('occurred_at'))
    ]);
    target.replaceChildren(...files.data.map(file=>privateEvidence(ui,file)));
    if(!files.data.length)target.append(E('p',copy("No supporting files yet."),'muted'));
    target.append(detailPanel('Decision history',history.data.map(h=>[
      words(h.action)+' · '+fmt(h.occurred_at),h.reason
    ])));
  }));
  if(!['needs_info','submitted'].includes(row.status))return card;
  const reason=field(copy("Decision note"),{tag:'textarea',required:true,maxLength:1000});
  reason.input.minLength=10;
  const controls=E('div',null,'actions');
  const location=E('div');
  let mapInputs;
  function review(mode,label,kind='outline') {
    return action(label,async()=>{
      if(!reason.input.reportValidity())return;
      const point=mapInputs?.values();
      await rpc('hoa_review_community_request',{p_request:row.id,p_action:mode,p_note:reason.input.value.trim(),
        ...(mode==='approve'&&point?point:{})});
      await refresh();notice(copy("Request updated."));
    },kind);
  }
  if(row.kind==='property_address'&&ui.isAdmin()){
    card.append(action(copy("Review corrected location"),async()=>{
      if(mapInputs){location.querySelector('input')?.focus();return;}
      const {propertyMapInputs}=await import('./community-property-map.js');
      mapInputs=propertyMapInputs(ui,null);
      location.append(E('p','Confirm a new pin after checking the corrected block and lot. Leaving the coordinates blank clears the previous pin.','muted'),mapInputs.root);
    },'outline'));
  }
  if(row.status==='submitted'&&(row.kind==='verification_evidence'||ui.isAdmin())){
    controls.append(review('approve',row.kind==='verification_evidence'?'Accept evidence':'Approve','primary'));
  }
  controls.append(review('needs_info','Request more information'),review('reject','Reject','danger'));
  card.append(reason.wrap,location,controls);
  return card;
}

export async function renderCommunityResidents(ui,root,id) {
  const {E,db,query,rpc,field,fmt,makeCard,action,detailPanel,notice,isAdmin}=ui;
  const requestBadge=E('span',null,'hoa-section-action-badge');
  requestBadge.hidden=true;
  async function refreshRequestBadge(){
    try{
      const {count}=await query(db.from('hoa_community_requests').select('id',{head:true,count:'exact'})
        .eq('subdivision_id',id).in('status',['submitted','needs_info']));
      requestBadge.textContent=count>0?count+' pending':'';
      requestBadge.hidden=!(count>0);
    }catch{requestBadge.hidden=true;}
  }
  const queue=lazyDetails(ui,'Community requests',async target=>{
    const status=field(copy("Request status"),{tag:'select',options:[['',copy("All requests")],['submitted',copy("Submitted")],['needs_info',copy("Needs information")],['approved',copy("Approved")],['rejected',copy("Rejected")]]});
    const kind=field(copy("Request type"),{tag:'select',options:[['',copy("All types")],...Object.entries(requestKinds)]});
    const requests=communityPage(ui,target,{
      filters:[status,kind],noun:'community requests',
      load:async page=>{
        let q=db.from('hoa_community_requests').select('*,hoa_memberships(full_name)',{count:'exact'}).eq('subdivision_id',id)
          .order('submitted_at',{ascending:false}).order('id',{ascending:false}).range(page*25,page*25+24);
        if(status.input.value)q=q.eq('status',status.input.value);
        if(kind.input.value)q=q.eq('kind',kind.input.value);
        const {data,count}=await query(q);
        return {rows:data,total:count||0};
      },
      render:(out,data)=>out.append(...data.rows.map(row=>{
        const c=communityRequestCard(ui,row,id,()=>Promise.all([requests.refresh(),refreshRequestBadge()]));
        c.prepend(E('p',row.hoa_memberships?.full_name||copy("Resident"),'muted'));
        return c;
      }))
    });
    target.firstElementChild?.classList.contains('muted')&&target.firstElementChild.remove();
    await requests.refresh();
  });
  root.append(sectionActionGroup(E,[
    {label:'Community Requests',icon:'file',panel:queue,badge:requestBadge},
    {label:'Verification History',icon:'check',panel:residentHistory(ui,id)},
  ]));
  refreshRequestBadge();
  const search=field(copy("Search residents"),{type:'search',placeholder:copy("Name, email, phone, or property")});
  const status=field(copy("Resident status"),{tag:'select',options:statusOptions});
  const sort=field(copy("Sort residents"),{tag:'select',options:[['',copy("Newest application")],['oldest',copy("Oldest application")],['name',copy("Resident name")],['status',copy("Status")],['property',copy("Property")]]});
  const list=communityPage(ui,root,{
    filters:[{...search,key:'q'},{...status,key:'status'},{...sort,key:'sort'}],stateKey:'residents',noun:'residents',
    load:page=>rpc('hoa_community_resident_page',{p_subdivision:id,p_search:search.input.value||null,
      p_status:status.input.value||null,p_sort:sort.input.value||null,p_page:page}),
    render:(target,data)=>{
      for(const r of data.rows){
        const card=makeCard(r.full_name||'Unnamed applicant',r.property_label);
        card.append(E('p',words(r.status)+' · Applied '+fmt(r.created_at),'muted'));
        const review=async(next,method)=>{
          if(next==='active'&&!window.confirm('Confirm the resident belongs to the selected active property.'))return;
          const note=window.prompt('Enter the review reason or evidence checked (at least 10 characters).');
          if(!note?.trim())return;
          const fields=method==='hoa_review_resident'?{p_membership:r.id,p_status:next,p_verification_note:note.trim()}
            :{p_membership:r.id,p_reason:note.trim()};
          await rpc(method,fields);
          await list.refresh();notice(copy("Resident status updated."));
        };
        const details=lazyDetails(ui,'Resident details and verification files',async out=>{
          const [files,photos,requests]=await Promise.all([
            residencyFiles(ui,id,r.id),
            rpc('hoa_list_resident_profile_photos',{p_subdivision_id:id,p_membership_id:r.id}),
            query(db.from('hoa_community_requests').select('*').eq('subdivision_id',id).eq('membership_id',r.id).order('submitted_at',{ascending:false}).limit(50))
          ]);
          out.replaceChildren(detailPanel('Membership information',[
            ['Name',r.full_name||'Not supplied'],['Email',r.email||'Not supplied'],['Phone',r.phone||'Not supplied'],
            ['Property',r.property_label],['Status',words(r.status)],['Applied',fmt(r.created_at)],
            ['Reviewed',fmt(r.reviewed_at)],['Verification note',r.verification_note||'—']
          ]));
          if(r.archived_at)out.append(E('p','Restore the linked property before approving verification.','warning'));
          if(files.length)out.append(...files.map(file=>privateEvidence(ui,file)));
          else out.append(E('p','No residency evidence has been uploaded.','muted'));
          await ui.renderSecurePhotoReview(out,photos,{admin:isAdmin()});
          if(requests.data.length)out.append(...requests.data.map(row=>communityRequestCard(ui,row,id,list.refresh)));
          appendResidentProfile(ui,out,id,r);
        });
        card.append(details);
        const controls=E('div',null,'actions');
        if(r.status==='pending'){
          const approve=action(copy("Approve residency"),()=>review('active','hoa_review_resident'));approve.disabled=Boolean(r.archived_at);
          controls.append(approve,action(copy("Reject"),()=>review('rejected','hoa_review_resident'),'danger'),
            action(copy("Request more info"),async()=>{
              const reason=window.prompt('Tell the resident what evidence is required (at least 10 characters).');
              if(!reason?.trim())return;
              await rpc('hoa_open_community_request',{p_membership:r.id,p_kind:'verification_evidence',p_reason:reason.trim()});
              await list.refresh();notice(copy("Evidence request sent."));
            },'outline'));
        }
        if(r.status==='rejected')controls.append(action(copy("Reconsider"),()=>review('pending','hoa_reconsider_resident'),'outline'));
        if(r.status==='active'&&isAdmin())controls.append(action(copy("Suspend verification"),()=>review('suspended','hoa_revoke_resident_verification'),'danger'));
        if(r.status==='suspended'&&isAdmin())controls.append(action(copy("Reactivate verification"),()=>review('active','hoa_reactivate_resident'),'outline'));
        if(controls.childElementCount)card.append(controls);
        if(r.status==='pending'&&isAdmin()&&r.property_id&&!r.archived_at){
          card.append(ownerApprovalPanel(ui,id,r,list.refresh));
        }
        target.append(card);
      }
    }
  });
  await list.refresh();
}
