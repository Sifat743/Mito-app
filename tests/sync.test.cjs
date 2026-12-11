const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const calendar = require('../calendar.js');

const source = fs.readFileSync(path.join(__dirname, '../sync.js'), 'utf8');
const defaults = {expenses: [], income: [], work: [], workplaces: [], shifts: [], customCategories: ['Bills'], hourLimit: 48};
const entry = (id, amount = 5) => ({id, item: id, amount, date: '2025-12-31'});
const key = 'mito-test';
const token = 'github_pat_test_fixture';

function github() {
  const store = {private: true, data: null, version: 0, conflicts: 0};
  store.fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    const reply = (status, body) => ({status, json: async () => body});
    if (url === 'https://api.github.com/repos/owner/data') return reply(200, {private: store.private, full_name: 'owner/data'});
    assert.equal(url, 'https://api.github.com/repos/owner/data/contents/mito-sync-v1.json');
    const sha = () => String(store.version).padStart(40, '0');
    if (options.method === 'PUT') {
      const update = JSON.parse(options.body);
      if (store.beforePut) { const action = store.beforePut; store.beforePut = null; action(); }
      if ((store.data && update.sha !== sha()) || (!store.data && update.sha)) {
        store.conflicts++;
        return reply(409, {});
      }
      const created = !store.data;
      store.data = JSON.parse(Buffer.from(update.content, 'base64'));
      store.version++;
      return reply(created ? 201 : 200, {});
    }
    if (!store.data) return reply(404, {});
    return reply(200, {type:'file', sha:sha(), encoding:'base64', content:Buffer.from(JSON.stringify(store.data)).toString('base64')});
  };
  return store;
}

function device(store, state, disk = new Map()) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {value:'', addEventListener(type, fn) { this[type] = fn; }});
    return elements.get(id);
  };
  const timers = new Set();
  const ctx = {
    document:{getElementById:element, addEventListener() {}}, navigator:{onLine:true}, crypto:webcrypto,
    window:{addEventListener() {}, confirm: () => true}, fetch:store.fetch,
    localStorage:{
      getItem: key => disk.get(key) ?? null, setItem:(key, val) => disk.set(key, val),
      removeItem:key => disk.delete(key), key:index => [...disk.keys()][index], get length() {return disk.size;}
    },
    AbortController, TextDecoder, TextEncoder, atob, btoa, MitoCalendar:calendar,
    setTimeout(fn) {timers.add(fn); return fn;}, clearTimeout: fn => timers.delete(fn), setInterval() {}
  };
  const sync = vm.runInNewContext(source + '\nMitoSync', ctx);
  sync.init({state, defaults, key, onRemote() { calendar.reconcile(state); }});
  const item = {
    element, state, disk, ctx,
    async flush() {
      for (const fn of Array.from(timers)) {
        timers.delete(fn);
        await fn();
      }
    },
    async pair() {
      element('syncRepo').value = 'owner/data';
      element('syncToken').value = token;
      await element('syncSetup').submit({preventDefault() {}});
      await item.flush();
    },
    async poll() { element('syncNow').click(); await item.flush(); },
    save() { sync.save(); }
  };
  return item;
}

test('merges existing phone data, settings, categories and derived pay across devices', async () => {
  const store = github();
  const phone = device(store, {...structuredClone(defaults), hourLimit:36, customCategories:['食費'],
    expenses:[entry('bus')], shifts:[{id:'morning', workplaceId:'shop',place:'Shop',date:'2025-12-30',
      start:'08:00',end:'12:00',rate:25,taxPercent:20,breakMinutes:0,status:'finished',
      payment:{date:'2025-12-31',amount:80}}], income:[{...entry('morning'), shiftId:'morning'}]});
  await phone.pair();
  assert.match(phone.element('syncStatus').textContent, /Last synced/);
  assert.equal(store.data.entries['income/morning'], undefined);
  assert.equal(JSON.stringify(store.data).includes(token), false);
  const tablet = device(store, {...structuredClone(defaults), expenses:[entry('coffee'), entry('bus', 99)]});
  await tablet.pair();
  assert.equal(tablet.state.hourLimit, 36);
  assert.deepEqual([...tablet.state.customCategories], ['食費']);
  assert.equal(tablet.state.expenses.find(x => x.id === 'bus').amount, 5);
  assert.equal(tablet.state.income.filter(x => x.shiftId === 'morning').length, 1);
  await phone.poll();
  assert.ok(phone.state.expenses.some(x => x.id === 'coffee'));
  const unchangedVersion = store.version;
  await phone.poll();
  assert.equal(store.version, unchangedVersion);
});

test('replays offline edits after restart, retains tombstones and retries a conflicting write', async () => {
  const store = github();
  const a = device(store, {...structuredClone(defaults), expenses:[entry('remove'), entry('change')]});
  const b = device(store, structuredClone(defaults));
  await a.pair(); await b.pair();
  b.ctx.navigator.onLine = false;
  b.state.expenses.find(x => x.id === 'change').amount = 19;
  b.save();
  await b.flush();
  a.state.expenses = a.state.expenses.filter(x => x.id !== 'remove');
  a.save();
  store.beforePut = () => {
    store.data.entries['expenses/parallel'] = [1, 'another-writer', entry('parallel')];
    store.version++;
  };
  await a.flush();
  assert.equal(store.conflicts, 1);
  const reopened = device(store, JSON.parse(b.disk.get(key)), b.disk);
  await reopened.flush();
  assert.equal(reopened.state.expenses.find(x => x.id === 'change').amount, 19);
  assert.equal(reopened.state.expenses.some(x => x.id === 'remove'), false);
  assert.ok(reopened.state.expenses.some(x => x.id === 'parallel'));
  await a.poll();
  assert.equal(a.state.expenses.find(x => x.id === 'change').amount, 19);
  const old = device(store, {...structuredClone(defaults), expenses:[entry('remove')]});
  await old.pair();
  assert.equal(old.state.expenses.some(x => x.id === 'remove'), false);
});

test('separate shift dates and a saved casual holiday rate survive a round trip between devices', async () => {
  const store = github();
  const workplace = {id:'site',name:'Site',rate:33,taxPercent:10};
  const shift = {workplaceId:'site',place:'Site',start:'22:00',end:'06:00',breakMinutes:0,
    rate:52,rateContext:'casual',publicHoliday:true,rateSource:'manual',rateSetAt:42,
    taxPercent:10,status:'scheduled',payment:null};
  const phone = device(store,{...structuredClone(defaults), workplaces:[workplace], shifts:[
    {...shift,id:'a',date:'2026-12-25'}, {...shift,id:'b',date:'2026-12-28'}
  ]});
  const tablet = device(store,structuredClone(defaults));
  await phone.pair();
  await tablet.pair();
  const received = tablet.state.shifts.find(row=>row.id==='a');
  assert.deepEqual([received.rate,received.rateContext,received.publicHoliday,received.rateSource,received.rateSetAt],
    [52,'casual',true,'manual',42]);
  assert.equal(require('../shift-rates').suggest(workplace,tablet.state.shifts,
    {...shift,date:'2027-01-01'}).rate,52);
  received.status='cancelled';
  tablet.save(); await tablet.flush(); await phone.poll();
  assert.equal(phone.state.shifts.find(row=>row.id==='a').status,'cancelled');
  assert.equal(phone.state.shifts.find(row=>row.id==='b').status,'scheduled');
  assert.equal(phone.state.work.length,0);
  assert.equal(phone.state.income.length,0);
});

test('blocks a public repository and preserves the ledger if the remote file is lost', async () => {
  const store = github();
  const a = device(store, {...structuredClone(defaults), expenses:[entry('private')]});
  store.private = false;
  await a.pair();
  assert.match(a.element('syncStatus').textContent, /private repository/);
  assert.equal(store.data, null);
  assert.equal([...a.disk.values()].some(v => v.includes(token)), false);
  store.private = true;
  await a.pair();
  store.data = null;
  await a.poll();
  assert.match(a.element('syncStatus').textContent, /file is missing/);
  assert.equal(a.state.expenses[0].id, 'private');
  assert.equal(store.data, null);
  a.element('syncDisconnect').click();
  assert.equal([...a.disk.values()].some(v => v.includes(token)), false);
});

test('retains edits made during upload and while disconnected', async () => {
  const store = github();
  const a = device(store, structuredClone(defaults));
  await a.pair();
  a.state.expenses.push(entry('first'));
  a.save();
  store.beforePut = () => { a.state.expenses.push(entry('during-upload')); a.save(); };
  await a.flush();
  assert.ok(a.state.expenses.some(x => x.id === 'during-upload'));
  await a.flush();
  assert.ok(store.data.entries['expenses/during-upload']);
  a.element('syncDisconnect').click();
  a.state.expenses = a.state.expenses.filter(x => x.id !== 'first');
  a.save();
  const b = device(store, structuredClone(defaults));
  await b.pair();
  assert.ok(b.state.expenses.some(x => x.id === 'first'));
  await a.pair();
  await b.poll();
  assert.equal(b.state.expenses.some(x => x.id === 'first'), false);
  assert.ok(b.state.expenses.some(x => x.id === 'during-upload'));
});

test('offline tabs retain independent local edits before either tab reconnects', () => {
  const store = github(), disk = new Map();
  const first = device(store, structuredClone(defaults), disk);
  const second = device(store, structuredClone(defaults), disk);
  first.state.expenses.push(entry('train'));
  first.save();
  second.state.expenses.push(entry('dinner'));
  second.save();
  assert.deepEqual(JSON.parse(disk.get(key)).expenses.map(x => x.id).sort(), ['dinner','train']);
});
