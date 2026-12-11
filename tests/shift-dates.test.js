const test = require('node:test');
const assert = require('node:assert/strict');
const {inclusiveRange,describe} = require('../shift-dates');

test('consecutive dates are inclusive in either selection order, including leap days and year boundaries', () => {
  assert.deepEqual(inclusiveRange('2026-12-31','2027-01-02'), ['2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(inclusiveRange('2028-03-01','2028-02-28'), ['2028-02-28','2028-02-29','2028-03-01']);
  assert.deepEqual(inclusiveRange('2026-12-11','2026-12-11'), ['2026-12-11']);
  assert.deepEqual(inclusiveRange('2026-02-30','2026-03-03'), []);
});

test('nonconsecutive selected dates stay visible as separate groups', () => {
  const jan='2027-01-01', feb='2027-02-28', mar='2027-03-01';
  assert.equal(describe([jan,feb,mar]),describe([jan])+', '+describe([feb])+' – '+describe([mar]));
});
