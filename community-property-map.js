import { copy, copyAttribute } from './language.js';
import * as config from './config.js';
import { GOOGLE_MAPS_URL_MAX, coordinatesMapsUrl, googleMapsLink, readGoogleMapsUrl } from './google-maps.js';

export function propertyLocation(ui, location, save) {
  const { E, action, field } = ui;
  const root = E('div', null, 'community-location');
  const view = E('div');
  const fallback = coordinatesMapsUrl(location?.latitude, location?.longitude);
  function show(url) {
    const link = googleMapsLink(E, url) || googleMapsLink(E, fallback);
    view.replaceChildren(link || E('p', copy("No map location has been saved."), 'muted'));
  }
  show(location?.google_maps_url);
  root.append(view);
  if (save) {
    const { wrap, input } = field(copy("Google Maps link"), {
      type: 'url', maxLength: GOOGLE_MAPS_URL_MAX, placeholder: 'https://maps.app.goo.gl/…',
    });
    input.value = location?.google_maps_url || '';
    const controls = E('div', null, 'actions');
    controls.append(action(copy("Save location"), async () => {
      if (!input.reportValidity()) return;
      const url = readGoogleMapsUrl(input.value);
      await save(url);
      show(url);
      ui.notice(copy("Property location saved."));
    }, 'outline'));
    root.append(wrap, E('p', 'In Google Maps, choose Share and copy the link.', 'muted'), controls);
  }
  return root;
}

let loading;
function googleMaps() {
  if(window.google?.maps?.importLibrary)return Promise.resolve(window.google.maps);
  if(!config.GOOGLE_MAPS_WEB_KEY)return Promise.reject(new Error('A restricted Maps web key is required for the map.'));
  if(!loading){
    loading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      const timeout=setTimeout(()=>finish(new Error('Google Maps took too long to load.')),15000);
      function finish(error){
        clearTimeout(timeout);
        delete window.lifeLedgerLoadPropertyMaps;
        if(error){script.remove();reject(error);}else resolve(window.google.maps);
      }
      window.lifeLedgerLoadPropertyMaps=()=>finish(null);
      script.onerror=()=>finish(new Error('Google Maps could not load.'));
      const url=new URL('https://maps.googleapis.com/maps/api/js');
      url.search=new URLSearchParams({key:config.GOOGLE_MAPS_WEB_KEY,loading:'async',v:'quarterly',callback:'lifeLedgerLoadPropertyMaps'});
      script.src=url.href;script.async=true;script.referrerPolicy='strict-origin-when-cross-origin';
      document.head.append(script);
    }).catch(error=>{loading=null;throw error;});
  }
  return loading;
}

export function propertyMapInputs(ui,location,{readOnly=false}={}) {
  const { E,field,action }=ui;
  const root=E('div',null,'stack community-location');
  const fields=E('div',null,'form-grid');
  const lat=field('Latitude',{type:'number'}), lng=field('Longitude',{type:'number'});
  lat.input.min='-90';lat.input.max='90';lng.input.min='-180';lng.input.max='180';
  lat.input.step=lng.input.step='any';
  lat.input.value=location?.latitude??'';lng.input.value=location?.longitude??'';
  lat.input.readOnly=lng.input.readOnly=readOnly;
  fields.append(lat.wrap,lng.wrap);
  root.append(fields);
  let placeId=location?.google_place_id||null;
  const values=()=>{
    const latitude=lat.input.value===''?null:Number(lat.input.value);
    const longitude=lng.input.value===''?null:Number(lng.input.value);
    if((latitude===null)!==(longitude===null)||!lat.input.checkValidity()||!lng.input.checkValidity()){
      throw new Error('Enter both valid coordinates or clear both fields.');
    }
    return {p_latitude:latitude,p_longitude:longitude,p_place:placeId};
  };
  if(config.GOOGLE_MAPS_WEB_KEY){
    const tools=E('div',null,'stack');
    const open=action(copy("Open property map"),async()=>{
      const maps=await googleMaps();
      const [{Map},{AdvancedMarkerElement}]=await Promise.all([maps.importLibrary('maps'),maps.importLibrary('marker')]);
      if(!tools.isConnected)return;
      const point=values(), hasPin=point.p_latitude!=null;
      const center=hasPin?{lat:point.p_latitude,lng:point.p_longitude}:{lat:14.6,lng:120.98};
      const canvas=E('div',null,'community-map');
      copyAttribute(canvas,"aria-label","Location map");
      tools.replaceChildren(canvas);
      const map=new Map(canvas,{center,zoom:hasPin?17:11,mapId:config.GOOGLE_MAPS_MAP_ID||'DEMO_MAP_ID',streetViewControl:false});
      const marker=new AdvancedMarkerElement({position:hasPin?center:null,map,gmpDraggable:!readOnly,title:'Property pin'});
      if(readOnly)return;
      const move=point=>{
        const location=point.toJSON?.()||point;
        lat.input.value=location.lat;
        lng.input.value=location.lng;
        marker.position=location;
      };
      map.addListener('click',event=>{if(event.latLng)move(event.latLng);});
      marker.addListener('dragend',()=>{if(marker.position)move(marker.position);});
      const { PlaceAutocompleteElement }=await maps.importLibrary('places');
      if(!canvas.isConnected)return;
      const search=new PlaceAutocompleteElement({includedRegionCodes:['ph']});
      copyAttribute(search,"aria-label","Search for a Philippine address");
      const hint=E('p','Search to center the map, then click or drag to confirm the property pin.','muted');
      tools.prepend(search,hint);
      search.addEventListener('gmp-select',async({placePrediction})=>{
        try {
          const place=placePrediction.toPlace();
          await place.fetchFields({fields:['id','location','viewport']});
          if(place.viewport)map.fitBounds(place.viewport);
          else if(place.location){map.setCenter(place.location);map.setZoom(17);}
          placeId=place.id||null;
        } catch(error){ui.notice(error.message||copy("Address search is unavailable."),true);}
      });
      fields.addEventListener('input',()=>{
        placeId=null;
        try{
          const p=values();
          if(p.p_latitude!==null){marker.position={lat:p.p_latitude,lng:p.p_longitude};map.panTo(marker.position);}
          else marker.position=null;
        }catch{/* A coordinate can be incomplete while the user is typing. */}
      });
    },'outline');
    tools.append(open);root.append(tools);
  }else root.append(E('p',readOnly?'Use the recorded address and coordinates to locate the property.':'Enter verified coordinates to save a property pin.','muted'));
  return {root,values};
}
