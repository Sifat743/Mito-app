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
    if (typeof row.holidayOverride === 'boolean') fields.holidayOverride = row.holidayOverride;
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

  // Keep the most recently taught rate per pattern when its cancelled shift is removed.
  // A rate needs the weekday and times, but no shift ID, calendar date or payment.
  function savedRates(rows) {
    const rates = new Map();
    if (!Array.isArray(rows)) return [];
    for (const row of rows) {
      if (!row || !validRate(row.rate) || !clock.test(row.start) || !clock.test(row.end) ||
          !Number.isInteger(row.weekday) || row.weekday<0 || row.weekday>6) continue;
      const rule = {weekday:row.weekday,start:row.start,end:row.end,rate:row.rate,
        rateContext:payContext(row),publicHoliday:row.publicHoliday===true,
        rateSetAt:Number.isSafeInteger(row.rateSetAt) ? row.rateSetAt : 0};
      const key=[rule.publicHoliday?'holiday':rule.weekday,rule.start,rule.end,rule.rateContext].join('/');
      if (newer(rule,rates.get(key))) rates.set(key,rule);
    }
    return [...rates.values()];
  }

  function rememberRemoved(workplace,shift) {
    if (shift.rateSource!=='manual' || !validRate(shift.rate)) return workplace;
    const rule = {...shift,weekday:weekday(shift.date)};
    return {...workplace,savedRates:savedRates([...(workplace.savedRates || []),rule])};
  }

  function suggest(workplace, shifts, criteria) {
    const base = {rate:validRate(workplace?.rate) ? workplace.rate : 0, source:'workplace'};
    const targetDay = weekday(criteria.date);
    if (!workplace?.id || !Number.isInteger(targetDay) || !clock.test(criteria.start) || !clock.test(criteria.end)) return base;

    const targetGroup = dayGroup(targetDay,criteria.publicHoliday);
    const manualByDay = new Map();
    const oldRates = new Set();
    const holidayPatterns = new Map();
    const legacyHolidayRates = new Set();
    let baseCorroborated = false;
    const saved = (workplace.savedRates || []).map(row=>({...row,workplaceId:workplace.id,rateSource:'manual'}));
    for (const shift of saved.length ? shifts.concat(saved) : shifts) {
      if (shift.workplaceId !== workplace.id || (criteria.id && shift.id === criteria.id) ||
          payContext(shift) !== payContext(criteria) || !validRate(shift.rate)) continue;
      const day = shift.weekday ?? weekday(shift.date);
      if (criteria.publicHoliday && shift.publicHoliday) {
        if (shift.rateSource==='manual') {
          const key = shift.start+'–'+shift.end;
          if (newer(shift,holidayPatterns.get(key))) holidayPatterns.set(key,shift);
        } else if (shift.status==='finished' && !shift.rateSource) legacyHolidayRates.add(shift.rate);
      }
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
    if (criteria.publicHoliday) {
      const observed = holidayPatterns.size ? new Set([...holidayPatterns.values()].map(s=>s.rate)) :
        (oldRates.size ? oldRates : legacyHolidayRates);
      return observed.size===1 ? {rate:observed.values().next().value,source:'remembered'} : base;
    }
    // Older shifts only have a snapshot. A lone old rate might predate a raise.
    // Trust a legacy differential if another schedule confirms today's base rate.
    if (!manualByDay.size && base.rate && !baseCorroborated) return base;
    const candidates = manualByDay.size ? new Set([...manualByDay.values()].map(row=>row.rate)) : oldRates;
    // A weekday with no exact match can share a known weekday rate. When rates
    // disagree across weekdays, leave the choice with the user.
    if (candidates.size === 1) return {rate:candidates.values().next().value, source:'remembered'};
    return base;
  }

  return {metadata,suggest,rememberRemoved,savedRates};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MitoShiftRates;
