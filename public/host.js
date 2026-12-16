// Embedded MCP App transport. Only the sandbox's parent may send host messages.
// A sandbox can have an opaque origin, so address the WindowProxy, not a URL.
export async function connectHost() {
  const parent = window.parent;
  if (!parent || parent === window) throw Error('请在 Codex 的插件面板中打开。');
  const pending = new Map();
  let nextId = 0, origin, file, waitForFile, fileError;
  const post = payload => parent.postMessage({jsonrpc:'2.0', ...payload}, origin || '*');

  function request(method, params, timeout = 75000) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Codex 请求超时，请刷新后检查状态。'));
      }, timeout);
      pending.set(id, ({result, error}) => {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(Error(error.message || 'Codex 请求失败。'));
        else resolve(result);
      });
      try { post({id, method, params}); }
      catch (error) { pending.get(id)({error}); }
    });
  }
  function toolError(result) {
    return result?.content?.find(item => item.type === 'text')?.text || 'Git 工具执行失败。';
  }
  function receive(event) {
    const msg = event.data;
    if (event.source !== parent || msg?.jsonrpc !== '2.0' || (origin && event.origin !== origin)) return;
    const {id, method, params} = msg;
    if (!method) {
      if (!pending.has(id)) return;
      if (event.origin && event.origin !== 'null') origin = event.origin;
      pending.get(id)(msg);
    } else if (method === 'ui/notifications/tool-input' || method === 'ui/notifications/tool-result') {
      const input = method === 'ui/notifications/tool-input' ? params?.arguments : params?.structuredContent;
      if (params?.isError) fileError = Error(toolError(params));
      const candidate = input?.file;
      if (typeof candidate?.resourceUri === 'string' && candidate.resourceUri && typeof candidate.name === 'string') {
        file = candidate;
      }
      if (file || fileError) waitForFile?.();
    } else if (id != null) {
      if (method === 'ping' || method === 'ui/resource-teardown') post({id, result:{}});
      else post({id, error:{code:-32601, message:'Method not found'}});
      if (method === 'ui/resource-teardown') {
        window.removeEventListener('message', receive);
        for (const finish of pending.values()) finish({error:{message:'面板已关闭。'}});
      }
    }
  }
  // Some hosts deliver the initial file input as soon as initialization succeeds.
  window.addEventListener('message', receive);
  let init;
  try {
    init = await request('ui/initialize', {
      protocolVersion:'2026-01-26',
      appInfo:{name:'Codex Git Panel', version:'0.3.1'},
      appCapabilities:{},
    }, 15000);
    post({method:'ui/notifications/initialized', params:{}});
  } catch (error) {
    window.removeEventListener('message', receive);
    throw error;
  }
  return {
    theme: init.hostContext?.theme,
    async call(name, params = {}) {
      const args=Object.fromEntries(Object.entries(params).filter(([,v])=>v!==undefined));
      const result = await request('tools/call', {name, arguments:args});
      if (result?.isError) throw Error(toolError(result));
      if (!result?.structuredContent) throw Error('Git 工具未返回数据。');
      return result.structuredContent;
    },
    async open(path) {
      if (!init.hostCapabilities?.experimental?.['openai/files']) {
        throw Error('当前 Codex 客户端没有提供本机文件打开功能。');
      }
      return request('openai/files/open', {path});
    },
    async fileInput() {
      if (!file && !fileError) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            waitForFile = null;
            reject(Error('未收到差异文件，请从源代码管理重新打开。'));
          }, 15000);
          waitForFile = () => {clearTimeout(timer); waitForFile = null; resolve();};
        });
      }
      if (fileError) throw fileError;
      return file;
    },
    async readText(uri) {
      if (!file || uri !== file.resourceUri) throw Error('请从当前差异标签读取文件。');
      const result = await request('resources/read', {uri, _meta:{'openai/resource':{representation:'text'}}});
      const item = result?.contents?.[0];
      if (typeof item?.text === 'string') return item.text;
      if (typeof item?.blob === 'string') {
        return new TextDecoder().decode(Uint8Array.from(atob(item.blob), c => c.charCodeAt(0)));
      }
      throw Error('差异文件内容不可用。');
    }
  };
}
