'use strict';

// Legacy lists have no IDs. Include the occurrence number so identical purchases
// on the same day survive import, and importing the same list again is idempotent.
function legacyId(kind, value, occurrences) {
  const count = (occurrences.get(value) || 0) + 1;
  occurrences.set(value,count);
  return 'import-' + kind + '-' + encodeURIComponent(value) + '-' + count;
}

function legacyExpenseKey(row) {
  return JSON.stringify({id:'', item:row.item, amount:row.amount, date:row.date});
}

// Older Mito versions included the inferred category in an imported expense's ID.
// Read its original fields so a new suggestion or a later edit cannot duplicate it.
function previousLegacyExpenseCounts(rows) {
  const counts = new Map();
  for (const row of rows) {
    const match = /^import-expenses-(.+)-\d+$/.exec(row.id);
    if (!match) continue;
    try {
      const source = JSON.parse(decodeURIComponent(match[1]));
      if (!source || !Object.hasOwn(source,'category')) continue;
      const key = legacyExpenseKey(source);
      counts.set(key,(counts.get(key) || 0) + 1);
    } catch {
      // A supplied ID can start with the same prefix as a generated ID.
    }
  }
  return counts;
}

function mergeImportedData(data) {
  const normalizers = {
    expenses: normalizeExpense, income: normalizeIncome, work: normalizeWork,
    shifts: MitoCalendar.normalizeShift, workplaces: MitoCalendar.normalizeWorkplace
  };
  const updated = {};
  for (const [collection, normalize] of Object.entries(normalizers)) {
    if (!Array.isArray(data[collection])) continue;
    const occurrences = new Map();
    const merged = new Map(state[collection].map(row => [String(row.id), row]));
    const previous = collection === 'expenses' ? previousLegacyExpenseCounts(state.expenses) : null;
    data[collection].forEach((value, index) => {
      const row = normalize(value);
      if (!row) throw Error(`Check ${collection} record ${index+1}. One or more fields are invalid.`);
      if (!value.id) {
        const key = previous ? legacyExpenseKey(row) : JSON.stringify({...row,id:''});
        row.id = legacyId(collection,key,occurrences);
        if (merged.has(row.id)) return;
        const matches = previous?.get(key) || 0;
        if (matches) {
          previous.set(key,matches-1);
          return;
        }
      }
      merged.set(row.id, row);
    });
    updated[collection] = [...merged.values()];
  }
  if (validISO(data.fortnightStart)) updated.fortnightStart = data.fortnightStart;
  if (['dark','light'].includes(data.theme)) updated.theme = data.theme;
  for (const key of ['hourLimit','expenseThreshold','incomeThreshold','singleExpenseThreshold']) {
    const value = Number(data[key]);
    if (data[key] != null && data[key] !== '' && Number.isFinite(value) && (key==='hourLimit' ? value>0 : value>=0)) updated[key] = value;
  }
  if (Array.isArray(data.customCategories)) updated.customCategories = normalizeCategories([...state.customCategories,...data.customCategories]);
  if (data.palette !== undefined) setDevicePalette(data.palette);
  Object.assign(state,updated);
  MitoCalendar.reconcile(state);
  refreshSettings();
}

function importJsonText(raw) {
  const parsed = JSON.parse(raw.replace(/^\uFEFF/,'').trim());
  let data = parsed?.state ?? parsed?.data ?? parsed?.backup ?? parsed;
  if (Array.isArray(data)) data = {expenses:data};
  if (!data || typeof data !== 'object') throw Error('Choose a Mito JSON backup.');
  const mapped = {
    expenses: data.expenses ?? data.expense, income: data.income ?? data.incomes,
    work: data.work ?? data.workLogs ?? data.hours, workplaces:data.workplaces, shifts:data.shifts,
    ...data.settings,
    customCategories: data.customCategories ?? data.categories,
    theme: data.theme ?? data.settings?.theme,
    palette: data.palette ?? data.settings?.palette,
    fortnightStart: data.fortnightStart ?? data.fortnight_anchor ?? data.settings?.fortnightStart,
    hourLimit: data.hourLimit ?? data.workHourLimit ?? data.settings?.hourLimit,
    expenseThreshold: data.expenseThreshold ?? data.monthlyExpenseThreshold ?? data.settings?.expenseThreshold,
    incomeThreshold: data.incomeThreshold ?? data.monthlyIncomeThreshold ?? data.settings?.incomeThreshold,
    singleExpenseThreshold: data.singleExpenseThreshold ?? data.extravagantPurchaseThreshold ?? data.settings?.singleExpenseThreshold
  };
  if (!['expenses','work','income','workplaces','shifts','customCategories'].some(key=>Array.isArray(mapped[key])) && !mapped.theme && !mapped.fortnightStart) {
    throw Error('No compatible Mito records were found.');
  }
  mergeImportedData(mapped);
}

async function importSpreadsheet(file) {
  const xlsx = await ensureXLSX();
  const csv = file.name.toLowerCase().endsWith('.csv');
  // Preserve literal dates/IDs in CSV. Excel date cells use the workbook's date system.
  const book = xlsx.read(await file.arrayBuffer(), {type:'array',raw:true,cellDates:true});
  const data = {};
  const add = (kind,values) => {
    const date = values.date instanceof Date ? `${values.date.getFullYear()}-${String(values.date.getMonth()+1).padStart(2,'0')}-${String(values.date.getDate()).padStart(2,'0')}` : values.date;
    const row = {id:values.id, date, item:values.item ?? values.name ?? values.item_or_place,
      category:values.category, amount:values.amount ?? values.value ?? values.amount_or_hours,
      hours:values.hours ?? values.amount ?? values.amount_or_hours, place:values.place ?? values.item ?? values.item_or_place};
    if (!data[kind]) data[kind] = [];
    data[kind].push(row);
  };
  for (const sheet of book.SheetNames) {
    const name = sheet.toLowerCase().trim();
    const rows = xlsx.utils.sheet_to_json(book.Sheets[sheet],{defval:''});
    if (name==='settings' && rows[0]) {
      const settings = Object.fromEntries(Object.entries(rows[0]).map(([key,value])=>[key.toLowerCase(),value]));
      for (const key of ['theme','hourLimit','fortnightStart','expenseThreshold','incomeThreshold','singleExpenseThreshold']) {
        if (settings[key.toLowerCase()] !== undefined) data[key]=settings[key.toLowerCase()];
      }
      continue;
    }
    if (!csv && !['expenses','income','work'].includes(name)) continue;
    for (const row of rows) {
      const values = Object.fromEntries(Object.entries(row).map(([key,value])=>[key.trim().toLowerCase(),value]));
      const type = String(values.type ?? 'expense').toLowerCase().trim();
      const kind = csv ? ({expense:'expenses',expenses:'expenses',income:'income',work:'work'})[type] : name;
      if (!kind) throw Error('Check the entry type in the CSV file.');
      add(kind,values);
    }
  }
  if (!Object.keys(data).length) throw Error('No expense, income or work records were found in the file.');
  mergeImportedData(data);
}
