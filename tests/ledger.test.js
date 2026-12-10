const test = require('node:test');
const assert = require('node:assert/strict');
const { balances, dashboardTotals, fortnight, shiftDate, validDate, workSummary } = require('../ledger.js');

test('a fortnight includes its 14 dates across DST, even before the anchor', () => {
  const anchor = '2026-04-13';
  for (const start of ['2026-03-30', '2026-04-13', '2026-09-28', '2026-10-12']) {
    const end = shiftDate(start, 13);
    for (let day = 0; day < 14; day++) {
      assert.deepEqual(fortnight(shiftDate(start, day), anchor), { start, end });
    }
    assert.equal(fortnight(shiftDate(start, -1), anchor).end, shiftDate(start, -1));
    assert.equal(fortnight(shiftDate(start, 14), anchor).start, shiftDate(start, 14));
  }
});

test('shown work rows, week totals and fortnight total share the same boundaries', () => {
  const work = [
    { date: '2026-12-06', hours: 99 }, { date: '2026-12-07', hours: 1.25 },
    { date: '2026-12-13', hours: 2.75 }, { date: '2026-12-14', hours: 5 },
    { date: '2026-12-20', hours: 0.5 }, { date: '2026-12-21', hours: 99 }
  ];
  const result = workSummary(work, fortnight('2026-12-13', '2026-12-07'));
  assert.deepEqual(result.rows, work.slice(1,-1));
  assert.deepEqual([result.first, result.second, result.total], [4, 5.5, 9.5]);
});

test('cash carries across years and empty months, including a negative balance', () => {
  const expenses = [{ date: '2025-11-30', amount: 100.50 }, { date: '2026-01-31', amount: 12.25 }];
  const income = [{ date: '2025-12-01', amount: 20.25 }, { date: '2026-03-01', amount: 100 }];
  assert.deepEqual(balances(expenses, income, '2026-01'), { opening: -80.25, spent: 12.25, received: 0, closing: -92.5 });
  assert.deepEqual(balances(expenses, income, '2026-02'), { opening: -92.5, spent: 0, received: 0, closing: -92.5 });
  assert.deepEqual(balances(expenses, income, '2026'), { opening: -80.25, spent: 12.25, received: 100, closing: 7.5 });
  assert.equal(balances(expenses, income, '').closing, 7.5);
  expenses[0].amount = 80.5;
  assert.equal(balances(expenses, income, '2026-03').closing, 27.5);
});

test('transactions use cents and future deposits do not affect earlier periods', () => {
  const expenses = [{ date: '2026-07-31', amount: '0.10' }, { date: '2026-08-01', amount: '0.20' }];
  const income = [{ date: '2026-07-31', amount: '0.30' }, { date: '2026-09-01', amount: 500 }];
  assert.deepEqual(balances(expenses, income, '2026-08'), { opening: 0.20, spent: 0.20, received: 0, closing: 0 });
});

test('civil dates reject nonexistent leap days', () => {
  assert.equal(validDate('2024-02-29'), true);
  assert.equal(validDate('2026-02-29'), false);
  assert.equal(validDate('2026-04-31'), false);
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
});

test('net left through today includes prior months and excludes later entries in the same month', () => {
  const expense = [{ date: '2026-09-28', amount: 60 }, { date: '2026-12-10', amount: 15 }];
  const income = [{ date: '2026-10-01', amount: 100 }, { date: '2026-12-18', amount: 300 }];
  assert.equal(balances(expense, income, '2026-11-30').closing, 40);
  assert.equal(balances(expense, income, '2026-12-10').closing, 25);
  assert.equal(balances(expense, income, '2027-01-01').closing, 325);
});

test('dashboard income, expenses, confirmed hours and net use one inclusive date range', () => {
  const expenses = [
    {date:'2026-01-02',amount:9000}, {date:'2026-02-01',amount:1.005},
    {date:'2026-02-06',amount:-0.005}, {date:'2026-02-08',amount:80}
  ];
  const income = [{date:'2026-02-07',amount:101.50},{date:'2026-02-08',amount:5000}];
  const work = [{date:'2026-02-01',hours:7.25},{date:'2026-02-07',hours:2},{date:'2026-02-09',hours:11}];
  assert.deepEqual(dashboardTotals(expenses,income,work,'2026-02-01','2026-02-07'),
    {income:101.50,expenses:1,hours:9.25,net:100.50});
  assert.deepEqual(dashboardTotals(expenses,income,work,'','2026-02-07'),
    {income:101.50,expenses:9001,hours:9.25,net:-8899.50});
  assert.equal(balances(expenses,income,'2026-02-07').closing,-8899.50);
});
