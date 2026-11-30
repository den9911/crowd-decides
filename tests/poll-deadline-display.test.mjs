import test from 'node:test';
import assert from 'node:assert/strict';
import {describePollInstant,parseUtcMinute} from '../public/decide/intent.js';

test('Madrid spring transition preserves UTC instant and changes the local offset',()=>{
 const before=Date.parse('2027-03-28T00:59:00Z'),after=Date.parse('2027-03-28T01:01:00Z');
 const a=describePollInstant(before,'en','Europe/Madrid'),b=describePollInstant(after,'en','Europe/Madrid');
 assert.equal(a.iso,'2027-03-28T00:59:00.000Z');assert.equal(b.iso,'2027-03-28T01:01:00.000Z');
 assert.match(a.local,/1:59.*GMT\+1$/);assert.match(b.local,/3:01.*GMT\+2$/);
 assert.equal(a.zone,'Europe/Madrid');assert.equal(b.utc,'2027-03-28 01:01:00Z');
});

test('Madrid repeated autumn wall time has two distinguishable UTC instants',()=>{
 const a=describePollInstant(Date.parse('2027-10-31T00:30:00Z'),'en','Europe/Madrid');
 const b=describePollInstant(Date.parse('2027-10-31T01:30:00Z'),'en','Europe/Madrid');
 assert.match(a.local,/2:30.*GMT\+2$/);assert.match(b.local,/2:30.*GMT\+1$/);
 assert.notEqual(a.utc,b.utc);assert.notEqual(a.iso,b.iso);
});

test('Seoul has a stable offset, Russian display and an exact UTC reference including milliseconds',()=>{
 const value=Date.parse('2027-03-28T01:01:02.345Z'),a=describePollInstant(value,'ru','Asia/Seoul');
 assert.match(a.local,/10:01:02/);assert.match(a.local,/GMT\+9/);
 assert.equal(a.zone,'Asia/Seoul');assert.equal(a.utc,'2027-03-28 01:01:02.345Z');
 assert.equal(Date.parse(a.iso),value);
});

test('absent or malformed deadline is never interpreted as a local instant',()=>{
 for(const value of [null,undefined,0,-1,NaN,Infinity,1.5,'2027-03-28T01:01',8640000000000001])assert.equal(describePollInstant(value,'en','UTC'),null);
 assert.equal(parseUtcMinute(''),null);
 assert.ok(Number.isNaN(parseUtcMinute('2027-02-30T10:00')));
 assert.equal(parseUtcMinute('2027-03-28T01:01'),Date.parse('2027-03-28T01:01:00Z'));
});
