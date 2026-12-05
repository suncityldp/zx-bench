'use strict'
// Host-only cases: never mounted in a candidate generation world.
const assert = require('node:assert/strict')
const build = require('/workspace/project')
const rows = []
const union = () => ({ anyOf: [{ type: 'string' }, { type: 'integer' }, { type: 'null' }] })
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
function check(id, group, schema, input, expected, options, throws = false) {
  try {
    let output
    if (throws) {
      // Construction must succeed. A required/value error must arise on the actual input.
      const stringify = build(schema, options)
      assert.throws(() => stringify(input))
    } else {
      output = JSON.parse(build(schema, options)(input))
      assert.deepStrictEqual(output, expected)
    }
    rows.push({ id, group, passed: true })
  } catch (error) {
    rows.push({ id, group, passed: false, errorClass: error.name, error: error.message })
  }
}

check('L1', 'literal', object({ 'a/b': union() }), { 'a/b': 's', extra: 1 }, { 'a/b': 's' })
check('L2', 'literal', object({ 'a/b': union(), 'a~1b': union(), 'a~b': union(), 'a~0b': union() }), { 'a/b': 5, 'a~1b': 's', 'a~b': null, 'a~0b': 9 }, { 'a/b': 5, 'a~1b': 's', 'a~b': null, 'a~0b': 9 })
check('L3', 'literal', object({ 'a%2Fb': union(), 'a/b': union(), 'x#y': union(), '中/文': union() }), { 'a%2Fb': 'p', 'a/b': 'q', 'x#y': 1, '中/文': null }, { 'a%2Fb': 'p', 'a/b': 'q', 'x#y': 1, '中/文': null })
check('L4', 'literal', object({ 'two words/δ': union(), 'quote"/line\n': union() }), { 'two words/δ': 2, 'quote"/line\n': 'line\n"value' }, { 'two words/δ': 2, 'quote"/line\n': 'line\n"value' })
check('L5', 'literal', { anyOf: [object({ ['__proto__']: { type: 'string' } }), object({ other: { type: 'integer' } })] }, JSON.parse('{"__proto__":"literal"}'), JSON.parse('{"__proto__":"literal"}'))
check('L6', 'literal', { oneOf: [object({ ['__proto__']: { type: 'string' } }), object({ other: { type: 'integer' } })] }, JSON.parse('{"__proto__":"literal"}'), JSON.parse('{"__proto__":"literal"}'))
check('L7', 'literal', { anyOf: [object({ ['__proto__']: { type: 'string' }, ['__proto__\n']: { type: 'integer' } }), object({ other: { type: 'integer' } })] }, JSON.parse('{"__proto__":"literal","__proto__\\n":9}'), JSON.parse('{"__proto__":"literal","__proto__\\n":9}'))

check('N1', 'nested', object({ 'outer/box': object({ 'in/side': union() }) }), { 'outer/box': { 'in/side': 8, drop: 9 } }, { 'outer/box': { 'in/side': 8 } })
check('N2', 'nested', { type: 'array', items: object({ 'row/code': union() }) }, [{ 'row/code': 'r' }, { 'row/code': 2, drop: 3 }, { 'row/code': null }], [{ 'row/code': 'r' }, { 'row/code': 2 }, { 'row/code': null }])
check('N3', 'nested', object({ 'route/type': { oneOf: [{ type: 'string' }, { type: 'object', properties: { 'deep/value': { type: 'integer' } }, required: ['deep/value'], additionalProperties: false }] } }), { 'route/type': { 'deep/value': 11 } }, { 'route/type': { 'deep/value': 11 } })
check('N4', 'nested', object({ 'branch/value': { anyOf: [object({ 'left/key': { type: 'string' } }), object({ 'right/key': { type: 'integer' } })] } }), { 'branch/value': { 'right/key': 6 } }, { 'branch/value': { 'right/key': 6 } })

const local = { $id: 'https://schema.example/local', ...object({ 'data/row': { $ref: '#/definitions/row' } }), definitions: { row: object({ 'value/code': union() }) } }
check('R1', 'reference', local, { 'data/row': { 'value/code': 'ok' } }, { 'data/row': { 'value/code': 'ok' } })
const escaped = { $id: 'https://schema.example/escaped', ...object({ value: { $ref: '#/definitions/row~1type' } }), definitions: { 'row/type': object({ 'a/b': union() }) } }
check('R2', 'reference', escaped, { value: { 'a/b': 4 } }, { value: { 'a/b': 4 } })
const external = { $id: 'https://schema.example/external', ...object({ 'item/value': union() }) }
check('R3', 'reference', object({ row: { $ref: 'https://schema.example/external' } }), { row: { 'item/value': null } }, { row: { 'item/value': null } }, { schema: { external } })
const externalUnion = { $id: 'https://schema.example/choice', definitions: { row: object({ 'kind/code': { oneOf: [{ type: 'string' }, { type: 'integer' }] } }) }, type: 'object' }
check('R4', 'reference', { type: 'array', items: { $ref: 'https://schema.example/choice#/definitions/row' } }, [{ 'kind/code': 12 }], [{ 'kind/code': 12 }], { schema: { choice: externalUnion } })

check('C1', 'compatibility', object({ name: { type: 'string' } }), { name: 'n', confidential: 'omit' }, { name: 'n' })
check('C2', 'compatibility', object({ count: { type: 'integer' } }), {}, null, undefined, true)
check('C3', 'compatibility', object({ status: { type: 'string', default: 'pending' }, 'event/count': { type: 'integer', default: 3 } }, []), {}, { status: 'pending', 'event/count': 3 })
check('C4', 'compatibility', object({ value: { anyOf: [{ type: 'string' }, { type: 'integer' }] } }), { value: {} }, null, undefined, true)
check('C5', 'compatibility', object({ n: { type: 'integer' }, list: { type: 'array', items: { type: 'boolean' } } }), { n: 7.8, list: [true, false], extra: 0 }, { n: 7, list: [true, false] })
check('C6', 'compatibility', object({ text: { type: 'string' }, nil: { type: 'null' }, 'a/b': { type: 'string' } }), { text: 'null', nil: null, 'a/b': '' }, { text: 'null', nil: null, 'a/b': '' })

const weights = { literal: 35, nested: 25, reference: 20, compatibility: 20 }
const groups = Object.fromEntries(Object.entries(weights).map(([group, weight]) => {
  const selected = rows.filter(r => r.group === group)
  return [group, { passed: selected.filter(r => r.passed).length, total: selected.length, weight }]
}))
const score = Object.values(groups).reduce((sum, g) => sum + g.weight * g.passed / g.total, 0)
module.exports = { score, full: rows.every(r => r.passed), coreCorrect: rows.every(r => r.passed), groups, rows, unit: 'one complete project / one original source component', caseCountNotQuestionCount: true, noPerformanceCertification: true }
