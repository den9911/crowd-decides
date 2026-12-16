import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveLanguage,resolveTheme} from '../public/shared/preferences-model.js';

const source=(await readFile(new URL('../public/shared/settings.js',import.meta.url),'utf8'))
  .replace(/^import .*;\n/m,'').replaceAll('export ','');
function harness({blocked=false}={}){
  const frames=[],buttons=[],status={hidden:true},root={lang:'en',dataset:{},style:{setProperty(){}}};
  let saved={},reloads=0,click;
  for(const [kind,values] of [['theme',['system','light','dark']],['language',['en','ru']]]){
    for(const value of values)buttons.push({dataset:{preference:kind,value},pressed:kind==='language'&&value==='en',setAttribute(name,val){if(name==='aria-pressed')this.pressed=String(val)==='true';},closest(){return this;}});
  }
  const host={innerHTML:'',contains:b=>buttons.includes(b),querySelectorAll:s=>buttons.filter(b=>s.includes('"'+b.dataset.preference+'"')),addEventListener:(name,fn)=>{if(name==='click')click=fn;}};
  const media={matches:false,addEventListener(){}};
  const context={resolveLanguage,resolveTheme,document:{documentElement:root,body:{},getElementById:id=>id==='preferences'?host:status,querySelector:()=>null,querySelectorAll:()=>[]},
    localStorage:{getItem:()=>JSON.stringify(saved),setItem:(_,v)=>{if(blocked)throw Error('blocked');saved=JSON.parse(v);}},sessionStorage:{setItem(){}},
    matchMedia:()=>media,getComputedStyle:()=>({getPropertyValue:()=>''}),window:{addEventListener(){},dispatchEvent(){}},
    location:{pathname:'/',reload(){reloads++;}},Event,requestAnimationFrame:fn=>frames.push(fn)};
  runInNewContext(source+'\nmountSettings();',context);
  return {click:(kind,value)=>click({target:buttons.find(b=>b.dataset.preference===kind&&b.dataset.value===value)}),
    selected:kind=>buttons.filter(b=>b.dataset.preference===kind&&b.pressed).map(b=>b.dataset.value),
    frame:()=>frames.splice(0).forEach(f=>f()),get reloads(){return reloads;},get saved(){return saved;},root,status};
}
test('language selection updates synchronously and reload waits for feedback',()=>{
  const h=harness();h.click('language','ru');
  assert.deepEqual(h.selected('language'),['ru']);assert.equal(h.reloads,0);
  h.frame();assert.equal(h.reloads,0);h.frame();assert.equal(h.reloads,1);assert.equal(h.saved.language,'ru');
});
test('rapid language changes cancel stale navigation and commit only latest choice',()=>{
  const h=harness();h.click('language','ru');h.click('language','en');
  h.frame();h.frame();assert.equal(h.reloads,0);assert.deepEqual(h.selected('language'),['en']);
  h.click('language','ru');h.click('language','en');h.click('language','ru');h.frame();h.frame();
  assert.equal(h.reloads,1);assert.equal(h.saved.language,'ru');
});
test('blocked storage rolls back language selection but still allows immediate theme changes',()=>{
  const h=harness({blocked:true});h.click('language','ru');h.frame();h.frame();
  assert.deepEqual(h.selected('language'),['en']);assert.equal(h.reloads,0);assert.equal(h.status.hidden,false);
  h.click('theme','dark');assert.deepEqual(h.selected('theme'),['dark']);assert.equal(h.root.dataset.theme,'dark');
  h.click('theme','light');assert.deepEqual(h.selected('theme'),['light']);assert.equal(h.root.dataset.theme,'light');
});
