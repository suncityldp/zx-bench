'use strict'
const build = require('/workspace/project')
for (const name of ['status', 'status/code']) {
  const schema = {
    $id: 'https://schemas.example/report', type: 'object',
    properties: { [name]: { anyOf: [{ type: 'string' }, { type: 'integer' }] } },
    required: [name], additionalProperties: false
  }
  const input = { [name]: 'ready' }
  try {
    const output = build(schema)(input)
    console.log(JSON.stringify({ name, input, output, expected: input }))
  } catch (error) {
    console.log(JSON.stringify({ name, input, error: error.message, expected: input }))
  }
}
