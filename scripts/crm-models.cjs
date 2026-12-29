// Same deterministic population as crm-scale.mjs, evaluated without PII or live DB access.
const {
  history,
  valueTest,
} = require('../nestbackend/dist/src/customers/crm/value.js');
const { riskTest } = require('../nestbackend/dist/src/customers/crm/risk.js');
const {
  challenger,
} = require('../nestbackend/dist/src/customers/crm/cadence.js');
const baseline = valueTest(),
  churn = riskTest(),
  candidate = challenger();
for (let n = 0; n < 100000; n++) {
  const rows = Array.from({ length: 10 }, (_, k) => ({
    age: 1 + ((n * 37) % 119) + k * (6 + (n % 40)) + ((n + k * 3) % 5),
    totalAmount: String(60 + ((n * 19 + k * 11) % 100)),
    cost: '40',
    taxAmount: '0',
    cancelled: null,
    refund: '0',
    reversals: [],
  }));
  const now = history(rows),
    prior = history(rows, 30),
    train = history(rows, 90);
  const held =
    new Set(train.map((v) => v.age)).size >= 3
      ? baseline.add(train, now)
      : undefined;
  churn.add(prior, now);
  candidate.add(now, prior, train, held);
}
console.log(
  JSON.stringify({
    population: 100000,
    baseline: baseline.result(),
    risk: churn.result(),
    candidate: candidate.result(),
  }),
);
