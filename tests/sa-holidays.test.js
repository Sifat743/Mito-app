const test = require('node:test');
const assert = require('node:assert/strict');
const holidays = require('../sa-holidays');
const calendar = require('../calendar');
const rates = require('../shift-rates');

test('only unconfirmed automatic estimates pick up a newly remembered holiday rate', () => {
  const job = {id:'j',name:'LMH',rate:33,taxPercent:10};
  const shift = {id:'base',workplaceId:'j',place:'LMH',date:'2026-12-25',start:'06:00',end:'14:30',
    status:'scheduled',rate:33,rateSource:'automatic',breakMinutes:30,taxPercent:10};
  const eve = {...shift,id:'eve',date:'2026-12-24',start:'17:00',end:'21:00',rate:41};
  const protectedRows = [
    {...shift,id:'manual',rateSource:'manual',rate:45},
    {...shift,id:'once',rateSource:'once',rate:46},
    {...shift,id:'opt-out',holidayOverride:false},
    {...shift,id:'legacy',rateSource:undefined,rate:40},
    {...shift,id:'quoted',publicHoliday:true,rate:67},
    {...shift,id:'paid',status:'finished',payment:{date:'2027-01-01',amount:252}},
    {...shift,id:'finished',status:'finished'},
    {...shift,id:'cancelled',status:'cancelled'}
  ];
  const original = structuredClone(protectedRows);
  const data = {workplaces:[job],shifts:[shift,eve,...protectedRows]};
  calendar.reconcile(data);
  assert.equal(shift.rate,33);
  data.shifts.push({...shift,id:'new-rate',date:'2027-01-01',rateSource:'manual',publicHoliday:true,rate:62});
  calendar.reconcile(data);
  assert.deepEqual([shift.publicHoliday,shift.rate,eve.rate,eve.ordinaryRate,eve.holidayClockMinutes],[true,62,62,41,120]);
  assert.deepEqual(protectedRows,original);
  assert.deepEqual(data.income.map(i=>i.amount),[252]);
  const before = structuredClone(data);
  calendar.reconcile(data);
  assert.deepEqual(data,before);
});

test('removing a cancelled shift preserves the remembered rate without retaining its shift information', () => {
  const job={id:'j',name:'Clinic',rate:33,taxPercent:10};
  const removed={id:'old',workplaceId:'j',date:'2026-12-25',rateSource:'manual',rateSetAt:110,rate:63,
    publicHoliday:true,rateContext:'casual',start:'06:00',end:'14:30',status:'cancelled'};
  const restored=calendar.normalizeWorkplace(JSON.parse(JSON.stringify(rates.rememberRemoved(job,removed))));
  assert.equal(restored.savedRates.length,1);
  assert.equal(restored.savedRates[0].date,undefined);
  const criteria={date:'2027-01-01',start:'07:00',end:'15:00',rateContext:'casual',publicHoliday:true};
  assert.equal(rates.suggest(restored,[],criteria).rate,63);
  assert.equal(rates.suggest(restored,[],{...criteria,publicHoliday:false}).rate,33);
  assert.equal(rates.rememberRemoved(job,{...removed,rateSource:'once'}),job);
});

test('statewide calendar follows SafeWork SA published dates and observed-day rules', () => {
  const expected = {
    2025:'01-01 01-27 03-10 04-18 04-19 04-20 04-21 04-25 06-09 10-06 12-24 12-25 12-26 12-31',
    2026:'01-01 01-26 03-09 04-03 04-04 04-05 04-06 04-25 06-08 10-05 12-24 12-25 12-26 12-28 12-31',
    2027:'01-01 01-26 03-08 03-26 03-27 03-28 03-29 04-25 06-14 10-04 12-24 12-25 12-26 12-27 12-28 12-31',
    2028:'01-01 01-03 01-26 03-13 04-14 04-15 04-16 04-17 04-25 06-12 10-02 12-24 12-25 12-26 12-31'
  };
  for (const [year,wanted] of Object.entries(expected)) {
    const actual = [];
    for (const date = new Date(year+'-01-01T12:00:00Z'); date.getUTCFullYear()===Number(year); date.setUTCDate(date.getUTCDate()+1)) {
      const day = date.toISOString().slice(0,10);
      if (holidays.onDate(day)) actual.push(day.slice(5));
    }
    assert.deepEqual(actual,wanted.split(' '),year);
  }
  assert.equal(holidays.onDate('2024-03-31').name,'Easter Sunday');
  assert.equal(holidays.onDate('2023-04-09'),null);
  assert.equal(holidays.onDate('2026-02-30'),null);
  assert.equal(holidays.onDate('2030-01-28').name,'Australia Day');
});

test('part-day, overnight, additional-day and exact-midnight shifts use only covered clock minutes', () => {
  for (const [date,start,end,mins] of [
    ['2026-12-24','06:00','14:30',0],['2026-12-24','15:00','22:00',180],['2026-12-24','14:00','19:00',0],
    ['2026-12-24','19:00','00:00',300],['2026-12-24','18:00','06:00',660],['2026-12-27','23:00','01:00',60],
    ['2026-12-27','22:00','00:00',0],['2026-12-31','23:00','06:00',420],['2027-01-01','23:00','06:00',60],
    ['2027-04-26','08:00','16:00',0],['2026-12-25','08:00','16:00',480]
  ]) assert.equal(holidays.coverage(date,start,end).minutes,mins,[date,start,end].join(' '));
});

test('different start times reuse one holiday rate at the same workplace and pay context', () => {
  const job = {id:'LMH',rate:33};
  const row = {id:'a',workplaceId:'LMH',date:'2026-12-25',start:'06:00',end:'14:30',rateSource:'manual',publicHoliday:true,rate:52,status:'finished'};
  const query = {date:'2027-01-01',start:'08:00',end:'16:00',publicHoliday:true};
  assert.equal(rates.suggest(job,[row],query).rate,52);
  assert.equal(rates.suggest(job,[row],{...query,rateContext:'casual'}).rate,33);
  assert.equal(rates.suggest(job,[row,{...row,id:'b',start:'21:00',end:'05:00',rate:59}],query).rate,33);
  assert.equal(rates.suggest(job,[row,{...row,id:'b',start:'21:00',end:'05:00',rate:59}],
    {...query,start:'21:00',end:'05:00'}).rate,59);
});

test('mixed holiday estimates allocate paid minutes once and preserve rates and overrides after restore', () => {
  const row = {id:'x',workplaceId:'j',place:'LMH',date:'2026-12-24',start:'17:00',end:'21:00',
    status:'finished',rate:60,ordinaryRate:30,publicHoliday:true,holidayClockMinutes:120,
    breakMinutes:30,taxPercent:10,payment:{date:'2026-12-29',amount:155}};
  const saved = calendar.normalizeShift(row);
  assert.deepEqual(calendar.estimate(saved),{gross:15750,net:14175});
  assert.deepEqual(calendar.normalizeShift(JSON.parse(JSON.stringify(saved))),saved);
  assert.equal(calendar.normalizeShift({...row,holidayClockMinutes:241}),null);
  assert.equal(calendar.normalizeShift({...row,ordinaryRate:-1}),null);
  assert.equal(calendar.estimate({...saved,paidMinutesOverride:120}).gross,9000);
  const ledger={shifts:[saved],work:[],income:[]};
  calendar.reconcile(ledger);
  assert.deepEqual([ledger.work[0].hours,ledger.income[0].amount],[3.5,155]);
  const ordinary={...row,publicHoliday:false,holidayOverride:false};
  delete ordinary.holidayClockMinutes; delete ordinary.ordinaryRate;
  assert.equal(calendar.normalizeShift(ordinary).holidayOverride,false);
});
