import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {setImmediate as settle} from 'node:timers/promises';
import {htmlFor} from '../plugin.mjs';

// Run the shipped module with a mock host. No browser, network, or real Git
// mutation is involved; exercise the button handlers and JSON-RPC payloads.
async function mount(projectId,commits=[]){
  const html=await htmlFor('ui://git-panel/changes.html');
  const created=[];
  const node=()=>{
    const classes=new Set();
    const el={
      dataset:{},value:'',style:{removeProperty(){},setProperty(){}},classes,children:[],events:{},
      classList:{toggle(k,v){if(v)classes.add(k);else classes.delete(k)},add(k){classes.add(k)},remove(k){classes.delete(k)}},
      setAttribute(k,v){this[k]=String(v)},addEventListener(k,fn){this.events[k]=fn},
      append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},
      querySelector(){return this.children[0]},contains(){return false},
      getBoundingClientRect(){return {top:400,bottom:424,left:0}},
      focus(){},select(){this.selected=true},showModal(){this.open=true}
    };
    created.push(el);
    return el;
  };
  const controls=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,node()]));
  const document={body:{set textContent(msg){throw Error(msg)}},documentElement:node(),addEventListener(){},getElementById:id=>controls[id],
    createElement:node,createElementNS:node,createDocumentFragment:node,querySelector:()=>null,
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
      result={structuredContent:args.op==='list'?{repos,projectId}:args.op==='status'?state:args.op==='history'?{commits}:{info:'完成'}};
    }
    queueMicrotask(()=>receive({source:parent,origin:'https://host.test',data:{id,result,jsonrpc:'2.0'}}));
  }};
  const window={parent,localStorage:storage,addEventListener(name,fn){if(name==='message')receive=fn}};
  const code=html.match(/<script type="module">([\s\S]+?)<\/script>/)[1];
  const timers=new Set(),copies=[];
  const clipboard={async writeText(text){copies.push(text)}};
  await runInNewContext(code,{window,document,URLSearchParams,matchMedia:node,innerWidth:350,innerHeight:540,
    navigator:{clipboard},setTimeout(fn){timers.add(fn);return fn},clearTimeout(fn){timers.delete(fn)},setInterval(){}});
  await settle();
  return {controls,calls,storage,state,created,html,copies,clipboard,runTimers(){
    for(const fn of [...timers])if(timers.delete(fn))fn();
  }};
}

test('commit preview and context menu copy the selected full ID and multiline log without opening files',async()=>{
  const subject='完整说明',message=subject+'\n\n  保留缩进\n<b>原文</b>\n\n最后一行';
  const commit={oid:'8'.repeat(40),parents:[],author:'Sam',time:1,decorations:[],subject,message};
  const tip={...commit,oid:'a'.repeat(40),subject:'另一条记录',message:'另一条记录',parents:[commit.oid]};
  const {controls,calls,created,copies,clipboard,runTimers}=await mount('b',[tip,commit]);
  controls.graphToggle.onclick();
  await settle();
  const row=created.find(el=>el.dataset.oid===commit.oid);
  Object.assign(row,{isConnected:true,offsetHeight:24});
  row.events.pointerenter({clientX:120});
  runTimers();
  assert.equal(controls.commitPreview.hidden,false);
  const [title,body]=controls.commitLog.children;
  assert.equal(title.textContent+body,message);
  row.events.pointerleave();
  controls.commitPreview.onpointerenter();
  runTimers();
  assert.equal(controls.commitPreview.hidden,false);
  const event={button:2,clientX:120,clientY:410,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true}};
  row.events.pointerdown({...event,type:'pointerdown'});
  const menu=controls.menu.children;
  assert.equal(controls.commitPreview.hidden,true);
  assert.deepEqual(menu.map(el=>el.textContent),['复制提交 ID','复制提交信息']);
  const context={...event,type:'contextmenu'};
  row.events.contextmenu(context);
  assert.ok(context.prevented&&context.stopped);
  assert.equal(controls.menu.children,menu);
  menu[0].onclick();
  row.events.contextmenu({...event,type:'contextmenu'});
  controls.menu.children[1].onclick();
  assert.deepEqual(copies,[commit.oid,message]);
  assert.ok(!calls.some(c=>c.op==='files'||c.op==='mutate'));
  clipboard.writeText=async()=>{throw Error('blocked')};
  row.events.keydown({...event,type:'keydown',shiftKey:true,key:'F10'});
  controls.menu.children[1].onclick();
  await settle();
  assert.ok(controls.copyDialog.open&&controls.copyText.selected);
  assert.equal(controls.copyText.value,message);
});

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
