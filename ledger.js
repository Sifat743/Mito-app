/* Mito stores calendar dates as YYYY-MM-DD. Count civil days independently of
   the device's time zone so daylight-saving changes cannot move a pay period. */
const MitoLedger = (() => {
  const dayMs = 86400000;
  const midnight = iso => Date.parse(iso + 'T00:00:00Z');

  function validDate(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const time = midnight(iso);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso;
  }

  function shiftDate(iso, days) {
    return new Date(midnight(iso) + days * dayMs).toISOString().slice(0, 10);
  }

  function fortnight(target, anchor) {
    const days = (midnight(target) - midnight(anchor)) / dayMs;
    const start = shiftDate(anchor, Math.floor(days / 14) * 14);
    return { start, end: shiftDate(start, 13) };
  }

  function workSummary(work, range) {
    const secondWeek = shiftDate(range.start, 7);
    const rows = work.filter(row => row.date >= range.start && row.date <= range.end);
    let first = 0;
    let second = 0;
    for (const row of rows) {
      const hours = Number(row.hours);
      if (!Number.isFinite(hours)) continue;
      if (row.date < secondWeek) first += hours;
      else second += hours;
    }
    return { rows, first, second, total: first + second };
  }

  // Round each displayed transaction once, including negative corrections. Moving
  // the decimal point before rounding avoids 1.005 * 100 becoming 100.49999.
  function cashCents(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const [coefficient, exponent = '0'] = Math.abs(n).toString().split('e');
    const cents = Number(coefficient + 'e' + (Number(exponent) + 2));
    return Number.isFinite(cents) ? Math.sign(n) * Math.round(cents) : 0;
  }

  function dashboardTotals(expenses, income, work, from, through) {
    const included = row => validDate(row.date) && row.date >= from && row.date <= through;
    const totalCents = rows => rows.reduce((total,row) => included(row) ? total + cashCents(row.amount) : total,0);
    const spent = totalCents(expenses);
    const received = totalCents(income);
    let hours = 0;
    for (const row of work) {
      const amount = Number(row.hours);
      if (included(row) && Number.isFinite(amount)) hours += amount;
    }
    return {income:received/100, expenses:spent/100, hours, net:(received-spent)/100};
  }

  // A rollover is derived from the original transactions each time. Backdated
  // corrections update every later balance without creating synthetic income.
  function balances(expenses, income, period) {
    let opening = 0;
    let spent = 0;
    let received = 0;
    function include(rows, isIncome) {
      for (const row of rows) {
        if (!validDate(row.date)) continue;
        // Work in cents to avoid accumulating floating-point rounding errors.
        const cents = cashCents(row.amount);
        const key = row.date.slice(0, period.length);
        if (key < period) opening += isIncome ? cents : -cents;
        if (key !== period) continue;
        if (isIncome) received += cents;
        else spent += cents;
      }
    }
    include(expenses, false);
    include(income, true);
    return { opening: opening / 100, spent: spent / 100, received: received / 100,
      closing: (opening + received - spent) / 100 };
  }

  return { validDate, shiftDate, fortnight, workSummary, balances, dashboardTotals };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoLedger;
