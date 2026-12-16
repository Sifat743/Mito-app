'use strict';

const MitoDashboard = (() => {
  const rangePreference = 'mito.dashboard.period';
  const periods = new Set(['month','last','all']);
  const metricLabels = {income:'Income received', expenses:'Expenses', work:'Confirmed work hours'};
  const entryLabels = {income:'Add income', expenses:'Add expense', work:'Log hours'};
  const shortDate = new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric'});
  const shiftDay = new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
  const displayDate = (iso, format) => format.format(new Date(iso+'T12:00:00'));
  let metric = '';
  let lastUpcomingMarkup = null;

  function selectedPeriod() {
    const today = todayISO();
    const start = today.slice(0,7)+'-01';
    switch (gid('dashboardRange').value) {
      case 'all': return {from:'', through:today};
      case 'last': return {from:monthShift(today.slice(0,7),-1)+'-01', through:shiftDate(start,-1)};
      default: return {from:start, through:today};
    }
  }

  function refreshUpcoming() {
    const now = new Date();
    const clock = todayISO()+'T'+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
    const shifts = [];
    let past = 0;
    for (const shift of state.shifts) {
      if (shift.status !== 'scheduled') continue;
      if (MitoCalendar.ended(shift,now)) past++;
      else shifts.push(shift);
    }
    const review = gid('dashboardReviewShifts');
    review.hidden = past === 0;
    if (past) review.textContent = 'Confirm hours for '+past+' past '+(past === 1 ? 'shift' : 'shifts');
    const agenda = gid('homeShiftAgenda');
    if (!agenda.hidden) {
      MitoCalendar.renderAgenda(agenda);
      return;
    }
    shifts.sort((a,b)=>a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.place.localeCompare(b.place));
    const markup = shifts.length ? shifts.map(s => {
      const time = s.start+'–'+s.end+(s.end < s.start ? ' (+1 day)' : '');
      const inProgress = s.date+'T'+s.start <= clock;
      return `<button type="button" data-upcoming="${attr(s.id)}" class="upcomingRow" style="--job:${MitoCalendar.workplaceColour(s.workplaceId)}">
        <span><strong>${esc(s.place)}</strong><span class="small">${esc(displayDate(s.date,shiftDay))}</span></span>
        <span class="upcomingTime">${esc(time)}${inProgress ? '<span class="small">In progress</span>' : ''}</span>
      </button>`;
    }).join('') : '<div class="empty">No upcoming shifts.</div>';
    if (lastUpcomingMarkup===markup) return;
    const list = gid('upcomingList');
    const scrollTop = list.scrollTop;
    const focusId = list.contains(document.activeElement) ? document.activeElement.dataset.upcoming : '';
    list.innerHTML = markup;
    list.scrollTop = scrollTop;
    if (focusId) {
      const button = Array.from(list.querySelectorAll('[data-upcoming]')).find(el=>el.dataset.upcoming===focusId);
      (button || list).focus({preventScroll:true});
    }
    lastUpcomingMarkup = markup;
  }

  function render() {
    const {from,through} = selectedPeriod();
    const totals = MitoLedger.dashboardTotals(state.expenses,state.income,state.work,from,through);
    gid('dashDates').textContent = (from ? displayDate(from,shortDate)+' – ' : 'Through ')+displayDate(through,shortDate);
    gid('dashExpense').textContent = money(totals.expenses);
    gid('dashIncome').textContent = money(totals.income);
    gid('dashHours').textContent = Number(totals.hours.toFixed(2))+' h';
    const net = gid('netCard');
    net.textContent = money(totals.net);
    net.classList.toggle('netNegative',totals.net<0);
    for (const button of gid('homePanel').querySelectorAll('[data-metric]')) {
      button.setAttribute('aria-expanded',String(button.dataset.metric===metric));
    }
    gid('dashboardDetail').hidden = !metric;
    if (metric) {
      const rows = state[metric].filter(row=>validISO(row.date) && row.date >= from && row.date <= through).sort(byDateDesc);
      gid('dashboardDetailTitle').textContent = metricLabels[metric];
      gid('dashboardAddEntry').textContent = entryLabels[metric];
      renderList(gid('dashboardEntries'),rows,metric);
    }
    refreshUpcoming();
  }

  function init() {
    const toggle=gid('homeAgendaToggle');
    toggle.addEventListener('click',()=>{
      const agenda=gid('homeShiftAgenda');
      const showAll=agenda.hidden;
      agenda.hidden=!showAll;
      gid('upcomingList').hidden=showAll;
      gid('upcomingHeading').textContent=showAll ? 'All shifts' : 'Upcoming shifts';
      toggle.textContent=showAll ? 'Upcoming' : 'All shifts';
      toggle.setAttribute('aria-label',showAll ? 'Show upcoming shifts' : 'Show all shifts');
      toggle.setAttribute('aria-expanded',String(showAll));
      refreshUpcoming();
    });
    const range = gid('dashboardRange');
    const saved = localStorage.getItem(rangePreference);
    if (periods.has(saved)) range.value=saved;
    range.addEventListener('change',()=>{
      localStorage.setItem(rangePreference,range.value);
      render();
    });
    for (const button of gid('homePanel').querySelectorAll('[data-metric]')) {
      button.addEventListener('click',()=>{
        metric = metric===button.dataset.metric ? '' : button.dataset.metric;
        render();
      });
    }
    gid('dashboardAddEntry').addEventListener('click',()=>openEntryEditor(metric));
    gid('dashboardAddShift').addEventListener('click',()=>{
      setTab('calendar');
      MitoCalendar.addShift();
    });
    gid('dashboardReviewShifts').addEventListener('click',()=>{
      setTab('calendar');
      MitoCalendar.reviewPastShifts();
    });
    gid('upcomingList').addEventListener('click',event=>{
      const row=event.target.closest('[data-upcoming]');
      if (row) MitoCalendar.openShift(row.dataset.upcoming);
    });
  }

  return {init,render,refreshUpcoming};
})();
