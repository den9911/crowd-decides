import { resolveLanguage, resolveTheme } from '/shared/preferences-model.js';

export const locale=document.documentElement.lang;
const labels={en:{language:'Language',theme:'Color theme',system:'System',light:'Light',dark:'Dark'},ru:{language:'Язык',theme:'Цветовая тема',system:'Системная',light:'Светлая',dark:'Тёмная'}};
function read(){try{return JSON.parse(localStorage.getItem('minute:preferences'))??{};}catch{return {};}}
function save(value){try{localStorage.setItem('minute:preferences',JSON.stringify(value));return true;}catch{return false;}}
function apply(theme){const actual=resolveTheme(theme,matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=actual;document.documentElement.style.colorScheme=actual;document.querySelector('meta[name="theme-color"]')?.setAttribute('content',actual==='dark'?'#101b23':'#f6f3eb');}
const draftKey=()=>`minute:form:${location.pathname}`;
function saveForms(){
  const fields=[...document.querySelectorAll('input,textarea,select')].filter(el=>!el.closest('.preferences')&&!el.readOnly&&!['password','file','hidden'].includes(el.type));
  const entries=fields.filter(el=>el.id||el.name).map(el=>({id:el.id,name:el.name,value:el.value,checked:el.checked}));
  try{sessionStorage.setItem(draftKey(),JSON.stringify(entries));}catch{}
}
export function restoreForms(){
  let fields;try{fields=JSON.parse(sessionStorage.getItem(draftKey()));sessionStorage.removeItem(draftKey());}catch{}
  if(!Array.isArray(fields))return;
  for(const entry of fields){
    const el=entry.id?document.getElementById(entry.id):[...document.getElementsByName(entry.name)].find(el=>el.type!=='radio'||el.value===entry.value);
    if(!el||el.readOnly||el.closest('.preferences')||(el.disabled&&['radio','checkbox'].includes(el.type)))continue;
    if(el.type==='radio'){
      if(entry.checked){el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));}
      continue;
    }
    el.value=entry.value;if(el.type==='checkbox')el.checked=entry.checked;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }
}
function preferenceGroup(kind,label,options,value){
  return `<div class="preference-switch" role="group" aria-label="${label}">${options.map(([key,name,icon])=>`<button type="button" data-preference="${kind}" data-value="${key}" aria-label="${name}" title="${name}" aria-pressed="${key===value}">${icon?`<span aria-hidden="true">${icon}</span>`:name}</button>`).join('')}</div>`;
}
export function mountSettings(){
  const host=document.getElementById('preferences');if(!host)return;
  document.documentElement.style.setProperty('--project-tint',getComputedStyle(document.body).getPropertyValue('--theme').trim());
  const copy=labels[locale]??labels.en;
  let selectedTheme=['light','dark'].includes(read().theme)?read().theme:'system';
  let selectedLanguage=locale, languageRevision=0;
  host.innerHTML=preferenceGroup('language',copy.language,[['en','English','EN'],['ru','Русский','RU']],locale)+preferenceGroup('theme',copy.theme,[['system',copy.system,'◐'],['light',copy.light,'☀'],['dark',copy.dark,'☾']],selectedTheme);
  function updateSelection(kind,value){host.querySelectorAll('[data-preference="'+kind+'"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===value)));}
  function updateTheme(){apply(selectedTheme);updateSelection('theme',selectedTheme);}
  function chooseLanguage(value){
    const language=resolveLanguage(value);
    if(language===selectedLanguage)return;
    selectedLanguage=language;
    updateSelection('language',language);
    const revision=++languageRevision;
    if(language===locale)return;
    // Let the pressed state paint before the existing full-page locale transition.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(revision!==languageRevision)return;
      if(!save({...read(),language})){
        selectedLanguage=locale;updateSelection('language',locale);
        const status=document.getElementById('status');
        if(status){status.textContent=locale==='ru'?'Не удалось сохранить язык. Разрешите локальное хранилище.':'Unable to save language. Allow local storage.';status.hidden=false;}
        return;
      }
      saveForms();window.dispatchEvent(new Event('minute:preferences-changing'));location.reload();
    }));
  }
  updateTheme();
  host.addEventListener('click',event=>{
    const button=event.target.closest('button[data-preference]');if(!button||!host.contains(button))return;
    const {preference,value}=button.dataset;
    if(preference==='theme'){selectedTheme=value;updateTheme();save({...read(),theme:value});}
    else if(preference==='language')chooseLanguage(value);
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(selectedTheme==='system')updateTheme();});
  window.addEventListener('storage',e=>{if(e.key==='minute:preferences'||e.key===null){selectedTheme=['light','dark'].includes(read().theme)?read().theme:'system';updateTheme();}});
}
