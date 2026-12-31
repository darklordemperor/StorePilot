import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSaleInput, matchingAttempt } from '../app/dashboard/sales-orders/sale-submission.ts';
import { selectedShiftBranch } from '../app/dashboard/cash-shifts/shift-branch.ts';

function terms() {
  return {
    form: {
      orderNumber: 'SO-1', status: 'COMPLETED', customerId: 'customer',
      paymentMethod: 'CASH', splitPayment: true, secondaryPaymentMethod: 'QR',
      promoCode: ' SPRING ', giftCardCode: ' CARD ',
    },
    branch: { id: 'branch', storeId: 'store' },
    pricedLines: [{ line: { productId: 'product' }, quantity: 2, unitPrice: '25.50' }],
    primaryAmount: 20, secondaryAmount: 22, validSplit: true, discountValue: 1,
    taxRateValue: 7, taxInclusive: true, pointsToRedeem: 2,
  };
}

test('checkout sends the terms shown and preserves split payment amounts', () => {
  assert.deepEqual(buildSaleInput(terms()), {
    orderNumber: 'SO-1', status: 'COMPLETED', customerId: 'customer',
    storeId: 'store', branchId: 'branch', paymentMethod: 'CASH',
    payments: [{ method: 'CASH', amount: 20 }, { method: 'QR', amount: 22 }],
    discountAmount: 1, taxRate: 7, taxInclusive: true, pointsToRedeem: 2,
    promoCode: 'SPRING', giftCardCode: 'CARD',
    items: [{ productId: 'product', quantity: 2, unitPrice: 25.5 }],
  });
});

test('single-payment sale omits unused options and invalid splits are never serialized', () => {
  const input = terms();
  input.discountValue = input.pointsToRedeem = 0;
  Object.assign(input.form, { customerId: '', splitPayment: false, promoCode: '', giftCardCode: ' ' });
  const body = JSON.parse(JSON.stringify(buildSaleInput(input)));
  for (const key of ['payments', 'discountAmount', 'pointsToRedeem', 'promoCode', 'customerId', 'giftCardCode'])
    assert.equal(Object.hasOwn(body, key), false);
  input.form.splitPayment = true;
  input.validSplit = false;
  assert.equal(buildSaleInput(input).payments, undefined);
});

test('a retry keeps its original key until the serialized sale changes', () => {
  let keys = 0;
  const create = () => String(++keys);
  const sale = buildSaleInput(terms());
  const first = matchingAttempt(sale, null, create);
  assert.equal(matchingAttempt(buildSaleInput(terms()), first, create), first);
  assert.equal(matchingAttempt({ ...sale, branchId: 'another' }, first, create).key, '2');
});

test('a stale selection cannot send an old branch to a different store', () => {
  const branches = [{ id: 'new' }, { id: 'other' }];
  assert.equal(selectedShiftBranch(branches, 'other'), 'other');
  assert.equal(selectedShiftBranch(branches, 'old'), 'new');
  assert.equal(selectedShiftBranch(branches, ''), 'new');
  assert.equal(selectedShiftBranch([], 'old'), '');
});

import { createDraftScope, createSubmissionGate } from '../lib/form-lifecycle.ts';

test('same-cart scans survive refresh but cancellation discards every old result', () => {
  const scope = createDraftScope();
  const first = scope.capture(), second = scope.capture();
  assert.ok(first() && second());
  scope.reset();
  assert.ok(!first() && !second() && scope.capture()());
});

test('duplicate submits are blocked synchronously and failure allows retry', () => {
  const gate = createSubmissionGate();
  assert.equal(gate.enter(), true);
  assert.equal(gate.enter(), false);
  gate.release();
  assert.equal(gate.enter(), true);
});
