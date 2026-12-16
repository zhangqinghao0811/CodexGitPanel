import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {setImmediate as settle} from 'node:timers/promises';
import {htmlFor} from '../plugin.mjs';

// Run the shipped module with a mock host. No browser, network, or real Git
// mutation is involved; exercise the button handlers and JSON-RPC payloads.
async function mount(projectId){
  const html=await htmlFor('ui://git-panel/changes.html');
  const created=[];
  const node=()=>{
    const classes=new Set();
    const el={
      dataset:{},value:'',style:{removeProperty(){}},classes,
      classList:{toggle(k,v){if(v)classes.add(k);else classes.delete(k)},add(k){classes.add(k)},remove(k){classes.delete(k)}},
      setAttribute(k,v){this[k]=String(v)},addEventListener(){},append(){},replaceChildren(){},
      focus(){},showModal(){this.open=true}
    };
    created.push(el);
    return el;
  };
  const controls=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,node()]));
  const document={body:{set textContent(msg){throw Error(msg)}},documentElement:node(),addEventListener(){},getElementById:id=>controls[id],
    createElement:node,createElementNS:node,querySelector:()=>null,
    querySelectorAll:selector=>selector==='.file[data-path][data-scope]'?created.filter(el=>el.dataset.path):[]};
  const storage={lastRepo:'a',graph:'false',getItem:()=>null};
  const repos=['a','b'].map(id=>({id,root:'/'+id,name:'repo-'+id}));
  const calls=[];
  const state={head:'abc',branch:'main',indexId:'index',upstream:'Gitea/main',ahead:2,behind:0,entries:[]};
  let receive;
  const parent={postMessage({id,method,params}){
    if(id===undefined)return;
    let result={hostContext:{theme:'light'}};
    if(method==='tools/call'){
      const args=params.arguments;
      calls.push({tool:params.name,...args});
      result={structuredContent:args.op==='list'?{repos,projectId}:args.op==='status'?state:{info:'完成'}};
    }
    queueMicrotask(()=>receive({source:parent,origin:'https://host.test',data:{id,result,jsonrpc:'2.0'}}));
  }};
  const window={parent,localStorage:storage,addEventListener(name,fn){if(name==='message')receive=fn}};
  const code=html.match(/<script type="module">([\s\S]+?)<\/script>/)[1];
  await runInNewContext(code,{window,document,URLSearchParams,matchMedia:node,setTimeout(){},clearTimeout(){},setInterval(){}});
  await settle();
  return {controls,calls,storage,state,created,html};
}

test('graph header groups pull, push and refresh in order and folds them together',async()=>{
  const {html,controls}=await mount('b');
  assert.doesNotMatch(html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)[0],/id="(pull|push)"/);
  const actions=html.match(/<section id="history">[\s\S]*?<div id="graphActions"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.deepEqual([...actions.matchAll(/<button id="([^"]+)"/g)].map(m=>m[1]),['pull','push','graphRefresh']);
  assert.equal(controls.graphActions.hidden,true);
  controls.graphToggle.onclick();
  assert.equal(controls.graphActions.hidden,false);
  controls.graphToggle.onclick();
  assert.equal(controls.graphActions.hidden,true);
});

test('document icons do not inherit file row styles, selection or keyboard focus',async()=>{
  const {controls,state,created}=await mount('b');
  state.entries=['PHYSICS.md','LICENSE','game.gd','map.png','level.json'].map(path=>({path,x:' ',y:'M'}));
  await controls.refresh.onclick();
  const icons=created.filter(el=>el.classes.has('file-icon'));
  assert.deepEqual(icons.map(el=>el.dataset.kind),['file','file','code','image','data']);
  for(const icon of icons){
    assert.deepEqual([...icon.classes],['file-icon']);
    assert.equal(icon.width,'15');
    assert.equal(icon.height,'15');
    assert.equal(icon['aria-hidden'],'true');
  }
  const rows=created.filter(el=>el.dataset.path);
  let focused;
  for(const row of rows){
    row.closest=()=>({querySelectorAll:selector=>{
      assert.equal(selector,'.file[data-path][data-scope]');
      return rows;
    }});
    row.focus=()=>{focused=row.dataset.path};
    assert.equal(row.classes.has('chosen'),false);
  }
  rows[0].onkeydown({target:rows[0],key:'ArrowDown',preventDefault(){}});
  assert.equal(focused,'LICENSE');
  rows[1].onkeydown({target:rows[1],key:'ArrowUp',preventDefault(){}});
  assert.equal(focused,'PHYSICS.md');
});

test('desktop panel ignores global lastRepo and routes toolbar actions to the thread repository',async()=>{
  const {controls,calls,storage,state}=await mount('b');
  assert.equal(controls.name.textContent,'repo-b');
  assert.equal(storage.lastRepo,'a');
  assert.match(controls.push.title,/Gitea\/main/);
  for(const action of ['push','pull']){
    assert.equal(controls[action].disabled,false);
    const done=controls[action].onclick();
    assert.equal(controls.pull.disabled,true);
    assert.equal(controls.push.disabled,true);
    await done;
    assert.deepEqual(calls.at(-2),{tool:'git_action',id:'b',op:'mutate',action,
      head:state.head,branch:state.branch,indexId:state.indexId,upstream:state.upstream});
    assert.equal(calls.at(-1).op,'status');
  }
  state.upstream='';
  await controls.refresh.onclick();
  assert.equal(controls.pull.disabled,true);
  assert.equal(controls.push.disabled,true);
});

test('desktop requests a selection if the current project cannot be resolved',async()=>{
  const {controls,calls}=await mount(null);
  assert.ok(controls.picker.open);
  assert.ok(calls.every(call=>call.op==='list'));
});
