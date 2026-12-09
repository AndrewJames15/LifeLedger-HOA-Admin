import { copy, writeCopy } from './language.js';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.118.0';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
const db=createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
const code=document.getElementById('verifyCode'),result=document.getElementById('verifyResult');
const verifyButton=document.querySelector('#verifyForm button[type=submit]');
const supplied=new URL(location.href).searchParams.get('code')||'';
if(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(supplied))code.value=supplied;
async function check(){
 const value=code.value.trim();result.replaceChildren();
 verifyButton.disabled=true;verifyButton.setAttribute('aria-busy','true');
 const oldLabel=verifyButton.textContent;writeCopy(verifyButton,copy("Checking…"));
 try{
 if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)){result.textContent='Enter a complete UUID verification code.';return;}
 const {data,error}=await db.rpc('hoa_verify_document',{p_code:value});
 if(error){result.textContent='Verification service is unavailable. Try again later.';return;}
 const heading=document.createElement('h2');writeCopy(heading,data.status==='valid'?copy("Valid HOA issuance reference"):data.status==='revoked'?copy("Reference revoked"):copy("Reference not valid"));
 result.append(heading);
 if(data.document_type){for(const [label,text] of [['Document type',data.document_type],['Issuing HOA',data.subdivision],['Release month',data.released_month]]){
  const p=document.createElement('p');p.textContent=`${label}: ${text||'—'}`;result.append(p);}}
 }finally{verifyButton.disabled=false;verifyButton.removeAttribute('aria-busy');verifyButton.textContent=oldLabel;}
}
document.getElementById('verifyForm').addEventListener('submit',ev=>{ev.preventDefault();check().catch(()=>{result.textContent='Unable to verify this reference.';});});
if(code.value)check().catch(()=>{});
