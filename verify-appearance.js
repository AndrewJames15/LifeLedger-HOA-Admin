import { copyAttribute } from './language.js';

// Public verification page shares the admin's explicit light/dark preference.
const KEY='lifeledger-hoa-admin-appearance-v1';
const toggle=document.getElementById('themeToggle');
const media=matchMedia('(prefers-color-scheme: dark)');
let mode;
try {
  const stored=localStorage.getItem(KEY);
  mode=stored==='light'||stored==='dark'?stored:(media.matches?'dark':'light');
  if(stored==='system')localStorage.setItem(KEY,mode);
} catch { mode=media.matches?'dark':'light'; }

function apply(){
  const dark=mode==='dark';
  document.documentElement.dataset.appearance=dark?'dark':'light';
  if(!toggle)return;
  toggle.setAttribute('aria-checked',String(dark));
  copyAttribute(toggle,'aria-label',dark?'Enable light mode':'Enable dark mode');
  copyAttribute(toggle,'title',dark?'Switch to light mode':'Switch to dark mode');
}
toggle?.addEventListener('click',()=>{
  mode=mode==='dark'?'light':'dark';
  try{localStorage.setItem(KEY,mode);}catch{}
  apply();
});
apply();
