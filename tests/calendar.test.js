const test = require('node:test');
const assert = require('node:assert/strict');
const calendar = require('../calendar');

const job = {id:'j1', name:'Cafe', rate:32.50, taxPercent:17.5};
const shift = {id:'s1', workplaceId:job.id, place:job.name, date:'2026-01-31', start:'22:00',
  end:'05:30', breakMinutes:30, rate:job.rate, taxPercent:job.taxPercent,
  paidMinutesOverride:null, status:'scheduled', payment:null};

test('a calendar week starts Monday and spans months and years without moving at DST', () => {
  for (const [anchor,first,last] of [
    ['2027-01-01','2026-12-28','2027-01-03'],
    ['2026-10-04','2026-09-28','2026-10-04'],
    ['2026-04-06','2026-04-06','2026-04-12'],
    ['2028-02-29','2028-02-28','2028-03-05']
  ]) {
    const week=calendar.weekSchedule(anchor,[]);
    assert.deepEqual([week.start,week.end,week.days.length,week.count,week.minutes],[first,last,7,0,0]);
    assert.equal(week.days[0].date,first);
    assert.equal(week.days[6].date,last);
  }
});

test('overnight shifts appear on both days and their hours belong to the week they started', () => {
  const night = {...shift,date:'2026-12-20'};
  const midnight = {...night,id:'midnight',date:'2026-12-19',end:'00:00',breakMinutes:0};
  const first=calendar.weekSchedule(night.date,[night,midnight]);
  assert.deepEqual([first.count,first.minutes,first.days[6].minutes],[2,540,420]);
  assert.deepEqual(first.days[6].slots.map(s=>[s.from,s.to]),[['22:00','24:00']]);
  const next=calendar.weekSchedule('2026-12-21',[night]);
  assert.deepEqual([next.count,next.minutes],[0,0]);
  assert.deepEqual(next.days[0].slots.map(s=>[s.from,s.to,s.continued]),[['00:00','05:30',true]]);
});

test('weekly totals use overrides and breaks, ignore cancellations and show actual clashes only', () => {
  const day={...shift,date:'2026-12-21',start:'06:00',end:'14:30',status:'finished',paidMinutesOverride:450};
  const afternoon={...day,id:'late',start:'14:30',end:'17:00',status:'scheduled',paidMinutesOverride:null};
  const clash={...day,id:'other',start:'15:00',end:'16:00',breakMinutes:0,paidMinutesOverride:null};
  const cancelled={...day,id:'cancel',status:'cancelled'};
  const records=[clash,afternoon,cancelled,day];
  const before=structuredClone(records);
  const week=calendar.weekSchedule(day.date,records);
  assert.deepEqual([week.count,week.minutes,week.days[0].minutes],[3,630,630]);
  assert.deepEqual(week.days[0].slots.filter(s=>s.overlap).map(s=>s.shift.id),['late','other']);
  assert.deepEqual(records,before);
});

test('overlaps include identical, enclosing, nested and partially overlapping shifts across jobs', () => {
  const lmh = {...shift,place:'LMH',start:'06:00',end:'14:30',paidMinutesOverride:60};
  for (const [start,end,conflict] of [
    ['06:00','14:30',true],['05:00','15:00',true],['08:00','09:00',true],
    ['03:00','06:01',true],['14:29','16:00',true],['03:00','06:00',false],['14:30','18:00',false]
  ]) {
    const other = {date:lmh.date,place:'Uniting SA',start,end};
    assert.equal(calendar.findOverlaps([lmh],[other]).length,Number(conflict),start+'–'+end);
  }
});

test('overnight conflicts work in either direction across dates, including exact midnight boundaries', () => {
  const night = {...shift,date:'2026-12-31'};
  const next = {date:'2027-01-01',start:'05:29',end:'08:00'};
  assert.equal(calendar.findOverlaps([night],[next]).length,1);
  assert.equal(calendar.findOverlaps([next],[night]).length,1);
  assert.deepEqual(calendar.findOverlaps([night],[{...next,start:'05:30'}]),[]);
  assert.deepEqual(calendar.findOverlaps([{...night,end:'00:00'}],[{...next,start:'00:00'}]),[]);
  assert.deepEqual(calendar.findOverlaps([night],[{...next,date:'2027-01-02'}]),[]);
});

test('editing excludes itself, ignores cancellations and still warns about completed work', () => {
  const paid = {...shift,id:'paid',status:'finished',payment:{date:'2026-02-03',amount:120}};
  const cancelled = {...shift,id:'cancelled',status:'cancelled'};
  const draft = {...shift,start:'21:00'};
  assert.deepEqual(calendar.findOverlaps([shift,cancelled],[draft],shift.id),[]);
  assert.deepEqual(calendar.findOverlaps([shift],[cancelled]),[]);
  assert.deepEqual(calendar.findOverlaps([shift,paid,cancelled],[draft],shift.id),[{proposed:draft,matches:[paid]}]);
});

test('multi-date warnings group every conflict in time order without changing the schedule', () => {
  const first = {...shift,date:'2026-02-01',start:'02:00',end:'10:00'};
  const second = {...first,date:'2026-02-02'};
  const clear = {...first,date:'2026-02-03'};
  const early = {...first,id:'early',start:'09:00',end:'12:00'};
  const late = {...early,id:'late',date:second.date};
  const existing = [late,early,shift];
  const drafts = [clear,second,first];
  assert.deepEqual(calendar.findOverlaps(existing,drafts),[
    {proposed:first,matches:[shift,early]}, {proposed:second,matches:[late]}
  ]);
  assert.deepEqual(existing,[late,early,shift]);
  assert.deepEqual(drafts,[clear,second,first]);
});

test('hours confirmation starts at the exact shift finish, including overnight and midnight', () => {
  const daytime = {...shift,start:'08:00',end:'15:00'};
  const midnight = {...shift,end:'00:00'};
  for (const [record,finish] of [[daytime,'2026-01-31T15:00'],[shift,'2026-02-01T05:30'],[midnight,'2026-02-01T00:00']]) {
    const exact = new Date(finish);
    assert.equal(calendar.ended(record,new Date(exact.getTime()-1)),false);
    assert.equal(calendar.ended(record,exact),true);
    assert.equal(calendar.ended(record,new Date(exact.getTime()+60000)),true);
  }
});

test('an overnight shift uses its saved rate, break and tax percentage', () => {
  const record = calendar.normalizeShift(shift);
  assert.equal(calendar.paidMinutes(record),420);
  assert.deepEqual(calendar.estimate(record),{gross:22750,net:18769});
  const corrected = calendar.normalizeShift({...shift,paidMinutesOverride:390});
  assert.deepEqual(calendar.estimate(corrected),{gross:21125,net:17428});
});

test('scheduled, finished, paid, corrected and cancelled shifts project exactly once', () => {
  const manualWork = {id:'manual-work',date:'2026-01-31',hours:1,place:'Training'};
  const manualIncome = {id:'manual-income',date:'2026-01-31',amount:13,item:'Tip'};
  const data = {shifts:[{...shift}],work:[manualWork],income:[manualIncome]};
  const entry = data.shifts[0];
  calendar.reconcile(data);
  assert.deepEqual(data.work,[manualWork]);
  entry.status = 'finished';
  calendar.reconcile(data);
  calendar.reconcile(data);
  assert.deepEqual(data.work,[manualWork,{id:'mito-shift-work-s1',shiftId:'s1',place:'Cafe',date:'2026-01-31',hours:7}]);
  assert.deepEqual(data.income,[manualIncome]);
  entry.payment = {date:'2026-02-12',amount:190.45};
  calendar.reconcile(data);
  assert.deepEqual(data.income,[manualIncome,{id:'mito-shift-pay-s1',shiftId:'s1',item:'Cafe pay',date:'2026-02-12',amount:190.45}]);
  entry.end = '06:00';
  calendar.reconcile(data);
  assert.equal(data.work[1].hours,7.5);
  assert.equal(data.income[1].amount,190.45);
  entry.payment = null;
  entry.status = 'cancelled';
  calendar.reconcile(data);
  assert.deepEqual(data.work,[manualWork]);
  assert.deepEqual(data.income,[manualIncome]);
});

test('a payslip for multiple shifts preserves every cent, including zero estimates', () => {
  const base = {...shift,taxPercent:0};
  const double = {...base,rate:65};
  assert.deepEqual(calendar.splitDeposit([base,double],30001),[10000,20001]);
  assert.deepEqual(calendar.splitDeposit([shift,shift,shift],100),[33,34,33]);
  const zero = {...shift,taxPercent:100};
  assert.deepEqual(calendar.splitDeposit([zero,{...zero,paidMinutesOverride:210}],15000),[10000,5000]);
});

test('invalid imports cannot generate work or income', () => {
  assert.deepEqual(calendar.normalizeWorkplace(job),job);
  assert.equal(calendar.normalizeWorkplace({...job,rate:''}),null);
  for (const bad of [{date:'2026-02-30'},{start:'24:00'},{start:shift.end},{breakMinutes:450},
     {paidMinutesOverride:0},{taxPercent:101},{status:'unspecified'},{payment:{date:'2026-02-03',amount:200}},
     {status:'finished',payment:{date:shift.date,amount:100}}]) {
    assert.equal(calendar.normalizeShift({...shift,...bad}),null);
  }
});

test('reusable shifts copy distinct times and breaks, leaving past pay and hours untouched', () => {
  const first = {...shift,id:'old',start:'07:00',end:'14:30',breakMinutes:30,status:'finished',
    place:'Old name',rate:50,paidMinutesOverride:390,payment:{date:'2026-02-07',amount:300}};
  const second = {...first,id:'night',date:'2026-02-02',start:'22:00',end:'05:00',payment:null};
  const later = {...second,id:'future',date:'2026-03-02',breakMinutes:15};
  const rows = [later, first, {...first,id:'same'}, second,
    {...first,id:'cancelled',start:'06:30',status:'cancelled'}, {...first,id:'missing-job',workplaceId:'missing'}];
  const jobs = [{...job,name:'New name',rate:35}];
  const snapshot = JSON.stringify({rows,jobs});
  const result = calendar.recentPatterns(rows,jobs,'2026-02-05');
  assert.deepEqual(result,[
    {workplaceId:job.id, place:'New name', start:'22:00', end:'05:00', breakMinutes:30},
    {workplaceId:job.id, place:'New name', start:'07:00', end:'14:30', breakMinutes:30},
    {workplaceId:job.id, place:'New name', start:'22:00', end:'05:00', breakMinutes:15}
  ]);
  assert.equal(JSON.stringify({rows,jobs}),snapshot);
});

test('finishing, editing and paying two shifts on one date keeps their ledgers independent', () => {
  const morning = {...shift,id:'am',start:'07:00',end:'11:00',breakMinutes:0,status:'finished',payment:{date:'2026-02-05',amount:112}};
  const evening = {...shift,id:'pm',start:'16:00',end:'20:30',breakMinutes:0,status:'scheduled',rate:0};
  const data = {shifts:[morning,evening],work:[],income:[]};
  calendar.reconcile(data);
  assert.deepEqual(data.work.map(row=>row.shiftId),['am']);
  evening.status = 'finished';
  calendar.reconcile(data);
  assert.deepEqual(data.work.map(row=>[row.shiftId,row.date,row.hours]),[['am',shift.date,4],['pm',shift.date,4.5]]);
  assert.deepEqual(data.income.map(row=>[row.shiftId,row.amount]),[['am',112]]);
  evening.end = '21:00';
  evening.payment = {date:'2026-02-12',amount:145};
  calendar.reconcile(data);
  assert.deepEqual(data.work.map(row=>row.hours),[4,5]);
  assert.deepEqual(data.income.map(row=>[row.shiftId,row.amount]),[['am',112],['pm',145]]);
  morning.payment = null;
  morning.status = 'cancelled';
  calendar.reconcile(data);
  assert.deepEqual(data.work.map(row=>row.shiftId),['pm']);
  assert.deepEqual(data.income.map(row=>row.shiftId),['pm']);
});
