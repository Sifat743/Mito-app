/* Statewide civil dates under South Australia's Public Holidays Act 2023, ss 3–4
   (in force from 2024). Checked against SafeWork SA's 2024–2028 calendars.
   https://www.safework.sa.gov.au/resources/public-holidays */
const MitoSAHolidays = (() => {
  'use strict';
  const dates = typeof module !== 'undefined' && module.exports ? require('./ledger') : MitoLedger;
  const calendars = new Map();
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const minutes = time => Number(time.slice(0,2))*60 + Number(time.slice(3));

  function easterSunday(year) {
    // Gregorian computus (Meeus/Jones/Butcher). The result is a March or April day.
    const golden = year % 19, century = Math.floor(year/100), remainder = year % 100;
    const lunar = Math.floor((century-Math.floor((century+8)/25)+1)/3);
    const epact = (19*golden+century-Math.floor(century/4)-lunar+15)%30;
    const sunday = (32+2*(century%4)+2*Math.floor(remainder/4)-epact-remainder%4)%7;
    const correction = Math.floor((golden+11*epact+22*sunday)/451);
    const index = epact+sunday-7*correction+114;
    return new Date(Date.UTC(year,Math.floor(index/31)-1,index%31+1)).toISOString().slice(0,10);
  }

  function calendar(year) {
    if (calendars.has(year)) return calendars.get(year);
    const result = new Map();
    const add = (date,name,from=0) => result.set(date,{name,from});
    const weekday = date => new Date(date+'T12:00:00Z').getUTCDay();
    const followingMonday = date => dates.shiftDate(date,(8-weekday(date))%7);
    const newYear = year+'-01-01', australia = year+'-01-26';
    const christmas = year+'-12-25', proclamation = year+'-12-26';
    for (const [day,name] of [[newYear,'New Year’s Day'],[christmas,'Christmas Day']]) {
      add(day,name);
      if ([0,6].includes(weekday(day))) add(followingMonday(day),name+' (additional day)');
    }
    add([0,6].includes(weekday(australia)) ? followingMonday(australia) : australia,'Australia Day');
    add(dates.shiftDate(followingMonday(year+'-03-01'),7),'Adelaide Cup Day');
    const easter = easterSunday(year);
    ['Good Friday','Easter Saturday','Easter Sunday','Easter Monday'].forEach((name,i)=>add(dates.shiftDate(easter,i-2),name));
    add(year+'-04-25','ANZAC Day');
    add(dates.shiftDate(followingMonday(year+'-06-01'),7),'King’s Birthday');
    add(followingMonday(year+'-10-01'),'Labour Day');
    add(proclamation,'Proclamation Day holiday');
    const extra = {6:2,0:2,1:1}[weekday(proclamation)];
    if (extra) add(dates.shiftDate(proclamation,extra),'Proclamation Day holiday (additional day)');
    add(year+'-12-24','Christmas Eve',19*60);
    add(year+'-12-31','New Year’s Eve',19*60);
    calendars.set(year,result);
    return result;
  }

  function onDate(date) {
    if (!dates.validDate(date) || date < '2024-01-01') return null;
    return calendar(Number(date.slice(0,4))).get(date) || null;
  }

  function coverage(date,start,end) {
    const result = {minutes:0, total:0, names:[]};
    if (!dates.validDate(date) || !clock.test(start) || !clock.test(end) || start===end) return result;
    const first = minutes(start), last = minutes(end);
    result.total = (last-first+1440)%1440;
    function count(day,from,to) {
      const holiday = onDate(day);
      if (!holiday) return;
      const overlap = to-Math.max(from,holiday.from);
      if (overlap>0) {
        result.minutes += overlap;
        result.names.push(holiday.name);
      }
    }
    count(date,first,last>first ? last : 1440);
    if (last<first && last>0) count(dates.shiftDate(date,1),0,last);
    return result;
  }

  return {onDate,coverage};
})();
if (typeof module !== 'undefined' && module.exports) module.exports=MitoSAHolidays;
