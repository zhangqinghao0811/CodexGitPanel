import {spawn} from 'node:child_process';
import {randomBytes, createHmac} from 'node:crypto';
import {mkdir, readFile, writeFile,open} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {baseURL,dataDir} from './repositories.mjs';

async function main(){
  await mkdir(dataDir,{recursive:true,mode:0o700});
  const keyFile=path.join(dataDir,'key');
  await writeFile(keyFile,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600}).catch(err=>{if(err.code!=='EEXIST')throw err;});
  const secret=(await readFile(keyFile,'utf8')).trim();
  if(!/^[a-f0-9]{64}$/.test(secret)) throw Error('连接密钥无效。');
  async function running() {
    const nonce=randomBytes(16).toString('hex');
    const res=await fetch(baseURL+'/ping/'+nonce,{signal:AbortSignal.timeout(1600),redirect:'error'}).catch(()=>null);
    if(!res) return false;
    if((await res.json().catch(()=>null))?.proof!==createHmac('sha256',secret).update(nonce).digest('hex'))
      throw Error('端口 17391 已被其他程序占用。');
    return true;
  }
  async function call(body) {
    const res=await fetch(baseURL+'/api',{method:'POST',headers:{origin:baseURL,'content-type':'application/json','x-panel-key':secret},body:JSON.stringify(body),redirect:'error'});
    const data=await res.json();
    if(!res.ok) throw Error(data.error);
    return data;
  }
  const args=process.argv.slice(2);
  if(args.includes('--stop')) {
    if(await running()) await call({op:'stop'});
    console.log('Git Panel stopped.');
    return;
  }
  if(!await running()) {
    const log=await open(path.join(dataDir,'startup.log'),'w');
    const server=spawn(process.execPath,[path.join(import.meta.dirname,'server.mjs')],{
      cwd:import.meta.dirname,windowsHide:true,detached:true,stdio:['ignore',log.fd,log.fd]
    });
    server.unref();
    await log.close();
    for (let i=0;!await running();i++) {
      if(i>=100) throw Error('无法启动，请检查 '+dataDir+'\\startup.log');
      await delay(130);
    }
  }
  const folder=args.find(arg=>!arg.startsWith('--'));
  const id=folder?(await call({op:'add',root:path.resolve(folder)})).id:'';
  const url=baseURL+'/#key='+secret+(id?'&repo='+id:'');
  if (args.includes('--url')) {console.log(url);return;}
  if (args.includes('--copy')) {
    const proc=spawn(path.join(process.env.SystemRoot,'System32','clip.exe'),[],{windowsHide:true});
    proc.stdin.end(url);
    return;
  }
  if(!args.includes('--start')) {
    const proc=spawn(path.join(process.env.SystemRoot,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',url],{windowsHide:true,detached:true,stdio:'ignore'});
    proc.unref();
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
