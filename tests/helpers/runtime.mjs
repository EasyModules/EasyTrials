// Real EasyTrials entrypoint evaluated in an isolated VM with Foundry boundaries
// mocked. Does not execute a Foundry world, rules engine, sockets or UI.
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../../scripts/main.mjs',import.meta.url),'utf8');
export function runtime({immediate=true,version='6.0.6',mode='normal',dice3d=null,bonus='',systemMode='normal',nativeTotal=19}={}){
  const events=[],messages=[],hooks=new Map(),timers=new Map();let timerId=0;
  class App {constructor(){this.rendered=false;}render(){this.rendered=true;return this;}async close(){this.rendered=false;}}
  const actor={id:'actor',isOwner:true,system:{abilities:{wis:{mod:2,save:{value:5,prof:{multiplier:1,hasProficiency:true,term:'3'}}}},skills:{prc:{value:1,ability:'wis',prof:{multiplier:1,hasProficiency:true,term:'3'}}},attributes:{prof:3,ac:{cover:2}}},
    getRollData:()=>({roll:{},abilities:{wis:{mod:2}},skills:{prc:{total:5}},attributes:{prof:3}}),getFlag:(_scope,key)=>['halflingLucky','reliableTalent'].includes(key),
    testUserPermission:user=>user.id==='player'||user.isGM,addConditionRollReduction:(parts,data)=>{events.push('condition');data.condition=-2;parts.push('@condition');}};
  class NativeRoll {
    static ADV_MODE={NORMAL:0,ADVANTAGE:1,DISADVANTAGE:-1};
    static constructParts(parts,data){return {parts:Object.keys(parts).filter(key=>parts[key]!==null).map(key=>`@${key}`),data:{...data,...parts}};}
    static mergeConfigs(a,b){return {...a,...b};}
    static async buildConfigure(config,dialog,message){
      events.push('configure');context.lastConfig=config;context.lastDialog=dialog;context.lastMessage=message;
      if(context.nativeFailure)throw Error('native failure');if(context.cancel)return [];
      const roll=new NativeRoll();context.nativeRoll=roll;roll.options={advantageMode:config.advantage===config.disadvantage?0:config.advantage?1:-1};return [roll];
    }
    constructor(){this._evaluated=false;this.options={};this.dice=[{faces:20,total:14,results:[{result:14,active:true}]}];}
    evaluateSync(){events.push('sync');throw Error('This Roll contains terms that cannot be synchronously evaluated.');}
    async evaluate(options){events.push('native-evaluate');context.evaluateOptions=options;if(context.hold)await context.hold;this._evaluated=true;this.total=nativeTotal;return this;}
  }
  class ExtraRoll {
    constructor(formula){events.push('fallback-or-extra');this.formula=formula;this.dice=formula==='1d4'?[{faces:4,total:3,results:[{result:3,active:true}]}]:[];}
    async evaluate(options){context.extraOptions=options;this.total=this.formula==='1d4'?3:7;return this;}
  }
  const player={id:'player',name:'Player',isGM:false,active:true},gm={id:'gm',isGM:true,active:true};
  const users=new Map([['player',player],['gm',gm]]);users.find=fn=>Array.from(users.values()).find(fn);
  const settings={showResultsImmediately:immediate,enableSounds:false,postChatSummary:false};
  const field={combineFields:(_system,paths,options)=>{
    context.combined={paths,options};
    const advantage=systemMode==='advantage'||options.advantages?.count>0;
    const disadvantage=systemMode==='disadvantage'||options.disadvantages?.count>0;
    return {advantage,disadvantage,bonus:'1d4',minimum:10,maximum:18};}};
  const context={Application:App,Roll:ExtraRoll,console:{...console,warn:()=>{},debug:()=>{}},
    game:{user:player,users,system:{id:'dnd5e',version},settings:{get:(_module,key)=>settings[key]},modules:new Map(),dice3d,i18n:{localize:key=>key,format:(key,data)=>`${key}:${JSON.stringify(data)}`},socket:{emit:(_name,payload)=>{messages.push(payload);events.push(payload.action);}}},
    CONFIG:{Dice:{D20Roll:NativeRoll},DND5E:{abilities:{wis:{label:'Wisdom'}},skills:{prc:{ability:'wis',label:'Perception'}}}},
    dnd5e:{dataModels:{shared:{D20RollModificationField:field},actor:{CommonTemplate:{calculateSkillToolProficiency:()=>({multiplier:2,hasProficiency:true,term:'6'})}}}},
    foundry:{utils:{mergeObject:(a,b)=>({...a,...b})},applications:{api:{ApplicationV2:App,HandlebarsApplicationMixin:base=>base}}},
    window:{setTimeout:(fn)=>{const id=++timerId;timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id)},
    Hooks:{on:(name,fn)=>{hooks.set(name,fn);},once:(name,fn)=>{hooks.set(name,fn);},callAll:(name)=>events.push(name)},
    fromUuid:async uuid=>uuid==='Token.actor'?{actor}:null,
    ChatMessage:{getSpeaker:()=>({actor:'actor'})},ui:{notifications:{warn:()=>{},error:()=>{}}},
    events,messages,actor,timers
  };
  vm.createContext(context);
  vm.runInContext(source+`\n globalThis.api={requestRoll,rollSkillFastV6,rollSavingThrowFastV6,evaluateFastDnd5eRolls,getD20ResultData,getGroupOutcome,getEffectiveRollState,validateSender,handleAsGM,allowParticipantReroll,challenges,applications,rollingTimeouts};`,context);
  const challenge={id:'trial',createdBy:'gm',testType:'save',testKey:'wis',dc:15,resolutionMode:'individual',participants:[{tokenUuid:'Token.actor'}],controls:{'Token.actor':{rollMode:mode,bonusFormula:bonus}},results:{},rolling:[],rollsUnlocked:true,showResultsImmediately:immediate};
  context.api.challenges.set(challenge.id,challenge);
  return {...context,context,api:context.api,challenge};
}
