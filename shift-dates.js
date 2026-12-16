'use strict';

const MitoShiftDates = (() => {
  const dates = typeof module !== 'undefined' && module.exports ? require('./ledger') : MitoLedger;
  const monthFormat = new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric',timeZone:'UTC'});
  const dayFormat = new Intl.DateTimeFormat(undefined,{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  const shortFormat = new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const display = (day, format) => format.format(new Date(day+'T12:00:00Z'));

  function inclusiveRange(a,b) {
    if (!dates.validDate(a) || !dates.validDate(b)) return [];
    const first = a < b ? a : b, last = a < b ? b : a;
    const result = [first];
    while (result[result.length-1] < last) result.push(dates.shiftDate(result[result.length-1],1));
    return result;
  }

  // Including the days at either end of the month lets a single gesture cross
  // a month boundary. The six-week grid stays still as the user moves through it.
  function monthDays(month) {
    const first = month+'-01';
    const offset = (new Date(first+'T12:00:00Z').getUTCDay()+6)%7;
    return Array.from({length:42}, (_,i) => {
      const day=dates.shiftDate(first,i-offset);
      return dates.validDate(day) && day>='0001-01-01' ? day : '';
    });
  }

  function enableSweep(grid, selectRange) {
    const cells=()=>grid.querySelectorAll('[data-sweep-day]');
    let press=null, timer, suppressClick=false;
    function clear() {
      clearTimeout(timer);
      if (press?.active) for (const cell of cells()) cell.classList.remove('cal-swept');
      press=null;
    }
    function paint(last) {
      press.last=last;
      for (const cell of cells()) {
        const day=cell.dataset.sweepDay;
        cell.classList.toggle('cal-swept',
          (day>=press.first && day<=last) || (day>=last && day<=press.first));
      }
    }
    function start(target,x,y) {
      clear();
      suppressClick=false;
      const first=target.closest('[data-sweep-day]')?.dataset.sweepDay;
      if (!first) return;
      press={first,last:first,x,y,active:false};
      timer=setTimeout(()=>{
        if (!grid.isConnected) return clear();
        press.active=true;
        paint(first);
      },340);
    }
    function move(x,y,event,isTouch) {
      if (!press) return;
      if (!press.active) {
        if (Math.hypot(x-press.x,y-press.y)<8) return;
        if (isTouch) return clear();  // A normal swipe should scroll the page.
        clearTimeout(timer);
        press.active=true;
      }
      if (event.cancelable) event.preventDefault();
      const cell=grid.ownerDocument.elementFromPoint(x,y)?.closest('[data-sweep-day]');
      if (cell && grid.contains(cell) && cell.dataset.sweepDay!==press.last) paint(cell.dataset.sweepDay);
    }
    function finish(event) {
      if (!press?.active) { clear(); return; }
      event.preventDefault();
      const days=inclusiveRange(press.first,press.last);
      clear();
      suppressClick=true;
      selectRange(days);
    }
    // Blocking touchmove only after the hold preserves ordinary scrolling and
    // prevents the browser from claiming a vertical range gesture mid-selection.
    grid.addEventListener('touchstart',event=>{
      if (event.touches.length!==1) { clear(); return; }
      const touch=event.touches[0];
      start(event.target,touch.clientX,touch.clientY);
    },{passive:true});
    grid.addEventListener('touchmove',event=>{
      if (event.touches.length!==1) { clear(); return; }
      const touch=event.touches[0];
      move(touch.clientX,touch.clientY,event,true);
    },{passive:false});
    grid.addEventListener('touchend',finish,{passive:false});
    grid.addEventListener('touchcancel',clear);
    grid.addEventListener('pointerdown',event=>{
      if (event.pointerType==='touch' || event.button!==0 || !event.isPrimary) return;
      start(event.target,event.clientX,event.clientY);
    });
    grid.addEventListener('pointermove',event=>{
      if (event.pointerType==='touch' || !press || !(event.buttons & 1)) return;
      move(event.clientX,event.clientY,event,false);
      if (press?.active && !grid.hasPointerCapture(event.pointerId)) grid.setPointerCapture(event.pointerId);
    });
    grid.addEventListener('pointerup',event=>{ if (event.pointerType!=='touch') finish(event); });
    grid.addEventListener('pointercancel',event=>{ if (event.pointerType!=='touch') clear(); });
    grid.addEventListener('pointerleave',event=>{
      if (event.pointerType!=='touch' && !grid.hasPointerCapture(event.pointerId)) clear();
    });
    grid.addEventListener('click',event=>{
      if (suppressClick && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); }
      suppressClick=false;
    },true);
    grid.addEventListener('contextmenu',event=>{ if (event.target.closest('[data-sweep-day]')) event.preventDefault(); });
  }

  function describe(days) {
    const groups = [];
    for (const day of days) {
      const group = groups.at(-1);
      if (group && dates.shiftDate(group.end,1) === day) group.end=day;
      else groups.push({start:day,end:day});
    }
    return groups.map(group => group.start===group.end ? display(group.start,shortFormat) :
      display(group.start,shortFormat)+' – '+display(group.end,shortFormat)).join(', ');
  }

  function fields(initial, allowMultiple) {
    return `<div class="cal-date-fields"><label data-single-date>Shift date<input class="input" type="date" min="0001-01-01" max="9999-12-31" name="date" required value="${initial}"></label>
      ${allowMultiple ? `<button type="button" class="miniBtn" data-multiple aria-controls="cal-selected-dates" aria-expanded="false">Choose multiple dates</button>
      <div id="cal-selected-dates" hidden>
        <div class="cal-pick-header"><button type="button" class="miniBtn" data-pick-month="-1" aria-label="Previous selection month">‹</button>
        <strong data-pick-heading aria-live="polite"></strong>
        <button type="button" class="miniBtn" data-pick-month="1" aria-label="Next selection month">›</button></div>
        <button type="button" data-date-range aria-pressed="false" class="miniBtn">Select a date range</button>
        <p class="cal-meta" data-pick-help>Tap each date you want to schedule.</p>
        <div class="cal-grid cal-date-grid" role="group" aria-label="Choose shift dates" data-pick-grid></div>
        <p data-picked-summary class="cal-meta" aria-live="polite"></p>
      </div>` : ''}</div>`;
  }

  function mount(form, today, onChange, initialDates = []) {
    const dateField = form.elements.date;
    const toggle = form.querySelector('[data-multiple]');
    const box = form.querySelector('#cal-selected-dates');
    const selected = new Set();
    let multiple = false, month, focused, range = false, rangeStart = '';
    const chosen = () => multiple ? (rangeStart ? [] : [...selected].sort()) :
      (dates.validDate(dateField.value) ? [dateField.value] : []);
    const isMultiple = () => multiple;
    if (!toggle) return {chosen,isMultiple};

    const grid=box.querySelector('[data-pick-grid]');
    const rangeButton=box.querySelector('[data-date-range]');
    const firstDay=()=>month+'-01';
    function draw() {
      const first = new Date(firstDay()+'T12:00:00Z');
      const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(name=>'<span class="cal-weekday" aria-hidden="true">'+name+'</span>');
      const cells=[...weekdays];
      for (const iso of monthDays(month)) {
        if (!iso) { cells.push('<span></span>'); continue; }
        cells.push(`<button type="button" class="cal-day${iso.startsWith(month)?'':' cal-adjacent'}" data-sweep-day="${iso}" data-pick-date="${iso}" aria-label="${display(iso,dayFormat)}"
          aria-pressed="${rangeStart ? rangeStart===iso : selected.has(iso)}" tabindex="${focused===iso ? 0 : -1}">${Number(iso.slice(-2))}</button>`);
      }
      grid.innerHTML=cells.join('');
      box.querySelector('[data-pick-heading]').textContent=monthFormat.format(first);
      box.querySelector('[data-pick-month="-1"]').disabled=month==='0001-01';
      box.querySelector('[data-pick-month="1"]').disabled=month==='9999-12';
      rangeButton.setAttribute('aria-pressed',String(range));
      box.querySelector('[data-pick-help]').textContent=!range ? 'Hold and drag to select consecutive dates, or tap individual days.' :
        rangeStart ? 'Tap the last date in the range.' : 'Tap the first and last dates to replace your selection.';
      const days=[...selected].sort();
      box.querySelector('[data-picked-summary]').textContent=rangeStart ? 'Range begins '+display(rangeStart,shortFormat) :
        days.length ? days.length+' selected · '+describe(days) : 'No dates selected.';
    }
    function focusDay() { grid.querySelector('[tabindex="0"]')?.focus({preventScroll:true}); }
    function showPicker() {
      box.hidden=!multiple;
      dateField.closest('label').hidden=multiple;
      dateField.required=!multiple;
      toggle.setAttribute('aria-expanded',String(multiple));
      toggle.textContent=multiple ? 'Use a single date' : 'Choose multiple dates';
      if (multiple) draw();
    }
    if (initialDates.length>1) {
      initialDates.forEach(day=>selected.add(day));
      focused=initialDates[0]; month=focused.slice(0,7);
      multiple=true;
      showPicker();
    }
    toggle.onclick=()=>{
      if (multiple) {
        if (!selected.has(dateField.value)) dateField.value=[...selected].sort()[0] || '';
      } else {
        selected.clear();
        if (dates.validDate(dateField.value)) selected.add(dateField.value);
        focused=dateField.value || today;
        month=focused.slice(0,7);
        range=false; rangeStart='';
      }
      multiple=!multiple;
      showPicker();
      onChange();
    };
    rangeButton.onclick=()=>{
      range=!range; rangeStart='';
      draw(); onChange();
    };
    for (const arrow of box.querySelectorAll('[data-pick-month]')) arrow.onclick=()=>{
      const next=new Date(firstDay()+'T12:00:00Z');
      next.setUTCMonth(next.getUTCMonth()+Number(arrow.dataset.pickMonth));
      focused=next.toISOString().slice(0,10);
      month=focused.slice(0,7);
      draw();
    };
    grid.onclick=event=>{
      const button=event.target.closest('[data-pick-date]');
      if (!button) return;
      focused=button.dataset.pickDate;
      month=focused.slice(0,7);
      if (range && rangeStart) {
        selected.clear();
        for (const day of inclusiveRange(rangeStart,focused)) selected.add(day);
        rangeStart=''; range=false;
      } else if (range) rangeStart=focused;
      else if (selected.has(focused)) selected.delete(focused);
      else selected.add(focused);
      draw(); focusDay(); onChange();
    };
    enableSweep(grid,days=>{
      selected.clear();
      days.forEach(day=>selected.add(day));
      focused=days[0]; month=focused.slice(0,7);
      rangeStart=''; range=false;
      draw(); focusDay(); onChange();
    });
    grid.onkeydown=event=>{
      const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
      if (!Object.hasOwn(offsets,event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const next=dates.shiftDate(focused,offsets[event.key]);
      if (!dates.validDate(next) || next < '0001-01-01') return;
      focused=next; month=next.slice(0,7); draw(); focusDay();
    };
    return {chosen,isMultiple};
  }

  return {fields,mount,monthDays,enableSweep,inclusiveRange,describe};
})();
if (typeof module !== 'undefined' && module.exports) module.exports=MitoShiftDates;
