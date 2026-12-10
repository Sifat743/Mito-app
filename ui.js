'use strict';

function refreshSettings() {
  applyTheme();
  for (const key of ['fortnightStart','hourLimit','expenseThreshold','incomeThreshold','singleExpenseThreshold']) {
    gid(key).value = state[key];
  }
}

function updateEntryHeading() {
  if (activeTab === 'calendar' || activeTab === 'home') return;
  const copy = {
    expense: ['Choose a date or category.', 'Add expense'],
    income: ['Choose the date you received the money.', 'Add income'],
    work: ['Enter past hours and the date worked.', 'Log hours']
  }[activeTab];
  ['entryDescription','addEntryBtn'].forEach((id, index) => gid(id).textContent = copy[index]);
}

function openEntryEditor(type, id) {
  const existing = id == null ? null : state[type].find(row => String(row.id) === String(id));
  if (id != null && !existing) return;
  if (existing?.shiftId) {
    setTab('calendar');
    MitoCalendar.openShift(existing.shiftId,true);
    return;
  }
  const isWork = type === 'work';
  const isExpense = type === 'expenses';
  const valueKey = isWork ? 'hours' : 'amount';
  const titleKey = isWork ? 'place' : 'item';
  const form = document.createElement('form');
  const noun = isWork ? 'work hours' : isExpense ? 'expense' : 'income';
  gid('editBg').querySelector('.sheetTitle').textContent = (existing ? 'Edit ' : 'Add ') + noun;
  form.innerHTML = `
    <label class="field">${isWork ? 'Workplace' : isExpense ? 'Item' : 'Income source'}
      <input class="input" name="entryName" required maxlength="200" value="${attr(existing?.[titleKey] ?? '')}" autocomplete="off">
    </label>
    <label class="field">${isWork ? 'Confirmed hours' : 'Amount ($)'}
      <input class="input" name="quantity" type="number" inputmode="decimal" required step="0.01" ${isWork ? 'min="0.01"' : ''} value="${attr(existing?.[valueKey] ?? '')}">
    </label>
    <label class="field">${isWork ? 'Date worked' : isExpense ? 'Date paid' : 'Date received'}
      <input class="input" name="entryDate" type="date" required value="${attr(existing?.date || todayISO())}">
    </label>
    ${isExpense ? `<label class="field">Category
      <input class="input" name="category" list="categoryOptions" placeholder="Choose or type a category" value="${attr(existing?.category || '')}">
      <datalist id="categoryOptions">${state.customCategories.map(cat => `<option value="${attr(cat)}"></option>`).join('')}</datalist></label>` : ''}
    <button class="enterBtn" type="submit">Save ${noun}</button>`;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = form.elements.entryName.value.trim();
    const quantity = form.elements.quantity.valueAsNumber;
    const date = form.elements.entryDate.value;
    if (!title || !Number.isFinite(quantity) || !validISO(date)) return;
    const row = {id: existing?.id || uid(), [titleKey]: title, [valueKey]: quantity, date};
    if (isExpense) {
      const chosen = form.elements.category.value.trim();
      row.category = tidyCategory(chosen || categoryFor(title));
      if (chosen && (!existing || row.category !== existing.category)) row.categoryConfirmed = true;
      else if (existing?.categoryConfirmed && !chosen) row.categoryConfirmed = false;
    }
    if (existing) {
      const current = state[type].find(entry => String(entry.id) === String(id));
      if (!current || JSON.stringify(current) !== originalRow) {
        closeEdit();
        alert('This entry changed on another device. Open it again to edit the latest version.');
        return;
      }
      Object.assign(current, row);
    } else {
      state[type].unshift(row);
    }
    if (isExpense) state.customCategories = normalizeCategories([...state.customCategories, row.category]);
    closeEdit();
    afterChange(false);
    if (isWork) selectWorkDate(date);
    else selectMonth(date.slice(0,7));
  });
  const originalRow = JSON.stringify(existing);
  el.editForm.replaceChildren(form);
  el.editBg.classList.add('show');
}

function setupInterface() {
  gid('addEntryBtn').addEventListener('click', () => openEntryEditor(activeTab === 'expense' ? 'expenses' : activeTab));
  gid('downloadBackupBtn').addEventListener('click', () => {
    const data = JSON.stringify(buildBackupObject(), null, 2);
    downloadBlob(`mito-${todayISO()}.json`, new Blob([data], {type:'application/json'}));
  });
  for (const label of document.querySelectorAll('.field > label:not([for]), .toolRow > label:not([for])')) {
    const control = label.parentElement.querySelector('input[id],select[id]');
    if (control) label.htmlFor = control.id;
  }
  gid('backupText').setAttribute('aria-label', 'Backup JSON or text to import');
  for (const overlay of document.querySelectorAll('.sheetBg')) {
    const sheet = overlay.querySelector('.sheet');
    const title = sheet.querySelector('.sheetTitle');
    title.id = overlay.id + 'Title';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal','true');
    sheet.setAttribute('aria-labelledby',title.id);
    sheet.querySelector('.sheetHead button').setAttribute('aria-label','Close dialog');
    let previousFocus;
    new MutationObserver(() => {
      const open = overlay.classList.contains('show');
      document.querySelector('main').inert = open;
      document.querySelector('nav').inert = open;
      document.body.classList.toggle('modalOpen',open);
      if (open) {
        previousFocus = document.activeElement;
        (overlay.id === 'editBg' ? sheet.querySelector('form input') : sheet.querySelector('.sheetHead button'))?.focus();
      } else if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    }).observe(overlay, {attributes:true,attributeFilter:['class']});
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        sheet.querySelector('.sheetHead button').click();
        event.preventDefault();
      }
      if (event.key !== 'Tab') return;
      const candidates = Array.from(sheet.querySelectorAll('button,input,select,textarea,a[href],summary,[tabindex="0"]')).filter(el => !el.disabled && el.getClientRects().length);
      const first = candidates[0], last = candidates[candidates.length-1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
  }
  let lastDay = todayISO();
  const refreshDate = () => {
    const now = todayISO();
    if (lastDay !== now) { lastDay = now; render(); }
    else if (activeTab === 'home' && !document.hidden) MitoDashboard.refreshUpcoming();
  };
  window.addEventListener('focus', refreshDate);
  document.addEventListener('visibilitychange',refreshDate);
  setInterval(refreshDate, 60_000);
}
