import type { Visit } from './value';
export function risk(visits: Visit[]) {
  const dates = [...new Set(visits.map((v) => v.age))].slice(0, 9);
  const idle = dates[0] ?? null;
  if (dates.length < 3)
    return { idle, cadence: null, score: null, band: 'NEW' };
  const gaps = dates
    .slice(1)
    .map((d, i) => d - dates[i])
    .sort((a, b) => a - b);
  const cadence =
    (gaps[Math.floor((gaps.length - 1) / 2)] +
      gaps[Math.floor(gaps.length / 2)]) /
    2;
  const score = Math.min(100, Math.round((40 * dates[0]) / cadence));
  const band =
    score >= 90
      ? 'CRITICAL'
      : score >= 70
        ? 'HIGH'
        : score >= 45
          ? 'MEDIUM'
          : 'LOW';
  return { idle, cadence, score, band };
}
export function riskTest() {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0;
  const ratio = (n: number) => (n ? Number((tp / n).toFixed(4)) : null);
  return {
    add(training: Visit[], current: Visit[]) {
      const score = risk(training).score;
      if (score === null) return;
      const inactive = !current.some((v) => v.age <= 30);
      if (score >= 70) {
        if (inactive) tp++;
        else fp++;
      } else if (inactive) fn++;
      else tn++;
    },
    result: () => ({
      tp,
      fp,
      fn,
      tn,
      precision: ratio(tp + fp),
      recall: ratio(tp + fn),
    }),
  };
}
