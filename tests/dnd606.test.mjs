import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime} from './helpers/runtime.mjs';
import {readFile} from 'node:fs/promises';

test('6.0.6 evaluates the configured native D20 asynchronously without simplified fallback',async()=>{
  const env=runtime();await env.api.requestRoll('trial','Token.actor');
  assert.ok(env.events.includes('native-evaluate'));assert.ok(!env.events.includes('sync'));assert.ok(!env.events.includes('fallback-or-extra'));
  assert.equal(env.messages.find(row=>row.action==='result').total,19);
});
test('a native hook cancellation does not reroll or publish a result',async()=>{
  const env=runtime();env.context.cancel=true;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'));
  assert.ok(!env.events.includes('fallback-or-extra'));assert.ok(!env.messages.some(row=>row.action==='result'));
});
test('a native error does not silently replace the system result',async()=>{
  const env=runtime();env.context.nativeFailure=true;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'),/native failure/);
  assert.ok(!env.events.includes('fallback-or-extra'));assert.ok(!env.messages.some(row=>row.action==='result'));
});
test('concurrent clicks on the same participant evaluate once',async()=>{
  const env=runtime();await Promise.all([env.api.requestRoll('trial','Token.actor'),env.api.requestRoll('trial','Token.actor')]);
  assert.equal(env.events.filter(event=>event==='configure').length,1);
  assert.equal(env.messages.filter(row=>row.action==='result').length,1);
});
test('inactive native d20 results do not replace the active die in summaries',()=>{
  const env=runtime();const result=env.api.getD20ResultData({dice:[{faces:20,results:[{result:1,active:false},{result:17,active:true}]}]});
  assert.equal(result.usedD20,17);
});

for(const type of ['save','skill'])for(const [manual,automatic,wanted]of [
  ['normal','normal',0],['advantage','normal',1],['disadvantage','normal',-1],
  ['normal','advantage',1],['normal','disadvantage',-1],['advantage','disadvantage',0],['disadvantage','advantage',0]
])test(`${type}: manual ${manual} and native ${automatic} preserve mode ${wanted}`,async()=>{
  const env=runtime({mode:manual,systemMode:automatic});env.challenge.testType=type;env.challenge.testKey=type==='skill'?'prc':'wis';
  await env.api.requestRoll('trial','Token.actor');
  assert.equal(env.context.nativeRoll.options.advantageMode,wanted);
  assert.equal(env.messages.find(row=>row.action==='result').rollMode,wanted===1?'advantage':wanted===-1?'disadvantage':'normal');
});
for(const type of ['save','skill'])test(`${type}: native rule bonuses, bounds, condition reduction and die features reach evaluation`,async()=>{
  const env=runtime();env.challenge.testType=type;env.challenge.testKey=type==='skill'?'prc':'wis';
  await env.api.requestRoll('trial','Token.actor');const config=env.context.lastConfig;
  assert.equal(config.halflingLucky,true);assert.equal(config.rolls[0].data.ruleBonus,'1d4');
  assert.equal(config.rolls[0].options.minimum,10);assert.equal(config.rolls[0].options.maximum,18);
  assert.ok(config.rolls[0].parts.includes('@condition'));assert.equal(config.rolls[0].data.condition,-2);
  if(type==='skill'){assert.equal(config.reliableTalent,true);assert.equal(config.rolls[0].data.prof,'6');assert.equal(config.rolls[0].data.roll.proficient,true);}
  else {assert.equal(config.rolls[0].data.prof,'3');assert.equal(config.rolls[0].data.cover,null);}
  assert.equal(env.context.evaluateOptions.allowInteractive,false);
  assert.equal(env.context.lastDialog.configure,false);assert.equal(env.context.lastMessage.create,false);
  assert.ok(!env.events.some(event=>event.startsWith('dnd5e.roll')));
});
test('Dexterity saving throws retain the native cover contribution',async()=>{
  const env=runtime();env.actor.system.abilities.dex=env.actor.system.abilities.wis;env.challenge.testKey='dex';
  await env.api.requestRoll('trial','Token.actor');assert.equal(env.context.lastConfig.rolls[0].data.cover,2);
});
test('a roll already evaluated by the native configuration stage is not evaluated twice',async()=>{
  const env=runtime();const D20Roll=env.context.CONFIG.Dice.D20Roll;const configure=D20Roll.buildConfigure;
  D20Roll.buildConfigure=async(...args)=>{const rolls=await configure(...args);rolls[0]._evaluated=true;rolls[0].total=27;return rolls;};
  await env.api.requestRoll('trial','Token.actor');assert.ok(!env.events.includes('native-evaluate'));assert.equal(env.messages.at(-1).total,27);
});
test('GM bonus dice are evaluated once and reported separately from the native total',async()=>{
  const env=runtime({bonus:'1d4'});await env.api.requestRoll('trial','Token.actor');
  const result=env.messages.find(row=>row.action==='result');
  assert.equal(result.total,22);assert.equal(result.systemBonus,5);assert.equal(result.extraBonusTotal,3);
  assert.equal(result.extraBonusFormula,'1d4');assert.equal(result.extraBonusDice[0].faces,4);
  assert.equal(env.events.filter(event=>event==='fallback-or-extra').length,1);
  assert.equal(env.context.extraOptions.allowInteractive,false);assert.ok(!Object.hasOwn(env.context.extraOptions,'async'));
});
test('immediate mode does not call Dice So Nice',async()=>{
  let calls=0;const env=runtime({dice3d:{showForRoll:async()=>{calls++;throw Error('unexpected animation');}}});
  await env.api.requestRoll('trial','Token.actor');assert.equal(calls,0);assert.equal(env.messages.length,1);
});
test('cinematic mode without Dice So Nice still delivers a native result',async()=>{
  const env=runtime({immediate:false});await env.api.requestRoll('trial','Token.actor');
  assert.equal(env.messages.map(row=>row.action).join(','),'rolling,result');assert.equal(env.messages[1].total,19);
});
test('cinematic mode evaluates first, animates, then delivers its result',async()=>{
  const env=runtime({immediate:false});env.context.game.dice3d={showForRoll:async()=>{env.events.push('animate');return true;}};
  await env.api.requestRoll('trial','Token.actor');
  assert.ok(env.events.indexOf('native-evaluate')<env.events.indexOf('animate'));
  assert.ok(env.events.indexOf('animate')<env.events.indexOf('result'));
});
test('Dice So Nice failure does not suppress the calculated result',async()=>{
  const env=runtime({immediate:false,dice3d:{showForRoll:async()=>{throw Error('synthetic animation failure');}}});
  await env.api.requestRoll('trial','Token.actor');assert.equal(env.messages.at(-1).action,'result');
});
test('cinematic cancellation clears rolling state and permits a later retry',async()=>{
  const env=runtime({immediate:false});env.context.cancel=true;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'));
  assert.equal(env.messages.map(row=>row.action).join(','),'rolling,cancelRolling');
  env.context.cancel=false;await env.api.requestRoll('trial','Token.actor');
  assert.equal(env.messages.filter(row=>row.action==='result').length,1);
});
test('API/configuration failure on 6.x cannot silently fall back to plain d20',async()=>{
  const env=runtime();env.context.dnd5e.dataModels.shared.D20RollModificationField=null;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'));
  assert.ok(!env.events.includes('fallback-or-extra'));assert.equal(env.messages.length,0);
});
test('native evaluation failure releases the local in-flight guard for retry',async()=>{
  const env=runtime();env.context.nativeFailure=true;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'));
  env.context.nativeFailure=false;await env.api.requestRoll('trial','Token.actor');
  assert.equal(env.messages.filter(row=>row.action==='result').length,1);
});
test('player ownership and GM release are checked before rolling',async()=>{
  const env=runtime();env.actor.isOwner=false;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'),/TOF.NoControl/);
  env.actor.isOwner=true;env.challenge.rollsUnlocked=false;
  await assert.rejects(()=>env.api.requestRoll('trial','Token.actor'),/TOF.RollsLockedError/);
  assert.ok(!env.events.includes('configure'));
});
test('an existing result is not rerolled by a second click',async()=>{
  const env=runtime();env.challenge.results['Token.actor']={total:19};
  await env.api.requestRoll('trial','Token.actor');assert.deepEqual(env.events,[]);
});
for(let count=1;count<=6;count++)test(`group of ${count}: at least half succeed; incomplete group has no verdict`,()=>{
  const env=runtime();const required=Math.ceil(count/2);
  const challenge={resolutionMode:'group',participants:Array.from({length:count},(_,i)=>({tokenUuid:`token${i}`})),results:{}};
  assert.equal(env.api.getGroupOutcome(challenge).complete,false);
  challenge.results=Object.fromEntries(challenge.participants.map((row,i)=>[row.tokenUuid,{success:i<required}]));
  assert.equal(env.api.getGroupOutcome(challenge).success,true);
  challenge.results.token0.success=false;assert.equal(env.api.getGroupOutcome(challenge).success,false);
});
test('coordinator rejects a result from a user without ownership and accepts a valid player once',async()=>{
  const env=runtime();env.context.game.user=env.context.game.users.get('gm');
  env.context.game.users.set('other',{id:'other',isGM:false});
  const payload={action:'result',challengeId:'trial',tokenUuid:'Token.actor',total:19,usedD20:14};
  await env.api.handleAsGM({...payload,userId:'other'});assert.equal(Object.keys(env.challenge.results).length,0);
  await env.api.handleAsGM({...payload,userId:'player'});assert.equal(env.challenge.results['Token.actor'].success,true);
  await env.api.handleAsGM({...payload,userId:'player',total:1});assert.equal(env.challenge.results['Token.actor'].total,19);
});
test('coordinator rejects foreign participants and locked unstarted results',async()=>{
  const env=runtime();env.context.game.user=env.context.game.users.get('gm');
  await env.api.handleAsGM({action:'result',challengeId:'trial',tokenUuid:'Token.foreign',userId:'gm',total:19});
  env.challenge.rollsUnlocked=false;
  await env.api.handleAsGM({action:'result',challengeId:'trial',tokenUuid:'Token.actor',userId:'player',total:19});
  assert.equal(Object.keys(env.challenge.results).length,0);
});
test('GM reroll clears only the requested result and resets the summary/verdict',async()=>{
  const env=runtime();env.context.game.user=env.context.game.users.get('gm');
  env.challenge.results={'Token.actor':{total:19},other:{total:12}};env.challenge.summaryPosted=true;env.challenge.groupVerdictAt=123;
  await env.api.allowParticipantReroll('trial','Token.actor');
  assert.equal(env.challenge.results['Token.actor'],undefined);assert.equal(env.challenge.results.other.total,12);
  assert.equal(env.challenge.summaryPosted,false);assert.equal(env.challenge.groupVerdictAt,undefined);
});
test('legacy 5.3.3 skill/save construction remains available with asynchronous evaluation',async()=>{
  for(const type of ['save','skill']){
    const env=runtime({version:'5.3.3'});env.challenge.testType=type;env.challenge.testKey=type==='skill'?'prc':'wis';
    await env.api.requestRoll('trial','Token.actor');assert.ok(env.events.includes('native-evaluate'));assert.equal(env.messages.at(-1).total,19);
  }
});
test('read-only installed Foundry confirms random terms require the asynchronous evaluator',async()=>{
  const root=process.env.FOUNDRY_REFERENCE_ROOT??'C:/Program Files/Foundry Virtual Tabletop/resources/app';
  const source=await readFile(`${root}/client/dice/roll.mjs`,'utf8');
  const start=source.indexOf('_evaluateASTSync(node, options={}) {');assert.ok(start>=0);
  const body=source.slice(start+'_evaluateASTSync(node, options={}) {'.length,source.indexOf('\n  }',start));
  const evaluate=new Function('foundry',`return function(node,options={}){${body}}`)({dice:{terms:{RollTerm:{isDeterministic:()=>false}}}});
  assert.throws(()=>evaluate({_evaluated:false,class:'DiceTerm'},{strict:true}),/cannot be synchronously evaluated/);
});
test('manifest declares verified 6.1.1 and retains both optional integrations',async()=>{
  const source=await readFile(new URL('../module.json',import.meta.url),'utf8');
  assert.equal(Array.from(source.matchAll(/"recommends"\s*:/g)).length,1);
  const manifest=JSON.parse(source);assert.equal(manifest.relationships.systems[0].compatibility.verified,'6.1.1');
  assert.equal(manifest.relationships.recommends.map(row=>row.id).sort().join(','),'dice-so-nice,easy-modules');
});
test('native cancellation message is localized with matching English and Portuguese keys',async()=>{
  const en=JSON.parse(await readFile(new URL('../lang/en.json',import.meta.url),'utf8'));
  const pt=JSON.parse(await readFile(new URL('../lang/pt-BR.json',import.meta.url),'utf8'));
  assert.deepEqual(Object.keys(en).sort(),Object.keys(pt).sort());
  assert.ok(en['TOF.NativeRollNotCompleted']);assert.ok(pt['TOF.NativeRollNotCompleted']);
});
