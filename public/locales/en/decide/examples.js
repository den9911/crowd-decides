// Authored, neutral examples, not real polls. Keep id+version immutable; retire rather than reuse.
const example=(id,version,question,options,reason,active=true)=>Object.freeze({id,version,active,question,options:Object.freeze(options),reason});
export const pollExamples=Object.freeze([
  example('group-activity',1,'What shall we do on Saturday?',['Walk','Board games','Cinema'],'One concrete decision for a group.'),
  example('project-format',1,'How shall we discuss the project?',['Video call','Written discussion'],'Equally valid options for colleagues.'),
  example('shared-meal',1,'What shall we make for dinner together?',['Soup','Pasta','Vegetable stew'],'Clear options without nudging people toward a vote.')
]);
export const activePollExamples=()=>pollExamples.filter(example=>example.active);

export function renderExamples(escape){
  return `<div class="stack"><p class="small">Ask one specific question with distinct, neutral options. These are examples only, not published polls.</p><ul class="stack">${activePollExamples().map(({id,version,question,options,reason})=>`<li data-example-id="${escape(id)}" data-example-version="${version}"><h3>${escape(question)}</h3><p>${options.map(escape).join(' · ')}</p><p class="small muted">${escape(reason)}</p></li>`).join('')}</ul></div>`;
}
