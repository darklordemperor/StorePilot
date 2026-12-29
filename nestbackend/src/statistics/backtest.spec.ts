import { backtest, horizons, predictions } from './backtest';

const sample = Array.from({ length: 210 }, (_, i) => ({
  day: new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10),
  net: i % 7 < 5 ? '80' : '150',
  invalid: 0,
}));

it('compares 7, 30 and 90 days against a flat mean with daily steps', () => {
  const result = horizons.map((h) => backtest(sample, h));
  expect(result.map((r) => r.folds)).toEqual([148, 125, 65]);
  expect(result.map((r) => r.weekday.mae)).toEqual(['0.00', '0.00', '0.00']);
  expect(result.map((r) => r.mean.mae)).toEqual(['0.00', '45.84', '28.77']);
  expect(result.map((r) => r.mean.bias)).toEqual(['0.00', '0.24', '0.46']);
  expect(result.map((r) => r.mean.wape)).toEqual(['0.00', '1.53', '0.32']);
});
it('cannot use the origin day or a future revision when predicting', () => {
  const until = sample[56].day;
  const changed = sample.map((r, i) => (i >= 56 ? { ...r, net: '9999' } : r));
  expect(predictions(changed, until, 30)).toEqual(
    predictions(sample, until, 30),
  );
  expect(predictions([], until, 7)).toBeNull();
  expect(backtest(changed.slice(0, 63), 7).mean.bias).toBe('-69293.00');
});
it('reports undefined WAPE on zero demand and no scores without a full fold', () => {
  const zero = sample.map((r) => ({ ...r, net: '0' }));
  expect(backtest(zero, 90).weekday).toEqual({
    wape: null,
    mae: '0.00',
    bias: '0.00',
  });
  expect(backtest([], 7).mean).toEqual({ wape: null, mae: null, bias: null });
  expect(() => backtest([sample[0], sample[2]], 7)).toThrow('consecutive');
  expect(() => backtest([{ ...sample[0], invalid: 1 }], 7)).toThrow(
    'Invalid observation',
  );
});

it('measures trend, weekly seasonality and periodic closures without promoting a model', () => {
  const stress = sample.map((row, i) => ({
    ...row,
    net: String(
      i % 29 === 0
        ? 0
        : Number(row.net) + Math.floor(i / 7) + ((i * 17) % 23) - 11,
    ),
  }));
  const result = horizons.map((h) => backtest(stress, h));
  expect(result.map((r) => r.weekday)).toEqual([
    { wape: '7.91', mae: '63.04', bias: '-27.00' },
    { wape: '4.68', mae: '160.09', bias: '-157.80' },
    { wape: '7.84', mae: '803.42', bias: '-803.42' },
  ]);
  expect(result.map((r) => r.mean)).toEqual([
    { wape: '7.91', mae: '63.04', bias: '-27.00' },
    { wape: '4.59', mae: '157.11', bias: '-156.83' },
    { wape: '7.83', mae: '802.60', bias: '-802.60' },
  ]);
});
