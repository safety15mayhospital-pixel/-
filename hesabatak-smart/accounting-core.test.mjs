import test from "node:test";
import assert from "node:assert/strict";
import { createLedger, addAccount, postJournalEntry, reverseJournalEntry, trialBalance, financialSummary, accountStatement, generalLedger, incomeStatement, balanceSheet } from "./accounting-core.mjs";

function sample() {
  const l = createLedger();
  for (const a of [
    ["1000","الصندوق","asset"],["3000","رأس المال","equity"],
    ["4000","إيرادات المبيعات","revenue"],["5000","مصروف الإيجار","expense"]
  ]) addAccount(l,{code:a[0],name:a[1],type:a[2]});
  return l;
}
test("accepts a balanced opening journal and computes trial balance", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-12-19",description:"رأس مال",lines:[{accountCode:"1000",debitMinor:100000},{accountCode:"3000",creditMinor:100000}]});
  const tb=trialBalance(l);
  assert.equal(tb.find(x=>x.accountCode==="1000").balanceMinor,100000);
  assert.equal(financialSummary(l).balanceCheckMinor,0);
});
test("rejects impossible calendar dates that JavaScript Date.parse would normalize", () => {
  const l = sample();
  for (const date of ["2026-02-29", "2026-02-31", "2026-13-01", "2026-04-31"]) {
    assert.throws(() => postJournalEntry(l, {
      date, description: "تاريخ غير صالح",
      lines: [{accountCode:"1000",debitMinor:100},{accountCode:"3000",creditMinor:100}]
    }), /تقويمي/);
  }
  assert.doesNotThrow(() => postJournalEntry(l, {
    date: "2024-02-29", description: "سنة كبيسة",
    lines: [{accountCode:"1000",debitMinor:100},{accountCode:"3000",creditMinor:100}]
  }));
});

test("normalizes account codes before duplicate checks", () => {
  const l = sample();
  assert.throws(() => addAccount(l, {code:" 1000 ",name:"نسخة مكررة",type:"asset"}), /مستخدم بالفعل/);
  assert.equal(addAccount(l, {code:" 1100 ",name:"بنك",type:"asset"}).code, "1100");
});

test("rejects an invalid next journal number when creating a ledger", () => {
  assert.throws(() => createLedger({nextEntryNo:0}), /رقم القيد التالي غير صالح/);
});

test("rejects unbalanced journals without mutating ledger", () => {
  const l=sample();
  assert.throws(()=>postJournalEntry(l,{date:"2026-12-19",description:"غير متوازن",lines:[{accountCode:"1000",debitMinor:10000},{accountCode:"3000",creditMinor:9000}]}),/غير متوازن/);
  assert.equal(l.entries.length,0);
  assert.equal(l.nextEntryNo,1);
});
test("rejects unknown accounts and a line with both debit and credit", () => {
  const l=sample();
  assert.throws(()=>postJournalEntry(l,{date:"2026-12-19",description:"x",lines:[{accountCode:"X",debitMinor:10},{accountCode:"3000",creditMinor:10}]}),/غير موجود/);
  assert.throws(()=>postJournalEntry(l,{date:"2026-12-19",description:"x",lines:[{accountCode:"1000",debitMinor:10,creditMinor:10},{accountCode:"3000",creditMinor:10}]}),/مدينًا أو دائنًا/);
});
test("reverses a posted journal exactly once", () => {
  const l=sample();
  const e=postJournalEntry(l,{date:"2026-12-19",description:"رأس مال",lines:[{accountCode:"1000",debitMinor:5000},{accountCode:"3000",creditMinor:5000}]});
  reverseJournalEntry(l,e.id,"2026-12-20");
  assert.equal(trialBalance(l).length,0);
  assert.throws(()=>reverseJournalEntry(l,e.id,"2026-12-21"),/من قبل/);
});
test("calculates revenue, expenses and net profit in minor units", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-12-19",description:"بيع نقدي",lines:[{accountCode:"1000",debitMinor:20000},{accountCode:"4000",creditMinor:20000}]});
  postJournalEntry(l,{date:"2026-12-19",description:"إيجار",lines:[{accountCode:"5000",debitMinor:5000},{accountCode:"1000",creditMinor:5000}]});
  const s=financialSummary(l);
  assert.equal(s.revenueMinor,20000);
  assert.equal(s.expenseMinor,5000);
  assert.equal(s.netProfitMinor,15000);
  assert.equal(s.balanceCheckMinor,0);
});


test("builds an account statement with opening, movement and closing balances", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-01-01",description:"افتتاحي",lines:[{accountCode:"1000",debitMinor:100000},{accountCode:"3000",creditMinor:100000}]});
  postJournalEntry(l,{date:"2026-01-10",description:"بيع",lines:[{accountCode:"1000",debitMinor:25000},{accountCode:"4000",creditMinor:25000}]});
  postJournalEntry(l,{date:"2026-02-01",description:"مصروف",lines:[{accountCode:"5000",debitMinor:5000},{accountCode:"1000",creditMinor:5000}]});
  const s=accountStatement(l,"1000",{from:"2026-01-10",to:"2026-01-31"});
  assert.equal(s.openingMinor,100000);
  assert.equal(s.movements.length,1);
  assert.equal(s.closingMinor,125000);
});

test("returns the general ledger only for accounts with balances or movements", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-01-01",description:"افتتاحي",lines:[{accountCode:"1000",debitMinor:10000},{accountCode:"3000",creditMinor:10000}]});
  const ledger=generalLedger(l);
  assert.equal(ledger.length,2);
  assert.ok(ledger.some(x=>x.account.code==="1000"));
});

test("calculates income statement and balance sheet from posted entries", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-01-01",description:"رأس مال",lines:[{accountCode:"1000",debitMinor:100000},{accountCode:"3000",creditMinor:100000}]});
  postJournalEntry(l,{date:"2026-01-10",description:"بيع",lines:[{accountCode:"1000",debitMinor:30000},{accountCode:"4000",creditMinor:30000}]});
  postJournalEntry(l,{date:"2026-01-12",description:"إيجار",lines:[{accountCode:"5000",debitMinor:5000},{accountCode:"1000",creditMinor:5000}]});
  const income=incomeStatement(l,{from:"2026-01-01",to:"2026-01-31"});
  assert.equal(income.revenueMinor,30000);
  assert.equal(income.expenseMinor,5000);
  assert.equal(income.netProfitMinor,25000);
  const sheet=balanceSheet(l,{asOf:"2026-01-31"});
  assert.equal(sheet.assetsMinor,125000);
  assert.equal(sheet.totalEquityAndLiabilitiesMinor,125000);
  assert.equal(sheet.differenceMinor,0);
});

test("date filters exclude entries outside the requested period", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-01-01",description:"بيع قديم",lines:[{accountCode:"1000",debitMinor:10000},{accountCode:"4000",creditMinor:10000}]});
  postJournalEntry(l,{date:"2026-02-01",description:"بيع جديد",lines:[{accountCode:"1000",debitMinor:20000},{accountCode:"4000",creditMinor:20000}]});
  assert.equal(incomeStatement(l,{from:"2026-02-01",to:"2026-02-28"}).revenueMinor,20000);
});

test("financial summary keeps period profit separate from cumulative balance-sheet balances", () => {
  const l=sample();
  postJournalEntry(l,{date:"2026-01-01",description:"رأس مال افتتاحي",lines:[{accountCode:"1000",debitMinor:100000},{accountCode:"3000",creditMinor:100000}]});
  postJournalEntry(l,{date:"2026-01-10",description:"بيع يناير",lines:[{accountCode:"1000",debitMinor:30000},{accountCode:"4000",creditMinor:30000}]});
  postJournalEntry(l,{date:"2026-01-12",description:"مصروف يناير",lines:[{accountCode:"5000",debitMinor:5000},{accountCode:"1000",creditMinor:5000}]});
  postJournalEntry(l,{date:"2026-02-01",description:"بيع فبراير",lines:[{accountCode:"1000",debitMinor:20000},{accountCode:"4000",creditMinor:20000}]});
  const summary=financialSummary(l,{from:"2026-02-01",to:"2026-02-28"});
  assert.equal(summary.revenueMinor,20000);
  assert.equal(summary.expenseMinor,0);
  assert.equal(summary.netProfitMinor,20000);
  assert.equal(summary.assetsMinor,145000);
  assert.equal(summary.equityMinor,100000);
  assert.equal(summary.balanceCheckMinor,0);
});

test("trial balance puts the 4110 sales revenue balance in the credit column", () => {
  const l = createLedger();
  addAccount(l, {code:"1110",name:"الصندوق",type:"asset"});
  addAccount(l, {code:"4110",name:"إيرادات المبيعات",type:"revenue"});
  postJournalEntry(l, {
    date: "2026-12-21",
    description: "بيع نقدي",
    lines: [
      { accountCode: "1110", debitMinor: 250000 },
      { accountCode: "4110", creditMinor: 250000 }
    ]
  });
  const tb = trialBalance(l);
  const cash = tb.find(row => row.accountCode === "1110");
  const revenue = tb.find(row => row.accountCode === "4110");
  assert.equal(cash.debitMinor, 250000);
  assert.equal(cash.creditMinor, 0);
  assert.equal(revenue.debitMinor, 0);
  assert.equal(revenue.creditMinor, 250000);
  assert.equal(tb.reduce((sum, row) => sum + row.debitMinor, 0), 250000);
  assert.equal(tb.reduce((sum, row) => sum + row.creditMinor, 0), 250000);
});
