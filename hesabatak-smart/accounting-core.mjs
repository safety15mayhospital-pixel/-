// Hesabatak Smart accounting core (integer minor units; EGP piasters).
// This module is a domain foundation, not yet wired to a server/database.
export const ACCOUNT_TYPES = Object.freeze(["asset", "liability", "equity", "revenue", "expense"]);
const NORMAL = Object.freeze({ asset: "debit", expense: "debit", liability: "credit", equity: "credit", revenue: "credit" });

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const validMoney = n => Number.isSafeInteger(n) && n > 0;
const clone = value => JSON.parse(JSON.stringify(value));

export function createLedger({ accounts = [], entries = [], nextEntryNo = 1 } = {}) {
  return { accounts: clone(accounts), entries: clone(entries), nextEntryNo };
}

export function addAccount(ledger, account) {
  assert(account && typeof account.code === "string" && account.code.trim(), "كود الحساب مطلوب");
  assert(typeof account.name === "string" && account.name.trim(), "اسم الحساب مطلوب");
  assert(ACCOUNT_TYPES.includes(account.type), "نوع الحساب غير صحيح");
  assert(!ledger.accounts.some(a => a.code === account.code), "كود الحساب مستخدم بالفعل");
  assert(!account.parentCode || ledger.accounts.some(a => a.code === account.parentCode), "الحساب الأب غير موجود");
  const item = { code: account.code.trim(), name: account.name.trim(), type: account.type, parentCode: account.parentCode || null, active: true };
  ledger.accounts.push(item);
  return item;
}

export function postJournalEntry(ledger, input) {
  assert(input && /^\d{4}-\d{2}-\d{2}$/.test(input.date), "التاريخ مطلوب بصيغة YYYY-MM-DD");
  assert(!Number.isNaN(Date.parse(input.date)), "التاريخ غير صحيح");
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
    return { ...r, debitMinor: Math.max(balanceMinor, 0), creditMinor: Math.max(-balanceMinor, 0), balanceMinor };
  }).filter(r => r.balanceMinor !== 0);
}

export function financialSummary(ledger, options = {}) {
  const rows = trialBalance(ledger, options);
  const sum = type => rows.filter(r => r.type === type).reduce((n, r) => n + r.balanceMinor, 0);
  const revenue = sum("revenue"), expenses = sum("expense"), netProfit = revenue - expenses;
  const assets = sum("asset"), liabilities = sum("liability"), equity = sum("equity");
  return { revenueMinor: revenue, expenseMinor: expenses, netProfitMinor: netProfit, assetsMinor: assets, liabilitiesMinor: liabilities, equityMinor: equity, balanceCheckMinor: assets - liabilities - equity - netProfit };
}
