/* Rate suggestions come from this person's saved shifts and workplace defaults. */
const MitoShiftRates = (() => {
  'use strict';

  const sources = ['manual','automatic','once'];
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const payContext = row => row.rateContext === 'casual' ? 'casual' : 'standard';
  const validRate = value => Number.isFinite(value) && value > 0 && value <= 1000000;

  function metadata(row) {
    const fields = {};
    if (row.rateContext === 'casual') fields.rateContext = 'casual';
    if (row.publicHoliday === true) fields.publicHoliday = true;
    if (sources.includes(row.rateSource)) fields.rateSource = row.rateSource;
    if (fields.rateSource === 'manual' && Number.isSafeInteger(row.rateSetAt) && row.rateSetAt > 0) {
      fields.rateSetAt = row.rateSetAt;
    }
    return fields;
  }

  // Use the civil day on which the shift starts, including shifts through midnight.
  function weekday(date) {
    return new Date(date+'T12:00:00Z').getUTCDay();
  }

  function dayGroup(day, holiday) {
    if (holiday) return 'holiday';
    return day === 0 ? 'sunday' : day === 6 ? 'saturday' : 'weekday';
  }

  function newer(candidate, previous) {
    if (!previous) return true;
    const change = (candidate.rateSetAt || 0) - (previous.rateSetAt || 0);
    if (change) return change > 0;
    if (candidate.date !== previous.date) return candidate.date > previous.date;
    return candidate.id > previous.id;
  }

  function suggest(workplace, shifts, criteria) {
    const base = {rate:validRate(workplace?.rate) ? workplace.rate : 0, source:'workplace'};
    const targetDay = weekday(criteria.date);
    if (!workplace?.id || !Number.isInteger(targetDay) || !clock.test(criteria.start) || !clock.test(criteria.end)) return base;

    const targetGroup = dayGroup(targetDay,criteria.publicHoliday);
    const manualByDay = new Map();
    const oldRates = new Set();
    let baseCorroborated = false;
    for (const shift of shifts) {
      if (shift.workplaceId !== workplace.id || shift.id === criteria.id ||
          payContext(shift) !== payContext(criteria) || !validRate(shift.rate)) continue;
      const day = weekday(shift.date);
      const sameSchedule = shift.start === criteria.start && shift.end === criteria.end &&
        dayGroup(day,shift.publicHoliday) === targetGroup;
      if (!sameSchedule) {
        if (shift.status === 'finished' && !shift.rateSource && shift.rate === base.rate) baseCorroborated = true;
        continue;
      }
      if (shift.rateSource === 'manual') {
        const key = criteria.publicHoliday ? 'holiday' : day;
        if (newer(shift,manualByDay.get(key))) manualByDay.set(key,shift);
      } else if (!shift.rateSource && shift.status === 'finished') {
        oldRates.add(shift.rate);
      }
    }
    const exact = manualByDay.get(criteria.publicHoliday ? 'holiday' : targetDay);
    if (exact) return {rate:exact.rate, source:'remembered'};
    // Older shifts only have a snapshot. A lone old rate might predate a raise.
    // Trust a legacy differential if another schedule confirms today's base rate.
    if (!manualByDay.size && base.rate && !baseCorroborated) return base;
    const candidates = manualByDay.size ? new Set([...manualByDay.values()].map(row=>row.rate)) : oldRates;
    // A weekday with no exact match can share a known weekday rate. When rates
    // disagree across weekdays, leave the choice with the user.
    if (candidates.size === 1) return {rate:candidates.values().next().value, source:'remembered'};
    return base;
  }

  return {metadata,suggest};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoShiftRates;
