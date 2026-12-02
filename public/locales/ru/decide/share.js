/** Open an on-demand disclosure; clipboard and native sharing run only on a second user action. */
export function openShare(trigger,title){
  if(!trigger.isConnected)return;
  const existing=document.getElementById('poll-share-panel');
  if(existing){existing.querySelector('#poll-copy-link').focus();return;}
  const url=location.href;
  const panel=document.createElement('section');
  panel.id='poll-share-panel';panel.className='stack note';
  panel.setAttribute('aria-labelledby','poll-share-heading');
  panel.innerHTML=`<h3 id="poll-share-heading">Поделиться ссылкой</h3><label>Ссылка для копирования<input id="poll-share-url" type="text" readonly></label><div class="row"><button id="poll-copy-link" type="button">Скопировать ссылку</button><button id="poll-native-share" type="button" class="secondary">Открыть меню отправки</button><button id="poll-share-dismiss" type="button" class="text-button">Закрыть панель ссылки</button></div><p id="poll-share-status" role="status" aria-atomic="true"></p>`;
  const input=panel.querySelector('input'),copy=panel.querySelector('#poll-copy-link'),native=panel.querySelector('#poll-native-share'),status=panel.querySelector('#poll-share-status');
  input.value=url;
  if(typeof navigator.share!=='function')native.remove();
  trigger.closest('.row').after(panel);
  trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',panel.id);
  const dismiss=()=>{
    panel.remove();trigger.setAttribute('aria-expanded','false');trigger.removeAttribute('aria-controls');
    if(trigger.isConnected)trigger.focus();
  };
  panel.querySelector('#poll-share-dismiss').addEventListener('click',dismiss);
  panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();dismiss();}});
  let busy=false;
  async function perform(kind){
    if(busy)return;
    busy=true;
    for(const button of [copy,native])button.setAttribute('aria-disabled','true');
    status.textContent=kind==='copy'?'Копирование ссылки…':'Открываем меню отправки…';
    try{
      if(kind==='copy'){
        if(typeof navigator.clipboard?.writeText!=='function')throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(url);
        status.textContent='Ссылка скопирована. Можно отправлять друзьям.';
      }else{
        await navigator.share({url,title});
        status.textContent='Ссылка передана меню отправки.';
      }
    }catch(error){
      if(kind==='share'&&error?.name==='AbortError')status.textContent='Отправка отменена.';
      else{
        status.textContent=kind==='copy'?'Копирование недоступно. Скопируйте ссылку из поля.':'Меню отправки недоступно. Скопируйте ссылку из поля.';
        if(panel.isConnected){input.focus();input.select();}
      }
    }finally{
      busy=false;
      for(const button of [copy,native])button.removeAttribute('aria-disabled');
    }
  }
  copy.addEventListener('click',()=>perform('copy'));
  native.addEventListener('click',()=>perform('share'));
  copy.focus();
}
