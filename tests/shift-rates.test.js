const test = require('node:test');
const assert = require('node:assert/strict');
const rates = require('../shift-rates');
const calendar = require('../calendar');

const job = {id:'pinnacle',name:'Pinnacle',rate:33,taxPercent:15};
const base = {id:'old',workplaceId:job.id,place:job.name,date:'2026-12-07',start:'06:00',end:'14:30',
  status:'finished',rate:33,taxPercent:15,breakMinutes:30,rateSource:'manual',rateSetAt:10};
const recorded = (id,date,rate,extra={}) => ({...base,id,date,rate,...extra});
const query = (date,extra={}) => ({date,start:base.start,end:base.end,...extra});
const stored = rate => ({rate,source:'remembered'});
const fallback = {rate:33,source:'workplace'};

test('each date gets its own matching rate, including overnight, casual and marked holidays', () => {
  const shifts = [
    base, recorded('sat','2026-12-12',41), recorded('sun','2026-12-13',52),
    recorded('night','2026-12-07',47,{start:'22:00',end:'06:00'}),
    recorded('sat-night','2026-12-12',55,{start:'22:00',end:'06:00'}),
    recorded('casual','2026-12-08',37,{rateContext:'casual'}),
    recorded('holiday','2026-12-25',65,{publicHoliday:true}),
    recorded('other','2026-12-12',72,{workplaceId:'other'})
  ];
  const cases = [
    [query('2027-01-08'),33], [query('2027-01-09'),41], [query('2027-01-10'),52],
    [query('2027-01-09',{start:'22:00',end:'06:00'}),55],
    [query('2027-01-11',{start:'22:00',end:'06:00'}),47],
    [query('2027-01-12',{rateContext:'casual'}),37],
    [query('2027-01-01',{publicHoliday:true}),65]
  ];
  for (const [criteria,rate] of cases) assert.deepEqual(rates.suggest(job,shifts,criteria),stored(rate));
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-09',{rateContext:'casual'})),fallback);
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-01',{rateContext:'casual',publicHoliday:true})),fallback);
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-01',{start:'07:00',end:'15:00'})),fallback);
});

test('manual corrections outrank later scheduled dates and weekdays can have distinct rates', () => {
  const later = recorded('later','2026-12-28',35);
  const corrected = recorded('earlier-date','2026-12-07',37,{rateSetAt:30});
  const friday = recorded('friday','2026-12-11',43);
  const shifts = [later,friday,corrected];
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-11')),stored(37));
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-08')),stored(43));
  assert.deepEqual(rates.suggest(job,shifts,query('2027-01-12')),fallback);
  assert.deepEqual(rates.suggest(job,[...shifts,{...friday,id:'new',rateSetAt:35,rate:37}],query('2027-01-12')),stored(37));
  assert.equal(later.rate,35);
});

test('automatic, one-time, cancelled legacy and zero rates do not teach future shifts', () => {
  const rows = [base,
    recorded('auto','2026-12-14',36,{rateSource:'automatic',rateSetAt:90}),
    recorded('once','2026-12-21',41,{rateSource:'once',rateSetAt:90}),
    recorded('cancel','2026-12-28',45,{status:'cancelled',rateSource:undefined}),
    recorded('empty','2027-01-04',0,{rateSetAt:90})
  ];
  assert.deepEqual(rates.suggest(job,rows,query('2027-01-11')),stored(33));
  assert.deepEqual(rates.suggest(job,rows,query('2027-01-11',{id:'old'})),fallback);
  assert.deepEqual(rates.suggest(job,rows,query('')),{rate:33,source:'workplace'});
});

test('cancelling a shift preserves its intentionally remembered rate without posting pay or hours', () => {
  const shift = recorded('cancel','2026-12-12',49,{status:'cancelled'});
  const ledger = {shifts:[shift],work:[],income:[]};
  calendar.reconcile(ledger);
  assert.deepEqual([ledger.work,ledger.income],[[],[]]);
  assert.deepEqual(rates.suggest(job,ledger.shifts,query('2027-01-09')),stored(49));
});

test('corroborated legacy pay differentials survive upgrades while a lone old rate yields to a new default', () => {
  const weekday = recorded('weekday','2026-12-11',33,{rateSource:undefined});
  const saturday = recorded('sat','2026-12-12',41,{rateSource:undefined});
  const sunday = recorded('sun','2026-12-13',52,{rateSource:undefined,start:'22:00',end:'06:00'});
  const rows = [weekday,saturday,sunday];
  assert.deepEqual(rates.suggest(job,rows,query('2027-01-09')),stored(41));
  assert.deepEqual(rates.suggest(job,rows,query('2027-01-10',{start:'22:00',end:'06:00'})),stored(52));
  assert.deepEqual(rates.suggest(job,[saturday],query('2027-01-09')),fallback);
  assert.deepEqual(rates.suggest({...job,rate:39},rows,query('2027-01-09')),{rate:39,source:'workplace'});
  assert.deepEqual(rates.suggest({...job,rate:0},[saturday],query('2027-01-09')),stored(41));
  assert.deepEqual(rates.suggest(job,[weekday,saturday,{...saturday,id:'other-sat',rate:56}],query('2027-01-09')),fallback);
});

test('rate context and manual provenance round-trip through the shift normalizer used by storage, backup and sync', () => {
  const marked = {...base,publicHoliday:true,rateContext:'casual'};
  const snapshot = calendar.normalizeShift(marked);
  assert.deepEqual(calendar.normalizeShift(JSON.parse(JSON.stringify(snapshot))), snapshot);
  assert.deepEqual(rates.metadata(snapshot),{publicHoliday:true,rateContext:'casual',rateSource:'manual',rateSetAt:10});
  assert.deepEqual(rates.metadata({}),{});
  assert.deepEqual(rates.metadata({...base,rateSource:'automatic'}),{rateSource:'automatic'});
  assert.deepEqual(rates.metadata({rateSource:'unrecognised',rateSetAt:100,publicHoliday:'false',rateContext:'?' }),{});
});
