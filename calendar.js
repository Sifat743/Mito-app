/* Shift records own the work and income rows they generate. */
const MitoCalendar = (() => {
  'use strict';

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
  let view = 'month';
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
  const duration = minutes => (Math.floor(minutes / 60) ? Math.floor(minutes / 60) + 'h' : '') +
    (minutes % 60 ? (minutes >= 60 ? ' ' : '') + (minutes % 60) + 'm' : '') || '0h';
  const payroll = s => s.payment ? 'Paid' : statusNames[s.status];
  const endDate = s => s.end < s.start ? shiftDate(s.date, 1) : s.date;
  const ended = s => new Date(endDate(s) + 'T' + s.end + ':00') <= new Date();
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
      if (cal === 'add') addShift();
      if (cal === 'shift') openShift(key);
      if (cal === 'day') {
        selectedDate = key;
        view = 'day';
        updateView('[data-cal="day"][data-key="' + key + '"]');
      }
      if (cal === 'month' || cal === 'unpaid') {
        view = cal;
        updateView('[data-cal="' + cal + '"]');
      }
      if (cal === 'prev' || cal === 'next' || cal === 'today') {
        if (cal === 'today') {
          selectedDate = todayISO();
          month = selectedDate.slice(0, 7);
        } else {
          month = monthShift(month, cal === 'prev' ? -1 : 1);
          selectedDate = month + '-01';
        }
        if (view === 'unpaid') view = 'month';
        updateView('[data-cal="' + cal + '"]');
      }
    });
  }

  function updateView(selector) {
    render();
    root.querySelector(selector)?.focus({preventScroll:true});
  }

  function monthGrid(items) {
    const first = new Date(month + '-01T12:00:00');
    const offset = (first.getDay() + 6) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const counts = new Map();
    for (const shift of items) {
      if (shift.status !== 'cancelled') counts.set(shift.date, (counts.get(shift.date) || 0) + 1);
    }
    const labels = ['M','T','W','T','F','S','S'].map(d => `<span class="cal-weekday" aria-hidden="true">${d}</span>`).join('');
    let html = labels + '<span aria-hidden="true"></span>'.repeat(offset);
    for (let d = 1; d <= days; d++) {
      const day = month + '-' + pad(d);
      const count = counts.get(day) || 0;
      html += `<button type="button" class="cal-day" data-cal="day" data-key="${day}" aria-label="${attr(dayName(day))}, ${count} ${count === 1 ? 'shift' : 'shifts'}"
        ${day === todayISO() ? 'aria-current="date"' : ''} tabindex="${day === selectedDate ? '0' : '-1'}" aria-pressed="${view === 'day' && day === selectedDate}">${d}${count ? '<span class="cal-dot" aria-hidden="true"></span>' : ''}</button>`;
    }
    return `<div class="cal-grid" role="group" aria-label="Choose a date. Use arrow keys to move between days.">${html}</div>`;
  }

  function shiftRow(shift) {
    return `<button class="cal-shift" data-cal="shift" data-key="${attr(shift.id)}" type="button">
      <span><strong>${esc(shift.place)}</strong><span class="cal-meta">${esc(dayName(shift.date))} · ${shift.start}–${shift.end}${shift.end < shift.start ? ' (+1 day)' : ''}</span></span>
      <span class="cal-row-end"><span class="cal-status" data-state="${shift.payment ? 'paid' : shift.status}">${payroll(shift)}</span><span class="cal-meta">${duration(paidMinutes(shift))}</span></span></button>`;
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
    return `<section class="card cal-section"><h3>Monthly pay by workplace</h3><p class="cal-meta">Estimates include scheduled and finished shifts this month. Received pay uses deposit dates.</p>${[...groups.values()].map(j =>
      `<div class="cal-summary"><strong>${esc(j.name)}</strong><span>${duration(j.minutes)}</span><dl>
      <div><dt>Est. pre-tax</dt><dd>${money(j.gross/100)}</dd></div><div><dt>Est. after tax</dt><dd>${money(j.net/100)}</dd></div><div><dt>Received</dt><dd>${money(j.received/100)}</dd></div></dl></div>`).join('')}</section>`;
  }

  function render() {
    mount();
    if (!root) return;
    if (!selectedDate) selectedDate = todayISO();
    if (!month) month = selectedDate.slice(0,7);
    const items = state.shifts.filter(s => s.date.startsWith(month));
    const unpaid = state.shifts.filter(s => s.status === 'finished' && !s.payment);
    const shown = sorted(view === 'unpaid' ? unpaid : view === 'day' ? items.filter(s => s.date === selectedDate) : items);
    const heading = view === 'unpaid' ? 'Awaiting pay · all dates' : view === 'day' ? dayName(selectedDate) : 'Shifts this month';
    root.innerHTML = `<div class="cal-header"><h2>Shift calendar</h2><div class="cal-actions">${actionButton('jobs','Workplaces')}${actionButton('add','Add shift','',true)}</div></div>
      <section class="card cal-section"><div class="cal-month-header"><h3 aria-live="polite">${esc(monthName(month))}</h3><div class="cal-actions">
      <button class="miniBtn" type="button" data-cal="prev" aria-label="Previous calendar month">‹</button>${actionButton('today','Today')}<button class="miniBtn" type="button" data-cal="next" aria-label="Next calendar month">›</button></div></div>${monthGrid(items)}</section>
      <div class="cal-filters">${actionButton('month','Month agenda')}${actionButton('unpaid','Awaiting pay (' + unpaid.length + ')')}</div>
      <section class="cal-section"><h3 aria-live="polite">${esc(heading)}</h3>${shown.length ? '<div class="cal-list">' + shown.map(shiftRow).join('') + '</div>' :
        '<div class="empty">' + (view === 'unpaid' ? 'All completed shifts have been paid.' : 'No shifts scheduled for this ' + (view === 'day' ? 'day.' : 'month.')) + '</div>'}</section>${summary(items)}`;
    for (const key of ['month','unpaid']) root.querySelector('[data-cal="' + key + '"]').setAttribute('aria-pressed', String(view === key));
  }

  function showDialog(title, html, setup) {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'cal-dialog';
      dialog.setAttribute('aria-labelledby','cal-title');
      document.body.append(dialog);
      dialog.addEventListener('close', () => {
        const target = focusTarget?.isConnected ? focusTarget : returnFocus;
        if (target?.isConnected) target.focus();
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

  function jobForm(job, continuation) {
    const snapshot = JSON.stringify(job);
    showDialog(job ? 'Edit workplace' : 'Add workplace', `<form class="cal-form">
      <label>Workplace name<input name="name" class="input" required maxlength="100" value="${attr(job?.name || '')}"></label>
      <div class="cal-fields"><label>Hourly rate ($)<input name="rate" class="input" type="number" min="0" max="1000000" step="0.01" required value="${job?.rate ?? ''}"></label>
      <label>Estimated tax (%)<input name="tax" class="input" type="number" min="0" max="100" step="0.01" required value="${job?.taxPercent ?? 0}"></label></div>
      <p class="cal-meta">Use the withholding percentage from your payslip. These defaults apply to new shifts.</p>
      <button class="sheetBtn" type="submit">Save workplace</button></form>`, d => {
        d.querySelector('form').onsubmit = event => {
          event.preventDefault();
          if (job && JSON.stringify(findJob(job.id)) !== snapshot) return error('This workplace changed. Reopen it to edit the latest rates.');
          const fields = new FormData(event.target);
          const record = normalizeWorkplace({id:job?.id || uid(), name:fields.get('name'), rate:fields.get('rate'), taxPercent:fields.get('tax')});
          if (!record) return error('Enter a workplace name and valid rates.');
          if (state.workplaces.some(j => j.id !== record.id && j.name.toLocaleLowerCase() === record.name.toLocaleLowerCase())) return error('A workplace with that name already exists.');
          if (job) state.workplaces = state.workplaces.map(j => j.id === job.id ? record : j);
          else state.workplaces.push(record);
          commit();
          if (continuation) continuation(record);
          else showJobs();
        };
      });
  }

  function addShift() {
    if (!state.workplaces.length) return jobForm(null, job => shiftForm(null,job));
    shiftForm(null, state.workplaces[0]);
  }

  function shiftForm(shift, job) {
    const snapshot = JSON.stringify(shift);
    const base = shift || {date:selectedDate, start:'09:00', end:'17:00', workplaceId:job.id, rate:job.rate, taxPercent:job.taxPercent, breakMinutes:0};
    const jobs = [...state.workplaces];
    if (!jobs.some(j => j.id === base.workplaceId)) jobs.push({id:base.workplaceId, name:base.place, rate:base.rate, taxPercent:base.taxPercent});
    showDialog(shift ? 'Edit shift' : 'Add shift', `<form class="cal-form">
      <label>Workplace<select class="input" name="job">${jobs.map(j => `<option value="${attr(j.id)}" ${j.id === base.workplaceId ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select></label>
      <label>Shift date<input class="input" type="date" name="date" required value="${base.date}"></label>
      <div class="cal-fields"><label>Start time<input class="input" type="time" name="start" required value="${base.start}"></label><label>Finish time<input class="input" type="time" name="end" required value="${base.end}"></label></div>
      <label>Unpaid break (minutes)<input class="input" type="number" min="0" max="1439" step="1" name="unpaid" required value="${base.breakMinutes}"></label>
      <details class="cal-options" ${base.paidMinutesOverride != null ? 'open' : ''}><summary>Shift rates and paid time</summary>
      <div class="cal-fields"><label>Hourly rate ($)<input class="input" type="number" min="0" max="1000000" step="0.01" name="rate" required value="${base.rate}"></label>
      <label>Estimated tax (%)<input class="input" type="number" min="0" max="100" step="0.01" name="tax" required value="${base.taxPercent}"></label></div>
      <label>Override paid minutes (optional)<input class="input" type="number" min="1" max="1500" step="1" name="override" value="${base.paidMinutesOverride ?? ''}"></label>
      <p class="cal-meta">Paid time uses local clock times, less breaks. Adjust for clock changes or payroll rounding here.</p></details>
      <output class="cal-preview" aria-live="polite"></output><button class="sheetBtn" type="submit">Save shift</button></form>`, d => {
      const form = d.querySelector('form');
      const f = form.elements;
      function draft() {
        const place = jobs.find(j => j.id === f.job.value);
        if (!place) return null;
        return normalizeShift({id:shift?.id || 'preview', workplaceId:place.id, place:shift && shift.workplaceId === place.id ? shift.place : place.name,
          date:f.date.value, start:f.start.value, end:f.end.value, breakMinutes:f.unpaid.value, paidMinutesOverride:f.override.value || null,
          rate:f.rate.value, taxPercent:f.tax.value, status:shift?.status || 'scheduled', payment:shift?.payment || null});
      }
      function preview() {
        const s = draft();
        form.querySelector('output').textContent = s ? (s.end < s.start ? 'Finishes the next day. ' : '') + duration(paidMinutes(s)) + ' paid · ' + money(estimate(s).gross / 100) + ' pre-tax · ' + money(estimate(s).net / 100) + ' est. after tax' : 'Enter distinct times and a break shorter than the shift.';
      }
      f.job.onchange = () => {
        const j = jobs.find(entry => entry.id === f.job.value);
        f.rate.value = j.rate;
        f.tax.value = j.taxPercent;
        preview();
      };
      form.oninput = preview;
      preview();
      form.onsubmit = event => {
        event.preventDefault();
        if (shift && JSON.stringify(findShift(shift.id)) !== snapshot) return error('This shift changed. Reopen it to edit the latest version.');
        const record = draft();
        if (!record) return error('Check the shift times, break, rates, and paid minutes.');
        if (record.status === 'finished' && !ended(record)) return error('A finished shift must end in the past.');
        if (record.payment && record.payment.date < endDate(record)) return error('The shift must finish by the deposit date.');
        if (!shift) record.id = uid();
        if (shift) state.shifts = state.shifts.map(s => s.id === record.id ? record : s);
        else state.shifts.push(record);
        selectedDate = record.date;
        month = record.date.slice(0,7);
        view = 'day';
        commit();
        openShift(record.id);
      };
    });
  }

  function openShift(id) {
    const shift = findShift(id);
    if (!shift) return;
    selectedDate = shift.date;
    month = shift.date.slice(0,7);
    view = 'day';
    render();
    focusTarget = [...root.querySelectorAll('[data-cal="shift"]')].find(b => b.dataset.key === id);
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
      ['Paid time',duration(paidMinutes(shift)) + ' · ' + shift.breakMinutes + 'm unpaid break'],
      ['Hourly rate',money(shift.rate)],['Estimated pre-tax',money(expected.gross/100)],
      ['Estimated after tax',money(expected.net/100) + ' (' + shift.taxPercent + '% tax)']
    ];
    if (shift.payment) rows.push(['Deposit',money(shift.payment.amount) + ' · ' + shift.payment.date]);
    showDialog(shift.place, `<dl class="cal-detail">${rows.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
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

  return {render, openShift, normalizeShift, normalizeWorkplace, reconcile, estimate, paidMinutes, splitDeposit};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoCalendar;
