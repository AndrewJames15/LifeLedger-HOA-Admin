import { copy, writeCopy } from './language.js';
import { communityPage, words } from './community-list.js';

const groups = [
  { label: 'Household members', table: 'hoa_household_members', link: 'property_id', date: 'created_at',
    columns: [['full_name','Name'],['occupancy_role','Role'],['relationship','Relationship'],['status','Status'],['moved_in_on','Moved in'],['moved_out_on','Moved out']] },
  { label: 'Property ownership', table: 'hoa_property_owners', link: 'property_id', date: 'verified_at',
    columns: [['owner_name','Owner'],['status','Status'],['verified_at','Verified'],['verification_note','Review note']] },
  { label: 'Registered vehicles', table: 'hoa_vehicles', link: 'resident_id', date: 'created_at',
    columns: [['plate_number','Plate'],['make','Make'],['model','Model'],['status','Status'],['payment_status','Sticker payment']] },
  { label: 'Household dues', table: 'hoa_charges', link: 'property_id', date: 'due_date',
    columns: [['amount','Amount'],['due_date','Due date'],['status','Status']] },
  { label: 'Resident payment claims', table: 'hoa_payment_claims', link: 'submitted_by', date: 'created_at',
    columns: [['reference','Reference'],['created_at','Submitted'],['status','Status'],['review_note','Review note']] },
  { label: 'Document requests', table: 'hoa_document_requests', link: 'resident_id', date: 'created_at',
    columns: [['purpose','Purpose'],['created_at','Submitted'],['status','Status'],['staff_note','Staff note']] },
  { label: 'Maintenance and complaints', table: 'hoa_service_tickets', link: 'resident_id', date: 'created_at',
    columns: [['title','Request'],['category','Category'],['status','Status'],['priority','Priority'],['updated_at','Updated'],['staff_note','Staff note']] },
];

function show(ui, key, value) {
  if (value == null || value === '') return '—';
  if (key.endsWith('_at')) return ui.fmt(value);
  if (key === 'amount') return ui.money(value);
  if (key.endsWith('status') || key === 'occupancy_role') return words(value);
  return value;
}

export function appendResidentProfile(ui, target, scope, resident) {
  const { E, query, db, table } = ui;
  const property = E('details',null,'card');
  const propertyContent = E('div');
  property.append(E('summary',copy("Property and occupancy")),propertyContent);
  let loading = false;
  property.addEventListener('toggle', async () => {
    if (!property.open || loading) return;
    loading = true;
    writeCopy(propertyContent,copy("Loading property…"));
    try {
      const [occupancy, settings, affiliations] = await Promise.all([
        query(db.from('hoa_property_occupancy').select('occupancy_status,updated_at')
          .eq('subdivision_id',scope).eq('property_id',resident.property_id)),
        query(db.from('hoa_community_property_settings').select('latitude,longitude,google_maps_url')
          .eq('subdivision_id',scope).eq('property_id',resident.property_id)),
        ui.rpc('hoa_list_tenant_affiliations',{p_subdivision:scope}),
      ]);
      const record=occupancy.data[0];
      const { propertyLocation }=await import('./community-property-map.js');
      propertyContent.replaceChildren(ui.detailPanel('Linked property',[
        ['Address',resident.property_label],['Occupancy',words(record?.occupancy_status)||'Unverified'],
        ['Occupancy updated',ui.fmt(record?.updated_at)]
      ]),propertyLocation(ui,settings.data[0]),
      E('h4',copy("Owner and tenant affiliations")),
      table(['Owner','Tenant','Status','Lease start','Lease end'],
        (affiliations||[]).filter(item=>item.property_id===resident.property_id)
          .map(item=>[item.owner_name,item.tenant_name,words(item.status),item.lease_start,item.lease_end||'—'])));
    } catch (error) {
      propertyContent.textContent = error.message;
      loading = false;
    }
  });
  target.append(property);

  for (const group of groups) {
    const detail = E('details',null,'card');
    detail.append(E('summary',group.label));
    detail.addEventListener('toggle', () => {
      if (!detail.open || detail.querySelector('.community-results')) return;
      const keys = group.columns.map(([key])=>key);
      const value = group.link === 'property_id' ? resident.property_id : resident.user_id;
      const pager = communityPage(ui,detail,{
        load:async page=>{
          const { data,count }=await query(db.from(group.table).select(keys.join(','),{count:'exact'})
            .eq('subdivision_id',scope).eq(group.link,value)
            .order(group.date,{ascending:false}).order('id').range(page*25,page*25+24));
          return {rows:data,total:count??0};
        },
        render:(out,{rows})=>out.append(table(group.columns.map(([,label])=>label),rows.map(row=>keys.map(key=>show(ui,key,row[key]))))),
      });
      pager.refresh();
    });
    target.append(detail);
  }
}
