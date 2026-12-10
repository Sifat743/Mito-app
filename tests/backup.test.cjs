const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const xlsx = require('../vendor/xlsx.full.min.js');
const calendar = require('../calendar.js');
const {validDate} = require('../ledger.js');
const backup = fs.readFileSync(path.join(__dirname,'../backup.js'),'utf8');

function fixture(expenses = []) {
  const state = {expenses,income:[],work:[],shifts:[],workplaces:[],customCategories:[]};
  const imports = vm.runInNewContext(backup+'\n({mergeImportedData,importSpreadsheet})', {
    state, validISO:validDate, MitoCalendar:calendar, refreshSettings(){}, ensureXLSX:async () => xlsx,
    normalizeExpense(row) {
      return {id:row.id || '',item:row.item,amount:Number(row.amount),date:row.date,category:row.category || 'Food'};
    },
    normalizeIncome(row) {
      return {id:row.id || '',item:row.item,amount:Number(row.amount),date:row.date};
    },
    normalizeWork(row) {
      return {id:row.id || '',place:row.place,hours:Number(row.hours),date:row.date};
    }
  });
  return {state, ...imports};
}

test('reimporting an old expense list after its category changes preserves prior edits and repeat purchases', () => {
  const item = {item:'Beef',amount:240,date:'2026-11-12'};
  const oldSource = {id:'', ...item, category:'Groceries'};
  const id = 'import-expenses-'+encodeURIComponent(JSON.stringify(oldSource))+'-1';
  const oldRecord = {...item,id,item:'Beef and groceries',category:'Family meals'};
  const manual = {...item,id:'manual-purchase',category:'Food'};
  const {state,mergeImportedData} = fixture([oldRecord,manual]);

  // The legacy source contains two genuine, identical purchases.
  const source = {expenses:[item,item]};
  mergeImportedData(source);
  assert.equal(state.expenses.length,3);
  assert.ok(state.expenses.some(row=>row === oldRecord));
  assert.ok(state.expenses.some(row=>row === manual));
  const newRow = state.expenses.find(row=>row.id !== id && row.id !== manual.id);
  assert.equal(newRow.category,'Food');
  newRow.category = 'BBQ';
  mergeImportedData(source);
  assert.equal(state.expenses.length,3);
  assert.equal(state.expenses.find(row=>row.id===newRow.id).category,'BBQ');
});

test('mixed transaction CSV respects a case-insensitive type header with extra spaces', async () => {
  const {state,importSpreadsheet} = fixture();
  const csv = Buffer.from([
    ' TYPE ,ID,ITEM_OR_PLACE,CATEGORY,AMOUNT_OR_HOURS,DATE',
    'income,p,Salary,,250,2026-12-01', 'expense,x,Bread,Food,5,2026-12-01',
    'work,h,Counter,,4.5,2026-12-01'
  ].join('\n'));
  await importSpreadsheet({name:'transactions.csv', arrayBuffer:async()=>csv.buffer.slice(csv.byteOffset,csv.byteOffset+csv.byteLength)});
  assert.deepEqual(Array.from(state.expenses, row => row.amount),[5]);
  assert.deepEqual(Array.from(state.income, row => row.amount),[250]);
  assert.deepEqual(Array.from(state.work, row => row.hours),[4.5]);
});
