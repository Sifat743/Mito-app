const test = require('node:test');
const assert = require('node:assert/strict');
const {parse,categoryFor} = require('../quick-entry');

const parseShift = (line, type='expense') => parse(line,[],[],type,'2026-12-16');

test('quick shifts accept compact, 12-hour, 24-hour and day-first Australian input', () => {
  const expected = {type:'shift',place:'LMH',start:'06:00',end:'14:30',breakMinutes:30,date:'2026-08-14'};
  assert.deepEqual(parseShift('S LMH 6am to 1430pm 30 14 august 26.'),expected);
  assert.deepEqual(parseShift('Shift lmh 6 - 2:30 14/08/26'),{...expected,place:'lmh'});
  assert.deepEqual(parseShift('S LMH 6 230 14 aug'),expected);
  assert.deepEqual(parseShift('s LMH 0600–1430 14/8'),expected);
  assert.deepEqual(parseShift('S LMH 6am-230pm 14Aug26'),expected);
  assert.deepEqual(parseShift('LMH 6 am to 2:30 PM, 14th of August 2026','shift'),expected);
  assert.deepEqual(parseShift('s LMH 6:00-14:30 on 2026-08-14','income'),expected);
  assert.deepEqual(parseShift('SHIFT Uniting SA from 7am to 3 pm 45 min break 1 Sept 27'),
    {type:'shift',place:'Uniting SA',start:'07:00',end:'15:00',breakMinutes:45,date:'2027-09-01'});
  assert.deepEqual(parseShift('shift 7.5 Corner Shop'),{type:'work',place:'Corner Shop',hours:7.5});
  assert.equal(parseShift('LMH 8 h','shift').type,'work');
});

test('a missing break means 30 minutes only for shifts longer than six hours', () => {
  assert.equal(parseShift('S LMH 6 12 14 Aug').breakMinutes,0);
  assert.equal(parseShift('S LMH 6 1201 14 Aug').breakMinutes,30);
  assert.equal(parseShift('S Shop 7 3 0 14/08').breakMinutes,0);
  assert.equal(parseShift('S Shop 7 3 no break 14/08').breakMinutes,0);
  assert.equal(parseShift('S Shop 7 3 45 14/08').breakMinutes,45);
  assert.equal(parseShift('S Shop 7 10 break 15m 14 Aug').breakMinutes,15);
  assert.deepEqual(parseShift('S Night Clinic 10pm–6am 31/12/26'),{
    type:'shift',place:'Night Clinic',start:'22:00',end:'06:00',breakMinutes:30,date:'2026-12-31'
  });
  assert.equal(parseShift('S Shop 12 am - 6 am 14 Aug').start,'00:00');
  assert.equal(parseShift('S Shop 6 pm - 12 am 14 Aug').breakMinutes,0);
  assert.equal(parseShift('S Shop 6 pm - 12 pm 14 Aug').breakMinutes,30);
});

test('incomplete shifts, bad clocks, impossible dates and invalid breaks stay shift errors', () => {
  for (const line of ['S','Shift','S 6 230 14 Aug','S LMH 6 230','S LMH 6–6 14 Aug',
    'S LMH 25:00 to 6 14 Aug','S LMH 6 14:60 14 Aug','S LMH 6 to 7 60 14 Aug',
    'S LMH 6 230 29/02/26','Shift LMH 6 230 31 April','Shift LMH 7 - 3 15 Augustt 2026']) {
    const result=parseShift(line);
    assert.equal(result.type,'shift',line);
    assert.ok(result.error,line);
  }
  assert.equal(parseShift('S Clinic 4 6-2:30 29 Feb 28').date,'2028-02-29');
});

test('plain entries, I and H match the same label and amount regardless of case', () => {
  assert.deepEqual(parse('Print 20'), {type:'expense',item:'Print',amount:20,category:'Other',explicitCategory:false});
  assert.deepEqual(parse('Print 20 i'), {type:'income',label:'Print',amount:20});
  assert.deepEqual(parse('Print 20 I'), {type:'income',label:'Print',amount:20});
  assert.deepEqual(parse('Print 20 h'), {type:'work',place:'Print',hours:20});
  assert.deepEqual(parse('North Print Shop 7.25 H'), {type:'work',place:'North Print Shop',hours:7.25});
});

test('amount parsing validates finite values and keeps the numbers inside descriptions', () => {
  assert.deepEqual(parse('Unit 4 Studio $1,210.15 I'),{type:'income',label:'Unit 4 Studio',amount:1210.15});
  assert.equal(parse('studio .5 H').hours,0.5);
  assert.ok(parse('Print -1 H').error);
  assert.ok(parse('Print nope i').error);
  assert.ok(parse('West 20 hours worked').error);
  assert.ok(parse('Phone 20,00').error);
  assert.ok(parse('Phone Infinity').error);
  assert.ok(parse('20').error);
  assert.equal(parse(''),null);
});

test('trailing income and work match the shortcuts and preserve prefix labels', () => {
  assert.deepEqual(parse('Print 20 income'),parse('Print 20 I'));
  assert.deepEqual(parse('Print 20 WORK'),parse('Print 20 h'));
  assert.deepEqual(parse('Unit 4 Studio $1,210.15 InCoMe'),{type:'income',label:'Unit 4 Studio',amount:1210.15});
  assert.deepEqual(parse('Unit 4 Studio 7.25 work'),{type:'work',place:'Unit 4 Studio',hours:7.25});
  assert.deepEqual(parse('income 20 freelance work'),{type:'income',label:'freelance work',amount:20});
  assert.deepEqual(parse('work 7.5 Project Income'),{type:'work',place:'Project Income',hours:7.5});
  assert.ok(parse('Print nope income').error);
  assert.ok(parse('Print 0 work').error);
  assert.equal(parse('Print artwork 20').type,'expense');
});

test('legacy quick commands and explicit custom categories still work', () => {
  assert.deepEqual(parse('income 100 uber'), {type:'income',label:'uber',amount:100});
  assert.deepEqual(parse('work 7.5 corner shop'), {type:'work',place:'corner shop',hours:7.5});
  assert.deepEqual(parse('charity car 40'),{type:'expense',item:'car',amount:40,category:'Charity',explicitCategory:true});
  assert.deepEqual(parse('Pet Care Boarding 60', [], ['Pet Care']),{type:'expense',item:'Boarding',amount:60,category:'Pet Care',explicitCategory:true});
  assert.deepEqual(parse('Sports equipment: new tennis shoes 70'),{type:'expense',item:'new tennis shoes',amount:70,category:'Sports equipment',explicitCategory:true});
});

test('a selected quick-entry type accepts a plain label and an explicit command overrides it', () => {
  assert.deepEqual(parse('Studio 54 2', [], [], 'work'), {type:'work',place:'Studio 54',hours:2});
  assert.deepEqual(parse('Studio 8', [], [], 'income'), {type:'income',label:'Studio',amount:8});
  assert.deepEqual(parse('Print 4 H', [], [], 'income'), {type:'work',place:'Print',hours:4});
  assert.deepEqual(parse('work 20 income'), {type:'income',label:'work',amount:20});
  assert.deepEqual(parse('income 8 work'), {type:'work',place:'income',hours:8});
});

test('full item names are classified using words and specific phrases', () => {
  const examples = {
    Clothing:['shirt','new running shoes','T-Shirt'],
    Food:['food','meat','beef','grass-fed beef mince','coffee','food truck'],
    Entertainment:['cinema','movie tickets','concert tickets'],
    Tech:['tech','phone','PC','laptop charger','gaming PC','Apple Watch'],
    Bills:['phone bill','mobile plan'],
    Groceries:['woolworths'],
    Other:['comprehensive','scarcity','business cards','corporate','project','contraption']
  };
  for (const [category,items] of Object.entries(examples)) {
    for (const name of items) {
      const entry=parse(name+' 40');
      assert.equal(entry.item,name);
      assert.equal(entry.category,category,name);
    }
  }
});

test('confirmed categories teach repeat items and distinctive related descriptions', () => {
  const entries=[
    {id:'legacy',date:'2026-01-01',item:'Shirt',category:'Clothes'},
    {id:'legacy-beef',date:'2026-01-01',item:'beef',category:'Groceries'},
    {id:'sale',date:'2026-02-01',item:'Zarnix',category:'Hobbies',categoryConfirmed:true}
  ];
  assert.equal(categoryFor('shirt',entries),'Clothing');
  assert.equal(categoryFor('beef',entries),'Food');
  assert.equal(categoryFor('ZARNIX',entries),'Hobbies');
  assert.equal(categoryFor('new Zarnix kit',entries),'Hobbies');
  const conflicting=entries.concat({id:'other',date:'2026-03-01',item:'Zarnix pass',category:'Travel',categoryConfirmed:true});
  assert.equal(categoryFor('Zarnix fee',conflicting),'Other');
  const manual={id:'choice',date:'2025-01-01',item:'shirt',category:'Uniform',categoryConfirmed:true};
  assert.equal(categoryFor('shirt',entries.concat(manual)),'Uniform');
  assert.equal(categoryFor('blue jacket',entries.concat(manual)),'Clothing');
});
