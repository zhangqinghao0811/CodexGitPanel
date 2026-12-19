import {icon} from './icons.js';
import {renderDiff} from './diff.js';
import {renderGraph} from './graph.js';

// The packaged MCP App provides connectHost in the same module scope.
// The standalone browser mode does not import a native bridge.
const host=typeof connectHost==='function'?await connectHost():null;
const localStorage=(()=>{
  try { return window.localStorage; } catch {
    return Object.assign(Object.create(null),{
      getItem(k){return this[k]??null}, setItem(k,v){this[k]=String(v)}, removeItem(k){delete this[k]}
    });
  }
})();
const $=id=>document.getElementById(id);
const create=(tag,cls,text)=>{
  const el=document.createElement(tag);
  el.className=cls;
  if (text!==undefined) el.textContent=text;
  return el;
};
const setIcon=(button,symbol,title)=>{
  button.title=title;
  button.setAttribute('aria-label',title);
  button.replaceChildren(icon(symbol));
};
function tool(symbol,title,fn){
  const btn=create('button','');
  setIcon(btn,symbol,title);
  btn.onclick=e=>{e.stopPropagation();fn(e)};
  return btn;
}
document.querySelectorAll('[data-i]').forEach(el=>{
  el.append(icon(el.dataset.i));
  if(el.title)el.setAttribute('aria-label',el.title);
});
document.querySelectorAll('[data-close]').forEach(el=>el.onclick=()=>el.closest('dialog').close());
const params=new URLSearchParams(host?'':location.hash.slice(1));
const key=params.get('key') || localStorage.getItem('panelKey');
if(params.has('key')) history.replaceState(null,'','/');
let repo, repos=[], snapshot, detail, selected, patchData, busy=false;
let version=0, diffVersion=0, historyVersion=0, loading=false, lastSignature, timer;
let tree=localStorage.layout==='tree', split=localStorage.split==='true', auto=localStorage.auto!=='false';
let graphOpen=localStorage.graph!=='false';
const folds=new Set();
const stages=s=>s?.entries.filter(e=>!e.conflict&&![' ','?'].includes(e.x))||[];
const working=s=>s?.entries.filter(e=>!e.conflict&&e.y!==' ')||[];
const conflicts=s=>s?.entries.filter(e=>e.conflict)||[];
const areaNames={working:'更改',staged:'暂存的更改',conflict:'合并更改',history:'提交'};
const types={M:'已修改',A:'已添加',D:'已删除',R:'已重命名',C:'已复制',T:'类型改变','?':'未跟踪',U:'合并冲突'};
const leaf=p=>p.split('/').at(-1);
const draft=()=> 'draft-'+repo.id;
const mode=()=>document.documentElement.dataset.theme;
function status(text,kind=''){
  $('statusText').textContent=text;
  $('statusText').title=text;
  $('status').className='row '+kind;
}
function notice(text,fail=false){
  clearTimeout(timer);
  $('noticeText').textContent=text;
  $('notice').classList.toggle('error',fail);
  $('notice').hidden=false;
  timer=setTimeout(()=>$('notice').hidden=true,fail?9500:3500);
}
$('dismiss').onclick=()=>$('notice').hidden=true;
function error(e){notice(e.message || String(e),true)}
async function api(op,payload={}){
  if(host){
    const action=['mutate','add'].includes(op);
    return host.call(action?'git_action':'git_query',{id:repo?.id,op,...payload});
  }
  const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Panel-Key':key||''},
    body:JSON.stringify({id:repo?.id,op,...payload})}).catch(()=>{throw Error('无法连接本地服务。请双击「仅启动服务.cmd」后刷新。')});
  const data=await response.json();
  if(!response.ok) throw Error(response.status===403?'请双击「复制面板链接.cmd」，再将链接粘贴到地址栏打开。':data.error);
  return data;
}
function confirmAction(title,content,action,danger=false){
  $('question').textContent=title;
  $('bodyText').textContent=content;
  $('accept').textContent=action;
  $('accept').classList.toggle('danger',danger);
  $('confirmDialog').returnValue='';
  $('accept').onclick=()=>$('confirmDialog').close('yes');
  $('confirmDialog').showModal();
  return new Promise(resolve=>$('confirmDialog').onclose=()=>resolve($('confirmDialog').returnValue==='yes'));
}
let menuOwner;
function menuAt(x,y,items,owner) {
  hideCommitPreview();
  menuOwner=owner;
  const el=$('menu');el.replaceChildren();
  for(const item of items){
    if(!item){el.append(document.createElement('hr'));continue;}
    const [label,fn]=item;
    const btn=create('button','',label);
    btn.onclick=()=>{el.hidden=true;fn()};
    el.append(btn);
  }
  el.hidden=false;
  el.style.left=Math.max(1,Math.min(innerWidth-el.offsetWidth-3,x))+'px';
  el.style.top=Math.max(1,Math.min(innerHeight-el.offsetHeight-3,y))+'px';
  el.querySelector('button')?.focus();
}
document.addEventListener('pointerdown',e=>{
  if(!$('menu').contains(e.target))$('menu').hidden=true;
  if(!$('commitPreview').contains(e.target))hideCommitPreview();
});
$('menu').oncontextmenu=e=>e.preventDefault();
window.addEventListener('blur',()=>{$('menu').hidden=true;hideCommitPreview()});
$('menu').onkeydown=e=>{
  if(['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();
    const buttons=[...$('menu').querySelectorAll('button')];
    buttons.at((buttons.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1))%buttons.length)?.focus();
  }
};
async function copy(text) {
  try{await navigator.clipboard.writeText(text);}
  catch{
    // Embedded viewers can deny the Clipboard API. Keep a manual selection
    // available if the browser also blocks a user-initiated copy command.
    const dialog=$('copyDialog'), field=$('copyText');
    field.value=text;
    dialog.showModal();field.focus();field.select();
    try{if(!document.execCommand('copy'))return;}catch{return;}
    dialog.close();
  }
  notice('已复制到剪贴板');
}
$('copyDialog').onclose=()=>$('copyText').value='';
function renderPicker(){
  const query=$('query').value.trim().toLowerCase();
  $('prompt').hidden=true;
  const list=$('repoList');
  list.replaceChildren();
  for(const item of repos.filter(r=>r.root.toLowerCase().includes(query))){
    const active=item.id===repo?.id;
    const btn=create('button',active?'current':'');
    const label=create('div','fill');
    label.append(create('b','clip',item.name),create('small','clip',item.root));
    btn.append(icon(active?'check':'repo'),label);
    btn.title=item.root;
    btn.onclick=()=>{if(!busy){$('picker').close();selectRepo(item)}};
    list.append(btn);
  }
  if(!list.childElementCount) list.append(create('div','empty',query?'没有匹配的仓库':'没有已连接的仓库'));
}
async function pick(){
  if(busy||$('picker').open)return;
  $('query').value='';
  renderPicker();
  $('picker').showModal();$('query').focus();
  try{repos=(await api('list',{refresh:true})).repos;renderPicker();}catch(e){$('prompt').textContent=e.message;$('prompt').hidden=false;}
}
$('query').oninput=renderPicker;
$('query').onkeydown=e=>{
  if(e.isComposing)return;
  const first=$('repoList').querySelector('button');
  if(e.key==='Enter'){if(first)first.click();else $('add').click();}
  if(e.key==='ArrowDown'){e.preventDefault();first?.focus();}
};
$('repoList').onkeydown=e=>{
  if(e.key==='ArrowUp'||e.key==='ArrowDown'){
    e.preventDefault();
    (e.key==='ArrowUp'?e.target.previousElementSibling||$('query'):e.target.nextElementSibling)?.focus();
  }
};
$('add').onclick=async()=>{
  const root=$('query').value.trim().replace(/^"(.*)"$/,'');
  if(!root){$('prompt').textContent='请在上方粘贴你信任的本地 Git 仓库目录，再点添加。';$('prompt').hidden=false;$('query').focus();return;}
  $('add').disabled=true;
  try{
    const item=await api('add',{root});
    repos=(await api('list')).repos;
    $('picker').close();selectRepo(item);
  }catch(e){$('prompt').textContent=e.message;$('prompt').hidden=false;}
  finally{$('add').disabled=false;}
};
$('repo').onclick=pick;
$('picker').addEventListener('click',e=>{
  if(e.target!==$('picker'))return;
  const r=$('picker').getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('picker').close();
});
function selectRepo(item){
  if(busy)return;
  hideCommitPreview();$('menu').hidden=true;
  version++;historyVersion++;
  closeDetail();
  folds.clear();
  lastSignature=undefined;
  snapshot=null;repo=item;loading=false;
  if(!host)localStorage.lastRepo=item.id;
  $('name').textContent=item.name;
  $('repo').title=item.root+'  ·  切换仓库 (Ctrl+P)';
  document.title=item.name+' · 源代码管理';
  $('branch').textContent=$('sync').textContent=$('counts').textContent='';
  $('message').value=localStorage.getItem(draft())||'';
  $('message').disabled=false;
  $('filter').value='';$('filterBox').hidden=true;
  $('groups').replaceChildren();$('graph').replaceChildren();
  $('notice').hidden=true;
  status('正在读取仓库…','pending');updateCommit();updateSync();refresh(true);
}
const remoteActions={pull:'拉取',push:'推送'};
function updateSync(currentAction){
  const unavailable=!snapshot?'正在读取仓库':
    !snapshot.head||snapshot.branch.startsWith('HEAD (')?'请先切换到已有提交的本地分支':
    !snapshot.upstream?'当前分支未设置上游':conflicts(snapshot).length?'请先解决冲突':'';
  for(const [action,label] of Object.entries(remoteActions)){
    const button=$(action);
    button.disabled=busy||!!unavailable;
    button.setAttribute('aria-busy',String(currentAction===action));
    button.setAttribute('aria-label',label);
    const pulling=action==='pull';
    const count=pulling?snapshot?.behind:snapshot?.ahead;
    button.dataset.pending=String(!!count);
    const target=unavailable||(pulling?'从 '+snapshot.upstream+' 拉取到 '+snapshot.branch+'（仅快进）':
      '推送 '+snapshot.branch+' 到 '+snapshot.upstream);
    button.title=(unavailable?label+' · ':'')+target+(count?' · '+count+' 个提交':'');
  }
}
for(const action of Object.keys(remoteActions))$(action).onclick=()=>mutate(action);
function updateCommit(){
  const count=stages(snapshot).length;
  $('commit').disabled=busy||!count||!$('message').value.trim()||!!conflicts(snapshot).length;
  $('commit').title=count?'仅提交暂存的 '+count+' 个文件 (Ctrl+Enter)':'请先点击 + 暂存更改';
}
$('message').oninput=()=>{
  if(repo)localStorage.setItem(draft(),$('message').value);
  updateCommit();
};
$('commit').onclick=()=>mutate('commit');
async function mutate(action,entry,guard){
  if(busy||!snapshot)return;
  if(action==='commit'&&$('commit').disabled)return;
  const {head,indexId,branch,upstream}=snapshot;
  const message=$('message').value;
  busy=true;version++;loading=false;updateCommit();updateSync(action);
  $('repo').disabled=$('message').disabled=true;
  const names={...remoteActions,stage:'暂存',unstage:'取消暂存',stageAll:'暂存全部更改',unstageAll:'取消全部暂存',commit:'提交',discard:'还原'};
  try{
    if(action==='discard'){
      if(!guard) guard=(await api('diff',{scope:'working',path:entry.path})).guard;
      if(!guard)throw Error('该文件不能安全还原。');
      if(!await confirmAction('放弃未暂存的更改？',repo.name+'  ·  '+branch+'\n'+entry.path+'\n\n文件将恢复到暂存区版本。未暂存的编辑会丢失，此操作无法撤销。','放弃更改',true))return;
    }
    if(action==='stage'&&entry.conflict&&!await confirmAction('标记冲突已解决？',entry.path+'\n请确认已在编辑器中解决此文件的冲突。','暂存'))return;
    status('正在'+names[action]+'…','pending');
    const result=await api('mutate',{action,path:entry?.path,guard,message:action==='commit'?message:undefined,head,indexId,branch,upstream});
    if(remoteActions[action])notice(result.info+' · '+upstream);
    if(action==='commit'){
      $('message').value='';localStorage.removeItem(draft());
      notice('已提交到 '+branch+'，未推送到远端');
    }
    if(selected&&selected.scope!=='history')closeDiff();
  }catch(e){error(e)}
  finally{
    busy=false;$('repo').disabled=$('message').disabled=false;
    updateSync();await refresh(true);updateCommit();
  }
}
const preview=$('commitPreview');
let previewTimer;
function hideCommitPreview(){
  clearTimeout(previewTimer);
  preview.hidden=true;
}
function leaveCommit(){
  clearTimeout(previewTimer);
  if(!preview.hidden)previewTimer=setTimeout(hideCommitPreview,160);
}
function commitMessage(commit){
  return commit.message??commit.subject??'';
}
function renderMessage(container,commit){
  const message=commitMessage(commit)||'（无提交说明）';
  const title=message.split('\n',1)[0];
  container.replaceChildren(create('b','',title),message.slice(title.length));
  container.scrollTop=0;
}
function previewCommit(row,commit,byline,refs,x){
  hideCommitPreview();
  if(!$('menu').hidden)return;
  previewTimer=setTimeout(()=>{
    if(!row.isConnected||!row.offsetHeight||!$('menu').hidden)return;
    const {top,bottom}=row.getBoundingClientRect();
    const above=top>=innerHeight-bottom;
    renderMessage($('commitLog'),commit);
    $('commitMeta').textContent=[byline,...refs].join('\n');
    $('commitId').textContent=commit.oid.slice(0,8);
    $('copyCommitId').onclick=()=>copy(commit.oid);
    $('copyCommitMessage').onclick=()=>copy(commitMessage(commit));
    preview.style.setProperty('--space',(above?top:innerHeight-bottom)-6+'px');
    preview.hidden=false;
    $('commitText').scrollTop=0;
    preview.style.left=Math.max(6,Math.min(x-120,innerWidth-preview.offsetWidth-6))+'px';
    preview.style.top=(above?top-preview.offsetHeight:bottom)+'px';
  },360);
}
preview.onpointerenter=()=>clearTimeout(previewTimer);
preview.onpointerleave=leaveCommit;
$('graph').onscroll=hideCommitPreview;
window.addEventListener('resize',hideCommitPreview);
function commitMenu(row,commit,event){
  if(event.type==='contextmenu'&&!$('menu').hidden&&menuOwner===row)return;
  const {left,bottom}=row.getBoundingClientRect();
  const keys=event.type==='keydown'||(!event.clientX&&!event.clientY);
  menuAt(keys?left+18:event.clientX,keys?bottom:event.clientY,[
    ['复制提交 ID',()=>copy(commit.oid)],
    ['复制提交信息',()=>copy(commitMessage(commit))]
  ],row);
}
async function loadHistory(){
  if(!repo||!graphOpen)return;
  hideCommitPreview();
  const ticket=++historyVersion;
  try{
    const result=await api('history');
    if(ticket===historyVersion){
      hideCommitPreview();
      renderGraph($('graph'),result,{onSelect:showCommit,onMenu:commitMenu,onPreview:previewCommit,onLeave:leaveCommit});
    }
  }catch(e){if(ticket===historyVersion)$('graph').replaceChildren(create('div','empty',e.message));}
}
async function refresh(force=false){
  if(!repo){if(force)location.reload();return;}
  if(busy || (loading&&!force))return;
  const ticket=++version;
  loading=true;
  if(force)$('refresh').classList.add('spinning');
  try{
    const data=await api('status');
    if(ticket!==version)return;
    const signature=JSON.stringify(data);
    const newHead=['head','branch','upstream','ahead','behind'].some(field=>snapshot?.[field]!==data[field]);
    snapshot=data;
    if(force||signature!==lastSignature){
      $('branch').textContent=data.branch || 'HEAD';
      $('sync').textContent=data.upstream?(data.behind?data.behind+'↓ ':'')+(data.ahead?data.ahead+'↑':''):'';
      $('branchInfo').title=data.branch+(data.upstream?'\n相对 '+data.upstream+'  领先 '+data.ahead+'，落后 '+data.behind:'');
      $('counts').textContent=stages(data).length+' 已暂存 · '+working(data).length+' 更改';
      renderGroups();
      if(newHead||force)loadHistory();
      lastSignature=signature;
    }
    updateCommit();updateSync();
    status(auto?'自动刷新':'手动刷新');
    if(selected && selected.scope!=='history' && !document.querySelector('dialog[open]')) {
      const entry=data.entries.find(e=>e.path===selected.entry.path);
      const match=selected.scope==='staged'?stages(data):selected.scope==='conflict'?conflicts(data):working(data);
      if(!entry||!match.includes(entry))closeDiff();else {
        const paths=new Set(match.map(row=>row.path));
        const visible=selected.all.filter(e=>paths.has(e.path));
        await showDiff(entry,selected.scope,visible,true);
      }
    }
  }catch(e){
    if(ticket===version){status(e.message,'failed');if(force)error(e);}
  }finally{
    if(ticket===version){loading=false;$('refresh').classList.remove('spinning');}
  }
}

async function openTab(entry,scope,source=false){
  if(!host || !repo)return;
  const origin=repo;
  try {
    const args={id:origin.id,scope:scope==='conflict'?'working':scope,path:entry.path,oid:detail?.oid};
    const target=source?await host.call('git_query',{...args,op:'source'}):await host.call('git_diff_tab',args);
    if(origin===repo)await host.open(target.path);
  }catch(e){error(e)}
}
function commands(entry,scope,guard){
  const list=[];
  if(host&&entry.y!=='D'&&entry.status!=='D')list.push(['file','打开工作区文件',()=>openTab(entry,scope,true)]);
  if(scope==='staged')list.push(['minus','取消暂存更改',()=>mutate('unstage',entry)]);
  if(scope==='working'||scope==='conflict'){
    if(!entry.conflict&&!entry.submodule&&['M','D'].includes(entry.y))list.push(['undo','放弃更改',()=>mutate('discard',entry,guard)]);
    list.push(['plus','暂存更改',()=>mutate('stage',entry)]);
  }
  return list;
}
const fileRowSelector='.file[data-path][data-scope]';
function fileIcon(path){
  const ext=path.split('.').at(-1).toLowerCase();
  const type=/^(js|ts|cs|gd|rs|mjs|css|html|py|cpp|c|h|java|go|lua|gdshader)$/.test(ext)?'code':
    /^(png|webp|jpeg|jpg|svg|ico|tga|bmp)$/.test(ext)?'image':
    /^(json|yml|cfg|toml|tres|tscn|godot|xml)$/.test(ext)?'data':'file';
  const el=icon(type,15);
  el.classList.add('file-icon');
  el.dataset.kind=type;
  return el;
}
function fileRow(entry,scope,all,depth=0){
  const code=entry.conflict?'U':scope==='staged'?entry.x:scope==='history'?entry.status:entry.y;
  const type=({A:'added','?':'added',R:'renamed',U:'conflict',D:'deleted'})[code]||'modified';
  const row=create('div','file row '+type);
  const file=entry.path;
  row.title=(entry.oldPath?entry.oldPath+' → ':'')+file+' · '+(types[code]||code);
  row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label',row.title);
  row.dataset.path=file;row.dataset.scope=scope;
  if(depth)row.style.paddingLeft=(23+depth*13)+'px';
  row.append(fileIcon(file));
  const label=create('span','row fill fileLabel');
  label.append(create('span','clip fileName',leaf(file)));
  const dir=file.slice(0,-leaf(file).length).replace(/\/$/,'');
  if(!tree && dir)label.append(create('span','fileDir',dir));
  const buttons=create('span','row actions');
  const actions=commands(entry,scope);
  for(const item of actions)buttons.append(tool(...item));
  row.append(label,buttons,create('span','tag',code==='?'?'U':entry.conflict?'!':code));
  const open=()=>host?openTab(entry,scope):showDiff(entry,scope,all);
  row.onclick=open;
  row.onkeydown=e=>{
    if(e.target!==row)return;
    if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();
      const rows=[...row.closest('.scroll').querySelectorAll(fileRowSelector)];
      rows[rows.indexOf(row)+(e.key==='ArrowDown'?1:-1)]?.focus();
    }
  };
  row.oncontextmenu=e=>{
    e.preventDefault();
    menuAt(e.clientX,e.clientY,[['查看更改',open],...actions.map(a=>[a[1],a[2]]),null,
      ['复制相对路径',()=>copy(file)],['复制路径',()=>copy(repo.root+'\\'+file.replaceAll('/','\\'))]]);
  };
  return row;
}
function fileList(entries,scope){
  const box=create('div','files');
  const root={dirs:new Map(),items:[]};
  for (const entry of entries){
    let dir=root;
    if(tree)for(const segment of entry.path.split('/').slice(0,-1)){
      if(!dir.dirs.has(segment))dir.dirs.set(segment,{dirs:new Map(),items:[]});
      dir=dir.dirs.get(segment);
    }
    dir.items.push(entry);
  }
  const sorted=[];
  const show=(node,prefix,depth)=>{
    for(let [name,child] of node.dirs){
      while(!child.items.length && child.dirs.size===1){
        const [part,next]=child.dirs.entries().next().value;
        name+='/'+part;child=next;
      }
      const id=prefix+'/'+name, folded=folds.has(id);
      const button=create('button','row folder');
      button.style.paddingLeft=(11+depth*13)+'px';
      button.append(icon(folded?'right':'down',14),icon(folded?'folder':'open',15),create('span','clip',name));
      button.title=name;
      button.setAttribute('aria-expanded',String(!folded));
      button.onclick=()=>{toggle(id);scope==='history'?renderFiles():renderGroups()};
      box.append(button);
      if(!folded)show(child,id,depth+1);
    }
    for(const entry of node.items){
      sorted.push(entry);box.append(fileRow(entry,scope,sorted,depth));
    }
  };
  show(root,scope,0);return box;
}
function toggle(id){if(folds.has(id))folds.delete(id);else folds.add(id)}
function renderGroups(){
  if(!snapshot)return;
  const box=$('groups');
  const q=$('filter').value.trim().toLowerCase();
  const all=[['conflict',conflicts(snapshot)],['staged',stages(snapshot)],['working',working(snapshot)]];
  box.replaceChildren();
  $('scm').classList.toggle('clean',!snapshot.entries.length);
  for(const [scope,files] of all){
    if(!files.length && scope!=='working')continue;
    const filtered=files.filter(e=>e.path.toLowerCase().includes(q));
    const group=create('section','group'), header=create('div','section row');
    const btn=create('button','row fill heading');
    const open=!folds.has(scope);
    btn.append(icon(open?'down':'right',15),areaNames[scope]);
    btn.onclick=()=>{toggle(scope);renderGroups()};
    btn.setAttribute('aria-expanded',String(open));
    header.append(btn);
    if(files.length&&!q&&scope!=='conflict'&&!conflicts(snapshot).length){
      const staged=scope==='staged';
      header.append(tool(staged?'minus':'plus',staged?'取消暂存所有更改':'暂存所有更改',()=>mutate(staged?'unstageAll':'stageAll')));
    }
    header.append(create('span','count',filtered.length));group.append(header);
    if(open){
      if(filtered.length) group.append(fileList(filtered,scope));
      else if(q) group.append(create('div','empty','没有匹配的文件'));
      else if(!snapshot.entries.length){
        const empty=create('div','empty');
        empty.append(icon('clean',18),'工作区干净，没有待提交的更改');group.append(empty);
      }
    }
    box.append(group);
  }
  highlight();
}
function highlight(){
  document.querySelectorAll(fileRowSelector).forEach(el=>{
    el.classList.toggle('chosen',!!selected&&el.dataset.path===selected.entry.path&&el.dataset.scope===selected.scope);
  });
}
function renderFiles(){
  if(detail?.files)$('files').replaceChildren(fileList(detail.files,'history'));
  highlight();
}
async function showCommit(commit){
  hideCommitPreview();closeDiff();detail=commit;
  $('hash').textContent=commit.oid.slice(0,9);$('hash').title=commit.oid;
  const when=new Date(commit.time*1000).toLocaleString('zh-CN',{hour12:false});
  renderMessage($('detailInfo'),commit);
  $('detailInfo').append(create('small','',commit.author+' · '+when));
  $('fileCount').textContent='…';
  $('files').replaceChildren(create('div','empty','正在加载…'));
  $('scm').hidden=true;$('details').hidden=false;
  try{
    const result=await api('files',{oid:commit.oid});
    if(detail!==commit)return;
    detail.files=result.files;
    $('fileCount').textContent=result.files.length;renderFiles();
  }catch(e){if(detail===commit)error(e)}
}
function closeDetail(){
  closeDiff();detail=null;$('scm').hidden=false;$('details').hidden=true;
}
$('detailBack').onclick=closeDetail;
$('copyHash').onclick=()=>copy(detail.oid);
function closeDiff(){
  diffVersion++;selected=null;patchData=null;
  $('preview').hidden=true;$('patch').replaceChildren();
  $('scm').inert=$('details').inert=false;highlight();
}
function paint(){
  if(!patchData)return;
  const {added,removed}=renderDiff($('patch'),patchData,split);
  $('adds').textContent='+'+added;$('dels').textContent='−'+removed;
  setIcon($('split'),split?'unified':'split',split?'统一对比':'并排对比');
}
const narrow=matchMedia('(max-width:739px)');
function preventFocus(){
  $('scm').inert=$('details').inert=!!selected&&narrow.matches;
}
narrow.addEventListener('change',preventFocus);
async function showDiff(entry,scope,all,background=false){
  const ticket=++diffVersion;
  selected={entry,scope,all};
  if(!background){
    patchData=null;$('patch').replaceChildren(create('div','empty','正在读取差异…'));
    $('preview').hidden=false;
    $('diffActions').replaceChildren();
    $('adds').textContent=$('dels').textContent='';
    preventFocus();highlight();
    $('closeDiff').focus({preventScroll:true});
  }
  $('diffTitle').textContent=leaf(entry.path);$('diffTitle').title=entry.path;
  const where=scope==='history'?detail.oid.slice(0,8):areaNames[scope];
  $('scope').textContent=where+'  ·  '+(entry.oldPath?entry.oldPath+' → ':'')+entry.path;
  $('scope').title=$('scope').textContent;
  $('previous').disabled=$('next').disabled=all.length<2;
  try{
    const result=await api('diff',{scope:scope==='conflict'?'working':scope,path:entry.path,oid:detail?.oid});
    if(ticket!==diffVersion)return;
    if(background&&JSON.stringify(patchData)===JSON.stringify(result))return;
    patchData=result;
    $('diffActions').replaceChildren(...commands(entry,scope,result.guard).map(item=>tool(...item)));
    paint();
  }catch(e){
    if(ticket!==diffVersion)return;
    patchData=null;$('diffActions').replaceChildren();
    $('patch').replaceChildren(create('div','empty',e.message));
  }
}
function jump(change){
  if(!selected)return;
  const {entry,scope,all}=selected;
  const index=all.findIndex(e=>e.path===entry.path);
  showDiff(all[(index+change+all.length)%all.length],scope,all);
}
$('closeDiff').onclick=closeDiff;
$('previous').onclick=()=>jump(-1);$('next').onclick=()=>jump(1);
$('split').onclick=()=>{split=!split;localStorage.split=split;paint()};

function layout(){
  setIcon($('layout'),tree?'list':'tree',tree?'以列表形式查看':'以树形式查看');
  renderGroups();renderFiles();
}
$('layout').onclick=()=>{tree=!tree;localStorage.layout=tree?'tree':'list';layout()};
function search(){
  closeDetail();$('filterBox').hidden=false;$('filter').focus();$('filter').select();
}
$('search').onclick=search;
$('filter').oninput=renderGroups;
$('filterClose').onclick=()=>{$('filterBox').hidden=true;$('filter').value='';renderGroups()};
$('refresh').onclick=()=>refresh(true);
function toggleGraph(){
  hideCommitPreview();
  $('history').classList.toggle('folded',!graphOpen);
  $('graph').hidden=$('graphActions').hidden=!graphOpen;
  $('graphToggle').setAttribute('aria-expanded',String(graphOpen));
  $('graphCaret').replaceChildren(icon(graphOpen?'down':'right'));
  if(graphOpen)loadHistory();
}
$('graphRefresh').onclick=loadHistory;
$('graphToggle').onclick=()=>{graphOpen=!graphOpen;localStorage.graph=graphOpen;toggleGraph()};
const handle=$('resize');
function resize(value){
  if(value)$('scm').style.setProperty('--graph-size',value);
  else $('scm').style.removeProperty('--graph-size');
}
handle.onpointerdown=e=>{
  if(!graphOpen||e.button!==0)return;
  handle.setPointerCapture(e.pointerId);handle.classList.add('drag');
};
handle.onpointermove=e=>{
  if(!handle.hasPointerCapture(e.pointerId))return;
  const {height,bottom}=$('scm').getBoundingClientRect();
  resize(Math.max(8,Math.min(85,(bottom-e.clientY)*100/height))+'%');
};
handle.onlostpointercapture=()=>{
  handle.classList.remove('drag');
  localStorage.graphSize=$('scm').style.getPropertyValue('--graph-size');
};
handle.ondblclick=()=>{resize();localStorage.removeItem('graphSize')};
$('options').onclick=()=>{
  const items=[
    ['切换仓库…',pick],
    [tree?'以列表形式查看':'以树形式查看',()=>$('layout').click()],
    ['筛选更改…',search],
    [auto?'关闭自动刷新':'开启自动刷新',()=>{auto=!auto;localStorage.auto=auto;refresh(true)}],
    [mode()==='dark'?'切换至浅色主题':'切换至深色主题',()=>{localStorage.theme=document.documentElement.dataset.theme=mode()==='dark'?'light':'dark'}],
    null,
    ['复制仓库路径',()=>repo&&copy(repo.root)],
    ['停止本地服务',async()=>{
      if(busy||!await confirmAction('停止本地服务？','所有面板将断开连接。双击「仅启动服务.cmd」即可重新启动。','停止服务'))return;
      try{await api('stop');auto=false;status('已停止服务，请启动后刷新','failed');$('commit').disabled=true;}catch(e){error(e)}
    }]
  ];
  if(host)items.pop();
  menuAt(innerWidth,32,items);
};
document.addEventListener('keydown',e=>{
  if(e.isComposing||document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'){
    if(!$('menu').hidden){$('menu').hidden=true;menuOwner?.focus({preventScroll:true});}
    else if(!preview.hidden)hideCommitPreview();
    else if(selected)closeDiff();
    else if(detail)closeDetail();
    else if(!$('filterBox').hidden)$('filterClose').click();
    return;
  }
  if(e.ctrlKey&&e.key==='Enter'&&e.target===$('message'))$('commit').click();
  else if(e.ctrlKey&&e.key==='p')pick();
  else if(e.ctrlKey&&e.key==='f'&&!selected)search();
  else if(e.key==='F5')refresh(true);
  else if(e.altKey&&selected&&['ArrowUp','ArrowDown'].includes(e.key))jump(e.key==='ArrowUp'?-1:1);
  else return;
  e.preventDefault();
});
function tick(){
  if(auto&&!document.hidden&&!document.querySelector('dialog[open]'))refresh();
}
async function start(){
  document.documentElement.dataset.theme=(localStorage.theme||host?.theme)==='light'?'light':'dark';
  layout();toggleGraph();resize(localStorage.graphSize);
  $('message').disabled=true;
  try{
    const list=await api('list');
    repos=list.repos;
    if(!host)localStorage.panelKey=key;
    const target=host?repos.find(r=>r.id===list.projectId):
      repos.find(r=>r.id===(params.get('repo')||localStorage.lastRepo))||repos[0];
    if(target)selectRepo(target);
    else {status('请选择本地 Git 仓库');pick();}
    setInterval(tick,4500);
    document.addEventListener('visibilitychange',tick);
    window.addEventListener('focus',tick);
  }catch(e){status('未连接','failed');$('groups').replaceChildren(create('div','empty',e.message));}
}
start();
