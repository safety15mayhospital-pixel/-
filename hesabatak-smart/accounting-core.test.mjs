import test from "node:test";
import assert from "node:assert/strict";
import { createLedger, addAccount, postJournalEntry, reverseJournalEntry, trialBalance, financialSummary } from "./accounting-core.mjs";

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
