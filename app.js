const KEY='hishebi_simple_v32';
const currencyFormat = new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD',currencyDisplay:'narrowSymbol'});
const state=loadState();
let activeTab='expense';
let fortnightOffset=0;
let ledgerMonth=null;
let searchQuery='';

const el={
  spentCard:gid('spentCard'), incomeCard:gid('incomeCard'), netCard:gid('netCard'),
  quickEntry:gid('quickEntry'), smartHint:gid('smartHint'), expenseList:gid('expenseList'), incomeList:gid('incomeList'), workList:gid('workList'),
  settingsBg:gid('settingsBg'), fortnightStart:gid('fortnightStart'), hourLimit:gid('hourLimit'), importFileName:gid('importFileName'),
  fortnightLabel:gid('fortnightLabel'), hoursTotalLabel:gid('hoursTotalLabel'), workAlert:gid('workAlert'),
  editBg:gid('editBg'), editForm:gid('editForm'),
  expenseCategorySummary:gid('expenseSummaryBox'), expenseThreshold:gid('expenseThreshold'), incomeThreshold:gid('incomeThreshold'), singleExpenseThreshold:gid('singleExpenseThreshold'), searchInputInline:gid('searchInputInline'), searchScopeInline:gid('searchScopeInline'), reportBg:gid('reportBg'), reportMode:gid('reportMode'), reportMonth:gid('reportMonth'), reportYear:gid('reportYear'), reportCategory:gid('reportCategory'), reportTotal:gid('reportTotal'), reportCount:gid('reportCount'), reportBreakdown:gid('reportBreakdown'), categoryListBox:gid('categoryListBox'), newCategoryName:gid('newCategoryName'), backupText:gid('backupText'), mergeFromCategory:gid('mergeFromCategory'), mergeToCategory:gid('mergeToCategory'), categoryItemsSelect:gid('categoryItemsSelect'), categoryItemsBox:gid('categoryItemsBox')
};

init();

function init(){
  MitoCalendar.reconcile(state);
  refreshSettings();
  if(el.reportMonth) el.reportMonth.value=todayISO().slice(0,7);
  wire();
  setupInterface();
  setTab('expense');
  MitoSync.init({state, key: KEY, defaults: defaultState(), onRemote(){
    MitoCalendar.reconcile(state);
    refreshSettings();
    populateYearOptions();
    render();
  }});
}

function gid(id){return document.getElementById(id)}
function wire(){
  gid('addSmartBtn').addEventListener('click', addSmart);
  el.quickEntry.addEventListener('input', ()=>renderSmartHint());
  el.quickEntry.addEventListener('keydown', e=>{if(e.key==='Enter') addSmart();});
  document.querySelectorAll('.tab').forEach(btn=>btn.addEventListener('click',()=>setTab(btn.dataset.tab)));
  (gid('settingsBtn')||gid('openSettings'))?.addEventListener('click',()=>el.settingsBg.classList.add('show'));
  gid('closeSettings')?.addEventListener('click',()=>el.settingsBg.classList.remove('show'));
  el.settingsBg?.addEventListener('click',e=>{if(e.target===el.settingsBg) el.settingsBg.classList.remove('show');});
  gid('closeEdit')?.addEventListener('click',closeEdit);
  gid('reportBtn')?.addEventListener('click',()=>{el.reportMonth.value=shownMonth(); populateReportControls(); el.reportYear.value=shownMonth().slice(0,4); el.reportBg.classList.add('show'); renderReport();});
  gid('closeReport')?.addEventListener('click',()=>el.reportBg.classList.remove('show'));
  el.reportBg?.addEventListener('click',e=>{if(e.target===el.reportBg) el.reportBg.classList.remove('show');});
  el.editBg?.addEventListener('click',e=>{if(e.target===el.editBg) closeEdit();});
  (gid('themeToggleBtn')||gid('toggleThemeBtn'))?.addEventListener('click',()=>{ state.theme=state.theme==='light'?'dark':'light'; applyTheme(); afterChange(false); });
  el.fortnightStart.addEventListener('change',()=>{ if(validISO(el.fortnightStart.value)){state.fortnightStart=el.fortnightStart.value; fortnightOffset=0; afterChange(false);} });
  el.hourLimit.addEventListener('change',()=>{ const n=Number(el.hourLimit.value); state.hourLimit=n>0?n:48; el.hourLimit.value=String(state.hourLimit); afterChange(false); });
  el.expenseThreshold.addEventListener('change',()=>{ const n=Number(el.expenseThreshold.value); state.expenseThreshold=n>=0?n:1000; el.expenseThreshold.value=String(state.expenseThreshold); afterChange(false); });
  el.incomeThreshold.addEventListener('change',()=>{ const n=Number(el.incomeThreshold.value); state.incomeThreshold=n>=0?n:0; el.incomeThreshold.value=String(state.incomeThreshold); afterChange(false); });
  el.singleExpenseThreshold.addEventListener('change',()=>{ const n=Number(el.singleExpenseThreshold.value); state.singleExpenseThreshold=n>=0?n:100; el.singleExpenseThreshold.value=String(state.singleExpenseThreshold); afterChange(false); });
  const wireCollapse=(btnId, boxId)=>{ const btn=gid(btnId), box=gid(boxId); btn.setAttribute('aria-controls',boxId); const sync=()=>{ const open=box.classList.contains('open'); btn.textContent=open?'▴':'▾'; btn.setAttribute('aria-expanded',String(open)); }; sync(); btn.addEventListener('click',()=>{ box.classList.toggle('open'); sync(); }); };
  wireCollapse('toggleExpenseSummary','expenseSummaryBox');
  wireCollapse('toggleExpenseItems','expenseItemsBox');
  wireCollapse('toggleIncomeItems','incomeItemsBox');
  gid('prevLedgerMonth').addEventListener('click',()=>selectMonth(monthShift(shownMonth(),-1)));
  gid('nextLedgerMonth').addEventListener('click',()=>selectMonth(monthShift(shownMonth(),1)));
  gid('currentLedgerMonth').addEventListener('click',()=>selectMonth(null));
  gid('ledgerMonth').addEventListener('change',event=>selectMonth(event.target.value));
  gid('copyBackupBtn')?.addEventListener('click', copyBackup);
  gid('addCategoryBtn').addEventListener('click', addCategoryFromInput);
  gid('mergeCategoryBtn')?.addEventListener('click', mergeCategoriesFromControls);
  gid('exportJsonBtn')?.addEventListener('click', exportBackup);
  el.newCategoryName?.addEventListener('keydown',e=>{if(e.key==='Enter') addCategoryFromInput();});
  gid('chooseImportBtn').addEventListener('click',()=>gid('importFile').click());
  gid('importFile').addEventListener('change',()=>{const f=gid('importFile').files[0]; el.importFileName.textContent=f?f.name:'No file selected.';});
  gid('importBtn').addEventListener('click', importBackup);
  gid('importTextBtn')?.addEventListener('click', importFromTextBox);
  gid('prevFortnight').addEventListener('click',()=>{fortnightOffset--; render();});
  gid('nextFortnight').addEventListener('click',()=>{fortnightOffset++; render();});
  gid('thisFortnight').addEventListener('click',()=>{fortnightOffset=0; render();});
  gid('searchToggleBtn')?.addEventListener('click',()=>{ toggleInlineSearch(); });
  gid('searchCloseBtn')?.addEventListener('click',closeInlineSearch);
  el.searchInputInline?.addEventListener('input',()=>{searchQuery=(el.searchInputInline.value||'').trim().toLowerCase(); render();});
  el.searchScopeInline?.addEventListener('change',()=>render());
  el.reportMode?.addEventListener('change',()=>{toggleReportInputs(); renderReport();});
  el.reportMonth?.addEventListener('change',renderReport);
  el.reportYear?.addEventListener('change',renderReport);
  el.reportCategory?.addEventListener('change',renderReport);
  el.categoryItemsSelect?.addEventListener('change', renderCategoryItemsViewer);
}

function defaultCategoryList(){ return ['Groceries','Food','Car','Bills','Rent','Clothes','Other']; }
function defaultState(){return {expenses:[],income:[],work:[],workplaces:[],shifts:[],theme:'dark',fortnightStart:'2026-04-13',hourLimit:48,expenseThreshold:1000,incomeThreshold:0,singleExpenseThreshold:100,customCategories:defaultCategoryList()};}
function loadState(){
  try{ const raw=localStorage.getItem(KEY); if(!raw) return defaultState(); const p=JSON.parse(raw); return {
    expenses:Array.isArray(p.expenses)?p.expenses:[], income:Array.isArray(p.income)?p.income:[], work:Array.isArray(p.work)?p.work:[],
    workplaces:Array.isArray(p.workplaces)?p.workplaces.map(MitoCalendar.normalizeWorkplace).filter(Boolean):[],
    shifts:Array.isArray(p.shifts)?p.shifts.map(MitoCalendar.normalizeShift).filter(Boolean):[],
    theme:['dark','light'].includes(p.theme)?p.theme:'dark',
    fortnightStart:validISO(p.fortnightStart)?p.fortnightStart:'2026-04-13',
    hourLimit:Number(p.hourLimit)>0?Number(p.hourLimit):48,
    expenseThreshold:Number(p.expenseThreshold)>=0?Number(p.expenseThreshold):1000,
    incomeThreshold:Number(p.incomeThreshold)>=0?Number(p.incomeThreshold):0,
    singleExpenseThreshold:Number(p.singleExpenseThreshold)>=0?Number(p.singleExpenseThreshold):100,
    customCategories:normalizeCategories(Array.isArray(p.customCategories)?p.customCategories:defaultCategoryList())
  }; } catch (error) {
    const main=gid('mainContent');
    main.innerHTML='<h1>Mito</h1><h2>Saved data could not be opened</h2><p>Keep this browser storage intact. Download the original data for recovery.</p><button class="enterBtn" id="recoverData">Download original data</button>';
    document.querySelector('nav').hidden=true;
    gid('recoverData').onclick=()=>{try { downloadBlob('mito-recovery.txt', new Blob([localStorage.getItem(KEY)||''],{type:'text/plain'})); } catch { alert('Browser storage is unavailable. Check your site permissions.'); }};
    throw error;
  }
}
function normalizeCategories(list){ const merged=(list||[]).map(x=>String(x||'').trim()).filter(Boolean); return [...new Set(merged)]; }
function saveState(){ MitoSync.save(); }
function afterChange(closeSettingsToo){
  try { saveState(); } catch (error) {
    alert('This change could not be saved on this device. Download a backup from Settings before closing Mito. '+error.message);
  }
  populateYearOptions(); render();
  if(closeSettingsToo) el.settingsBg.classList.remove('show');
}


function toggleInlineSearch(force){
  const box=gid('searchInline');
  if(!box) return;
  const open = (typeof force==='boolean') ? force : !box.classList.contains('open');
  box.classList.toggle('open', open);
  box.hidden=!open;
  gid('searchToggleBtn').setAttribute('aria-expanded',String(open));
  if(open){
    setTimeout(()=>el.searchInputInline?.focus(),10);
  }else{
    if(el.searchInputInline) el.searchInputInline.value='';
    searchQuery='';
    render();
  }
}
function closeInlineSearch(){ toggleInlineSearch(false); }
function addCategoryFromInput(){
  if(!el.newCategoryName?.value.trim()) return;
  const name=tidyCategory(el.newCategoryName?.value||'');
  if(!name) return;
  state.customCategories=normalizeCategories([...(state.customCategories||[]),name]);
  if(el.newCategoryName) el.newCategoryName.value='';
  afterChange(false);
}
function renameCategory(oldName,newName){
  if(!String(newName).trim()) return;
  const next=tidyCategory(newName);
  if(!next) return;
  state.customCategories=normalizeCategories((state.customCategories||[]).map(x=>x===oldName?next:x));
  state.expenses=state.expenses.map(x=>({...x, category:(x.category===oldName?next:x.category)}));
  afterChange(false);
}
function deleteCategory(name){
  if(state.expenses.some(row=>row.category===name)){
    alert('This category still has expenses. Merge it into another category first.');
    return;
  }
  state.customCategories=(state.customCategories||[]).filter(x=>x!==name);
  afterChange(false);
}
function populateReportControls(){
  if(el.reportCategory){
    const cats=normalizeCategories(state.expenses.map(x=>x.category).concat(state.customCategories||[]));
    const previous=el.reportCategory.value;
    el.reportCategory.innerHTML='<option value="__all__">All categories</option>'+cats.map(c=>`<option value="${attr(c)}">${esc(c)}</option>`).join('');
    el.reportCategory.value=cats.includes(previous) ? previous : '__all__';
  }
  populateYearOptions();
  toggleReportInputs();
}
function toggleReportInputs(){
  const mode=el.reportMode?.value||'month';
  gid('reportMonth').closest('.field').style.display=(mode==='month')?'block':'none';
  gid('reportYear').closest('.field').style.display=(mode==='year')?'block':'none';
}
function reportPeriod(){
  const mode=el.reportMode?.value||'month';
  if(mode==='month') return el.reportMonth.value || shownMonth();
  if(mode==='year') return el.reportYear.value || shownMonth().slice(0,4);
  return '';
}
function renderReport(){
  if(!el.reportBg || !el.reportBg.classList.contains('show')) return;
  const period=reportPeriod();
  const balances=MitoLedger.balances(state.expenses,state.income,period);
  const category=el.reportCategory.value;
  const rows=state.expenses.filter(x=>x.date.startsWith(period) && (category==='__all__' || (x.category||'Other')===category));
  gid('reportReceived').textContent=money(balances.received);
  gid('reportClosing').textContent=money(balances.closing);
  el.reportTotal.textContent=money(sum(rows.map(x=>x.amount)));
  el.reportCount.textContent=String(rows.length);
  const breakdown=Object.entries(rows.reduce((a,x)=>{const c=x.category||'Other'; a[c]=(a[c]||0)+Number(x.amount||0); return a;},Object.create(null))).sort((a,b)=>b[1]-a[1]);
  el.reportBreakdown.innerHTML=breakdown.length ? breakdown.map(([c,t])=>`<div class="item"><div class="itemMain"><div class="itemTitle">${esc(c)}</div></div><div class="itemValue">${esc(money(t))}</div></div>`).join('') : '<div class="empty">No matching expenses.</div>';
}

function applyTheme(){
  document.body.classList.remove('light','dark');
  document.body.classList.add(state.theme==='light' ? 'light' : 'dark');
  const btn = gid('themeToggleBtn') || gid('toggleThemeBtn');
  if(btn){
    btn.textContent = state.theme==='light' ? 'Use dark theme' : 'Use light theme';
    document.querySelector('meta[name="theme-color"]').content=state.theme==='light'?'#f3f5f0':'#132421';
  }
}
function setTab(tab){
  activeTab=tab;
  document.body.dataset.view=tab;
  for(const button of document.querySelectorAll('.tab')){
    const active=button.dataset.tab===tab;
    button.classList.toggle('active',active);
    if(active) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
    gid(button.dataset.tab+'Panel').classList.toggle('hidden',!active);
  }
  if(tab==='calendar' && !gid('searchInline').hidden) closeInlineSearch();
  updateEntryHeading();
  render();
}

function parseSmartInput(raw){
  const text=(raw||'').trim();
  if(!text) return null;
  const tokens=text.split(/\s+/);
  const first=(tokens[0]||'').toLowerCase();
  const incomeWords=['income','salary','pay','earned','wage'];
  const workWords=['work','worked','hours','shift'];

  if(incomeWords.includes(first)){
    const rest=tokens.slice(1);
    const idx=rest.findIndex(t=>/^[-+]?\d+(?:\.\d+)?$/.test(t));
    if(idx<0) return {type:'income', error:'Type income like income 100 uber'};
    const amount=Number(rest[idx]);
    const label=[...rest.slice(0,idx),...rest.slice(idx+1)].join(' ').trim() || 'Income';
    return {type:'income', amount, label};
  }

  if(workWords.includes(first)){
    const rest=tokens.slice(1);
    const idx=rest.findIndex(t=>/^[-+]?\d+(?:\.\d+)?$/.test(t));
    if(idx<0) return {type:'work', error:'Type work like work 7.5 uber'};
    const hours=Number(rest[idx]);
    const place=[...rest.slice(0,idx),...rest.slice(idx+1)].join(' ').trim();
    return {type:'work', hours, place};
  }

  const match=text.match(/(.+?)\s+([-+]?\d+(?:\.\d+)?)$/);
  if(!match) return {type:'expense', error:'Type expense like pizza 40'};
  const before=match[1].trim();
  const amount=Number(match[2]);
  if(!before) return {type:'expense', error:'Type expense like pizza 40'};
  const parts=before.split(/\s+/);
  if(parts.length>=2){
    const category=tidyCategory(parts[0]);
    const item=parts.slice(1).join(' ').trim();
    return {type:'expense', item:item || category, amount, category, explicitCategory:true};
  }
  const item=before;
  return {type:'expense', item, amount, category:categoryFor(item), explicitCategory:false};
}

function addSmart(){
  const parsed=parseSmartInput(el.quickEntry.value);
  if(!parsed || parsed.error){ renderSmartHint(parsed?.error); return; }
  const value = parsed.type==='work' ? parsed.hours : parsed.amount;
  if(!Number.isFinite(value) || (parsed.type==='work' && value<=0)){ renderSmartHint('Enter a valid amount or a positive number of hours.'); return; }
  if(parsed.type==='expense'){
    let chosenCat = parsed.category || 'Other';
    if(parsed.explicitCategory && chosenCat){
      state.customCategories=normalizeCategories([...(state.customCategories||[]), chosenCat]);
    }
    state.expenses.unshift({id:uid(), item:parsed.item, amount:parsed.amount, date:todayISO(), category:chosenCat});
  } else if(parsed.type==='income'){
    state.income.unshift({id:uid(), item:parsed.label, amount:parsed.amount, date:todayISO()});
  } else if(parsed.type==='work'){
    state.work.unshift({id:uid(), place:parsed.place, hours:parsed.hours, date:todayISO()});
  }
  el.quickEntry.value='';
  renderSmartHint();
  afterChange(false);
}

function categoryFor(item){
  const t=String(item||'').toLowerCase();
  if (/(beef|chicken|meat|lamb|groc|grocer|rice|onion|dal|veg|vegetable|fruit|milk|egg|oil|fish|salt|spice)/.test(t)) return 'Groceries';
  if (/(pizza|burger|mcd|kfc|junk|cake|coke|juice|drink|biriyani|nehari|roti|food|ramen|haleem|tehari|biryani|cookies?)/.test(t)) return 'Food';
  if (/(fuel|rego|car|uber|bus|metro|parking|tyre|service|buscard|metropass)/.test(t)) return 'Car';
  if (/(chatgpt|gpt|icloud|netflix|spotify|phone|bill|internet|gas|electricity|intbill|phoneplan|belong)/.test(t)) return 'Bills';
  if (/(rent|bond)/.test(t)) return 'Rent';
  if (/(shirt|jeans|shoes|pant|tshirt|clothes|jacket)/.test(t)) return 'Clothes';
  return 'Other';
}

function renderSmartHint(msg){
  if(msg){ el.smartHint.textContent=msg; return; }
  const parsed=parseSmartInput(el.quickEntry.value);
  if(!parsed){ el.smartHint.innerHTML='Expense: <b>pizza 40</b> • Income: <b>income 100 uber</b> • Work: <b>work 7.5 uber</b> • Own category: <b>charity car 40</b>'; return; }
  if(parsed.error){ el.smartHint.textContent=parsed.error; return; }
  if(parsed.type==='expense') el.smartHint.textContent=`Expense • ${parsed.item} • ${money(parsed.amount)} • Category: ${parsed.category || 'Other'}`;
  if(parsed.type==='income') el.smartHint.textContent=`Income • ${parsed.label} • ${money(parsed.amount)}`;
  if(parsed.type==='work') el.smartHint.textContent=`Work • ${parsed.place || 'No place'} • ${parsed.hours.toFixed(1)} hrs`;
}


function filteredRowsForSearch(type, periodRows, periodStart){
  let rows=periodRows;
  if(searchQuery){
    const scope=el.searchScopeInline.value;
    const all=state[type];
    if(scope==='all') rows=all;
    if(scope==='current_month') rows=all.filter(x=>x.date.startsWith(todayISO().slice(0,7)));
    if(scope==='shown_year') rows=all.filter(x=>x.date.startsWith(periodStart.slice(0,4)));
    rows=applySearch(rows,type);
  }
  return [...rows].sort(byDateDesc);
}

function listPeriodLabel(title,defaultLabel,periodStart){
  if(!searchQuery) return title+' · '+defaultLabel;
  const scope=el.searchScopeInline.value;
  let label=defaultLabel;
  if(scope==='all') label='All dates';
  if(scope==='current_month') label=monthLabel(todayISO().slice(0,7));
  if(scope==='shown_year') label=periodStart.slice(0,4);
  return 'Search results · '+label;
}

function render(){
  const ym=shownMonth();
  const monthName=monthLabel(ym);
  const {opening,spent,received,closing}=MitoLedger.balances(state.expenses,state.income,ym);
  const currentRange=fortnightRangeFor(shiftDate(todayISO(), fortnightOffset*14),state.fortnightStart);
  const hours=MitoLedger.workSummary(state.work,currentRange);
  const expenseRows=filteredRowsForSearch('expenses',state.expenses.filter(x=>x.date.startsWith(ym)),ym);
  const incomeRows=filteredRowsForSearch('income',state.income.filter(x=>x.date.startsWith(ym)),ym);
  const workRows=filteredRowsForSearch('work',hours.rows,currentRange.start);
  gid('ledgerMonth').value=ym;
  gid('overviewTitle').textContent=monthName;
  gid('openingCard').textContent=money(opening);
  el.spentCard.textContent=money(spent);
  el.incomeCard.textContent=money(received);
  el.netCard.textContent=money(closing);
  const expenseLimit=Number(state.expenseThreshold ?? 1000);
  el.spentCard.classList.toggle('spentOver',spent>expenseLimit);
  el.spentCard.classList.toggle('spentSafe',spent<=expenseLimit);
  el.incomeCard.classList.toggle('incomeGood',received>=state.incomeThreshold);
  el.incomeCard.classList.toggle('incomeLow',received<state.incomeThreshold);
  el.netCard.classList.toggle('netPositive',closing>=0);
  el.netCard.classList.toggle('netNegative',closing<0);
  gid('expensePeriodLabel').textContent=listPeriodLabel('Entries',monthName,ym);
  gid('incomePeriodLabel').textContent=listPeriodLabel('Receipts',monthName,ym);

  const rangeLabel=(start,end)=>humanDatePlain(start)+' – '+humanDatePlain(end);
  const formatHours=value=>Number(value.toFixed(2)).toString();
  const dates=rangeLabel(currentRange.start,currentRange.end);
  el.fortnightLabel.textContent=dates;
  el.hoursTotalLabel.textContent=formatHours(hours.total)+' confirmed hours';
  const weekRow=(title,start,end,total)=>`<div class="item"><div class="itemMain"><div class="itemTitle">${title}</div><div class="itemMeta">${rangeLabel(start,end)}</div></div><strong>${formatHours(total)} h</strong></div>`;
  gid('weeklyHours').innerHTML=weekRow('Week 1',currentRange.start,shiftDate(currentRange.start,6),hours.first)
    +weekRow('Week 2',shiftDate(currentRange.start,7),currentRange.end,hours.second);
  const remaining=state.hourLimit-hours.total;
  el.workAlert.textContent=remaining<0 ? `${formatHours(-remaining)} h above your ${state.hourLimit} h fortnight limit.` : `${formatHours(remaining)} h remaining of your ${state.hourLimit} h fortnight limit.`;
  el.workAlert.classList.toggle('overLimit',remaining<0);
  gid('workListPeriod').textContent=listPeriodLabel('Work entries',dates,currentRange.start);
  renderCategorySummary(categorySummaryFor(ym),ym);
  renderReport();
  renderCategoryEditor();
  populateCategoryToolSelects();
  renderList(el.expenseList, expenseRows, 'expenses');
  renderList(el.incomeList, incomeRows, 'income');
  renderList(el.workList, workRows, 'work');
  if(activeTab==='calendar') MitoCalendar.render();
  renderSmartHint();
}

function buildBackupObject(){
  return {
    version:'mito-v37',
    exportedAt:new Date().toISOString(),
    state:{
      expenses:state.expenses,
      income:state.income,
      work:state.work,
      shifts:state.shifts,
      workplaces:state.workplaces,
      theme:state.theme,
      fortnightStart:state.fortnightStart,
      hourLimit:state.hourLimit,
      expenseThreshold:state.expenseThreshold,
      incomeThreshold:state.incomeThreshold,
      singleExpenseThreshold:state.singleExpenseThreshold,
      customCategories:state.customCategories
    }
  };
}

function refreshBackupText(){
  if(el.backupText) el.backupText.value = JSON.stringify(buildBackupObject(), null, 2);
}

function downloadBlob(filename, blob){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  try{
    a.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, view:window}));
  }catch(e){
    a.click();
  }
  setTimeout(()=>{ URL.revokeObjectURL(url); a.remove(); }, 4000);
  return true;
}

function exportBackup(){
  const payload = JSON.stringify(buildBackupObject(), null, 2);
  if(el.backupText){
    el.backupText.value = payload;
    el.backupText.focus();
    el.backupText.select();
  }
}

async function copyBackup(){
  refreshBackupText();
  const payload = el.backupText ? el.backupText.value : JSON.stringify(buildBackupObject(), null, 2);
  try{
    await navigator.clipboard.writeText(payload);
    alert('Backup copied.');
  }catch(e){
    if(el.backupText){
      el.backupText.focus();
      el.backupText.select();
    }
    alert('Backup text selected. Copy it manually.');
  }
}

function readFileAsText(file){
  return new Promise((resolve, reject)=>{
    try{
      if(!file) return reject(new Error('No file selected.'));
      if(typeof file.text === 'function'){
        file.text().then(resolve).catch(()=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(String(reader.result||''));
          reader.onerror=()=>reject(new Error('Could not read file.'));
          reader.readAsText(file);
        });
      }else{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result||''));
        reader.onerror=()=>reject(new Error('Could not read file.'));
        reader.readAsText(file);
      }
    }catch(err){ reject(err); }
  });
}

function importFromTextBox(){
  const raw = String(el.backupText?.value || '').trim();
  if(!raw){ alert('Paste JSON or text first.'); return; }
  try{
    if(raw.startsWith('{') || raw.startsWith('[')) importJsonText(raw);
    else importTextData(raw);
    afterChange(true);
    alert('Imported from text.');
  }catch(err){
    alert('Import failed: ' + (err && err.message ? err.message : err));
  }
}

async function importBackup(){
  const input=gid('importFile');
  const file=input && input.files ? input.files[0] : null;
  if(!file){ alert('Choose a file first.'); return; }
  try{
    const name=(file.name||'').toLowerCase();
    if(name.endsWith('.json')){
      const raw=await readFileAsText(file);
      importJsonText(raw);
    }else if(name.endsWith('.txt')){
      const raw=await readFileAsText(file);
      importTextData(raw);
    }else if(name.endsWith('.xlsx') || name.endsWith('.xls') || name.endsWith('.csv')){
      await importSpreadsheet(file);
    }else{
      throw new Error('Unsupported file type. Choose JSON, text, CSV, or Excel.');
    }
    input.value='';
    el.importFileName.textContent='No file selected.';
    afterChange(true);
    alert('Import complete.');
  }catch(err){
    console.error(err);
    alert('Import failed: ' + (err && err.message ? err.message : 'Please check the file format.'));
  }
}

function importTextData(raw){
  const trimmed=String(raw||'').trim();
  if(!trimmed) throw Error('The file is empty.');
  if(trimmed.startsWith('{') || trimmed.startsWith('[')){ importJsonText(trimmed); return; }
  const lines=trimmed.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const expenses=[];
  const monthMap={jan:'01',feb:'02',fev:'02',mar:'03',apr:'04',may:'05',jun:'06',june:'06',jul:'07',july:'07',aug:'08',sep:'09',sept:'09',oct:'10',nov:'11',dec:'12'};
  let inferredYear=new Date().getFullYear();
  const lineDate=/^([A-Za-z]+)\s+(\d{1,2})\s+(.*)$/;
  for(const line of lines){
    if(/^=+$/.test(line)) continue;
    const m=line.match(lineDate);
    if(!m) continue;
    const mon=monthMap[m[1].toLowerCase().slice(0,4)] || monthMap[m[1].toLowerCase().slice(0,3)];
    if(!mon) continue;
    const day=String(Number(m[2])).padStart(2,'0');
    let rest=m[3].trim();
    const date=`${inferredYear}-${mon}-${day}`;
    const tokens=rest.split(/\s+/);
    let current=[];
    for(const tok of tokens){
      if(/^-?\d+(?:\.\d+)?(?:\+\d+(?:\.\d+)?)*$/.test(tok)){
        const amount=tok.split('+').reduce((a,b)=>a+Number(b||0),0);
        const item=current.join(' ').trim();
        if(item) expenses.push({item, amount, date, category:categoryFor(item)});
        current=[];
      }else{
        current.push(tok.replace(/,+$/,''));
      }
    }
  }
  if(!expenses.length) throw Error('No importable lines found. Use a dated list such as “Jan 4 groceries 20”.');
  mergeImportedData({expenses});
}

function validISO(s){
  return MitoLedger.validDate(s);
}

function normalizeDateValue(v){
  if(!v) return '';
  if(typeof v==='number'){
    const base=new Date(Date.UTC(1899,11,30));
    base.setUTCDate(base.getUTCDate()+Number(v));
    return `${base.getUTCFullYear()}-${String(base.getUTCMonth()+1).padStart(2,'0')}-${String(base.getUTCDate()).padStart(2,'0')}`;
  }
  const s=String(v).trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(s)) return validISO(s) ? s : '';
  const m=s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})$/);
  if(m){
    const d=String(Number(m[1])).padStart(2,'0');
    const mo=String(Number(m[2])).padStart(2,'0');
    let y=String(m[3]);
    if(y.length===2) y='20'+y;
    const iso=`${y}-${mo}-${d}`;
    return validISO(iso) ? iso : '';
  }
  const dt=new Date(s);
  if(!isNaN(dt)) return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  return '';
}

function normalizeExpense(x){
  const item=String(x?.item||'').trim();
  const amount=Number(x?.amount);
  const date=normalizeDateValue(x?.date);
  if(!item || x.amount == null || x.amount === '' || !isFinite(amount) || !validISO(date)) return null;
  return {id:String(x?.id||uid()), item, amount, date, category:tidyCategory(x?.category || categoryFor(item))};
}
function normalizeIncome(x){
  const amount=Number(x?.amount);
  const date=normalizeDateValue(x?.date);
  if(x?.amount == null || x.amount === '' || !isFinite(amount) || !validISO(date)) return null;
  return {id:String(x?.id||uid()), ...(x.shiftId ? {shiftId:String(x.shiftId)} : {}), item:String(x?.item||'Income').trim()||'Income', amount, date};
}
function normalizeWork(x){
  const hours=Number(x?.hours);
  const date=normalizeDateValue(x?.date);
  if(x?.hours == null || x.hours === '' || !isFinite(hours) || !validISO(date)) return null;
  return {id:String(x?.id||uid()), ...(x.shiftId ? {shiftId:String(x.shiftId)} : {}), hours, date, place:String(x?.place||'').trim()};
}

function ensureXLSX(){
  if(window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve,reject)=>{
    const s=document.createElement('script');
    s.src='vendor/xlsx.full.min.js';
    s.onload=()=>resolve(window.XLSX);
    s.onerror=()=>reject(new Error('Could not load Excel reader'));
    document.head.appendChild(s);
  });
}


function monthLabel(ym){ const [y,m]=ym.split('-'); const names=['January','February','March','April','May','June','July','August','September','October','November','December']; return `${names[Number(m)-1]} ${y}`; }
function shownMonth(){return ledgerMonth || todayISO().slice(0,7);}
function selectMonth(ym){
  if(!ym) ledgerMonth=null;
  else if(validISO(ym+'-01') && ym>='0001-01') ledgerMonth=ym;
  render();
}
function monthShift(ym, offset){
  const [year,month]=ym.split('-').map(Number);
  const index=year*12+month-1+offset;
  return String(Math.floor(index/12)).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0');
}
function applySearch(items,type){
  const q=(searchQuery||'').trim().toLowerCase();
  if(!q) return items;
  return items.filter(x=>{
    const hay = type==='expenses'
      ? `${x.item||''} ${x.category||''} ${x.amount||''} ${x.date||''}`
      : type==='income'
      ? `${x.item||''} ${x.amount||''} ${x.date||''}`
      : `${x.place||''} ${x.date||''} ${x.hours||''}`;
    return hay.toLowerCase().includes(q);
  });
}


function populateCategoryToolSelects(){
  const cats=normalizeCategories(state.expenses.map(x=>x.category).concat(state.customCategories||[]));
  const opts=cats.map(cat=>`<option value="${attr(cat)}">${esc(cat)}</option>`).join('');
  const previous=[el.mergeFromCategory?.value,el.mergeToCategory?.value,el.categoryItemsSelect?.value];
  if(el.mergeFromCategory) el.mergeFromCategory.innerHTML=opts;
  if(el.mergeToCategory) el.mergeToCategory.innerHTML=opts;
  if(el.categoryItemsSelect) el.categoryItemsSelect.innerHTML=opts;
  [el.mergeFromCategory,el.mergeToCategory,el.categoryItemsSelect].forEach((select,i)=>{
    if(select) select.value=cats.includes(previous[i]) ? previous[i] : (cats[i===1 && cats.length>1?1:0] || '');
  });

  renderCategoryItemsViewer();
}

function mergeCategoriesFromControls(){
  const mergeIn=tidyCategory(el.mergeFromCategory?.value||'');
  const keep=tidyCategory(el.mergeToCategory?.value||'');
  if(!keep || !mergeIn || keep===mergeIn) return;
  state.expenses=state.expenses.map(x=>({ ...x, category: tidyCategory(x.category||'Other')===mergeIn ? keep : x.category }));
  const currentCats=normalizeCategories(state.expenses.map(x=>x.category).concat(state.customCategories||[]));
  state.customCategories=normalizeCategories(currentCats.filter(c=>c!==mergeIn).concat([keep]));
  afterChange(false);
}

function renderCategoryItemsViewer(){
  if(!el.categoryItemsBox) return;
  const cat=tidyCategory(el.categoryItemsSelect?.value || '');
  if(!cat){ el.categoryItemsBox.innerHTML='<div class="empty">No category selected.</div>'; return; }
  const rows=state.expenses.filter(x=>tidyCategory(x.category||'Other')===cat);
  if(!rows.length){ el.categoryItemsBox.innerHTML='<div class="empty">No items in this category yet.</div>'; return; }
  const grouped=Object.create(null);
  rows.forEach(x=>{ const key=String(x.item||'Unknown').trim()||'Unknown'; const g=grouped[key]||(grouped[key]={count:0,total:0}); g.count++; g.total+=Number(x.amount||0); });
  const items=Object.entries(grouped).sort((a,b)=>b[1].total-a[1].total);
  el.categoryItemsBox.innerHTML=items.map(([name,info])=>`<div class="item"><div class="itemMain"><div class="itemTitle">${esc(name)}</div><div class="itemMeta">${info.count} entr${info.count===1?'y':'ies'}</div></div><div class="itemValue">${esc(money(info.total))}</div></div>`).join('');
}

function renderCategoryEditor(){
  if(!el.categoryListBox) return;
  const cats=normalizeCategories(state.expenses.map(x=>x.category).concat(state.customCategories||[]));
  el.categoryListBox.innerHTML=cats.map(cat=>`<div class="catRow"><input aria-label="Category name" value="${attr(cat)}" data-cat-old="${attr(cat)}"><button class="miniBtn" data-cat-save="${attr(cat)}">Save</button><button class="miniBtn danger" data-cat-del="${attr(cat)}">Delete</button></div>`).join('') || '<div class="empty">No categories yet.</div>';
  el.categoryListBox.querySelectorAll('[data-cat-save]').forEach(btn=>btn.addEventListener('click',()=>{const inp=el.categoryListBox.querySelector(`input[data-cat-old="${CSS.escape(btn.dataset.catSave)}"]`); renameCategory(btn.dataset.catSave, inp?.value||btn.dataset.catSave);}));
  el.categoryListBox.querySelectorAll('[data-cat-del]').forEach(btn=>btn.addEventListener('click',()=>deleteCategory(btn.dataset.catDel)));
  renderCategoryItemsViewer();
}

function renderCategorySummary(items, ym){
  if(!items.length){ el.expenseCategorySummary.innerHTML=`<div class="empty">No expenses in ${esc(monthLabel(ym))}.</div>`; return; }
  el.expenseCategorySummary.innerHTML=items.map(([cat,total])=>`<div class="item"><div class="itemMain"><div class="itemTitle">${esc(cat)}</div><div class="itemMeta">${esc(monthLabel(ym))}</div></div><div class="itemValue">${esc(money(total))}</div></div>`).join('');
}
function renderList(container, items, type){
  if(!items.length){ container.innerHTML='<div class="empty">Nothing here yet.</div>'; return; }
  container.innerHTML=items.map(item=>rowHtml(item,type)).join('');
  container.querySelectorAll('[data-del]').forEach(btn=>btn.addEventListener('click',()=>deleteEntry(btn.dataset.type, btn.dataset.id)));
  container.querySelectorAll('[data-edit]').forEach(btn=>btn.addEventListener('click',()=>openEdit(btn.dataset.type, btn.dataset.id)));
}

function rowHtml(item,type){
  if(item.shiftId) return `<div class="item"><div class="itemMain"><div class="itemTitle">${esc(item.place || item.item)}</div><div class="itemMeta">${esc(humanDate(item.date))} · Shift</div></div><div class="rowBtns"><strong>${type==='income'?esc(money(item.amount)):esc(Number(item.hours.toFixed(2))+' h')}</strong><button class="rowBtn" data-edit data-type="${attr(type)}" data-id="${attr(item.id)}">View shift</button></div></div>`;
  if(type==='expenses') return `<div class="item"><div class="itemMain"><div class="itemTitle">${esc(item.item)}</div><div class="itemMeta"><span class="catBadge">${esc(item.category || 'Other')}</span>${esc(humanDate(item.date))}</div></div><div class="rowBtns"><div class="itemValueWrap">${Number(item.amount||0)>Number(state.singleExpenseThreshold??100) ? '<span class="largePurchase">Large</span>' : ''}<span class="itemValue">${esc(money(item.amount))}</span></div><button class="rowBtn" data-edit data-type="expenses" data-id="${attr(item.id)}">Edit</button><button class="rowBtn danger" data-del data-type="expenses" data-id="${attr(item.id)}">Delete</button></div></div>`;
  if(type==='income') return `<div class="item"><div class="itemMain"><div class="itemTitle">${esc(item.item||'Income')}</div><div class="itemMeta">${esc(humanDate(item.date))}</div></div><div class="rowBtns"><div class="itemValue">${esc(money(item.amount))}</div><button class="rowBtn" data-edit data-type="income" data-id="${attr(item.id)}">Edit</button><button class="rowBtn danger" data-del data-type="income" data-id="${attr(item.id)}">Delete</button></div></div>`;
  return `<div class="item"><div class="itemMain"><div class="itemTitle">${esc(item.place||'Work')}</div><div class="itemMeta">${esc(humanDate(item.date))}</div></div><div class="rowBtns"><div class="itemValue">${esc(Number(item.hours||0).toFixed(2))} h</div><button class="rowBtn" data-edit data-type="work" data-id="${attr(item.id)}">Edit</button><button class="rowBtn danger" data-del data-type="work" data-id="${attr(item.id)}">Delete</button></div></div>`;
}

function money(n){ return currencyFormat.format(Number(n||0)); }
function sum(arr){ return arr.reduce((a,b)=>a+Number(b||0),0); }
function byDateDesc(a,b){ return String(b.date).localeCompare(String(a.date)); }
function humanDate(iso){ const base=humanDatePlain(iso); const t=todayISO(); const y=shiftDate(t,-1); if(iso===t) return `Today • ${base}`; if(iso===y) return `Yesterday • ${base}`; return base; }
function humanDatePlain(iso){ return iso.split('-').reverse().join('-'); }
function titleCase(s){ return String(s||'').trim().replace(/[_-]+/g,' ').split(/\s+/).filter(Boolean).map(w=>w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()).join(' '); }
function esc(s){ return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function attr(s){ return esc(String(s)).replace(/"/g,'&quot;'); }

function uid(){ return crypto.randomUUID ? crypto.randomUUID() : 'id_' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
function todayISO(){
  const d=new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function shiftDate(iso, days){ return MitoLedger.shiftDate(iso,days); }
function fortnightRangeFor(targetISO, anchorISO){
  return MitoLedger.fortnight(targetISO, validISO(anchorISO) ? anchorISO : todayISO());
}
function selectWorkDate(date){
  const current=fortnightRangeFor(todayISO(),state.fortnightStart);
  const selected=fortnightRangeFor(date,state.fortnightStart);
  fortnightOffset=(Date.parse(selected.start+'T00:00:00Z')-Date.parse(current.start+'T00:00:00Z'))/(14*86400000);
  render();
}
function deleteEntry(type, id){
  if (!confirm('Delete this entry?')) return;
  if(type==='expenses') state.expenses = state.expenses.filter(x=>String(x.id)!==String(id));
  else if(type==='income') state.income = state.income.filter(x=>String(x.id)!==String(id));
  else if(type==='work') state.work = state.work.filter(x=>String(x.id)!==String(id));
  afterChange(false);
}
function closeEdit(){
  el.editForm.innerHTML='';
  el.editBg.classList.remove('show');
}
function openEdit(type,id){ openEntryEditor(type,id); }

function tidyCategory(s){ const t=titleCase(String(s||'').trim()); return t || 'Other'; }
function populateYearOptions(){
  const previous=el.reportYear.value;
  const selected=shownMonth().slice(0,4);
  const years=new Set([selected,todayISO().slice(0,4)]);
  for(const rows of [state.expenses,state.income]){
    for(const row of rows) if(validISO(row.date)) years.add(row.date.slice(0,4));
  }
  el.reportYear.innerHTML=[...years].sort().reverse().map(year=>`<option>${year}</option>`).join('');
  el.reportYear.value=years.has(previous) ? previous : selected;
}
function categorySummaryFor(ym){
  const totals=Object.create(null);
  state.expenses.filter(x=>x.date && x.date.startsWith(ym)).forEach(x=>{
    const cat=tidyCategory(x.category || categoryFor(x.item || ''));
    totals[cat]=(totals[cat]||0)+Number(x.amount||0);
  });
  return Object.entries(totals).sort((a,b)=>b[1]-a[1]);
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', function() {
navigator.serviceWorker.register('./sw.js').catch(function(err){
  console.warn('Service worker registration failed:', err);
});
  });
}
