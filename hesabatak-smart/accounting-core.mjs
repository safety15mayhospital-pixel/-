// Hesabatak Smart accounting core (integer minor units; EGP piasters).
// This module is a domain foundation, not yet wired to a server/database.
export const ACCOUNT_TYPES = Object.freeze(["asset", "liability", "equity", "revenue", "expense"]);
const NORMAL = Object.freeze({ asset: "debit", expense: "debit", liability: "credit", equity: "credit", revenue: "credit" });

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const validMoney = n => Number.isSafeInteger(n) && n > 0;
const clone = value => JSON.parse(JSON.stringify(value));
function validISODate(value) {
  const match = typeof value === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

export function createLedger({ accounts = [], entries = [], nextEntryNo = 1 } = {}) {
  assert(Array.isArray(accounts) && Array.isArray(entries), "دفتر الحسابات غير صالح");
  assert(Number.isSafeInteger(nextEntryNo) && nextEntryNo > 0, "رقم القيد التالي غير صالح");
  return { accounts: clone(accounts), entries: clone(entries), nextEntryNo };
}

export function addAccount(ledger, account) {
  assert(account && typeof account.code === "string" && account.code.trim(), "كود الحساب مطلوب");
  assert(typeof account.name === "string" && account.name.trim(), "اسم الحساب مطلوب");
  assert(ACCOUNT_TYPES.includes(account.type), "نوع الحساب غير صحيح");
  const code = account.code.trim();
  const parentCode = account.parentCode == null ? null : String(account.parentCode).trim() || null;
  assert(!ledger.accounts.some(a => a.code === code), "كود الحساب مستخدم بالفعل");
  assert(!parentCode || ledger.accounts.some(a => a.code === parentCode), "الحساب الأب غير موجود");
  const item = { code, name: account.name.trim(), type: account.type, parentCode, active: true };
  ledger.accounts.push(item);
  return item;
}

export function postJournalEntry(ledger, input) {
  assert(input && /^\d{4}-\d{2}-\d{2}$/.test(input.date), "التاريخ مطلوب بصيغة YYYY-MM-DD");
  assert(validISODate(input.date), "التاريخ غير صحيح؛ أدخل تاريخًا تقويميًا صالحًا");
  assert(typeof input.description === "string" && input.description.trim(), "بيان القيد مطلوب");
  assert(Array.isArray(input.lines) && input.lines.length >= 2, "القيد يجب أن يحتوي على سطرين على الأقل");
  let debit = 0, credit = 0;
  const lines = input.lines.map(line => {
    const account = ledger.accounts.find(a => a.code === line.accountCode && a.active !== false);
    assert(account, "الحساب غير موجود أو غير نشط: " + line.accountCode);
    const d = line.debitMinor ?? 0, c = line.creditMinor ?? 0;
    assert(Number.isSafeInteger(d) && d >= 0 && Number.isSafeInteger(c) && c >= 0, "المبالغ يجب أن تكون أرقامًا صحيحة بالقروش");
    assert((d > 0) !== (c > 0), "كل سطر يجب أن يكون مدينًا أو دائنًا فقط");
    debit += d; credit += c;
    return { accountCode: account.code, debitMinor: d, creditMinor: c, memo: String(line.memo || "") };
  });
  assert(Number.isSafeInteger(debit) && Number.isSafeInteger(credit), "إجمالي القيد أكبر من النطاق المسموح");
  assert(debit > 0 && debit === credit, "القيد غير متوازن: إجمالي المدين يجب أن يساوي إجمالي الدائن");
  const entry = { id: input.id || `JE-${String(ledger.nextEntryNo).padStart(6, "0")}`, number: ledger.nextEntryNo, date: input.date, description: input.description.trim(), lines, status: "posted", createdAt: new Date().toISOString(), reverses: input.reverses || null };
  assert(!ledger.entries.some(e => e.id === entry.id), "رقم القيد مستخدم بالفعل");
  ledger.entries.push(entry);
  ledger.nextEntryNo += 1;
  return clone(entry);
}

export function reverseJournalEntry(ledger, entryId, date, reason = "قيد عكسي") {
  const original = ledger.entries.find(e => e.id === entryId && e.status === "posted");
  assert(original, "القيد الأصلي غير موجود أو غير مرحل");
  assert(!ledger.entries.some(e => e.reverses === entryId), "تم عكس القيد من قبل");
  return postJournalEntry(ledger, {
    date, description: reason + " - " + original.description, reverses: entryId,
    lines: original.lines.map(l => ({ accountCode: l.accountCode, debitMinor: l.creditMinor, creditMinor: l.debitMinor, memo: "عكس: " + l.memo }))
  });
}

export function trialBalance(ledger, { from, to } = {}) {
  const rows = ledger.accounts.map(a => ({ accountCode: a.code, name: a.name, type: a.type, debitMinor: 0, creditMinor: 0 }));
  const byCode = new Map(rows.map(r => [r.accountCode, r]));
  for (const entry of ledger.entries) {
    if (entry.status !== "posted" || (from && entry.date < from) || (to && entry.date > to)) continue;
    for (const line of entry.lines) {
      const row = byCode.get(line.accountCode);
      row.debitMinor += line.debitMinor;
      row.creditMinor += line.creditMinor;
    }
  }
  return rows.map(r => {
    const balanceMinor = NORMAL[r.type] === "debit" ? r.debitMinor - r.creditMinor : r.creditMinor - r.debitMinor;
    const debitNormal = NORMAL[r.type] === 'debit';
    return { ...r, debitMinor: debitNormal ? Math.max(balanceMinor, 0) : Math.max(-balanceMinor, 0), creditMinor: debitNormal ? Math.max(-balanceMinor, 0) : Math.max(balanceMinor, 0), balanceMinor };
  }).filter(r => r.balanceMinor !== 0);
}

export function financialSummary(ledger, options = {}) {
  // Income is measured over the requested period; balance-sheet accounts are
  // point-in-time balances through the period end, including opening balances.
  const income = incomeStatement(ledger, options);
  const sheet = balanceSheet(ledger, { asOf: options.to });
  return {
    revenueMinor: income.revenueMinor,
    expenseMinor: income.expenseMinor,
    netProfitMinor: income.netProfitMinor,
    assetsMinor: sheet.assetsMinor,
    liabilitiesMinor: sheet.liabilitiesMinor,
    equityMinor: sheet.equityMinor,
    balanceCheckMinor: sheet.differenceMinor
  };
}


function postedLines(ledger, { from, to } = {}) {
  return ledger.entries
    .filter(entry => entry.status === "posted" && (!from || entry.date >= from) && (!to || entry.date <= to))
    .flatMap(entry => entry.lines.map(line => ({ ...line, entryId: entry.id, entryNumber: Number.isSafeInteger(entry.number) ? entry.number : null, date: entry.date, description: entry.description })));
}

function accountNormalBalance(account) {
  return NORMAL[account.type] === "debit" ? 1 : -1;
}

export function accountStatement(ledger, accountCode, { from, to } = {}) {
  const account = ledger.accounts.find(item => item.code === accountCode);
  assert(account, "الحساب غير موجود");
  const normal = accountNormalBalance(account);
  const all = postedLines(ledger);
  const openingMinor = all
    .filter(line => from && line.date < from && line.accountCode === accountCode)
    .reduce((sum, line) => sum + (line.debitMinor - line.creditMinor) * normal, 0);
  let running = openingMinor;
  const movements = postedLines(ledger, { from, to })
    .filter(line => line.accountCode === accountCode)
    .sort((a, b) => a.date.localeCompare(b.date) || ((a.entryNumber ?? Number.MAX_SAFE_INTEGER) - (b.entryNumber ?? Number.MAX_SAFE_INTEGER)) || a.entryId.localeCompare(b.entryId))
    .map(line => {
      running += (line.debitMinor - line.creditMinor) * normal;
      return { ...line, balanceMinor: running };
    });
  return { account, openingMinor, movements, closingMinor: running };
}

export function generalLedger(ledger, options = {}) {
  return ledger.accounts
    .filter(account => account.active !== false)
    .map(account => accountStatement(ledger, account.code, options))
    .filter(statement => statement.openingMinor !== 0 || statement.movements.length > 0);
}

export function incomeStatement(ledger, { from, to } = {}) {
  const rows = trialBalance(ledger, { from, to });
  const revenues = rows.filter(row => row.type === "revenue");
  const expenses = rows.filter(row => row.type === "expense");
  const revenueMinor = revenues.reduce((sum, row) => sum + row.balanceMinor, 0);
  const expenseMinor = expenses.reduce((sum, row) => sum + row.balanceMinor, 0);
  return { revenues, expenses, revenueMinor, expenseMinor, netProfitMinor: revenueMinor - expenseMinor };
}

export function balanceSheet(ledger, { asOf } = {}) {
  const rows = trialBalance(ledger, { to: asOf });
  const assets = rows.filter(row => row.type === "asset");
  const liabilities = rows.filter(row => row.type === "liability");
  const equity = rows.filter(row => row.type === "equity");
  const income = incomeStatement(ledger, { to: asOf });
  const sum = list => list.reduce((total, row) => total + row.balanceMinor, 0);
  const assetsMinor = sum(assets);
  const liabilitiesMinor = sum(liabilities);
  const equityMinor = sum(equity);
  const retainedResultMinor = income.netProfitMinor;
  return {
    assets, liabilities, equity, retainedResultMinor, assetsMinor, liabilitiesMinor,
    equityMinor, totalEquityAndLiabilitiesMinor: liabilitiesMinor + equityMinor + retainedResultMinor,
    differenceMinor: assetsMinor - liabilitiesMinor - equityMinor - retainedResultMinor
  };
}
