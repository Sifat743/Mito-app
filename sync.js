/* Syncs the static app directly to a user-selected private GitHub repository. */
const MitoSync = (() => {
  'use strict';
  const collections = ['expenses', 'income', 'work', 'workplaces', 'shifts'];
  const fileName = 'mito-sync-v1.json';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const dict = () => Object.create(null);
  const makeId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  let app, previous, timer, running = false, repeat = false;
  let storageKey, writer, controls, checking = false, manualSync = false;
  const configKey = () => storageKey + '.connection';
  const pendingPrefix = repo => storageKey + '.changes.' + repo + ':';
  const markerKey = repo => storageKey + '.synced.' + repo;
  const ledgerKey = repo => storageKey + '.ledger.' + repo;
  const clockKey = repo => storageKey + '.clock.' + repo;
  const connection = () => JSON.parse(localStorage.getItem(configKey()) || 'null');
  const sameConnection = c => same(c, connection());
  const announce = message => { controls.status.textContent = message; };

  function snapshot(state, defaults) {
    const values = dict();
    for (const group of collections) {
      for (const row of state[group] || []) {
        if ((group === 'work' || group === 'income') && row?.shiftId) continue;
        if (!row || typeof row.id !== 'string' || !row.id || Object.hasOwn(values, group + '/' + row.id)) {
          throw new Error('Sync found a missing or duplicate entry ID. Export a backup and correct the affected record.');
        }
        values[group + '/' + row.id] = row;
      }
    }
    for (const name of state.customCategories || []) values['category/' + name] = name;
    for (const key of Object.keys(defaults)) {
      if (!collections.includes(key) && key !== 'customCategories') values['setting/' + key] = state[key];
    }
    // App forms may edit a record in place. Retain its content as it was at the last save.
    return JSON.parse(JSON.stringify(values));
  }

  function changes(before, after, tick, author) {
    const entries = dict();
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!same(before[key], after[key])) entries[key] = [tick, author, after[key] ?? null];
    }
    return entries;
  }

  function merge(target, entries) {
    for (const [key, entry] of Object.entries(entries)) {
      const old = target[key];
      if (!old || entry[0] > old[0] || (entry[0] === old[0] && entry[1] > old[1])) target[key] = entry;
    }
    return target;
  }

  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
  }

  function validRow(group, row) {
    if (group === 'workplaces') return !!MitoCalendar.normalizeWorkplace(row);
    if (group === 'shifts') return !!MitoCalendar.normalizeShift(row);
    if (!validDay(row.date)) return false;
    const number = group === 'work' ? row.hours : row.amount;
    return (typeof number === 'number' || (typeof number === 'string' && number.trim() !== '')) &&
      Number.isFinite(Number(number));
  }

  function validSetting(id, value, fallback) {
    if (typeof value !== typeof fallback || Array.isArray(fallback)) return false;
    if (id === 'theme') return ['dark', 'light'].includes(value);
    if (id === 'fortnightStart') return validDay(value);
    if (typeof value === 'number') return Number.isFinite(value) && (id === 'hourLimit' ? value > 0 : value >= 0);
    return true;
  }

  function project(entries, defaults) {
    const result = {...defaults, customCategories: []};
    for (const key of collections) result[key] = [];
    for (const [key, entry] of Object.entries(entries)) {
      const split = key.indexOf('/');
      const group = key.slice(0, split), id = key.slice(split + 1);
      if (split < 1 || !id || !Array.isArray(entry) || entry.length !== 3 ||
          !Number.isSafeInteger(entry[0]) || entry[0] < 0 || typeof entry[1] !== 'string') {
        throw new Error('Invalid sync file. Restore a previous version from the private repository.');
      }
      const value = entry[2];
      if (collections.includes(group)) {
        if (value === null) continue;
        if (!value || value.id !== id || Array.isArray(value) || !validRow(group, value)) {
          throw new Error('Invalid ' + group + ' record (' + id + '). Check the entry and try again.');
        }
        if (group === 'workplaces') result[group].push(MitoCalendar.normalizeWorkplace(value));
        else if (group === 'shifts') result[group].push(MitoCalendar.normalizeShift(value));
        else result[group].push(value);
      } else if (group === 'category' && (value === null || value === id)) {
        if (value !== null) result.customCategories.push(value);
      } else if (group === 'setting' && Object.hasOwn(defaults, id) && validSetting(id, value, defaults[id])) {
        result[id] = value;
      } else {
        throw new Error('This sync file contains an unfamiliar field. Update Mito and try again.');
      }
    }
    return result;
  }

  function queue(repo, entries) {
    if (Object.keys(entries).length) localStorage.setItem(pendingPrefix(repo) + makeId(), JSON.stringify(entries));
  }

  function pending(repo) {
    const prefix = pendingPrefix(repo);
    const batches = new Map();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) batches.set(key, JSON.parse(localStorage.getItem(key)));
    }
    return batches;
  }

  function rememberClock(repo, tick) {
    const old = Number(localStorage.getItem(clockKey(repo))) || 0;
    if (tick > old) localStorage.setItem(clockKey(repo), String(tick));
  }

  function capture() {
    const current = snapshot(app.state, app.defaults);
    const config = connection();
    if (config) {
      const tick = Math.max(Date.now(), (Number(localStorage.getItem(clockKey(config.repo))) || 0) + 1);
      const entries = changes(previous || {}, current, tick, writer);
      if (Object.keys(entries).length) {
        queue(config.repo, entries);
        rememberClock(config.repo, tick);
      }
    }
    previous = current;
  }

  function save() {
    const before = previous;
    try {
      capture();
    } catch (error) {
      // Local entry and backup workflows must remain usable when sync cannot queue a record.
      localStorage.setItem(app.key, JSON.stringify(app.state));
      announce('Saved on this device. Sync needs attention. ' + error.message);
      return;
    }
    const disk = localStorage.getItem(app.key);
    if (disk && before) {
      const local = snapshot({...app.defaults,...JSON.parse(disk)}, app.defaults);
      if (Object.keys(changes(before, local, 0, '')).length) {
        // Apply this tab's edits over any records saved by another tab.
        const entries = changes({}, local, 0, '');
        Object.assign(entries, changes(before, previous, 1, writer));
        Object.assign(app.state, project(entries, app.defaults));
        app.onRemote();
        previous = snapshot(app.state,app.defaults);
      }
    }
    try {
      localStorage.setItem(app.key, JSON.stringify(app.state));
    } catch (error) {
      previous = before;
      throw error;
    }
    if (connection()?.token) schedule(600);
  }

  function schedule(delay = 0) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  function encode(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }

  function decode(content) {
    const bytes = Uint8Array.from(atob(content), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  }

  async function request(config, path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const route = config.repo ? '/repos/' + config.repo + path : path;
      const reply = await fetch('https://api.github.com' + route, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: controller.signal, ...options,
        headers: {
          Accept: !options.method && path.startsWith('/contents/') ? 'application/vnd.github.object+json' : 'application/vnd.github+json',
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + config.token
        }
      });
      const body = await reply.json().catch(() => ({}));
      return {status: reply.status, body};
    } finally {
      clearTimeout(timeout);
    }
  }

  function serviceError(status) {
    if (status === 401) return new Error('The token expired or is invalid. Disconnect and enter a new token.');
    if (status === 403) return new Error('Check Contents read/write permission and the GitHub API rate limit.');
    if (status === 404) return new Error('Check the repository name and the token’s access to that repository.');
    return new Error('GitHub returned HTTP ' + status + '. Your local changes are queued.');
  }

  async function privateRepo(config) {
    const reply = await request(config, '');
    if (reply.status !== 200) throw serviceError(reply.status);
    if (reply.body.private !== true || reply.body.full_name?.toLowerCase() !== config.repo) {
      throw new Error('Choose a private repository created for your Mito data.');
    }
    return reply.body;
  }

  function repositoryName(input) {
    const name = input.toLowerCase().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '').replace(/\.git$/, '');
    if (!/^[a-z\d-]+\/[a-z\d_.-]+$/.test(name) || ['.', '..'].includes(name.split('/')[1]) || name === 'sifat743/mito-app') return '';
    return name;
  }

  async function findRepository(token) {
    announce('Looking for a private repository…');
    const reply = await request({token}, '/user/repos?visibility=private&per_page=2');
    if (reply.status !== 200) throw serviceError(reply.status);
    if (!Array.isArray(reply.body) || reply.body.length !== 1 || reply.body[0]?.private !== true) {
      throw new Error('Enter the name or URL of your private Mito data repository.');
    }
    const repo = repositoryName(reply.body[0].full_name || '');
    if (!repo) throw new Error('Choose a separate private repository for your data.');
    return repo;
  }

  async function readFile(config) {
    const reply = await request(config, '/contents/' + fileName);
    if (reply.status === 404 && !localStorage.getItem(markerKey(config.repo))) return {entries: dict(), sha: null, ledger:makeId()};
    if (reply.status === 404) throw new Error('The sync file is missing. Restore it from the repository history.');
    if (reply.status !== 200) throw serviceError(reply.status);
    let body = reply.body;
    if (body.type !== 'file' || !/^[a-f\d]{40,64}$/i.test(body.sha)) throw new Error('Invalid sync file on GitHub.');
    const sha = body.sha;
    // The Contents API omits inline content above 1 MB. A blob SHA pins data to this exact revision.
    if (body.encoding === 'none') {
      const blob = await request(config, '/git/blobs/' + sha);
      if (blob.status !== 200) throw serviceError(blob.status);
      body = blob.body;
    }
    if (body.encoding !== 'base64' || !body.content) throw new Error('The sync file could not be read.');
    const file = decode(body.content);
    if (file?.format !== 'mito-sync-v1' || !/^[a-f0-9]{32}$/.test(file.ledger) ||
        !file.entries || typeof file.entries !== 'object' || Array.isArray(file.entries)) {
      throw new Error('An incompatible sync file is present. Check the selected repository.');
    }
    const known = localStorage.getItem(ledgerKey(config.repo));
    if (known && known !== file.ledger) throw new Error('The repository now contains a different ledger. Restore the original sync file.');
    project(file.entries, app.defaults);
    return {entries:file.entries, sha, ledger:file.ledger};
  }

  function applyMerged(entries, repo) {
    // Include edits made while the HTTP request was in flight. Their batches stay queued.
    for (const batch of pending(repo).values()) merge(entries, batch);
    const merged = project(entries, app.defaults);
    const next = snapshot(merged, app.defaults);
    if (Object.keys(changes(previous || {}, next, 0, '')).length) {
      Object.assign(app.state, merged);
      app.onRemote();
      localStorage.setItem(app.key, JSON.stringify(app.state));
    }
    previous = next;
  }

  async function exchange(config) {
    if (!sameConnection(config)) return;
    await privateRepo(config);
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await readFile(config);
      if (!sameConnection(config)) return;
      const batches = pending(config.repo);
      const merged = Object.assign(dict(), remote.entries);
      for (const batch of batches.values()) merge(merged, batch);
      if (!remote.sha || !same(merged, remote.entries)) {
        project(merged, app.defaults);
        const update = {message:'Sync Mito data', content:encode({format:'mito-sync-v1', ledger:remote.ledger, entries:merged})};
        if (remote.sha) update.sha = remote.sha;
        const write = await request(config, '/contents/' + fileName, {method: 'PUT', body: JSON.stringify(update)});
        if (write.status === 409 || (write.status === 422 && !remote.sha)) continue;
        if (write.status !== 200 && write.status !== 201) throw serviceError(write.status);
      }
      if (!sameConnection(config)) return;
      let max = 0;
      for (const entry of Object.values(merged)) max = Math.max(max, entry[0]);
      rememberClock(config.repo, max);
      applyMerged(merged, config.repo);
      localStorage.setItem(ledgerKey(config.repo), remote.ledger);
      for (const key of batches.keys()) localStorage.removeItem(key);
      localStorage.setItem(markerKey(config.repo), new Date().toISOString());
      return;
    }
    throw new Error('Another device is syncing. Mito will retry.');
  }

  function setManualSync(active) {
    manualSync = active;
    for (const button of [controls.quick, controls.now]) {
      button.disabled = active;
      button.setAttribute('aria-busy', String(active));
    }
  }

  function syncNow() {
    if (!connection()?.token) {
      document.getElementById('settingsBtn').click();
      // Let the settings sheet finish its initial focus management first.
      queueMicrotask(() => {
        const options = document.getElementById('syncOptions');
        if (options) options.open=true;
        const heading = document.getElementById('syncHeading');
        heading.focus({preventScroll:true});
        heading.scrollIntoView({block:'nearest'});
      });
      return;
    }
    if (manualSync) return;
    setManualSync(true);
    MitoDialogs.notify('Syncing…');
    schedule();
  }

  async function run() {
    if (running) { repeat = true; return; }
    const config = connection();
    const requested = manualSync;
    running = true;
    let message = 'The sync connection changed.';
    let failed = false;
    try {
      if (!config?.token) return;
      if (!navigator.onLine) {
        message = 'Offline. Changes will sync when you reconnect.';
        announce(message);
        return;
      }
      capture();
      if (navigator.locks?.request) await navigator.locks.request(storageKey, () => exchange(config));
      else await exchange(config);
      if (sameConnection(config)) {
        showConnection();
        if (requested) message = pending(config.repo).size ? 'New changes are queued for sync.' : 'Sync complete.';
      }
    } catch (error) {
      if (sameConnection(config)) {
        message = 'Sync paused. ' + error.message;
        failed = true;
        announce(message);
      }
    } finally {
      running = false;
      if (requested) {
        setManualSync(false);
        MitoDialogs.notify(message, failed);
      }
      if (repeat) { repeat = false; schedule(200); }
    }
  }

  function showConnection() {
    const config = connection();
    controls.setup.hidden = !!config?.token;
    controls.actions.hidden = !config?.token;
    if (config) controls.repo.value = config.repo;
    if (!config?.token) {
      announce(config ? 'Disconnected. Your records stay on this device.' : 'Your records are saved on this device.');
      return;
    }
    const last = localStorage.getItem(markerKey(config.repo));
    const label = pending(config.repo).size || !last ? 'Waiting to sync.' : 'Last synced ' + new Date(last).toLocaleString() + '.';
    announce(config.repo + ' · ' + label);
  }

  async function connect(event) {
    event.preventDefault();
    if (checking) return;
    if (window.isSecureContext === false) { announce('Open Mito over HTTPS before connecting your repository.'); return; }
    const input = controls.repo.value.trim();
    let repo = repositoryName(input);
    const token = controls.token.value.trim();
    if (input && !repo) {
      announce('Enter a private GitHub repository URL or owner/name for your data.');
      return;
    }
    if (!/^github_pat_[a-z\d_]+$/i.test(token)) { announce('Enter a fine-grained GitHub token.'); return; }
    const old = connection();
    checking = true;
    controls.submit.disabled = true;
    controls.token.disabled = true;
    controls.repo.disabled = true;
    try {
      if (!repo) repo = await findRepository(token);
      const switching = old && old.repo !== repo;
      if (switching || !input) {
        const approved = await MitoDialogs.ask(switching ? 'Switch sync repository?' : 'Connect this device?',
          'Merge the records on this device with the private repository '+repo+'?',
          'Merge records', switching ? 'Keep current repository' : 'Cancel');
        if (!approved) { showConnection(); return; }
      }
      const config = {repo, token};
      announce('Checking private repository access…');
      await privateRepo(config);
      if (!sameConnection(old)) throw new Error('Connection changed in another tab. Try again.');
      const current = snapshot(app.state, app.defaults);
      // A first attachment seeds only missing IDs. Existing cloud records and tombstones win ties.
      if (!old || old.repo !== repo || !localStorage.getItem(markerKey(repo))) {
        const seed = changes({}, current, 0, '');
        for (const name of app.defaults.customCategories || []) {
          const key = 'category/' + name;
          if (!Object.hasOwn(current, key)) seed[key] = [0, '', null];
        }
        queue(repo, seed);
      }
      localStorage.setItem(configKey(), JSON.stringify(config));
      previous = current;
      controls.token.value = '';
      showConnection();
      schedule();
    } catch (error) {
      announce('Could not connect. ' + error.message);
    } finally {
      checking = false;
      controls.submit.disabled = false;
      controls.token.disabled = false;
      controls.repo.disabled = false;
    }
  }

  function init(options) {
    app = options;
    storageKey = app.key + '.sync.v1';
    writer = makeId();
    const panel = document.getElementById('syncPanel');
    panel.innerHTML = `<section aria-labelledby="syncHeading">
      <p id="syncStatus" class="small" role="status"></p>
      <form id="syncSetup">
        <p class="small">Connect once on each device. Start with the device that has your records.</p>
        <details><summary>How to get a sync token</summary>
          <ol class="small">
            <li>Use your existing Mito data repository or <a href="https://github.com/new" target="_blank" rel="noopener noreferrer">create a private one</a> with a README.</li>
            <li><a href="https://github.com/settings/personal-access-tokens/new?name=Mito%20sync&amp;contents=write" target="_blank" rel="noopener noreferrer">Create a fine-grained token</a> with Contents read and write access to just that repository.</li>
          </ol>
        </details>
        <div class="field"><label for="syncToken">GitHub sync token</label><input class="input" id="syncToken" type="password" required autocomplete="off" autocapitalize="none" spellcheck="false"></div>
        <div class="field"><label for="syncRepo">Private repository URL or name (optional)</label><input class="input" id="syncRepo" placeholder="Find from token" autocapitalize="none" spellcheck="false"></div>
        <p class="small">Mito stores the token in this browser. GitHub keeps a history of synced records in your private repository.</p>
        <button class="sheetBtn" id="syncSubmit" type="submit">Connect and merge records</button>
      </form>
      <div id="syncActions" hidden><div class="sheetBtns">
        <button type="button" id="syncNow" class="sheetBtn">Sync now</button>
        <button type="button" id="syncDisconnect" class="sheetBtn alt">Disconnect this device</button>
      </div></div></section>`;
    const get = id => document.getElementById(id);
    controls = {status:get('syncStatus'), setup:get('syncSetup'), actions:get('syncActions'), repo:get('syncRepo'),
      quick:get('quickSync'), now:get('syncNow'),
      token:get('syncToken'), submit:get('syncSubmit')};
    controls.setup.addEventListener('submit', connect);
    controls.quick.addEventListener('click', syncNow);
    controls.now.addEventListener('click', syncNow);
    get('syncDisconnect').addEventListener('click', () => {
      const config = connection();
      if (config) localStorage.setItem(configKey(), JSON.stringify({repo:config.repo}));
      controls.token.value = '';
      showConnection();
    });
    window.addEventListener('online', () => schedule());
    window.addEventListener('offline', () => { if (connection()?.token) announce('Offline. Changes will sync when you reconnect.'); });
    window.addEventListener('storage', event => {
      if (event.key === app.key && localStorage.getItem(app.key)) {
        const latest = {...app.defaults, ...JSON.parse(localStorage.getItem(app.key))};
        Object.assign(app.state, latest);
        previous = snapshot(app.state, app.defaults);
        app.onRemote();
      }
      if (event.key === configKey()) showConnection();
      if (event.key === configKey() || event.key?.startsWith(storageKey + '.changes.')) {
        if (!document.hidden && connection()?.token) schedule(500);
      }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
    setInterval(() => { if (!document.hidden && connection()?.token) schedule(); }, 20000);
    try {
      previous = snapshot(app.state, app.defaults);
      showConnection();
      if (connection()?.token) schedule();
    } catch (error) {
      announce('Sync needs attention. ' + error.message);
    }
  }

  return {init, save};
})();
