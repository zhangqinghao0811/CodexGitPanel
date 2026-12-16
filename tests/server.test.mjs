import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { git } from '../git.mjs';
import { repositories } from '../repositories.mjs';
import { makeServer } from '../server.mjs';

test('local API enforces origin and key, isolates repositories and guards discard', async t => {
  const parent = await realpath(tmpdir());
  const dir = await mkdtemp(join(parent, 'codex-scm-api-'));
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    const target = await realpath(dir);
    assert.equal(dirname(target), parent);
    assert.match(basename(target), /^codex-scm-api-[A-Za-z0-9]+$/);
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  });
  const a = join(dir, '仓库一'), b = join(dir, '仓库二'), path = '同名 文件.txt';
  for (const root of [a, b]) {
    await mkdir(root);
    await git(root, ['init', '-q', '--initial-branch=main']);
    await writeFile(join(root, path), basename(root));
  }
  const repos = await repositories(dir, async () => [a, a]);
  const key = randomBytes(32).toString('hex');
  server = makeServer(repos, key).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(payload, expected = 200, headers = {}) {
    const res = await fetch(origin + '/api', {
      method: 'POST', body: JSON.stringify(payload),
      headers: { origin, 'x-panel-key': key, 'content-type': 'application/json', ...headers },
    });
    const data = await res.json();
    assert.equal(res.status, expected, data.error);
    return data;
  }
  await api({ op: 'list' }, 403, { 'x-panel-key': 'wrong' });
  await api({ op: 'list' }, 403, { origin: 'https://example.invalid' });
  const list = (await api({ op: 'list' })).repos;
  assert.deepEqual(list.map(item => item.root), [a]);
  const id = list[0].id;
  const second = await api({ op: 'add', root: b });
  assert.notEqual(id, second.id);
  assert.deepEqual((await repositories(dir, async () => [])).list(), [second]);
  await api({ op: 'status', id: 'invalid' }, 400);

  await api({ op: 'mutate', action: 'stage', id, path });
  assert.equal((await api({ op: 'status', id })).entries[0].x, 'A');
  assert.equal((await api({ op: 'status', id: second.id })).entries[0].x, '?');
  const workingDiff = { op: 'diff', id, path, scope: 'working' };
  const discard = { op: 'mutate', action: 'discard', id, path };
  await writeFile(join(a, path), '修改');
  const first = await api(workingDiff);
  assert.match(first.patch, /\+修改/);
  assert.ok(first.guard);
  await writeFile(join(a, path), '又改了');
  await api({ ...discard, guard: first.guard }, 400);
  assert.equal(await readFile(join(a, path), 'utf8'), '又改了');
  const fresh = await api(workingDiff);
  assert.notEqual(first.guard, fresh.guard);
  await api({ ...discard, guard: fresh.guard });
  assert.equal(await readFile(join(a, path), 'utf8'), basename(a));
  assert.equal(await readFile(join(b, path), 'utf8'), basename(b));
});
