import {createServer} from 'node:http';
import {createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {status,mutate} from './git.mjs';
import {difference,fingerprint} from './diff.mjs';
import {history,commitFiles} from './history.mjs';
import {repositories,baseURL,dataDir} from './repositories.mjs';

const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};
const assets=['index.html','app.js','app.css','icons.js','diff.js','diff.css','graph.js','graph.css','git.svg'];
export function makeActions(repos) {
  const busy=new Set();
  async function api(payload) {
    const {op,id,oid}=payload;
    if (op==='list') return {repos:payload.refresh?await repos.refresh():repos.list()};
    if (op==='add') {
      if (busy.has('list')) throw Error('正在添加仓库。');
      busy.add('list');
      try {return await repos.add(payload.root);} finally {busy.delete('list');}
    }
    const root=await repos.get(id);
    if (op==='status') return status(root);
    if (op==='history') return history(root);
    if (op==='files') return commitFiles(root,oid);
    if (op==='diff') return difference(root,payload);
    if (op!=='mutate') throw Error('未知请求。');
    if (busy.has(id)) throw Error('此仓库有操作正在进行，请稍后重试。');
    busy.add(id);
    try {
      const info=await mutate(root,payload,async (entry,indexId)=>{
        if (!payload.guard || payload.guard!==await fingerprint(root,entry,indexId))
          throw Error('文件或暂存区已更改，请重新查看差异再还原。');
      });
      return {ok:true,info};
    } finally {busy.delete(id);}
  }
  return {api,busy};
}
export function makeServer(repos,secret) {
  const {api,busy}=makeActions(repos);
  const server=createServer(async (req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    const origin='http://'+host;
    const json=(code,result)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(result));
    };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    try {
      if (req.headers.host!==host || (req.headers.origin && req.headers.origin!==origin)) return json(403,{error:'来源无效'});
      if (req.method==='GET') {
        const name=req.url==='/'?'index.html':req.url.slice(1);
        const ping=/^ping\/([a-f0-9]{32})$/.exec(name);
        if (ping) return json(200,{proof:createHmac('sha256',secret).update(ping[1]).digest('hex')});
        if (!assets.includes(name)) return json(404,{error:'未找到页面'});
        const content=await readFile(new URL('./public/'+name,import.meta.url));
        res.writeHead(200,{'Content-Type':mime[path.extname(name).slice(1)]+'; charset=utf-8'});
        return res.end(content);
      }
      if (req.method!=='POST' || req.url!=='/api' || req.headers.origin!==origin ||
        req.headers['content-type']!=='application/json' || req.headers['x-panel-key']!==secret)
        return json(403,{error:'请使用本机启动器提供的链接。'});
      let size=0; const parts=[];
      for await (const b of req) {
        size+=b.length;
        if (size>128*1024) return json(413,{error:'请求过长。'});
        parts.push(b);
      }
      const payload=JSON.parse(Buffer.concat(parts).toString());
      if (payload.op==='stop') {
        if (busy.size) throw Error('正在执行操作，请稍后停止。');
        json(200,{ok:true});
        server.close();
        return;
      }
      json(200,await api(payload));
    } catch(e) {
      json(400,{error:e.message || '操作失败。'});
    }
  });
  return server;
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const key=(await readFile(path.join(dataDir,'key'),'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('本地连接信息不可用');
  const repos=await repositories();
  makeServer(repos,key).listen(Number(new URL(baseURL).port),'127.0.0.1');
}
