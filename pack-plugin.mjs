import {mkdir,copyFile,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';

const folder=path.resolve(process.argv[2]||'dist/GitPanel');
const manifest=JSON.parse(await readFile(new URL('./plugin.json',import.meta.url),'utf8'));
const target=path.join(folder,'plugins',manifest.name);
const registry=path.join(folder,'.agents','plugins');
await mkdir(registry,{recursive:true});
await mkdir(path.join(target,'public'),{recursive:true});
const files=['plugin.json','mcp.json','plugin.mjs','project.mjs','server.mjs','git.mjs','repositories.mjs','diff.mjs','history.mjs','package.json',
  ...['app.js','app.css','icons.js','diff.js','diff.css','graph.js','graph.css','host.js','viewer.js','index.html','git.svg'].map(file=>'public/'+file)];
for(const file of files) await copyFile(new URL('./'+file,import.meta.url),path.join(target,file));
await writeFile(path.join(registry,'marketplace.json'),JSON.stringify({
  name:'git-panel-local',interface:{displayName:'Git Panel'},
  plugins:[{name:manifest.name,source:{source:'local',path:'./plugins/'+manifest.name},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Developer Tools'}]
},null,2)+'\n');
for(const guide of ['PLUGIN.md','PLUGIN.en.md']){
  await copyFile(new URL('./'+guide,import.meta.url),path.join(folder,guide));
}
await writeFile(path.join(folder,'源代码管理.gitpanel'),'在 Codex 桌面端使用 Git 源代码管理插件打开此文件。\n');
console.log(folder);
