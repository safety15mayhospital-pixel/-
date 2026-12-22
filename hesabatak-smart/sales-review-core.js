(() => {
  'use strict';

  function recordKey(row, index) {
    const value = row?.entryId ?? row?.ref ?? row?.id;
    return value === undefined || value === null || String(value) === ''
      ? 'sale-row-' + String(index + 1)
      : String(value);
  }

  function buildGroups(documents, groupSize = 10, branchCode = 'MAIN') {
    const size = Number.isSafeInteger(groupSize) && groupSize > 0 ? groupSize : 10;
    const sales = (Array.isArray(documents) ? documents : [])
      .filter(row => row && row.type === 'بيع');
    const groups = [];

    for (let start = 0; start < sales.length; start += size) {
      const rows = sales.slice(start, start + size);
      let totalMinor = 0;
      let validTotal = true;

      for (const row of rows) {
        const amount = Number(row.totalMinor);
        if (!Number.isSafeInteger(amount) || amount < 0) {
          validTotal = false;
          continue;
        }
        totalMinor += amount;
        if (!Number.isSafeInteger(totalMinor)) validTotal = false;
      }

      const signature = JSON.stringify({
        branchCode: String(branchCode || 'MAIN'),
        rows: rows.map((row, index) => [
          recordKey(row, start + index),
          row.totalMinor ?? null
        ])
      });

      groups.push({
        number: groups.length + 1,
        start: start + 1,
        end: start + rows.length,
        count: rows.length,
        complete: rows.length === size,
        validTotal,
        totalMinor: validTotal ? totalMinor : null,
        signature,
        branchCode: String(branchCode || 'MAIN'),
        rows
      });
    }

    return groups;
  }

  function filterGroups(groups, filters = {}) {
    const query = String(filters.query ?? '').normalize('NFKC').toLocaleLowerCase().trim();
    const fromDate = String(filters.fromDate ?? '').trim();
    const toDate = String(filters.toDate ?? '').trim();

    return (Array.isArray(groups) ? groups : []).map(group => {
      const rows = Array.isArray(group?.rows) ? group.rows : [];
      const matchedRows = rows.filter(row => {
        const itemText = Array.isArray(row?.items)
          ? row.items.map(item => [item?.name, item?.sku, item?.barcode].filter(Boolean).join(' ')).join(' ')
          : '';
        const haystack = [row?.ref, row?.entryId, row?.party, row?.productName, itemText, row?.date]
          .filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase();
        const date = String(row?.date ?? '');
        if (query && !haystack.includes(query)) return false;
        if (fromDate && (!date || date < fromDate)) return false;
        if (toDate && (!date || date > toDate)) return false;
        return true;
      });

      let matchedTotalMinor = 0;
      let matchedValid = true;
      for (const row of matchedRows) {
        const amount = Number(row?.totalMinor);
        if (!Number.isSafeInteger(amount) || amount < 0) {
          matchedValid = false;
          continue;
        }
        matchedTotalMinor += amount;
        if (!Number.isSafeInteger(matchedTotalMinor)) matchedValid = false;
      }

      return {
        ...group,
        matchedRows,
        matchedCount: matchedRows.length,
        matchedValid,
        matchedTotalMinor: matchedValid ? matchedTotalMinor : null
      };
    });
  }

  function parseMoneyToMinor(value) {
    let input = String(value ?? '').trim();
    if (!input) return null;

    input = input
      .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
      .replace(/٫/g, '.')
      .replace(/[٬\s\u00a0]/g, '');

    const lastDot = input.lastIndexOf('.');
    const lastComma = input.lastIndexOf(',');
    const separator = Math.max(lastDot, lastComma);

    if (separator >= 0) {
      const fractionLength = input.length - separator - 1;
      if (fractionLength >= 1 && fractionLength <= 2) {
        const whole = input.slice(0, separator).replace(/[.,]/g, '');
        const fraction = input.slice(separator + 1).replace(/[.,]/g, '');
        input = whole + '.' + fraction;
      } else if (fractionLength === 3) {
        input = input.replace(/[.,]/g, '');
      } else {
        return null;
      }
    }

    if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null;
    const minor = Math.round(Number(input) * 100);
    return Number.isSafeInteger(minor) && minor >= 0 ? minor : null;
  }

  function isMatched(group) {
    if (!group || !group.complete || !group.validTotal || !group.rows.length) return false;
    return group.rows.every(row => {
      const review = row?.salesNotebookReview;
      return Boolean(
        review &&
        review.signature === group.signature &&
        review.programTotalMinor === group.totalMinor &&
        review.notebookTotalMinor === group.totalMinor &&
        review.branchCode === group.branchCode &&
        typeof review.reviewedAt === 'string' &&
        review.reviewedAt.length > 0
      );
    });
  }

  globalThis.HesabatakSalesReview = Object.freeze({
    buildGroups,
    filterGroups,
    parseMoneyToMinor,
    isMatched
  });
})();
