import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {apply} from '../dist/index.js';
import pkg from '../package.json' with {type:'json'};

test('update checks run only as tools and share successful checks within one workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wendao-check-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const definitions = new Map();
  const prompts = new Map();
  const agents = ['first', 'second', 'other'].map(id => ({
    session: {id, header:{origin:'user'}},
    ctx: {systemPrompt:{section(section) { prompts.set(id,section); return () => {}; }}},
  }));
  const spaces = [
    {id:'one',path:join(root,'one'),sessionIds:['first','second']},
    {id:'two',path:join(root,'two'),sessionIds:['other']},
  ];
  const ctx = {
    agents:{list:() => agents, turnBoundaryOf:() => ({lastTurn:turn})},
    workspaceRegistry:{list:() => spaces},
    tools:{register:tool => definitions.set(tool.name,tool),schemas:() => [...definitions.values()]},
    commands:{register() {}}, logger:{warn() {}}, get() {}, inject() {}, on() {},
    effect(start) { t.after(start()); },
  };
  let turn = 1;
  const recommended = 'wendao-data-20261203T062055Z-eea827f0';
  const previous = 'wendao-data-20261125T092708Z-00000001';
  const newer = 'wendao-data-20261205T140000Z-00000002';
  const links = {github:'https://github.com/FredChen0001/wendao-companion/releases/tag/example',baidu:'https://pan.baidu.com/s/example',baidu_code:'1234'};
  const manifest = {schema_version:1,plugin:{...links,version:pkg.version},data:{...links,release_id:recommended,other_official_releases:[previous,newer]}};
  let response = () => Response.json(manifest);
  const fetcher = t.mock.method(globalThis,'fetch', (url, options) => {
    assert.equal(url,'https://www.poeagent.com/releases/wendao-companion.json');
    assert.equal(options.body,undefined);
    return response();
  });
  apply(ctx, {updateSite:'',updatePublicKey:'',promptLocale:'zh-CN',trustedKeys:[],queryNode:'',queryTimeoutMs:3000,historyDays:180});
  const call = (tool, agent=agents[0]) => definitions.get(tool).execute({}, {agent,signal:new AbortController().signal});
  const status = agent => call('wendao_status',agent);
  const check = () => call('wendao_check_updates');
  assert.match(prompts.get('first').text(), /wendao_check_updates/);
  assert.equal((await status(agents[0])).last_successful_update_check_at,null);
  assert.equal(fetcher.mock.callCount(),0);

  const result = await check();
  assert.equal(result.data.status,'not_installed');
  assert.equal(result.plugin.status,'up_to_date');
  assert.deepEqual(result.plugin.downloads,links);
  assert.equal((await status(agents[1])).last_successful_update_check_at,result.checked_at);
  assert.equal((await status(agents[2])).last_successful_update_check_at,null);
  assert.equal(fetcher.mock.callCount(),1);

  const db = new DatabaseSync(join(spaces[0].path,'.wendao','data','knowledge','registry.sqlite'));
  try {
    for (const [id, expected] of [[previous,'update_available'],[recommended,'up_to_date'],[newer,'installed_newer'],['wendao-data-20261125T092708Z-ffffffff','unknown']]) {
      db.prepare("INSERT OR REPLACE INTO state VALUES ('active',?)").run(id);
      const data = (await check()).data;
      assert.equal(data.status,expected);
      assert.equal(data.installed,id);
      assert.equal(data.recommended,recommended);
    }
    // Model bindings saved by older kits before they knew about the check tool.
    db.prepare('INSERT INTO portable_mounts VALUES (?,?,?,?)').run('fixture',recommended,recommended,'{}');
    for (const retained of [{system:'Retained signed instructions'}, {persona:'Legacy instructions'}]) {
      db.prepare('INSERT OR REPLACE INTO wd_bind(w,active) VALUES (?,?)').run('one',
        JSON.stringify({snapshot:'fixture',version:recommended,prompts:retained}));
      turn++;
      const text = prompts.get('first').text();
      assert.ok(text.startsWith(Object.values(retained)[0]));
      assert.match(text, /wendao_check_updates/);
      assert.equal((await check()).data.status,'up_to_date');
    }
    db.prepare('DELETE FROM wd_bind WHERE w=?').run('one');
  } finally { db.close(); }

  manifest.plugin.version=(Number(pkg.version.split('.')[0])+1)+'.0.0';
  assert.equal((await check()).plugin.status,'update_available');
  manifest.plugin.version='0.0.0';
  assert.equal((await check()).plugin.status,'installed_newer');
  const saved = (await status(agents[0])).last_successful_update_check_at;
  for (const fail of [() => new Response('',{status:503}),() => Response.json({}),() => {throw Error('offline');}]) {
    response = fail;
    const failure = await check();
    assert.equal(failure.status,'check_failed');
    assert.equal(failure.last_successful_update_check_at,saved);
    assert.equal((await status(agents[0])).last_successful_update_check_at,saved);
  }
});
