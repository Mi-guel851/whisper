import test from 'node:test';
import assert from 'node:assert/strict';
import {computeInboxGate} from '../lib/inboxGate.ts';
test('inbox distinguishes free trials, exhausted trials, unknown state and paid unlocks',()=>{
 const result=computeInboxGate({rows:[{id:'new',other:'a'},{id:'exhausted',other:'b'},{id:'unknown',other:'c'},{id:'paid',other:'d'},{id:'blocked',other:'e'}],
 unlockedIds:['paid'],locallyUnlockedIds:[],friendIds:[],pendingOutgoingIds:[],blockedIds:['e'],
 textTrialRemaining:{new:10,exhausted:0,paid:0,blocked:0}});
 assert.deepEqual([...result],['exhausted']);
});
