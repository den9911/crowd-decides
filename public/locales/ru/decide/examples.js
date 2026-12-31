// Authored, neutral examples, not real polls. Keep id+version immutable; retire rather than reuse.
const example=(id,version,question,options,reason,active=true)=>Object.freeze({id,version,active,question,options:Object.freeze(options),reason});
export const pollExamples=Object.freeze([
  example('group-activity',1,'Чем займёмся в субботу?',['Прогулка','Настольные игры','Кино'],'Один конкретный выбор для компании.'),
  example('project-format',1,'В каком формате обсудим проект?',['Видеозвонок','Переписка'],'Равноправные варианты для коллег.'),
  example('shared-meal',1,'Что приготовим на общий ужин?',['Суп','Паста','Овощное рагу'],'Понятные варианты без подсказки, за что голосовать.')
]);
export const activePollExamples=()=>pollExamples.filter(example=>example.active);

export function renderExamples(escape){
  return `<div class="stack"><p class="small">Укажите один конкретный вопрос и разные нейтральные варианты. Это только примеры, а не опубликованные опросы.</p><ul class="stack">${activePollExamples().map(({id,version,question,options,reason})=>`<li data-example-id="${escape(id)}" data-example-version="${version}"><h3>${escape(question)}</h3><p>${options.map(escape).join(' · ')}</p><p class="small muted">${escape(reason)}</p></li>`).join('')}</ul></div>`;
}
