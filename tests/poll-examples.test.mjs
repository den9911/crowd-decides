import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {text} from '../server/validation.mjs';
import {escape} from '../public/shared/ui.js';
import * as source from '../public/decide/examples.js';
import * as en from '../public/locales/en/decide/examples.js';
import * as ru from '../public/locales/ru/decide/examples.js';

test('editorial examples preserve versioned identities in both languages and fit poll validation',async()=>{
  assert.deepEqual(ru.pollExamples,source.pollExamples);
  const identities=examples=>examples.map(({id,version,active,options})=>({id,version,active,count:options.length}));
  assert.deepEqual(identities(en.pollExamples),identities(ru.pollExamples));
  assert.deepEqual(identities(en.pollExamples),[
    {id:'group-activity',version:1,active:true,count:3},
    {id:'project-format',version:1,active:true,count:2},
    {id:'shared-meal',version:1,active:true,count:3}
  ]);
  for(const [language,edition] of [['en',en],['ru',ru]]){
    const examples=edition.activePollExamples();
    assert.equal(new Set(examples.map(e=>e.id)).size,examples.length);
    assert.equal(new Set(examples.map(e=>e.question)).size,examples.length);
    assert.equal(Object.isFrozen(edition.pollExamples),true);
    for(const item of examples){
      assert.equal(Object.isFrozen(item),true);assert.equal(Object.isFrozen(item.options),true);
      assert.equal(text(item.question,80),item.question);assert.match(item.question,/\?$/);
      assert.equal(new Set(item.options.map(o=>o.normalize('NFC').toLocaleLowerCase(language))).size,item.options.length);
      assert.ok(item.options.length>=2&&item.options.length<=6);
      for(const option of item.options)assert.equal(text(option,80),option);
      assert.ok(item.reason.length>0);
    }
    const markup=edition.renderExamples(escape);
    assert.equal((markup.match(/data-example-id=/g)||[]).length,examples.length);
    assert.doesNotMatch(markup,/<(?:button|form|input|img|a)\b|\b(?:requestId|ownerSecret|counts)=/);
    const bytes=await readFile(`public/locales/${language}/decide/examples.js`);
    assert.ok(gzipSync(bytes).length<1200,'deferred editorial module stays below 1.2 KB gzip');
  }
});
