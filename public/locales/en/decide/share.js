/** Open an on-demand disclosure; clipboard and native sharing run only on a second user action. */
export function openShare(trigger,title){
  if(!trigger.isConnected)return;
  const existing=document.getElementById('poll-share-panel');
  if(existing){existing.querySelector('#poll-copy-link').focus();return;}
  const url=location.href;
  const panel=document.createElement('section');
  panel.id='poll-share-panel';panel.className='stack note';
  panel.setAttribute('aria-labelledby','poll-share-heading');
  panel.innerHTML=`<h3 id="poll-share-heading">Share link</h3><label>Link to copy<input id="poll-share-url" type="text" readonly></label><div class="row"><button id="poll-copy-link" type="button">Copy link</button><button id="poll-native-share" type="button" class="secondary">Open share menu</button><button id="poll-share-dismiss" type="button" class="text-button">Close link panel</button></div><p id="poll-share-status" role="status" aria-atomic="true"></p>`;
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
    status.textContent=kind==='copy'?'Copying link…':'Opening share menu…';
    try{
      if(kind==='copy'){
        if(typeof navigator.clipboard?.writeText!=='function')throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(url);
        status.textContent='Link copied. Send it to a friend.';
      }else{
        await navigator.share({url,title});
        status.textContent='Link handed to the share menu.';
      }
    }catch(error){
      if(kind==='share'&&error?.name==='AbortError')status.textContent='Sharing canceled.';
      else{
        status.textContent=kind==='copy'?'Copying is unavailable. Copy the link from the field.':'Share menu unavailable. Copy the link from the field.';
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
