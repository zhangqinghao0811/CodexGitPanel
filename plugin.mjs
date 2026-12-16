import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {lstat,mkdir,realpath,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {repositories,dataDir} from './repositories.mjs';
import {projectId} from './project.mjs';
import {status} from './git.mjs';
import {commitFiles} from './history.mjs';
import {makeActions} from './server.mjs';

const mimeType='text/html;profile=mcp-app';
const panelUri='ui://git-panel/changes.html', viewerUri='ui://git-panel/diff.html';
const pages=new Map([[panelUri,'Git 源代码管理'],[viewerUri,'Git 差异']]);
const inputSchema={type:'object',properties:{},additionalProperties:false};
const fileInputSchema={type:'object',required:['file'],properties:{file:{
  type:'object',properties:{name:{type:'string'},resourceUri:{type:'string'}},required:['name','resourceUri']
}}};
function endpoint(name,title,resourceUri,entry,shape=inputSchema) {
  return {name,title,description:title,inputSchema:shape,annotations:{readOnlyHint:true,openWorldHint:false},
    _meta:{ui:{resourceUri,visibility:['app']},'openai/ui':{entrypoints:[entry]}}};
}
function operation(name,title,fields,readOnlyHint){
  return {name,title,description:title,
    inputSchema:{type:'object',properties:fields,additionalProperties:false},
    annotations:{readOnlyHint,destructiveHint:name==='git_action',openWorldHint:false},
    _meta:{ui:{visibility:['app']}}};
}
const string={type:'string'};
const common={id:string,path:string,scope:string,oid:string};
const tools=[
  endpoint('git_panel','Git 源代码管理',panelUri,{type:'thread'}),
  endpoint('git_view','Git 差异',viewerUri,{type:'file',extensions:['.gitpaneldiff']},fileInputSchema),
  endpoint('git_panel_file','Git 源代码管理',panelUri,{type:'file',extensions:['.gitpanel']},fileInputSchema),
  operation('git_query','读取当前面板的 Git 状态与差异',{...common,op:string,refresh:{type:'boolean'}},true),
  operation('git_view_diff','读取独立标签页的文件差异',{name:string},true),
  operation('git_diff_tab','为单文件差异创建本地查看入口',common,false),
  operation('git_action','管理所选仓库、暂存区和工作区，拉取或推送当前分支',{id:string,op:string,root:string,action:string,path:string,message:string,guard:string,head:string,indexId:string,branch:string,upstream:string},false),
];
const asset=file=>readFile(new URL('./public/'+file,import.meta.url),'utf8');

// The packaged resources have no external URLs. Each module runs in its own
// function scope, with only the named imports shared between them.
export async function htmlFor(uri) {
  if(!pages.has(uri))throw Error('未找到资源');
  const panel=uri===panelUri;
  let html=panel?(await asset('index.html')).replace(/<link [^>]+>/g,'').replace(/<script [^>]+><\/script>/,''):
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Git 差异</title></head><body></body></html>';
  const styles=await Promise.all((panel?['app','diff','graph']:['app','diff']).map(x=>asset(x+'.css')));
  const exports=panel?{host:'connectHost',icons:'icon',diff:'renderDiff',graph:'renderGraph'}:{host:'connectHost',diff:'renderDiff'};
  let source='';
  for(const [module,symbol] of Object.entries(exports)) {
    const code=(await asset(module+'.js')).replace(/^export /gm,'');
    source+='const '+symbol+'=(()=>{\n'+code+'\nreturn '+symbol+';\n})();\n';
  }
  const entry=(await asset(panel?'app.js':'viewer.js')).replace(/^import .*$/gm,'');
  source+='(async()=>{\n'+entry+'\n})().catch(e=>{document.body.textContent=e.message});';
  return html.replace('</head>',()=>'<style>'+styles.join('\n')+'</style></head>')
    .replace('</body>',()=>'<script type="module">'+source.replaceAll('</script','<\\/script')+'</script></body>');
}

function markerLabel({id,path:filename,scope,oid}) {
  const stem=path.basename(filename).slice(0,48).replace(/[^\p{Letter}\p{Number}._-]/gu,'_');
  const kind=scope==='staged'?'暂存':scope==='history'?oid.slice(0,8):'更改';
  const digest=createHash('sha256').update(JSON.stringify([id,filename,scope,oid])).digest('hex').slice(0,24);
  return kind+'-'+stem+'-'+digest+'.gitpaneldiff';
}
async function sourcePath(root,{path:filename,scope,oid}) {
  const entries=scope==='history'?(await commitFiles(root,oid)).files:(await status(root)).entries;
  if(!entries.some(e=>e.path===filename))throw Error('该文件不在变更列表中。');
  const absolute=path.resolve(root,filename);
  const rel=path.relative(root,await realpath(absolute).catch(()=>{throw Error('工作区中没有这个文件，请查看差异。')}));
  if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!(await lstat(absolute)).isFile())
    throw Error('仅可打开仓库中的普通文件。');
  return absolute;
}
export function makePlugin(repos,dir=dataDir) {
  // UI discovery must not wait for git.exe or unavailable worktrees.
  let resolved, actions;
  const getRepos=()=>resolved??=Promise.resolve(typeof repos==='function'?repos():repos);
  async function api(request){
    const registry=await getRepos();
    actions??=makeActions(registry);
    return actions.api(request);
  }
  const folder=path.join(dir,'views');
  async function invoke(name,args,meta) {
    if(name==='git_panel'||name==='git_panel_file')return {ready:true};
    if(name==='git_view')return {ready:true,file:args.file};
    if(name==='git_query'){
      if(args.op==='list'){
        const {repos}=await api(args);
        return {repos,projectId:await projectId(repos,meta)};
      }
      if(args.op==='source')return {path:await sourcePath(await (await getRepos()).get(args.id),args)};
      if(!['status','history','files','diff'].includes(args.op))throw Error('不支持该查询');
      return api(args);
    }
    if(name==='git_action'&&['add','mutate'].includes(args.op))return api(args);
    if(name==='git_diff_tab'){
      const {id,path:filename,scope,oid}=args;
      const ref={id,path:filename,scope,oid:scope==='history'?oid:undefined};
      await api({...ref,op:'diff'});
      const file=path.join(folder,markerLabel(ref));
      await mkdir(folder,{recursive:true,mode:0o700});
      const text=JSON.stringify(ref);
      await writeFile(file,text,{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e});
      if((await lstat(file)).isSymbolicLink()||await readFile(file,'utf8')!==text)throw Error('差异入口已变化');
      return {path:file};
    }
    if(name==='git_view_diff'){
      if(typeof args.name!=='string'||!/^[\p{Letter}\p{Number}_.-]{1,90}-[0-9a-f]{24}\.gitpaneldiff$/u.test(args.name))throw Error('无效的差异入口。');
      const file=path.join(folder,args.name);
      const stat=await lstat(file);
      if(!stat.isFile()||stat.size>8192)throw Error('无法读取差异入口。');
      const ref=JSON.parse(await readFile(file,'utf8'));
      if(markerLabel(ref)!==args.name)throw Error('差异入口校验未通过。');
      const {id,path:filename,scope,oid}=ref;
      const data=await api({op:'diff',id,path:filename,scope,oid});
      return {...data,scope,oid};
    }
    throw Error('未知面板操作。');
  }
  return async function dispatch({method,params={}}) {
    switch(method){
      case 'initialize':return {protocolVersion:params.protocolVersion||'2025-11-25',serverInfo:{name:'git-panel',title:'Git 源代码管理',version:'0.3.1'},capabilities:{tools:{},resources:{}}};
      case 'ping':return {};
      case 'tools/list':return {tools};
      case 'resources/templates/list':return {resourceTemplates:[]};
      case 'resources/list':return {resources:[...pages].map(([uri,name])=>({uri,name,mimeType}))};
      case 'resources/read':return {contents:[{uri:params.uri,mimeType,text:await htmlFor(params.uri),_meta:{ui:{prefersBorder:false}}}]};
      case 'tools/call':
        try {
          const structuredContent=await invoke(params.name,params.arguments||{},params._meta);
          const title=tools.find(item=>item.name===params.name).title;
          return {content:[{type:'text',text:title+'已就绪。'}],structuredContent};
        }catch(e){return {isError:true,content:[{type:'text',text:e.message}]} }
      default:throw Error('Method not found');
    }
  };
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  await mkdir(dataDir,{recursive:true,mode:0o700});
  const dispatch=makePlugin(repositories);
  const send=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
  createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',async line=>{
    let req;
    try {req=JSON.parse(line)}catch{send({id:null,error:{code:-32700,message:'Parse error'}});return;}
    if(req?.id==null)return;
    try{send({id:req.id,result:await dispatch(req)});}
    catch(e){send({id:req.id,error:{code:-32601,message:e.message}});}
  });
}
