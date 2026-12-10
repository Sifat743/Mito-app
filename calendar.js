/* Shift records own the work and income rows they generate. */
const MitoCalendar = (() => {
  'use strict';

  const ledger = typeof module !== 'undefined' && module.exports ? require('./ledger') : MitoLedger;
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  const states = ['scheduled', 'finished', 'cancelled'];
  const statusNames = {scheduled: 'Scheduled', finished: 'Awaiting pay', cancelled: 'Cancelled'};
  const cents = value => Math.round((value + Number.EPSILON) * 100);
  const toMinutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

  function dateOK(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const day = new Date(value + 'T12:00:00Z');
    return Number.isFinite(+day) && day.toISOString().slice(0, 10) === value;
  }

  function numberIn(value, min, max) {
    if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return false;
    return Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;
  }

  function normalizeWorkplace(row) {
    if (!row || !row.id || !String(row.name || '').trim() ||
        !numberIn(row.rate, 0, 1000000) || !numberIn(row.taxPercent, 0, 100)) return null;
    return {id: String(row.id), name: String(row.name).trim(), rate: Number(row.rate), taxPercent: Number(row.taxPercent)};
  }

  function clockMinutes(shift) {
    return (toMinutes(shift.end) - toMinutes(shift.start) + 1440) % 1440;
  }

  function paidMinutes(shift) {
    return shift.paidMinutesOverride ?? clockMinutes(shift) - shift.breakMinutes;
  }

  function normalizeShift(row) {
    if (!row || !row.id || !row.workplaceId || !String(row.place || '').trim() || !dateOK(row.date) ||
        typeof row.start !== 'string' || typeof row.end !== 'string' ||
        !timePattern.test(row.start) || !timePattern.test(row.end) || !states.includes(row.status) ||
        !numberIn(row.rate, 0, 1000000) || !numberIn(row.taxPercent, 0, 100)) return null;
    const unpaid = Number(row.breakMinutes ?? 0);
    if (!Number.isInteger(unpaid) || unpaid < 0 || unpaid >= clockMinutes(row)) return null;
    const override = row.paidMinutesOverride == null ? null : Number(row.paidMinutesOverride);
    if (override !== null && (!Number.isInteger(override) || override <= 0 || override > 1500)) return null;
    let payment = null;
    if (row.payment != null) {
      if (row.status !== 'finished' || !dateOK(row.payment.date) || row.payment.date < row.date ||
          (row.end < row.start && row.payment.date === row.date) || !numberIn(row.payment.amount, 0, 1000000000)) return null;
      payment = {date: row.payment.date, amount: cents(Number(row.payment.amount)) / 100};
    }
    return {
      id: String(row.id), workplaceId: String(row.workplaceId), place: String(row.place).trim(),
      date: row.date, start: row.start, end: row.end, breakMinutes: unpaid,
      paidMinutesOverride: override, rate: Number(row.rate), taxPercent: Number(row.taxPercent), status: row.status, payment
    };
  }

  function estimate(shift) {
    const gross = Math.round(paidMinutes(shift) * cents(shift.rate) / 60);
    return {gross, net: gross - Math.round(gross * shift.taxPercent / 100)};
  }

  function reconcile(data) {
    const work = (data.work || []).filter(row => !row.shiftId && !String(row.id).startsWith('mito-shift-work-'));
    const income = (data.income || []).filter(row => !row.shiftId && !String(row.id).startsWith('mito-shift-pay-'));
    for (const shift of data.shifts || []) {
      if (shift.status !== 'finished' || !normalizeShift(shift)) continue;
      work.push({id: 'mito-shift-work-' + shift.id, shiftId: shift.id, place: shift.place,
        date: shift.date, hours: paidMinutes(shift) / 60});
      if (shift.payment) {
        income.push({id: 'mito-shift-pay-' + shift.id, shiftId: shift.id, item: shift.place + ' pay',
          date: shift.payment.date, amount: shift.payment.amount});
      }
    }
    data.work = work;
    data.income = income;
  }

  // Divide a single deposit among the selected shifts, conserving every cent.
  function splitDeposit(shifts, totalCents) {
    let weights = shifts.map(s => estimate(s).net);
    if (!weights.some(Boolean)) weights = shifts.map(paidMinutes);
    const weightTotal = weights.reduce((a, b) => a + b, 0);
    let allocated = 0;
    let cumulative = 0;
    return weights.map(weight => {
      cumulative += weight;
      const running = Math.round(totalCents * (cumulative / weightTotal));
      const share = running - allocated;
      allocated = running;
      return share;
    });
  }

  let selectedDate = '';
  let view = 'day';
  let month = '';
  let root;
  let dialog;
  let returnFocus;
  let focusTarget;
  const pad = n => String(n).padStart(2, '0');
  const findShift = id => state.shifts.find(s => s.id === id);
  const findJob = id => state.workplaces.find(j => j.id === id);
  const monthName = ym => new Date(ym + '-01T12:00:00').toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  const dayName = day => new Date(day + 'T12:00:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
  const dateFormat = new Intl.DateTimeFormat(undefined, {weekday:'long', month:'long', day:'numeric', year:'numeric'});
  const fullDate = day => dateFormat.format(new Date(day + 'T12:00:00'));
  const duration = minutes => (Math.floor(minutes / 60) ? Math.floor(minutes / 60) + 'h' : '') +
    (minutes % 60 ? (minutes >= 60 ? ' ' : '') + (minutes % 60) + 'm' : '') || '0h';
  const payroll = s => s.payment ? 'Paid' : statusNames[s.status];
  const endDate = s => s.end < s.start ? ledger.shiftDate(s.date, 1) : s.date;
  const finishTime = s => Date.parse(endDate(s) + 'T' + s.end + ':00');
  const ended = (s, now = new Date()) => finishTime(s) <= now;
  const sorted = rows => [...rows].sort((a,b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  function actionButton(action, label, id = '', primary = false) {
    return `<button type="button" class="${primary ? 'sheetBtn' : 'miniBtn'}" data-cal="${action}" data-key="${attr(id)}">${esc(label)}</button>`;
  }

  function mount() {
    root = document.getElementById('calendarPanel');
    if (!root || root.dataset.calendarReady) return;
    root.dataset.calendarReady = 'true';
    root.addEventListener('keydown', event => {
      const keyDays = {ArrowRight:1,ArrowLeft:-1,ArrowDown:7,ArrowUp:-7};
      const button = event.target.closest('[data-cal="day"]');
      if (!button || !Object.hasOwn(keyDays,event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      selectedDate = shiftDate(button.dataset.key, keyDays[event.key]);
      month = selectedDate.slice(0,7);
      view = 'day';
      updateView('[data-cal="day"][data-key="' + selectedDate + '"]');
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-cal]');
      if (!button) return;
      const {cal, key} = button.dataset;
      if (cal === 'jobs') showJobs();
      if (cal === 'add') shiftForm();
      if (cal === 'shift') openShift(key);
      if (cal === 'day') {
        selectedDate = key;
        view = 'day';
        updateView('[data-cal="day"][data-key="' + key + '"]');
      }
      if (['selected','month','all','unpaid','confirm'].includes(cal)) {
        view = cal === 'selected' ? 'day' : cal;
        updateView(cal === 'month' ? '#cal-agenda-heading' : '[data-cal="' + cal + '"]');
      }
      if (cal === 'prev' || cal === 'next' || cal === 'today') {
        if (cal === 'today') {
          selectedDate = todayISO();
          month = selectedDate.slice(0, 7);
        } else {
          month = monthShift(month, cal === 'prev' ? -1 : 1);
          selectedDate = month + '-01';
        }
        updateView('[data-cal="' + cal + '"]');
      }
    });
  }

  function updateView(selector) {
    render();
    root.querySelector(selector)?.focus({preventScroll:true});
  }

  function reviewPastShifts() {
    view = 'confirm';
    updateView('#cal-agenda-heading');
  }

  function groupByStartDate(rows) {
    const days = new Map();
    for (const shift of sorted(rows)) {
      if (!days.has(shift.date)) days.set(shift.date, []);
      days.get(shift.date).push(shift);
    }
    return days;
  }

  function shiftsOnDay(days, day) {
    const previous = days.get(shiftDate(day, -1)) || [];
    const overnight = previous.filter(shift => shift.end < shift.start && shift.end !== '00:00');
    return overnight.concat(days.get(day) || []);
  }

  function monthGrid(shiftsByDate) {
    const first = new Date(month + '-01T12:00:00');
    const offset = (first.getDay() + 6) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const labels = ['M','T','W','T','F','S','S'].map(d => `<span class="cal-weekday" aria-hidden="true">${d}</span>`).join('');
    let html = labels + '<span aria-hidden="true"></span>'.repeat(offset);
    for (let d = 1; d <= days; d++) {
      const day = month + '-' + pad(d);
      const count = shiftsOnDay(shiftsByDate,day).length;
      html += `<button type="button" class="cal-day" data-cal="day" data-key="${day}" aria-label="${attr(fullDate(day))}, ${count} ${count === 1 ? 'shift' : 'shifts'}"
        ${day === todayISO() ? 'aria-current="date"' : ''} tabindex="${day === selectedDate ? '0' : '-1'}" aria-pressed="${view === 'day' && day === selectedDate}"><span>${d}</span>${count ? `<small class="cal-count" aria-hidden="true">${count}</small>` : ''}</button>`;
    }
    return `<div class="cal-grid" role="group" aria-label="Choose a date to see its shifts. Use arrow keys to move between dates.">${html}</div>`;
  }

  function shiftRow(shift, showStartDate = true) {
    return `<button class="cal-shift" data-cal="shift" data-key="${attr(shift.id)}" type="button">
      <span><strong>${esc(shift.place)}</strong><span class="cal-meta">${showStartDate ? esc(dayName(shift.date)) + ' · ' : ''}${shift.start}–${shift.end}${shift.end < shift.start ? ' (+1 day)' : ''}</span></span>
      <span class="cal-row-end"><span class="cal-status" data-state="${shift.payment ? 'paid' : shift.status}">${payroll(shift)}</span><span class="cal-meta">${duration(paidMinutes(shift))}</span></span></button>`;
  }

  function timeline(days) {
    if (!days.size) return '<div class="empty">No shifts recorded yet.</div>';
    const groups = Array.from(days, ([date, shifts]) => `
      <section class="cal-timeline-day">
        <h4><time datetime="${date}">${esc(fullDate(date))}</time></h4>
        <div class="cal-list">${shifts.map(shift => shiftRow(shift,false)).join('')}</div>
      </section>`).join('');
    return `<div class="cal-timeline" role="region" aria-label="Shifts in chronological order" tabindex="0">${groups}</div>`;
  }

  function summary(items) {
    const groups = new Map();
    const group = s => {
      if (!groups.has(s.workplaceId)) groups.set(s.workplaceId, {name: findJob(s.workplaceId)?.name || s.place, minutes:0, gross:0, net:0, received:0});
      return groups.get(s.workplaceId);
    };
    for (const shift of items) {
      if (shift.status === 'cancelled') continue;
      const job = group(shift);
      const expected = estimate(shift);
      job.minutes += paidMinutes(shift);
      job.gross += expected.gross;
      job.net += expected.net;
    }
    for (const shift of state.shifts) {
      if (shift.payment?.date.startsWith(month)) group(shift).received += cents(shift.payment.amount);
    }
    if (!groups.size) return '';
    return `<details class="card cal-section cal-options"><summary>Monthly pay by workplace</summary><p class="cal-meta">Estimates include scheduled and finished shifts this month. Received pay uses deposit dates.</p>${[...groups.values()].map(j =>
      `<div class="cal-summary"><strong>${esc(j.name)}</strong><span>${duration(j.minutes)}</span><dl>
      <div><dt>Est. pre-tax</dt><dd>${money(j.gross/100)}</dd></div><div><dt>Est. after tax</dt><dd>${money(j.net/100)}</dd></div><div><dt>Received</dt><dd>${money(j.received/100)}</dd></div></dl></div>`).join('')}</details>`;
  }

  function render() {
    mount();
    if (!root) return;
    if (!selectedDate) selectedDate = todayISO();
    if (!month) month = selectedDate.slice(0,7);
    const timelineScroll = root.querySelector('.cal-timeline')?.scrollTop ?? 0;
    const days = groupByStartDate(state.shifts);
    const monthShifts = state.shifts.filter(s => s.date.startsWith(month));
    const unpaid = state.shifts.filter(s => s.status === 'finished' && !s.payment);
    const now = new Date();
    const unconfirmed = state.shifts.filter(s => s.status === 'scheduled' && ended(s,now));
    const calendarVisible = view === 'day' || view === 'month';
    const modes = [['selected','Calendar'],['all','All shifts']];
    if (unconfirmed.length || view === 'confirm') modes.push(['confirm',`Confirm hours (${unconfirmed.length})`]);
    if (unpaid.length || view === 'unpaid') modes.push(['unpaid',`Awaiting pay (${unpaid.length})`]);
    const filters = modes.map(([action,label]) => actionButton(action,label)).join('');
    const calendar = calendarVisible ? `<section class="card cal-section"><div class="cal-month-header">
      <h3 aria-live="polite">${esc(monthName(month))}</h3><div class="cal-actions">
      <button class="miniBtn" type="button" data-cal="prev" aria-label="Previous calendar month">‹</button>
      ${actionButton('today','Today')}<button class="miniBtn" type="button" data-cal="next" aria-label="Next calendar month">›</button></div></div>${monthGrid(days)}</section>` : '';

    let heading, agenda;
    if (view === 'all') {
      heading = `${state.shifts.length} ${state.shifts.length === 1 ? 'shift' : 'shifts'}`;
      agenda = timeline(days);
    } else {
      let shown, empty;
      if (view === 'day') {
        shown = shiftsOnDay(days, selectedDate);
        heading = fullDate(selectedDate);
        empty = 'No shifts on this day.';
      } else if (view === 'month') {
        shown = sorted(monthShifts);
        heading = 'Shifts this month';
        empty = 'No shifts scheduled this month.';
      } else if (view === 'confirm') {
        shown = unconfirmed.sort((a,b) => finishTime(b) - finishTime(a));
        heading = 'Shifts awaiting confirmation';
        empty = 'All past shifts have been reviewed.';
      } else {
        shown = sorted(unpaid);
        heading = 'Awaiting pay';
        empty = 'All completed shifts have been paid.';
      }
      agenda = shown.length ? `<div class="cal-list">${shown.map(s => shiftRow(s,view !== 'day' || s.date !== selectedDate)).join('')}</div>`
        : `<div class="empty">${empty}</div>`;
    }
    const add = actionButton('add','Add shift','',true);
    root.innerHTML = `<div class="cal-header"><h2>Shift calendar</h2><div class="cal-actions">${actionButton('jobs','Workplaces')}${view === 'day' ? '' : add}</div></div>
      <div class="cal-filters" role="group" aria-label="Shift views">${filters}</div>
      ${calendar}
      <section class="cal-section"><div class="cal-agenda-head"><h3 aria-live="polite" tabindex="-1" id="cal-agenda-heading">${esc(heading)}</h3>${view === 'day' ? add : ''}</div>${agenda}</section>
      ${calendarVisible ? `<div class="cal-calendar-tools">${view === 'day' ? actionButton('month','View month agenda') : actionButton('selected','View selected day')}</div>${summary(monthShifts)}` : ''}`;
    for (const button of root.querySelectorAll('.cal-filters button')) {
      const mode = button.dataset.cal === 'selected' ? 'day' : button.dataset.cal;
      button.setAttribute('aria-pressed', String(view === mode || (mode === 'day' && view === 'month')));
    }
    const list = root.querySelector('.cal-timeline');
    if (list) list.scrollTop = timelineScroll;
  }

  function showDialog(title, html, setup) {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'cal-dialog';
      dialog.setAttribute('aria-labelledby','cal-title');
      document.body.append(dialog);
      dialog.addEventListener('close', () => {
        let target = focusTarget?.isConnected ? focusTarget : returnFocus;
        if (!target?.isConnected && returnFocus?.dataset.upcoming) {
          target = Array.from(document.querySelectorAll('#upcomingList [data-upcoming]')).find(b=>b.dataset.upcoming===returnFocus.dataset.upcoming) || document.getElementById('dashboardAddShift');
        }
        if (target?.isConnected) target.focus({preventScroll:true});
        else root?.querySelector('[data-cal="add"]')?.focus({preventScroll:true});
        focusTarget = null;
      });
    }
    if (!dialog.open) returnFocus = document.activeElement;
    dialog.innerHTML = `<div class="cal-dialog-head"><h2 id="cal-title" tabindex="-1">${esc(title)}</h2><button class="miniBtn" type="button" data-close>Close</button></div>${html}<p class="cal-error" role="alert"></p>`;
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    setup?.(dialog);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('#cal-title').focus();
  }

  function error(message) {
    dialog.querySelector('.cal-error').textContent = message;
  }

  function commit() {
    reconcile(state);
    afterChange(false);
  }

  function showJobs() {
    showDialog('Workplaces', `<div class="cal-list">${state.workplaces.map(j =>
      `<button class="cal-shift" type="button" data-job="${attr(j.id)}"><span><strong>${esc(j.name)}</strong><span class="cal-meta">${money(j.rate)}/h · ${j.taxPercent}% estimated tax</span></span><span>Edit</span></button>`).join('') || '<p class="cal-meta">Add an hourly rate to start estimating shift pay.</p>'}</div><div class="cal-actions">${actionButton('new-job','Add workplace','',true)}</div>`, d => {
        d.querySelector('[data-cal="new-job"]').onclick = () => jobForm();
        for (const btn of d.querySelectorAll('[data-job]')) btn.onclick = () => jobForm(findJob(btn.dataset.job));
      });
  }

  function jobForm(job) {
    const snapshot = JSON.stringify(job);
    showDialog(job ? 'Edit workplace' : 'Add workplace', `<form class="cal-form">
      <label>Workplace name<input name="name" class="input" required maxlength="100" value="${attr(job?.name || '')}"></label>
      <details class="cal-options"><summary>Pay rate and estimated tax (optional)</summary>
      <div class="cal-fields"><label>Hourly rate ($)<input name="rate" class="input" type="number" min="0" max="1000000" step="0.01" value="${job?.rate || ''}"></label>
      <label>Estimated tax (%)<input name="tax" class="input" type="number" min="0" max="100" step="0.01" value="${job?.taxPercent || ''}"></label></div>
      <p class="cal-meta">Use the withholding percentage from your payslip. These defaults apply to new shifts.</p></details>
      <button class="sheetBtn" type="submit">Save workplace</button></form>`, d => {
        d.querySelector('form').onsubmit = event => {
          event.preventDefault();
          if (job && JSON.stringify(findJob(job.id)) !== snapshot) return error('This workplace changed. Reopen it to edit the latest rates.');
          const fields = new FormData(event.target);
          const record = normalizeWorkplace({id:job?.id || uid(), name:fields.get('name'), rate:fields.get('rate') || 0, taxPercent:fields.get('tax') || 0});
          if (!record) return error('Enter a workplace name and valid rates.');
          if (state.workplaces.some(j => j.id !== record.id && j.name.toLocaleLowerCase() === record.name.toLocaleLowerCase())) return error('A workplace with that name already exists.');
          if (job) state.workplaces = state.workplaces.map(j => j.id === job.id ? record : j);
          else state.workplaces.push(record);
          commit();
          showJobs();
        };
      });
  }

  function addShift(date = todayISO()) {
    selectedDate = dateOK(date) ? date : todayISO();
    month = selectedDate.slice(0,7);
    view = 'day';
    render();
    shiftForm();
  }

  function recentPatterns(shifts, workplaces, day) {
    const jobs = new Map(workplaces.map(job => [job.id,job]));
    const eligible = sorted(shifts.filter(s => s.status !== 'cancelled' && jobs.has(s.workplaceId)));
    const earlier = eligible.filter(s => s.date <= day).reverse();
    const later = eligible.filter(s => s.date > day);
    const seen = new Set(), patterns = [];
    for (const shift of earlier.concat(later)) {
      const key = JSON.stringify([shift.workplaceId,shift.start,shift.end,shift.breakMinutes]);
      if (seen.has(key)) continue;
      seen.add(key);
      patterns.push({workplaceId:shift.workplaceId, place:jobs.get(shift.workplaceId).name,
        start:shift.start, end:shift.end, breakMinutes:shift.breakMinutes});
      if (patterns.length === 3) break;
    }
    return patterns;
  }

  function shiftForm(shift, suggestedJob) {
    const snapshot = JSON.stringify(shift);
    if (!shift && !suggestedJob && state.workplaces.length === 1) suggestedJob = state.workplaces[0];
    const base = shift || {date:view === 'day' || view === 'month' ? selectedDate : todayISO(), start:'', end:'', place:suggestedJob?.name || '',
      rate:suggestedJob?.rate || 0, taxPercent:suggestedJob?.taxPercent || 0, breakMinutes:0};
    const patterns = shift ? [] : recentPatterns(state.shifts,state.workplaces,base.date);
    showDialog(shift ? 'Edit shift' : 'Add shift', `<form class="cal-form">
      ${patterns.length ? `<fieldset class="cal-repeat"><legend>Reuse a shift</legend><div class="cal-repeat-list">${patterns.map((s,i) =>
        `<button type="button" class="miniBtn" data-repeat="${i}"><strong>${esc(s.place)}</strong><span>${s.start}–${s.end}${s.end < s.start ? ' (+1 day)' : ''}${s.breakMinutes ? ' · '+s.breakMinutes+'m break' : ''}</span></button>`).join('')}</div></fieldset>` : ''}
      <label>Workplace<input class="input" name="job" required maxlength="100" list="cal-job-names" autocomplete="off" placeholder="Choose or type a workplace" value="${attr(base.place)}"></label>
      <datalist id="cal-job-names">${state.workplaces.map(j => `<option value="${attr(j.name)}"></option>`).join('')}</datalist>
      <label>Shift date<input class="input" type="date" name="date" required value="${base.date}"></label>
      <div class="cal-fields"><label>Start time<input class="input" type="time" name="start" required value="${base.start}"></label><label>Finish time<input class="input" type="time" name="end" required value="${base.end}"></label></div>
      <details class="cal-options"><summary>Break and pay options</summary>
        <label>Unpaid break (minutes)<input class="input" type="number" min="0" max="1439" step="1" name="unpaid" value="${base.breakMinutes}"></label>
        <div class="cal-fields"><label>Hourly rate ($)<input class="input" type="number" min="0" max="1000000" step="0.01" name="rate" value="${base.rate || ''}"></label>
        <label>Estimated tax (%)<input class="input" type="number" min="0" max="100" step="0.01" name="tax" value="${base.taxPercent || ''}"></label></div>
        <label>Override paid minutes (optional)<input class="input" type="number" min="1" max="1500" step="1" name="override" value="${base.paidMinutesOverride ?? ''}"></label>
        <p class="cal-meta">Paid time uses local clock times, less breaks. Adjust for clock changes or payroll rounding here.</p>
        <output class="cal-estimate"></output>
      </details>
      <output class="cal-preview" aria-live="polite"></output>
      <div class="cal-save"><button class="sheetBtn" type="submit">Save shift</button>
        ${shift ? '' : '<button class="miniBtn" type="submit" name="another">Save and add another</button>'}</div>
      <section class="cal-day-schedule" hidden><h3></h3><ul></ul></section>
      </form>`, d => {
      const form = d.querySelector('form');
      const f = form.elements;
      const workplaceName = () => f.job.value.trim();
      function chosenJob() {
        const name = workplaceName().toLocaleLowerCase();
        if (shift && name === shift.place.toLocaleLowerCase()) return findJob(shift.workplaceId) || {...shift, id:shift.workplaceId, name:shift.place};
        return state.workplaces.find(j => j.name.toLocaleLowerCase() === name);
      }
      function draft() {
        const job = chosenJob();
        const place = shift && job?.id === shift.workplaceId ? shift.place : (job?.name || workplaceName());
        return normalizeShift({id:shift?.id || 'draft', workplaceId:job?.id || 'new-workplace', place,
          date:f.date.value, start:f.start.value, end:f.end.value, breakMinutes:f.unpaid.value, paidMinutesOverride:f.override.value || null,
          rate:f.rate.value || 0, taxPercent:f.tax.value || 0, status:shift?.status || 'scheduled', payment:shift?.payment || null});
      }
      function updateSchedule() {
        const rows = dateOK(f.date.value) ? shiftsOnDay(groupByStartDate(state.shifts),f.date.value).filter(s => s.id !== shift?.id) : [];
        const section = form.querySelector('.cal-day-schedule');
        section.hidden = !rows.length;
        if (!rows.length) return;
        section.querySelector('h3').textContent = 'Already on this date';
        section.querySelector('ul').innerHTML = rows.map(s => `<li>${esc(s.place)} · ${s.date === f.date.value ? '' : esc(dayName(s.date))+' · '}${s.start}–${s.end}${s.end < s.start ? ' (+1 day)' : ''}${s.status === 'cancelled' ? ' · Cancelled' : ''}</li>`).join('');
      }
      const preview = form.querySelector('.cal-preview');
      const pay = form.querySelector('.cal-estimate');
      function updatePreview() {
        const s = draft();
        const hasTimes = f.start.value && f.end.value;
        preview.hidden = !hasTimes;
        pay.textContent = '';
        if (!hasTimes) return;
        if (!s) {
          preview.textContent = workplaceName() ? 'Check the times, break and optional pay settings.' : 'Enter a workplace to save this shift.';
          return;
        }
        preview.textContent = (s.end < s.start ? 'Finishes the next day. ' : '') + duration(paidMinutes(s)) + ' paid' +
          (s.breakMinutes ? ' · ' + s.breakMinutes + 'm unpaid break' : '');
        if (s.rate) pay.textContent = money(estimate(s).gross / 100) + ' pre-tax · ' + money(estimate(s).net / 100) + ' estimated after tax';
      }
      let previousJob = chosenJob()?.id;
      for (const button of form.querySelectorAll('[data-repeat]')) button.onclick = () => {
        const pattern = patterns[Number(button.dataset.repeat)];
        const job = findJob(pattern.workplaceId);
        if (!job) return error('This workplace changed. Reopen the form to use the latest shifts.');
        f.job.value = job.name;
        previousJob = job.id;
        f.start.value = pattern.start;
        f.end.value = pattern.end;
        f.unpaid.value = pattern.breakMinutes;
        f.rate.value = job.rate || '';
        f.tax.value = job.taxPercent || '';
        f.override.value = '';
        error('');
        updatePreview();
      };
      form.oninput = event => {
        if (event.target === f.job) {
          const job = chosenJob();
          if (job?.id !== previousJob) {
            const rates = shift && job?.id === shift.workplaceId ? shift : job;
            f.rate.value = rates?.rate || '';
            f.tax.value = rates?.taxPercent || '';
            previousJob = job?.id;
          }
        }
        if (event.target === f.date) updateSchedule();
        updatePreview();
      };
      updateSchedule();
      updatePreview();
      form.onsubmit = event => {
        event.preventDefault();
        if (shift && JSON.stringify(findShift(shift.id)) !== snapshot) return error('This shift changed. Reopen it to edit the latest version.');
        const record = draft();
        if (!record) return error('Enter a workplace and check the shift times, break and optional pay settings.');
        if (record.status === 'finished' && !ended(record)) return error('A finished shift must end in the past.');
        if (record.payment && record.payment.date < endDate(record)) return error('The shift must finish by the deposit date.');
        let job = chosenJob();
        if (!job) {
          job = {id:uid(), name:record.place, rate:record.rate, taxPercent:record.taxPercent};
          state.workplaces.push(job);
          record.workplaceId = job.id;
        }
        if (shift) state.shifts = state.shifts.map(s => s.id === record.id ? record : s);
        else state.shifts.push({...record, id:uid()});
        if (!shift || view === 'day' || view === 'month') {
          selectedDate = record.date;
          month = record.date.slice(0,7);
          if (!shift) view = 'day';
        }
        commit();
        if (shift) return openShift(shift.id);
        focusTarget = root.querySelector('#cal-agenda-heading');
        if (event.submitter?.name === 'another') shiftForm(null,job);
        else dialog.close();
      };
    });
  }

  function openShift(id, revealDay = false) {
    const shift = findShift(id);
    if (!shift) return;
    mount();
    if (revealDay) {
      selectedDate = shift.date;
      month = shift.date.slice(0,7);
      view = 'day';
      render();
    }
    focusTarget = !root.classList.contains('hidden') ? [...root.querySelectorAll('[data-cal="shift"]')].find(b => b.dataset.key === id) || root.querySelector('#cal-agenda-heading') : null;
    const snapshot = JSON.stringify(shift);
    const expected = estimate(shift);
    const buttons = [actionButton('edit','Edit shift')];
    if (shift.status === 'scheduled') {
      buttons.unshift(actionButton('finish','Confirm finished','',true));
      buttons.push(actionButton('cancel','Cancel shift'));
    } else if (shift.status === 'finished') {
      buttons.unshift(actionButton('pay',shift.payment ? 'Edit deposit' : 'Confirm pay received','',true));
      if (shift.payment) buttons.push(actionButton('undo-pay','Undo payment'));
      else buttons.push(actionButton('reopen','Reopen shift'), actionButton('cancel','Cancel shift'));
    } else buttons.push(actionButton('reopen','Restore shift','',true));
    const rows = [
      ['Status',payroll(shift)],['Shift date',dayName(shift.date) + ' ' + shift.date.slice(0,4)],
      ['Time',shift.start + '–' + shift.end + (shift.end < shift.start ? ' (+1 day)' : '')],
      ['Paid time',duration(paidMinutes(shift)) + ' · ' + shift.breakMinutes + 'm unpaid break']
    ];
    if (shift.payment) rows.push(['Deposit',money(shift.payment.amount) + ' · ' + shift.payment.date]);
    showDialog(shift.place, `<dl class="cal-detail">${rows.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <details class="cal-options"><summary>Pay estimate</summary><dl class="cal-detail">
        <div><dt>Hourly rate</dt><dd>${money(shift.rate)}</dd></div>
        <div><dt>Estimated pre-tax</dt><dd>${money(expected.gross/100)}</dd></div>
        <div><dt>Estimated after tax (${shift.taxPercent}%)</dt><dd>${money(expected.net/100)}</dd></div>
      </dl></details>
      <div class="cal-actions">${buttons.join('')}</div>`, d => {
      for (const button of d.querySelectorAll('[data-cal]')) button.onclick = () => {
        const current = findShift(id);
        if (!current) return error('This shift was removed on another device.');
        if (JSON.stringify(current) !== snapshot) return openShift(id);
        const action = button.dataset.cal;
        if (action === 'edit') return shiftForm(shift);
        if (action === 'pay') return paymentForm(shift);
        if (action === 'finish' && !ended(shift)) return error('The scheduled finish time is in the future. Edit the finish time if you left early.');
        const messages = {
          finish: 'Record ' + duration(paidMinutes(shift)) + ' on ' + shift.date + '?',
          cancel: shift.status === 'finished' ? 'Cancel this shift and remove its confirmed hours?' : 'Cancel this scheduled shift?',
          reopen: shift.status === 'finished' ? 'Reopen this shift and remove its confirmed hours?' : 'Restore this shift to your schedule?',
          'undo-pay': 'Remove this deposit from income and mark the shift as awaiting pay?'
        };
        if (!window.confirm(messages[action])) return;
        if (action === 'undo-pay') current.payment = null;
        else current.status = {finish:'finished',cancel:'cancelled',reopen:'scheduled'}[action];
        commit();
        openShift(id);
      };
    });
  }

  function paymentForm(shift) {
    const editing = !!shift.payment;
    const choices = [shift, ...(editing ? [] : sorted(state.shifts.filter(s =>
      s.id !== shift.id && s.workplaceId === shift.workplaceId && s.status === 'finished' && !s.payment)))];
    const snapshots = new Map(choices.map(s => [s.id,JSON.stringify(s)]));
    showDialog(editing ? 'Edit deposit' : 'Confirm pay received', `<form class="cal-form">
      <p><strong>${esc(shift.place)}</strong> · ${esc(dayName(shift.date))} · ${shift.start}–${shift.end}</p>
      ${choices.length > 1 ? `<details class="cal-options"><summary>Include more shifts in this deposit</summary>${choices.slice(1).map(s =>
        `<label class="cal-check"><input type="checkbox" name="include" value="${attr(s.id)}">${esc(dayName(s.date))} · ${s.start}–${s.end} · ${money(estimate(s).net/100)}</label>`).join('')}<p class="cal-meta">A shared deposit is split in proportion to each shift’s estimated take-home pay.</p></details>` : ''}
      <label>Deposit date<input class="input" name="date" type="date" min="${endDate(shift)}" max="${todayISO()}" required value="${shift.payment?.date || todayISO()}"></label>
      <label>Actual take-home amount ($)<input class="input" type="number" name="amount" required min="0" max="1000000000" step="0.01" value="${(shift.payment?.amount ?? estimate(shift).net/100).toFixed(2)}"></label>
      <button class="sheetBtn" type="submit">${editing ? 'Save deposit' : 'Record received income'}</button></form>`, d => {
      const form = d.querySelector('form');
      const includes = [...form.querySelectorAll('[name="include"]')];
      const selected = () => [shift, ...includes.filter(i => i.checked).map(i => choices.find(s => s.id === i.value))];
      for (const box of includes) box.onchange = () => {
        const rows = selected();
        form.elements.amount.value = (rows.reduce((a,s) => a + estimate(s).net,0)/100).toFixed(2);
        form.elements.date.min = rows.map(endDate).sort().at(-1);
      };
      form.onsubmit = event => {
        event.preventDefault();
        const rows = selected();
        if (rows.some(s => JSON.stringify(findShift(s.id)) !== snapshots.get(s.id))) return error('A selected shift changed. Reopen the deposit to use the latest shifts.');
        const date = form.elements.date.value;
        if (!dateOK(date) || date > todayISO() || rows.some(s => endDate(s) > date)) return error('Choose a deposit date after the shifts finished and on or before today.');
        const amount = form.elements.amount.value;
        if (!numberIn(amount,0,1000000000)) return error('Enter the amount received.');
        const shares = splitDeposit(rows,cents(Number(amount)));
        rows.forEach((s,i) => { findShift(s.id).payment = {date,amount:shares[i]/100}; });
        commit();
        openShift(shift.id);
      };
    });
  }

  return {render, addShift, openShift, reviewPastShifts, ended, normalizeShift, normalizeWorkplace, reconcile, estimate, paidMinutes, splitDeposit, recentPatterns};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoCalendar;
