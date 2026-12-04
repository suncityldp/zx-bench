import { parseExactExpression } from '../frontierChallenge/annihilatingMaps.js';

type QuotientRing = { characteristic: number; modulus: readonly number[] };
export type RingTemplateProblem = QuotientRing & (
  | { mode: 'inverse'; element: readonly number[] }
  | { mode: 'local-cover' | 'global-template'; twist: readonly number[] }
);

type FieldPolynomial = bigint[];
type TemplatePolynomial = Map<bigint, FieldPolynomial>;

const one = [1n];
const tOne: TemplatePolynomial = new Map([[0n, one]]);
const equal = (a: FieldPolynomial, b: FieldPolynomial) =>
  a.length === b.length && a.every((coefficient, index) => coefficient === b[index]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function trim(poly: FieldPolynomial): FieldPolynomial {
  while (poly.at(-1) === 0n) poly.pop();
  return poly;
}

function power<T>(base: T, exponent: bigint, identity: T, multiply: (a: T, b: T) => T): T {
  let result = identity;
  while (exponent > 0n) {
    if (exponent % 2n) result = multiply(result, base);
    exponent /= 2n;
    if (exponent > 0n) base = multiply(base, base);
  }
  return result;
}

function finiteField(characteristic: bigint) {
  const mod = (value: bigint) => (value % characteristic + characteristic) % characteristic;
  const scalarInverse = (value: bigint) => value === 1n ? value
    : power(value, characteristic - 2n, 1n, (a, b) => mod(a * b));

  function coefficient(value: unknown): bigint {
    const rational = parseExactExpression(value);
    if (!rational || mod(rational[1]) === 0n) throw new RangeError('Coefficient is undefined in the field');
    return mod(mod(rational[0]) * scalarInverse(mod(rational[1])));
  }

  function read(value: unknown): FieldPolynomial {
    return trim((Array.isArray(value) ? value : [value]).map(coefficient));
  }

  function add(a: FieldPolynomial, b: FieldPolynomial): FieldPolynomial {
    return trim(Array.from({ length: Math.max(a.length, b.length) },
      (_, index) => mod((a[index] ?? 0n) + (b[index] ?? 0n))));
  }

  function scale(poly: FieldPolynomial, scalar: bigint): FieldPolynomial {
    return trim(poly.map(value => mod(scalar * value)));
  }

  function multiply(a: FieldPolynomial, b: FieldPolynomial): FieldPolynomial {
    if (!a.length || !b.length) return [];
    const product = Array<bigint>(a.length + b.length - 1).fill(0n);
    for (const [i, left] of a.entries()) {
      for (const [j, right] of b.entries()) product[i + j] = mod(product[i + j] + left * right);
    }
    return trim(product);
  }

  function monic(poly: FieldPolynomial): FieldPolynomial {
    const leading = poly.at(-1);
    if (leading === undefined) throw new RangeError('A zero polynomial cannot be made monic');
    return leading === 1n ? poly : scale(poly, scalarInverse(leading));
  }

  function remainder(poly: FieldPolynomial, divisor: FieldPolynomial): FieldPolynomial {
    const rest = poly.slice();
    while (rest.length >= divisor.length) {
      const shift = rest.length - divisor.length;
      const leading = rest.pop()!;
      for (let i = 0; i < divisor.length - 1; ++i) {
        rest[shift + i] = mod(rest[shift + i] - leading * divisor[i]);
      }
      trim(rest);
    }
    return rest;
  }

  function irreducible(factor: FieldPolynomial): boolean {
    const x = [0n, 1n];
    const minusX = scale(x, -1n);
    const moduloFactor = (a: FieldPolynomial, b: FieldPolynomial) => remainder(multiply(a, b), factor);
    let frobenius = x;
    // Every reducible degree-d polynomial has an irreducible factor of degree at
    // most d/2. Such a factor divides x^(p^k) - x for its own degree k.
    for (let degree = 1; degree * 2 <= factor.length - 1; ++degree) {
      frobenius = power(frobenius, characteristic, one, moduloFactor);
      let a = factor;
      let b = add(frobenius, minusX);
      while (b.length > 1) [a, b] = [b, remainder(a, monic(b))];
      if (b.length === 0) return false;
    }
    return true;
  }

  return { read, add, multiply, monic, remainder, irreducible };
}

function natural(value: unknown): bigint {
  if ((typeof value === 'number' || typeof value === 'string') && /^\d+$/.test(String(value))) {
    return BigInt(value);
  }
  const rational = parseExactExpression(value);
  if (!rational || rational[1] !== 1n || rational[0] < 0n) throw new RangeError('Invalid power');
  return rational[0];
}

/** Verify polynomial identities in F_p[x]/(m), retaining all multiplicities of m. */
export function verifyRingTemplateCertificate(problem: RingTemplateProblem, answer: unknown): boolean {
  const characteristic = BigInt(problem.characteristic);
  const field = finiteField(characteristic);
  const modulus = field.monic(field.read(problem.modulus));
  const reduce = (poly: FieldPolynomial) => field.remainder(poly, modulus);
  const ringMultiply = (a: FieldPolynomial, b: FieldPolynomial) => reduce(field.multiply(a, b));
  if (problem.mode === 'inverse') {
    return equal(ringMultiply(reduce(field.read(problem.element)), reduce(field.read(answer))), one);
  }

  const twist = reduce(field.read(problem.twist));

  function tPolynomial(value: unknown): TemplatePolynomial {
    const coefficients = new Map<bigint, FieldPolynomial>();
    const entries: [string, unknown][] = Array.isArray(value) || record(value) ? Object.entries(value) : [['0', value]];
    for (const [degree, entry] of entries) {
      if (!/^(0|[1-9]\d*)$/.test(degree)) throw new RangeError('Invalid t exponent');
      const coefficient = reduce(field.read(entry));
      if (coefficient.length) coefficients.set(BigInt(degree), coefficient);
    }
    return coefficients;
  }

  function addTerm(poly: TemplatePolynomial, degree: bigint, coefficient: FieldPolynomial) {
    const sum = field.add(poly.get(degree) ?? [], coefficient);
    if (sum.length) poly.set(degree, sum);
    else poly.delete(degree);
  }

  function tMultiply(a: TemplatePolynomial, b: TemplatePolynomial): TemplatePolynomial {
    const product: TemplatePolynomial = new Map();
    for (const [i, left] of a) {
      for (const [j, right] of b) addTerm(product, i + j, ringMultiply(left, right));
    }
    return product;
  }

  function tPower(base: TemplatePolynomial, exponent: bigint): TemplatePolynomial {
    let result = tOne;
    while (exponent > 0n && result.size) {
      result = tMultiply(result, power(base, exponent % characteristic, tOne, tMultiply));
      exponent /= characteristic;
      if (exponent === 0n) break;
      // In characteristic p, Frobenius raises coefficients and multiplies
      // exponents by p without expanding cross terms.
      const next: TemplatePolynomial = new Map();
      for (const [degree, coefficient] of base) {
        const raised = power(coefficient, characteristic, one, ringMultiply);
        if (raised.length) next.set(degree * characteristic, raised);
      }
      base = next;
    }
    return result;
  }

  function tEqual(a: TemplatePolynomial, b: TemplatePolynomial): boolean {
    return a.size === b.size && [...a].every(([degree, coefficient]) => {
      const other = b.get(degree);
      return other !== undefined && equal(coefficient, other);
    });
  }

  function endpoints(poly: TemplatePolynomial): [FieldPolynomial, FieldPolynomial] {
    return [poly.get(0n) ?? [], [...poly.values()].reduce(field.add, [])];
  }

  function inModule(poly: TemplatePolynomial, multiplier: FieldPolynomial, dual = false): boolean {
    const [at0, at1] = endpoints(poly);
    return dual ? equal(at0, ringMultiply(multiplier, at1)) : equal(at1, ringMultiply(multiplier, at0));
  }

  if (problem.mode === 'local-cover') {
    if (!Array.isArray(answer) || !answer.length) return false;
    const cover: TemplatePolynomial = new Map();
    for (const chart of answer) {
      if (!record(chart)) return false;
      const denominator = tPolynomial(chart.s);
      const multiplier = tPolynomial(chart.bezout);
      const generator = tPolynomial(chart.g);
      const inverse = tPolynomial(chart.inverse);
      if (!inModule(denominator, one) || !inModule(multiplier, one)
        || !inModule(generator, twist) || !inModule(inverse, twist, true)
        || !tEqual(tMultiply(generator, inverse), tPower(denominator, natural(chart.power)))) return false;
      for (const [degree, value] of tMultiply(denominator, multiplier)) addTerm(cover, degree, value);
    }
    return tEqual(cover, tOne);
  }

  if (!record(answer)) return false;
  if (answer.exists === true) {
    const generator = tPolynomial(answer.g);
    return inModule(generator, twist) && tEqual(tMultiply(generator, tPolynomial(answer.inverse)), tOne);
  }
  if (answer.exists !== false) return false;
  const candidate = field.read(answer.factor);
  if (candidate.length < 2) return false;
  const factor = field.monic(candidate);
  if (field.remainder(modulus, factor).length || !field.irreducible(factor)) return false;
  const residue = field.remainder(twist, factor);
  return !equal(residue, one) && equal(field.remainder(field.read(answer.residue), factor), residue);
}
