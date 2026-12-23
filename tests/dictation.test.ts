import test from 'node:test';
import assert from 'node:assert/strict';
import {joinSaid,placeWords,quietest} from '../core/dictation.ts';

const place=(...a:Parameters<typeof placeWords>)=>{const {value,caret}=placeWords(...a);return {value,caret};};
test('spoken words land at the caret with the spaces they need',()=>{
  assert.deepEqual(place('',0,0,' Hello there. '),{value:'Hello there.',caret:12});
  assert.deepEqual(place('Explain',7,7,'osmosis'),{value:'Explain osmosis',caret:15});
  assert.deepEqual(place('Explain ',8,8,'osmosis'),{value:'Explain osmosis',caret:15});
  assert.deepEqual(place('Explain  please',8,8,'osmosis'),{value:'Explain osmosis please',caret:15});
  assert.deepEqual(place('Explain please',8,8,'osmosis'),{value:'Explain osmosis please',caret:16});
  assert.equal(placeWords('Is this right?',13,13,'now').value,'Is this right now?');
  assert.equal(placeWords('one two three',4,7,'2').value,'one 2 three','a selection is replaced');
  assert.equal(placeWords('اشرح',4,4,'الدرس الثالث').value,'اشرح الدرس الثالث');
  assert.deepEqual(place('kept',2,4,'  '),{value:'kept',caret:4},'silence changes nothing');
  for(const [v,a,b,w] of [['Explain please',8,8,'osmosis'],['x',0,1,'y'],['one two',3,3,'']] as const){const p=placeWords(v,a,b,w);assert.equal(p.before+p.said+p.after,w?p.value:v.slice(0,a)+v.slice(b));}
});
test('stretches of a recording join, and are cut where it is quiet',()=>{
  assert.equal(joinSaid('One.','Two.'),'One. Two.');assert.equal(joinSaid('','Two.'),'Two.');assert.equal(joinSaid('One.',' '),'One.');
  assert.equal(joinSaid('今日は。','明日は。'),'今日は。明日は。');assert.equal(joinSaid('أولا','ثانيا'),'أولا ثانيا');
  assert.equal(quietest([1,1,0,1,1,.1,.05,.1,1],3,9),6);
  assert.equal(quietest([0,0,0,0],1,4),3,'an even silence is cut late');
});
