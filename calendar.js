/* Shift records own the work and income rows they generate. */
const MitoCalendar = (() => {
  'use strict';

  const ledger = typeof module !== 'undefined' && module.exports ? require('./ledger') : MitoLedger;
  const shiftRates = typeof module !== 'undefined' && module.exports ? require('./shift-rates') : MitoShiftRates;
  const saHolidays = typeof module !== 'undefined' && module.exports ? require('./sa-holidays') : MitoSAHolidays;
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
    const savedRates=shiftRates.savedRates(row.savedRates);
    return {id: String(row.id), name: String(row.name).trim(), rate: Number(row.rate), taxPercent: Number(row.taxPercent),
      ...(savedRates.length ? {savedRates} : {})};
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
    let splitPay = {};
    if (row.holidayClockMinutes != null || row.ordinaryRate != null) {
      if (!row.publicHoliday || !Number.isInteger(row.holidayClockMinutes) || row.holidayClockMinutes <= 0 ||
          row.holidayClockMinutes >= clockMinutes(row) || !numberIn(row.ordinaryRate,0,1000000)) return null;
      splitPay = {holidayClockMinutes:row.holidayClockMinutes,ordinaryRate:Number(row.ordinaryRate)};
    }
    let payment = null;
    if (row.payment != null) {
      if (row.status !== 'finished' || !dateOK(row.payment.date) || row.payment.date < row.date ||
          (row.end < row.start && row.payment.date === row.date) || !numberIn(row.payment.amount, 0, 1000000000)) return null;
      payment = {date: row.payment.date, amount: cents(Number(row.payment.amount)) / 100};
    }
    return {
      id: String(row.id), workplaceId: String(row.workplaceId), place: String(row.place).trim(),
      date: row.date, start: row.start, end: row.end, breakMinutes: unpaid,
      paidMinutesOverride: override, rate: Number(row.rate), taxPercent: Number(row.taxPercent), status: row.status, payment,
      ...shiftRates.metadata(row), ...splitPay
    };
  }

  function estimate(shift) {
    let hourlyCents = cents(shift.rate);
    if (shift.holidayClockMinutes) {
      // Break times are not recorded. Allocate the paid minutes in proportion to clock time.
      const fraction = shift.holidayClockMinutes/clockMinutes(shift);
      hourlyCents = fraction*hourlyCents + (1-fraction)*cents(shift.ordinaryRate);
    }
    const gross = Math.round(paidMinutes(shift) * hourlyCents / 60);
    return {gross, net: gross - Math.round(gross * shift.taxPercent / 100)};
  }

  // Catch shifts booked before holiday detection, or before the first holiday
  // rate was saved. Never reprice a manual choice or completed work.
  function refreshHolidayEstimate(data,shift) {
    if (shift.holidayOverride !== undefined || (shift.rateSource && shift.rateSource !== 'automatic')) return;
    const coverage = saHolidays.coverage(shift.date,shift.start,shift.end);
    if (!coverage.minutes) return;
    const job = data.workplaces?.find(j => j.id === shift.workplaceId);
    if (!job || ((shift.publicHoliday || !shift.rateSource) && shift.rate && shift.rate !== job.rate)) return;
    const match = shiftRates.suggest(job,data.shifts,{...shift,publicHoliday:true});
    if (match.source !== 'remembered') return;
    if (coverage.minutes < coverage.total) {
      shift.ordinaryRate ??= shift.rate || job.rate;
      shift.holidayClockMinutes = coverage.minutes;
    }
    shift.rate = match.rate;
    shift.publicHoliday = true;
    shift.rateSource = 'automatic';
  }

  function reconcile(data) {
    const work = (data.work || []).filter(row => !row.shiftId && !String(row.id).startsWith('mito-shift-work-'));
    const income = (data.income || []).filter(row => !row.shiftId && !String(row.id).startsWith('mito-shift-pay-'));
    for (const shift of data.shifts || []) {
      if (shift.status === 'scheduled') refreshHolidayEstimate(data,shift);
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
  let returnAgenda;
  let focusTarget;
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
  const calendarView = () => ['day','week','month'].includes(view);

  // Resolve colour collisions in ID order so a synced roster looks the same
  // even when two devices received the workplaces in a different order.
  let colourJobs;
  const jobColours=new Map();
  function workplaceColour(id) {
    if (colourJobs!==state.workplaces || jobColours.size!==state.workplaces.length) {
      colourJobs=state.workplaces;
      jobColours.clear();
      const used=new Set();
      for (const key of colourJobs.map(job=>job.id).sort()) {
        let index=0;
        for (const char of key) index=(31*index+char.charCodeAt(0))%8;
        if (used.size===8) used.clear();
        while (used.has(index)) index=(index+1)%8;
        used.add(index);
        jobColours.set(key,'var(--job-'+index+')');
      }
    }
    return jobColours.get(id) || 'var(--accent)';
  }

  // Compare local calendar times directly. The end is exclusive, so two
  // shifts can meet at the same minute, including at midnight.
  function findOverlaps(shifts, proposals, excludeId) {
    if (!proposals.length) return [];
    const span = s => ({shift:s, start:s.date+'T'+s.start, end:endDate(s)+'T'+s.end});
    const busy = shifts.filter(s=>s.status!=='cancelled' && (!excludeId || s.id!==excludeId)).map(span);
    const overlaps = [];
    for (const proposed of sorted(proposals)) {
      if (proposed.status==='cancelled') continue;
      const {start,end} = span(proposed);
      const matches = busy.filter(other=>start<other.end && other.start<end).map(other=>other.shift);
      if (matches.length) overlaps.push({proposed, matches:sorted(matches)});
    }
    return overlaps;
  }

  const slotDate = new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric'});
  const slotLabel = s => s.place+' · '+slotDate.format(new Date(s.date+'T12:00:00'))+' · '+
    s.start+'–'+s.end+(s.end<s.start ? ' (+1 day)' : '');

  function overlapHint(proposals, excludeId) {
    const overlaps = findOverlaps(state.shifts, proposals, excludeId);
    if (!overlaps.length) return '';
    const count = overlaps.reduce((sum,group)=>sum+group.matches.length,0);
    return 'Overlaps '+slotLabel(overlaps[0].matches[0])+(count>1 ? ' and '+(count-1)+' more.' : '.');
  }

  async function confirmOverlaps(proposals, excludeId, action='Save anyway') {
    const {shifts,workplaces} = state;
    const overlaps = findOverlaps(shifts, proposals, excludeId);
    if (!overlaps.length) return true;
    const title = proposals.length===1 ? 'Shift overlap' :
      'Overlaps on '+overlaps.length+' of '+proposals.length+' dates';
    const details = overlaps.map(({proposed,matches})=>
      slotLabel(proposed)+'\n\nAlready scheduled\n'+matches.map(s=>'• '+slotLabel(s)).join('\n')).join('\n\n');
    if (!await MitoDialogs.ask(title,details,action,'Go back')) return false;
    // A sync can replace the schedule while the confirmation is open.
    if (shifts!==state.shifts || workplaces!==state.workplaces) {
      MitoDialogs.notify('Mito received an update. Review the shift and try again.');
      return false;
    }
    return true;
  }

  function actionButton(action, label, id = '', primary = false) {
    return `<button type="button" class="${primary ? 'sheetBtn' : 'miniBtn'}" data-cal="${action}" data-key="${attr(id)}">${esc(label)}</button>`;
  }

  function mount() {
    root = document.getElementById('calendarPanel');
    if (!root || root.dataset.calendarReady) return;
    root.dataset.calendarReady = 'true';
    let lastTap;
    root.addEventListener('keydown', event => {
      lastTap=null;
      const keyDays = {ArrowRight:1,ArrowLeft:-1,ArrowDown:7,ArrowUp:-7};
      const button = event.target.closest('[data-cal="day"]');
      if (!button || !Object.hasOwn(keyDays,event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      selectedDate = shiftDate(button.dataset.key, keyDays[event.key]);
      month = selectedDate.slice(0,7);
      if (view!=='week') view = 'day';
      updateView('[data-cal="day"][data-key="' + selectedDate + '"]');
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-cal]');
      if (!button) return;
      const {cal, key} = button.dataset;
      if (cal!=='day') lastTap=null;
      if (cal === 'jobs') showJobs();
      if (cal === 'add') shiftForm();
      if (cal === 'week-add') shiftForm(null,null,null,[],{date:key});
      if (cal === 'shift') openShift(key);
      if (cal === 'week-day') {
        selectedDate=key;
        month=key.slice(0,7);
        view='day';
        updateView('#cal-agenda-heading');
        root.querySelector('.cal-period').scrollIntoView({block:'nearest'});
      }
      if (cal === 'day') {
        selectedDate = key;
        month = key.slice(0,7);
        if (view!=='week') view = 'day';
        const now=performance.now();
        const doubleTap=event.detail>0 && lastTap?.day===key && now-lastTap.time<450;
        lastTap=event.detail>0 && !doubleTap ? {day:key,time:now} : null;
        updateView('[data-cal="day"][data-key="' + key + '"]');
        if (doubleTap) shiftForm();
      }
      if (['selected','day-view','week','month','all','unpaid','confirm'].includes(cal)) {
        view = cal === 'selected' || cal === 'day-view' ? 'day' : cal;
        updateView('[data-cal="' + cal + '"]');
        if (cal==='week') root.querySelector('.cal-period').scrollIntoView({block:'start'});
      }
      if (['prev-week','next-week','this-week'].includes(cal)) {
        moveWeek(cal);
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

  function moveWeek(action) {
    selectedDate=action==='this-week' ? todayISO() : ledger.shiftDate(selectedDate,action==='next-week'?7:-7);
    month=selectedDate.slice(0,7);
    updateView('[data-cal="'+action+'"]');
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
    const previous = days.get(ledger.shiftDate(day, -1)) || [];
    const overnight = previous.filter(shift => shift.end < shift.start && shift.end !== '00:00');
    return overnight.concat(days.get(day) || []);
  }

  function weekSchedule(anchor, shiftsByDate) {
    const offset=(new Date(anchor+'T12:00:00Z').getUTCDay()+6)%7;
    const start=ledger.shiftDate(anchor,-offset);
    let minutes=0, count=0;
    const days=Array.from({length:7},(_,i)=>{
      const date=ledger.shiftDate(start,i);
      let daily=0;
      const slots=shiftsOnDay(shiftsByDate,date).map(shift=>{
        // Show each part of an overnight shift, but count all paid hours
        // on its start date, just as the Hours tab does.
        const continued=shift.date!==date;
        const untilMidnight=!continued && shift.end<shift.start;
        if (!continued && shift.status!=='cancelled') {
          daily+=paidMinutes(shift);
          count++;
        }
        return {shift,continued,from:continued?'00:00':shift.start,to:untilMidnight?'24:00':shift.end};
      });
      for (const slot of slots) {
        slot.overlap=slot.shift.status!=='cancelled' && slots.some(other=>other!==slot &&
          other.shift.status!=='cancelled' && slot.from<other.to && other.from<slot.to);
      }
      minutes+=daily;
      return {date,slots,minutes:daily};
    });
    return {start,end:days[6].date,days,count,minutes};
  }

  function weekSlot({shift,continued,from,to,overlap}) {
    const status = shift.status==='cancelled' ? 'Cancelled' : continued ? 'From previous day' :
      to==='24:00' && shift.end!=='00:00' ? 'Continues tomorrow' : shift.status==='finished' ? payroll(shift) : '';
    const left=100*toMinutes(from)/1440, right=100*(1440-toMinutes(to))/1440;
    return `<button type="button" class="week-slot" data-cal="shift" data-key="${attr(shift.id)}" data-state="${shift.status}"
        style="--job:${workplaceColour(shift.workplaceId)};--left:${left}%;--right:${right}%" aria-label="${attr(slotLabel(shift)+' · '+payroll(shift)+(overlap?' · Overlap':''))}">
      <span class="slot-info"><strong>${esc(shift.place)}</strong><span>${from}–${to}</span></span>
      ${status?`<small>${status}</small>`:''}
      ${overlap?'<small class="week-conflict">Overlap</small>':''}
      <span class="slot-track" aria-hidden="true"><i></i></span>
    </button>`;
  }

  function weekMarkup(week) {
    const range = slotDate.formatRange ? slotDate.formatRange(new Date(week.start+'T12:00:00'),new Date(week.end+'T12:00:00')) :
      dayName(week.start)+' – '+dayName(week.end);
    return `<section id="cal-week" class="cal-week card" aria-labelledby="cal-agenda-heading">
      <div class="week-header">
        <button type="button" class="miniBtn" data-cal="prev-week" aria-label="Previous week">‹</button>
        <h3 id="cal-agenda-heading" aria-live="polite" tabindex="-1">${esc(range)}</h3>
        <button type="button" class="miniBtn" data-cal="next-week" aria-label="Next week">›</button>
      </div>
      <div class="week-info"><span id="week-total">${week.count} ${week.count===1?'shift':'shifts'} · <strong>${duration(week.minutes)}</strong></span>
        <button type="button" class="miniBtn" data-cal="this-week">This week</button></div>
      <div class="week-axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      ${week.days.map(({date,minutes,slots},i)=>`<div class="week-day" data-week-date="${date}" ${date===todayISO()?'aria-current="date"':''}>
        <button type="button" class="week-label" data-cal="week-day" data-key="${date}" aria-label="View ${attr(fullDate(date))}">
          <span>${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]}</span><b>${Number(date.slice(-2))}</b>
          ${minutes?`<small>${duration(minutes)}</small>`:''}
        </button>
        <div class="week-slots">${slots.length ? slots.map(weekSlot).join('') : '<span class="week-free">No shifts</span>'}</div>
        <button type="button" class="week-add" data-cal="week-add" data-key="${date}" aria-label="Add shift on ${attr(fullDate(date))}">+</button>
      </div>`).join('')}
      <p class="cal-meta">Includes scheduled and finished shifts, less breaks. Overnight hours count on the start day.</p>
      <details class="week-help"><summary>Week controls</summary>
        <p>Swipe to change weeks. Tap a shift for details or + to add one. Hold a scheduled shift and drag to another day, or drag either end of its bar to adjust the time. Review the change before saving.</p>
      </details>
      <output class="week-feedback" hidden></output>
    </section>`;
  }

  // Dragging only proposes an edit. The regular form checks overlaps, rates
  // and breaks, and is the only place that writes the change.
  function enableWeekGestures(element) {
    const feedback=element.querySelector('.week-feedback');
    let press,timer,suppressClick=false;
    function clear() {
      clearTimeout(timer);
      press=null;
      feedback.hidden=true;
      element.querySelectorAll('.week-dragging,.week-target').forEach(el=>el.classList.remove('week-dragging','week-target'));
    }
    function activate() {
      if (!press?.slot || !element.isConnected) return;
      press.active=true;
      press.slot.classList.add('week-dragging');
      feedback.hidden=false;
      feedback.textContent='Drag to another day or adjust the time';
    }
    function start(target,point,touch) {
      clear();
      suppressClick=false;
      const slot=target.closest('.week-slot[data-state="scheduled"]');
      press={x:point.clientX,y:point.clientY,slot,touch};
      if (!slot) return;
      press.shift=findShift(slot.dataset.key);
      press.date=slot.closest('[data-week-date]').dataset.weekDate;
      const bar=slot.querySelector('.slot-track i').getBoundingClientRect();
      const left=Math.abs(press.x-bar.left), right=Math.abs(press.x-bar.right);
      if (Math.abs(press.y-bar.top)<17 && Math.min(left,right)<22) {
        if (left<right && press.date===press.shift.date) press.edge='start';
        if (right<=left && (press.date===endDate(press.shift) || press.shift.end==='00:00')) press.edge='end';
      }
      if (touch) timer=setTimeout(activate,350);
    }
    function move(event,point) {
      if (!press) return;
      const dx=point.clientX-press.x,dy=point.clientY-press.y;
      if (!press.active) {
        if (Math.hypot(dx,dy)<8) return;
        clearTimeout(timer);
        if (press.touch || !press.slot) return;
        activate();
        element.setPointerCapture(event.pointerId);
      }
      if (event.cancelable) event.preventDefault();
      const {shift,edge,date,slot}=press;
      const row=document.elementFromPoint(point.clientX,point.clientY)?.closest('[data-week-date]');
      element.querySelector('.week-target')?.classList.remove('week-target');
      press.change=null;
      feedback.textContent='Release to cancel';
      if (!row || !element.contains(row)) return;
      if (row.dataset.weekDate!==date) {
        const destination=ledger.shiftDate(row.dataset.weekDate,date===shift.date ? 0 : -1);
        row.classList.add('week-target');
        press.change={date:destination};
        feedback.textContent='Move to '+dayName(destination);
      } else if (edge) {
        const width=slot.querySelector('.slot-track').getBoundingClientRect().width;
        const change=Math.round(dx/width*96)*15;
        const length=clockMinutes(shift)+(edge==='start'?-change:change);
        const minute=toMinutes(shift[edge])+change;
        if (!change || length<=shift.breakMinutes || length>=1440 || (edge==='start' && (minute<0 || minute>=1440))) return;
        const value=new Date((minute+1440)*60000).toISOString().slice(11,16);
        press.change={[edge]:value};
        feedback.textContent=(edge==='start'?'Start at ':'Finish at ')+value;
      }
    }
    function finish(event,point) {
      if (!press) return;
      // Small changes on a narrow timeline can finish before a browser
      // sends any touchmove events. Use the release position as well.
      if (press.active) move(event,point);
      const {x,y,active,shift,change,touch}=press;
      clear();
      if (active) {
        event.preventDefault();
        suppressClick=true;
        if (change && findShift(shift.id)===shift) shiftForm(shift,null,null,[],change);
        return;
      }
      const dx=point.clientX-x,dy=point.clientY-y;
      if (touch && Math.abs(dx)>55 && Math.abs(dx)>2*Math.abs(dy)) {
        event.preventDefault();
        moveWeek(dx<0?'next-week':'prev-week');
      }
    }
    element.addEventListener('touchstart',e=>e.touches.length===1 ? start(e.target,e.touches[0],true) : clear(),{passive:true});
    element.addEventListener('touchmove',e=>e.touches.length===1 ? move(e,e.touches[0]) : clear(),{passive:false});
    element.addEventListener('touchend',e=>finish(e,e.changedTouches[0]),{passive:false});
    element.addEventListener('touchcancel',clear);
    element.addEventListener('pointerdown',e=>{if (e.pointerType!=='touch' && e.button===0) start(e.target,e,false);});
    element.addEventListener('pointermove',e=>{if (e.pointerType!=='touch' && (e.buttons&1)) move(e,e);});
    element.addEventListener('pointerup',e=>{if (e.pointerType!=='touch') finish(e,e);});
    element.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch') clear();});
    element.addEventListener('contextmenu',e=>{if (press?.slot) e.preventDefault();});
    element.addEventListener('click',e=>{
      if (suppressClick && e.detail) { e.preventDefault();e.stopImmediatePropagation(); }
      suppressClick=false;
    },true);
  }

  function monthGrid(shiftsByDate,week) {
    const labels = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d => `<span class="cal-weekday" aria-hidden="true">${d}</span>`).join('');
    let html = labels;
    for (const day of MitoShiftDates.monthDays(month)) {
      if (!day) { html+='<span></span>'; continue; }
      const rows = shiftsOnDay(shiftsByDate,day);
      const dots = rows.slice(0,3).map(s=>`<i style="--job:${s.status==='cancelled'?'var(--muted)':workplaceColour(s.workplaceId)}"></i>`).join('');
      const inWeek = week && day>=week.start && day<=week.end;
      html += `<button type="button" class="cal-day${day.startsWith(month)?'':' cal-adjacent'}${inWeek?' cal-in-week':''}" data-sweep-day="${day}" data-cal="day" data-key="${day}" aria-label="${attr(fullDate(day))}, ${rows.length} ${rows.length === 1 ? 'shift' : 'shifts'}"
        ${day === todayISO() ? 'aria-current="date"' : ''} tabindex="${day === selectedDate ? '0' : '-1'}" aria-pressed="${view !== 'month' && day === selectedDate}"><span>${Number(day.slice(-2))}</span><small class="cal-dots" aria-hidden="true">${dots}${rows.length>3?'+':''}</small></button>`;
    }
    return `<div class="cal-grid" role="group" aria-label="Choose a date to see its shifts. Use arrow keys to move between dates.">${html}</div>
      <p class="cal-meta cal-gesture-hint">Double-tap to add · Hold and drag for multiple days</p>`;
  }

  function shiftRow(shift, showStartDate = true) {
    return `<button class="cal-shift" data-cal="shift" data-key="${attr(shift.id)}" type="button" style="--job:${workplaceColour(shift.workplaceId)}">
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

  const agendaMarkup = new WeakMap();
  function renderAgenda(host) {
    const next = timeline(groupByStartDate(state.shifts));
    if (agendaMarkup.get(host) === next) return;
    const offset = host.querySelector('.cal-timeline')?.scrollTop || 0;
    const active = host.contains(document.activeElement) ? document.activeElement : null;
    host.innerHTML = next;
    const list = host.querySelector('.cal-timeline');
    if (list) list.scrollTop = offset;
    if (active) {
      const row = Array.from(host.querySelectorAll('[data-key]')).find(button=>button.dataset.key===active.dataset.key);
      (row || list || host).focus({preventScroll:true});
    }
    agendaMarkup.set(host,next);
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
    const calendarVisible = calendarView();
    const week = view==='week' ? weekSchedule(selectedDate,days) : null;
    const modes = [['selected','Calendar'],['all','All shifts']];
    if (unconfirmed.length || view === 'confirm') modes.push(['confirm',`Confirm hours (${unconfirmed.length})`]);
    if (unpaid.length || view === 'unpaid') modes.push(['unpaid',`Awaiting pay (${unpaid.length})`]);
    const filters = modes.map(([action,label]) => actionButton(action,label)).join('');
    const calendar = calendarVisible ? `<section class="card cal-section"><div class="cal-month-header">
      <h3 aria-live="polite">${esc(monthName(month))}</h3><div class="cal-actions">
      <button class="miniBtn" type="button" data-cal="prev" aria-label="Previous calendar month">‹</button>
      ${actionButton('today','Today')}<button class="miniBtn" type="button" data-cal="next" aria-label="Next calendar month">›</button></div></div>${monthGrid(days,week)}</section>` : '';

    let heading, agenda;
    if (week) {
      agenda=weekMarkup(week);
    } else if (view === 'all') {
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
    const period = `<div class="cal-period"><div class="cal-switch" role="group" aria-label="Schedule period">
      ${[['day','Day'],['week','Week'],['month','Month']].map(([mode,label])=>
        `<button type="button" data-cal="${mode==='day'?'day-view':mode}" aria-pressed="${view===mode}">${label}</button>`).join('')}
      </div>${add}</div>`;
    root.innerHTML = `<div class="cal-header"><h2>Shift calendar</h2><div class="cal-actions">${actionButton('jobs','Workplaces')}</div></div>
      <div class="cal-filters" role="group" aria-label="Shift views">${filters}</div>
      ${calendar}${calendarVisible?period:''}
      ${week ? agenda : `<section class="cal-section"><div class="cal-agenda-head"><h3 aria-live="polite" tabindex="-1" id="cal-agenda-heading">${esc(heading)}</h3>${calendarVisible ? '' : add}</div>${agenda}</section>`}
      ${calendarVisible ? summary(monthShifts) : ''}`;
    for (const button of root.querySelectorAll('.cal-filters button')) {
      const mode = button.dataset.cal === 'selected' ? 'day' : button.dataset.cal;
      button.setAttribute('aria-pressed', String(view === mode || (mode === 'day' && calendarVisible)));
    }
    if (week) enableWeekGestures(root.querySelector('#cal-week'));
    const grid=root.querySelector('.cal-grid');
    if (grid) MitoShiftDates.enableSweep(grid,days=>addShift(days[0],days));
    const list = root.querySelector('.cal-timeline');
    if (list) list.scrollTop = timelineScroll;
  }

  function showDialog(title, html, setup) {
    if (!dialog) {
      dialog = MitoDialogs.layer('cal-dialog','cal-title');
      dialog.addEventListener('close', () => {
        let target = focusTarget?.isConnected ? focusTarget : returnFocus;
        if (!target?.isConnected && returnAgenda?.isConnected) {
          target = Array.from(returnAgenda.querySelectorAll('.cal-shift[data-key]')).find(b=>b.dataset.key===returnFocus?.dataset.key)
            || returnAgenda.querySelector('[role="region"]') || returnAgenda;
        }
        if (!target?.isConnected && returnFocus?.dataset.upcoming) {
          target = Array.from(document.querySelectorAll('#upcomingList [data-upcoming]')).find(b=>b.dataset.upcoming===returnFocus.dataset.upcoming) || document.getElementById('dashboardAddShift');
        }
        if (target?.isConnected) target.focus({preventScroll:true});
        else root?.querySelector('[data-cal="add"]')?.focus({preventScroll:true});
        focusTarget = null;
      });
    }
    if (!dialog.open) {
      returnFocus = document.activeElement;
      returnAgenda = returnFocus?.closest('[data-shift-agenda]');
    }
    dialog.querySelector('.mito-sheet').innerHTML = `<div class="cal-dialog-head"><h2 id="cal-title" tabindex="-1">${esc(title)}</h2><button class="miniBtn" type="button" data-close>Close</button></div>${html}<p class="cal-error" role="alert"></p>`;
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
    return afterChange(false);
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
          const record = normalizeWorkplace({id:job?.id || uid(), name:fields.get('name'), rate:fields.get('rate') || 0,
            taxPercent:fields.get('tax') || 0, savedRates:job?.savedRates});
          if (!record) return error('Enter a workplace name and valid rates.');
          if (state.workplaces.some(j => j.id !== record.id && j.name.toLocaleLowerCase() === record.name.toLocaleLowerCase())) return error('A workplace with that name already exists.');
          if (job) state.workplaces = state.workplaces.map(j => j.id === job.id ? record : j);
          else state.workplaces.push(record);
          commit();
          showJobs();
        };
      });
  }

  function addShift(date = todayISO(), days = []) {
    selectedDate = dateOK(date) ? date : todayISO();
    month = selectedDate.slice(0,7);
    view = 'day';
    render();
    root.querySelector('[data-cal="day"][data-key="'+selectedDate+'"]')?.focus({preventScroll:true});
    shiftForm(null,null,null,days);
  }

  function recentPatterns(shifts, workplaces, day) {
    const jobs = new Map(workplaces.map(job => [job.id,job]));
    const eligible = sorted(shifts.filter(s => s.status !== 'cancelled' && jobs.has(s.workplaceId)));
    const earlier = eligible.filter(s => s.date <= day).reverse();
    const later = eligible.filter(s => s.date > day);
    const seen = new Set(), patterns = [];
    for (const shift of earlier.concat(later)) {
      const casual = shift.rateContext === 'casual';
      const key = JSON.stringify([shift.workplaceId,shift.start,shift.end,shift.breakMinutes,casual]);
      if (seen.has(key)) continue;
      seen.add(key);
      patterns.push({workplaceId:shift.workplaceId, place:jobs.get(shift.workplaceId).name,
        start:shift.start, end:shift.end, breakMinutes:shift.breakMinutes,...(casual ? {rateContext:'casual'} : {})});
      if (patterns.length === 3) break;
    }
    return patterns;
  }

  function usualContext(jobId) {
    const history = state.shifts.filter(s=>s.workplaceId===jobId && (s.status!=='cancelled' || s.rateSource==='manual'));
    const saved = findJob(jobId)?.savedRates || [];
    const contexts = history.concat(saved);
    return contexts.length && contexts.every(s=>s.rateContext==='casual') ? 'casual' : 'standard';
  }

  function automaticHoliday(job,date,start,end) {
    const official = saHolidays.coverage(date,start,end);
    if (official.minutes) return true;
    const day = saHolidays.onDate(date);
    if (day) return !official.total && day.from===0;
    return !!job && !!date && state.shifts.some(s=>s.workplaceId===job.id && s.date===date && s.publicHoliday &&
      s.status!=='cancelled' && (s.holidayOverride===true || !saHolidays.coverage(s.date,s.start,s.end).minutes));
  }

  function shiftPay(job,criteria,manual) {
    const pay = manual || {...shiftRates.suggest(job,state.shifts,criteria),rateSource:'automatic'};
    const {date,start,end,publicHoliday,rateContext} = criteria;
    const coverage = publicHoliday && saHolidays.coverage(date,start,end);
    if (coverage && coverage.minutes>0 && coverage.minutes<coverage.total) {
      pay.holidayClockMinutes=coverage.minutes;
      pay.ordinaryRate=shiftRates.suggest(job,state.shifts,{...criteria,publicHoliday:false}).rate;
    }
    return {...pay,rateContext,publicHoliday};
  }

  async function scheduleQuickShift(entry) {
    const {place,date,start,end,breakMinutes}=entry;
    const job=state.workplaces.find(j=>j.name.toLocaleLowerCase()===place.toLocaleLowerCase());
    const duplicate=job && state.shifts.find(s=>s.workplaceId===job.id && s.status!=='cancelled' &&
      s.date===date && s.start===start && s.end===end);
    const unsaved = {error:'Could not save on this device. Keep Mito open and download a backup in Settings.'};
    if (duplicate) return commit() ? {shift:duplicate,duplicate:true} : unsaved;
    const destination=job || {id:uid(),name:place,rate:0,taxPercent:0};
    const criteria={date,start,end,rateContext:usualContext(destination.id),
      publicHoliday:automaticHoliday(destination,date,start,end)};
    const shift=normalizeShift({id:uid(),workplaceId:destination.id,place:destination.name,date,start,end,
      breakMinutes,status:'scheduled',taxPercent:destination.taxPercent,...shiftPay(destination,criteria)});
    if (!shift) return {error:'Check the workplace, date, times and break.'};
    if (!await confirmOverlaps([shift])) return null;
    if (!job) state.workplaces.push(destination);
    state.shifts.push(shift);
    selectedDate=date;
    month=date.slice(0,7);
    view='day';
    return commit() ? {shift} : unsaved;
  }

  function shiftForm(shift, suggestedJob, sourceShift, initialDates = [], changes = {}) {
    const snapshot = JSON.stringify(shift);
    if (sourceShift) suggestedJob = findJob(sourceShift.workplaceId);
    if (!shift && !suggestedJob && state.workplaces.length === 1) suggestedJob = state.workplaces[0];
    const day = changes.date || (calendarView() && selectedDate) || todayISO();
    const base = shift ? {...shift,...changes} : {date:sourceShift ? '' : day, start:sourceShift?.start || '', end:sourceShift?.end || '',
      place:suggestedJob?.name || sourceShift?.place || '', rate:suggestedJob?.rate || 0,
      taxPercent:suggestedJob?.taxPercent || 0, breakMinutes:sourceShift?.breakMinutes || 0};
    const patterns = shift || sourceShift ? [] : recentPatterns(state.shifts,state.workplaces,day);
    const completed = shift || sourceShift ? [] : sorted(state.shifts.filter(s => s.status === 'finished')).reverse();
    showDialog(shift ? 'Edit shift' : sourceShift ? 'Copy shift to other dates' : 'Add shift', `<form class="cal-form">
      ${patterns.length || completed.length ? `<fieldset class="cal-repeat"><legend>Reuse a shift</legend><div class="cal-repeat-list">${patterns.map((s,i) =>
        `<button type="button" class="miniBtn" data-repeat="${i}"><strong>${esc(s.place)}</strong><span>${s.start}–${s.end}${s.end < s.start ? ' (+1 day)' : ''}${s.breakMinutes ? ' · '+s.breakMinutes+'m break' : ''}${s.rateContext==='casual' ? ' · Casual' : ''}</span></button>`).join('')}</div>
        ${completed.length ? `<label class="cal-history">Completed shifts<select class="input" name="completedShift"><option value="">Choose a past shift…</option>${completed.map(s=>`<option value="${attr(s.id)}">${esc(s.place)} · ${esc(fullDate(s.date))} · ${s.start}–${s.end}</option>`).join('')}</select></label>` : ''}</fieldset>` : ''}
      <label>Workplace<input class="input" name="job" required maxlength="100" list="cal-job-names" autocomplete="off" placeholder="Choose or type a workplace" value="${attr(base.place)}"></label>
      <datalist id="cal-job-names">${state.workplaces.map(j => `<option value="${attr(j.name)}"></option>`).join('')}</datalist>
      ${MitoShiftDates.fields(base.date,!shift)}
      <div class="cal-fields"><label>Start time<input class="input" type="time" name="start" required value="${base.start}"></label><label>Finish time<input class="input" type="time" name="end" required value="${base.end}"></label></div>
      <details class="cal-options"><summary>Break and pay options</summary>
        <label>Unpaid break (minutes)<input class="input" type="number" min="0" max="1439" step="1" name="unpaid" value="${base.breakMinutes}"></label>
        <label>Rate type<select name="rateContext" class="input"><option value="standard">Standard</option><option value="casual">Casual</option></select></label>
        <label class="cal-check" data-single-holiday><input type="checkbox" name="publicHoliday">Public holiday</label>
        <p class="cal-meta" data-holiday-note></p>
        <fieldset class="cal-holidays" hidden><legend>Public holidays</legend><div></div></fieldset>
        <div class="cal-fields"><label><span data-rate-label>Hourly rate ($)</span><input class="input" type="number" min="0" max="1000000" step="0.01" name="rate" value="${base.rate || ''}"></label>
        <label>Estimated tax (%)<input class="input" type="number" min="0" max="100" step="0.01" name="tax" value="${base.taxPercent || ''}"></label></div>
        <p class="cal-meta" data-rate-note></p>
        <div data-manual-rate hidden><label class="cal-check"><input type="checkbox" name="rememberRate" checked>Remember this rate for matching shifts</label>
        <button type="button" class="miniBtn" data-use-saved-rate>Use suggested rate</button></div>
        <label>Override paid minutes (optional)<input class="input" type="number" min="1" max="1500" step="1" name="override" value="${base.paidMinutesOverride ?? ''}"></label>
        <p class="cal-meta">Paid time uses local clock times, less breaks. Adjust for clock changes or payroll rounding here.</p>
        <output class="cal-estimate"></output>
      </details>
      <output class="cal-preview" aria-live="polite"></output>
      <p class="shift-overlap" role="status"></p>
      <p class="cal-meta" data-existing-shifts role="status" hidden></p>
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
      let manualRate = false, preferSuggestion = false;
      let previousJob = chosenJob()?.id;
      const holidayChoices = new Map();
      const dates = MitoShiftDates.mount(form,todayISO(),datesChanged,initialDates);
      const holidays = form.querySelector('.cal-holidays');
      const pay = form.querySelector('.cal-estimate');
      const preview = form.querySelector('.cal-preview');
      const warning = form.querySelector('.shift-overlap');
      const primarySave = form.querySelector('.cal-save .sheetBtn');
      const another = form.querySelector('[name=another]');
      f.rateContext.value = (shift || sourceShift) ? (shift || sourceShift).rateContext || 'standard' : usualContext(previousJob);
      function sameTimes(date) {
        return shift && date===shift.date && chosenJob()?.id===shift.workplaceId &&
          f.start.value===shift.start && f.end.value===shift.end;
      }
      function isHoliday(date) {
        if (holidayChoices.has(date)) return holidayChoices.get(date);
        if (sameTimes(date) && (typeof shift.holidayOverride==='boolean' || shift.status==='finished' || shift.publicHoliday)) return !!shift.publicHoliday;
        return automaticHoliday(chosenJob(),date,f.start.value,f.end.value);
      }
      function payFor(date) {
        const job=chosenJob();
        const rateContext=f.rateContext.value, publicHoliday=isHoliday(date);
        const holidayOverride=holidayChoices.has(date) ? holidayChoices.get(date) : sameTimes(date) ? shift.holidayOverride : undefined;
        if (!manualRate && !preferSuggestion && sameTimes(date) &&
            rateContext===(shift.rateContext || 'standard') && publicHoliday===!!shift.publicHoliday) {
          return {rate:shift.rate,rateSource:shift.rateSource,rateSetAt:shift.rateSetAt,rateContext,publicHoliday,
            holidayOverride,ordinaryRate:shift.ordinaryRate,holidayClockMinutes:shift.holidayClockMinutes};
        }
        const criteria = {id:shift?.id,date,start:f.start.value,end:f.end.value,rateContext,publicHoliday};
        const manual = manualRate ? {rate:Number(f.rate.value),rateSource:f.rememberRate.checked ? 'manual' : 'once'} : null;
        return {...shiftPay(job,criteria,manual),holidayOverride};
      }
      function draft(date, stamp) {
        const job = chosenJob();
        const place = shift && job?.id === shift.workplaceId ? shift.place : (job?.name || workplaceName());
        const pay=payFor(date);
        return normalizeShift({id:shift?.id || 'draft', workplaceId:job?.id || 'new-workplace', place,
          date, start:f.start.value, end:f.end.value, breakMinutes:f.unpaid.value, paidMinutesOverride:f.override.value || null,
          ...pay, rateSetAt:manualRate && f.rememberRate.checked ? stamp : pay.rateSetAt,
          taxPercent:f.tax.value || 0, status:shift?.status || 'scheduled', payment:shift?.payment || null});
      }
      function updateSchedule() {
        const days=dates.chosen();
        const groups=groupByStartDate(state.shifts);
        const rows=days.flatMap(date=>shiftsOnDay(groups,date).filter(s=>s.id!==shift?.id).map(s=>({date,s})));
        const section = form.querySelector('.cal-day-schedule');
        section.hidden = !rows.length;
        if (!rows.length) return;
        section.querySelector('h3').textContent=days.length===1 ? 'Already on this date' : 'Already on selected dates';
        section.querySelector('ul').innerHTML=rows.map(({date,s})=>`<li>${days.length>1 ? esc(dayName(date))+' · ' : ''}${esc(s.place)} · ${s.date===date ? '' : esc(dayName(s.date))+' · '}${s.start}–${s.end}${s.end<s.start ? ' (+1 day)' : ''}${s.status==='cancelled' ? ' · Cancelled' : ''}</li>`).join('');
      }
      function paintHolidays() {
        const days=dates.chosen(), multi=dates.isMultiple();
        form.querySelector('[data-single-holiday]').hidden=multi;
        holidays.hidden=!multi || !days.length;
        if (multi) {
          holidays.querySelector('div').innerHTML=days.map(day=>{
            const names=saHolidays.coverage(day,f.start.value,f.end.value).names.join(' / ');
            return `<label class="cal-check"><input type="checkbox" data-holiday-date="${day}" ${isHoliday(day)?'checked':''}>${esc(fullDate(day)+(names ? ' · '+names : ''))}</label>`;
          }).join('');
        } else f.publicHoliday.checked=isHoliday(days[0]);
        const holiday=saHolidays.onDate(days[0]);
        form.querySelector('[data-holiday-note]').textContent=multi ? 'South Australian holidays are selected automatically for each shift.' :
          holiday ? holiday.name+(holiday.from ? ' · 7 pm to midnight.' : ' · Statewide public holiday.') :
          'South Australian holidays are selected automatically.';
      }
      function destinationDates() {
        const selected = dates.chosen();
        if (!sourceShift && !dates.isMultiple()) return {days:selected, existing:[]};
        const job = chosenJob();
        if (!job) return {days:selected, existing:[]};
        const booked = new Set(state.shifts.filter(s => s.workplaceId === job.id &&
          s.status !== 'cancelled' && s.start === f.start.value && s.end === f.end.value).map(s => s.date));
        return {days:selected.filter(day=>!booked.has(day)), existing:selected.filter(day=>booked.has(day))};
      }
      function updatePreview() {
        const {days,existing}=destinationDates(), first=days[0], multi=days.length>1;
        const duplicates=form.querySelector('[data-existing-shifts]');
        duplicates.hidden=!existing.length;
        duplicates.textContent=existing.length ? 'Already scheduled on '+MitoShiftDates.describe(existing)+'. Only new dates will be saved.' : '';
        const rate=payFor(first);
        if (!manualRate) f.rate.value=rate.rate || '';
        form.querySelector('[data-manual-rate]').hidden=!manualRate;
        form.querySelector('[data-rate-label]').textContent=multi ? (manualRate ? 'Rate for all selected dates ($/h)' : 'First selected date ($/h)') : rate.holidayClockMinutes ? 'Holiday hourly rate ($)' : 'Hourly rate ($)';
        let note = manualRate ? 'Entered rate' : rate.source==='remembered' ? 'Remembered rate' : rate.source==='workplace' ? 'Workplace default' : 'Saved shift rate';
        if (!manualRate && rate.source==='workplace' && !rate.rate) note='No matching rate yet';
        if (!manualRate && rate.publicHoliday && rate.source==='workplace') note='No matching holiday rate saved. Using the workplace default.';
        if (multi) note += manualRate ? ' · Applies to every selected date.' : ' · Each date uses its own suggested rate.';
        form.querySelector('[data-rate-note]').textContent=note;
        primarySave.textContent=multi ? 'Save '+days.length+' shifts' : 'Save shift';
        primarySave.disabled=!days.length && existing.length>0;
        if (another) another.hidden=dates.isMultiple() || primarySave.disabled;
        const hasTimes=f.start.value && f.end.value;
        preview.hidden=!hasTimes;
        warning.textContent='';
        pay.textContent='';
        if (!hasTimes) return;
        if (!first) { preview.textContent=existing.length ? 'Choose another date to add this shift.' : 'Choose the dates for this shift.'; return; }
        const records=days.map(date=>draft(date,Date.now()));
        const s=records[0];
        if (records.some(row=>!row)) {
          preview.textContent=workplaceName() ? 'Check the times, break and optional pay settings.' : 'Enter a workplace to save this shift.';
          return;
        }
        warning.textContent=overlapHint(records,shift?.id);
        preview.textContent=(s.end<s.start ? 'Finishes the next day. ' : '')+duration(paidMinutes(s))+(multi ? ' paid per shift' : ' paid')+
          (s.breakMinutes ? ' · '+s.breakMinutes+'m unpaid break' : '');
        if (multi && records.some(row=>row.rate!==s.rate)) preview.textContent+=' · Rates vary by date. See break and pay options.';
        if (!multi && s.publicHoliday) {
          const names=saHolidays.coverage(s.date,s.start,s.end).names.join(' / ');
          preview.textContent+=' · '+(names || 'Public holiday');
        }
        const payLine = row => row.holidayClockMinutes ?
          duration(row.holidayClockMinutes)+' holiday time at '+money(row.rate)+'/h · other time at '+money(row.ordinaryRate)+'/h' : money(row.rate)+'/h';
        if (multi) pay.textContent=records.map(row=>dayName(row.date)+' · '+payLine(row)+' · '+money(estimate(row).gross/100)+' pre-tax').join('\n');
        else if (s.rate || s.ordinaryRate) pay.textContent=(s.holidayClockMinutes ? payLine(s)+'\n' : '')+
          money(estimate(s).gross/100)+' pre-tax · '+money(estimate(s).net/100)+' estimated after tax';
        if (records.some(row=>row.holidayClockMinutes && (row.breakMinutes || row.paidMinutesOverride))) {
          pay.textContent+='\nPaid minutes are split proportionally between ordinary and holiday time.';
        }
      }
      function datesChanged() {
        paintHolidays();
        updateSchedule();
        updatePreview();
      }
      function applyPattern(pattern) {
        if (!pattern) return;
        const job=findJob(pattern.workplaceId);
        f.job.value=job?.name || pattern.place;
        previousJob=job?.id;
        f.start.value=pattern.start;
        f.end.value=pattern.end;
        f.unpaid.value=pattern.breakMinutes;
        f.tax.value=job?.taxPercent || '';
        f.override.value='';
        f.rateContext.value=pattern.rateContext || 'standard';
        manualRate=false; preferSuggestion=true; holidayChoices.clear();
        error(''); datesChanged();
      }
      for (const button of form.querySelectorAll('[data-repeat]')) button.onclick=()=>{
        if (f.completedShift) f.completedShift.value='';
        applyPattern(patterns[Number(button.dataset.repeat)]);
      };
      if (f.completedShift) f.completedShift.onchange=()=>applyPattern(findShift(f.completedShift.value));
      form.querySelector('[data-use-saved-rate]').onclick=()=>{
        manualRate=false; preferSuggestion=true;
        updatePreview();
      };
      form.oninput = event => {
        const input=event.target;
        if (input===f.job) {
          const job=chosenJob();
          if (job?.id!==previousJob) {
            const original=shift && job?.id===shift.workplaceId ? shift : job;
            f.tax.value=original?.taxPercent || '';
            f.rateContext.value=original===shift && shift ? shift.rateContext || 'standard' : usualContext(job?.id);
            previousJob=job?.id; manualRate=false; holidayChoices.clear();
            paintHolidays();
          }
        }
        if (input===f.rate) manualRate=true;
        if (input===f.publicHoliday && f.date.value) holidayChoices.set(f.date.value,input.checked);
        if (input.dataset.holidayDate) holidayChoices.set(input.dataset.holidayDate,input.checked);
        if (input===f.start || input===f.end) paintHolidays();
        if (input===f.date) datesChanged();
        else updatePreview();
      };
      datesChanged();
      let saving=false;
      form.onsubmit = async event => {
        event.preventDefault();
        if (saving) return;
        if (shift && JSON.stringify(findShift(shift.id)) !== snapshot) return error('This shift changed. Reopen it to edit the latest version.');
        const {days,existing}=destinationDates();
        if (!days.length && existing.length) return error('This shift is already scheduled on every selected date.');
        if (!days.length) return error('Choose at least one date. To select a range, choose both its start and end.');
        const now=Date.now();
        const records=days.map(date=>draft(date,now));
        if (records.some(row=>!row)) return error('Enter a workplace and check the shift times, break and optional pay settings.');
        const record=records[0];
        if (record.status==='finished' && !ended(record)) return error('A finished shift must end in the past.');
        if (record.payment && record.payment.date < endDate(record)) return error('The shift must finish by the deposit date.');
        saving=true;
        const action=records.length>1 ? 'Save all '+records.length+' shifts' : 'Save anyway';
        if (!sameTimes(record.date) && !await confirmOverlaps(records,shift?.id,action)) {
          saving=false;
          datesChanged();
          return;
        }
        let job=chosenJob();
        const isNewWorkplace=!job;
        if (!job) job={id:uid(), name:record.place, rate:0, taxPercent:record.taxPercent};
        for (const entry of records) {
          entry.workplaceId=job.id;
          if (!shift) entry.id=uid();
        }
        if (isNewWorkplace) state.workplaces.push(job);
        if (shift) state.shifts=state.shifts.map(s=>s.id===record.id ? record : s);
        else state.shifts=state.shifts.concat(records);
        if (!shift || view==='day' || view==='month' || (view==='week' && shift.date!==record.date)) {
          selectedDate=record.date;
          month=record.date.slice(0,7);
          if (!shift && view!=='week') view='day';
        }
        commit();
        if (shift) return openShift(shift.id);
        if (document.body.dataset.view!=='calendar') setTab('calendar');
        focusTarget=root.querySelector('#cal-agenda-heading');
        if (event.submitter?.name==='another') shiftForm(null,job);
        else dialog.close();
      };
    });
  }

  function openShift(id, revealDay = false, lastChange = null) {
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
    } else {
      buttons.push(actionButton('reopen','Restore shift','',true),actionButton('remove','Remove cancelled shift'));
    }
    buttons.push(actionButton('copy','Copy to other dates'));
    const rows = [
      ['Status',payroll(shift)],['Shift date',dayName(shift.date) + ' ' + shift.date.slice(0,4)],
      ['Time',shift.start + '–' + shift.end + (shift.end < shift.start ? ' (+1 day)' : '')],
      ['Paid time',duration(paidMinutes(shift)) + ' · ' + shift.breakMinutes + 'm unpaid break']
    ];
    if (shift.payment) rows.push(['Deposit',money(shift.payment.amount) + ' · ' + shift.payment.date]);
    const feedback = lastChange ? `<div class="cal-change"><span role="status">${esc(lastChange.message)}</span>${actionButton('undo-change','Undo')}</div>` : '';
    showDialog(shift.place, `${feedback}<dl class="cal-detail">${rows.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <details class="cal-options"><summary>Pay estimate</summary><dl class="cal-detail">
        ${shift.rateContext==='casual' ? '<div><dt>Rate type</dt><dd>Casual</dd></div>' : ''}${shift.publicHoliday ? '<div><dt>Day type</dt><dd>Public holiday</dd></div>' : ''}
        <div><dt>${shift.holidayClockMinutes ? 'Holiday hourly rate' : 'Hourly rate'}</dt><dd>${money(shift.rate)}</dd></div>
        ${shift.holidayClockMinutes ? `<div><dt>Holiday clock time</dt><dd>${duration(shift.holidayClockMinutes)}</dd></div><div><dt>Ordinary hourly rate</dt><dd>${money(shift.ordinaryRate)}</dd></div>` : ''}
        <div><dt>Estimated pre-tax</dt><dd>${money(expected.gross/100)}</dd></div>
        <div><dt>Estimated after tax (${shift.taxPercent}%)</dt><dd>${money(expected.net/100)}</dd></div>
      </dl></details>
      <div class="cal-actions">${buttons.join('')}</div>`, d => {
      for (const button of d.querySelectorAll('[data-cal]')) button.onclick = async () => {
        const current = findShift(id);
        if (!current) return error('This shift was removed on another device.');
        if (JSON.stringify(current) !== snapshot) return openShift(id);
        const action = button.dataset.cal;
        if (action === 'remove' && current.status === 'cancelled') {
          const description = current.place+' · '+fullDate(current.date)+' · '+current.start+'–'+current.end;
          if (!await MitoDialogs.ask('Remove cancelled shift?',description,'Remove shift','Keep shift')) return;
          const latest = findShift(id);
          if (!latest || JSON.stringify(latest) !== snapshot) return error('This shift changed. Reopen it to see its current status.');
          state.workplaces = state.workplaces.map(job=>job.id===latest.workplaceId ? shiftRates.rememberRemoved(job,latest) : job);
          state.shifts = state.shifts.filter(row=>row.id!==id);
          commit();
          if (!root.classList.contains('hidden')) focusTarget = root.querySelector('#cal-agenda-heading');
          dialog.close();
          return;
        }
        if (action === 'edit') return shiftForm(shift);
        if (action === 'copy') return shiftForm(null, null, shift);
        if (action === 'pay') return paymentForm(shift);
        if (current.status==='cancelled' && (action==='reopen' || action==='undo-change')) {
          const restored = {...current,status:'scheduled'};
          if (!await confirmOverlaps([restored],id,'Restore anyway')) return;
        }
        if (action === 'undo-change' && lastChange) {
          current.status = lastChange.status;
          current.payment = lastChange.payment;
          commit();
          return openShift(id);
        }
        if (action === 'finish' && !ended(shift)) return error('The scheduled finish time is in the future. Edit the finish time if you left early.');
        const messages = {
          finish: duration(paidMinutes(shift)) + ' recorded.',
          cancel: shift.status === 'finished' ? 'Shift cancelled. Confirmed hours removed.' : 'Shift cancelled.',
          reopen: shift.status === 'finished' ? 'Shift reopened. Confirmed hours removed.' : 'Shift restored to your schedule.',
          'undo-pay': 'Deposit removed. This shift is awaiting pay.'
        };
        const previous = {status:current.status, payment:current.payment, message:messages[action]};
        if (action === 'undo-pay') current.payment = null;
        else current.status = {finish:'finished',cancel:'cancelled',reopen:'scheduled'}[action];
        commit();
        openShift(id, false, previous);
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

  return {render, renderAgenda, addShift, scheduleQuickShift, findOverlaps, overlapHint, openShift, reviewPastShifts, ended, normalizeShift, normalizeWorkplace, reconcile, estimate, paidMinutes, splitDeposit, recentPatterns, workplaceColour,
    weekSchedule:(anchor,shifts)=>weekSchedule(anchor,groupByStartDate(shifts))};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoCalendar;
