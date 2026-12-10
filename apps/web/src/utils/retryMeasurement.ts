export function retryMeasurementView(input: { totalScore: number; measurement?: { measured: boolean } }) {
  return input.measurement?.measured === false
    ? { kind: 'unmeasured' as const, score: null }
    : { kind: 'scored' as const, score: input.totalScore };
}
