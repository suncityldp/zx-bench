# Repair a JSON serialization regression report

The complete published `fast-json-stringify` 7.0.1 project is in `/workspace/project`, with its exact runtime dependencies already linked. No network or installation is needed. Its README, existing tests, documentation and license are part of the project context.

A service produces JSON object schemas from customer-supplied column names. Column names are literal JSON property names. Some valid schemas work with ordinary names but throw at serialization time for another legal column name. Run `node /workspace/public-repro.cjs` to see the report.

Repair the project so that declared property names and their values retain their identity, including punctuation and Unicode, wherever those properties occur in supported schemas. This applies to nested objects and array elements as well as schemas using the documented combinations and local or supplied external references. Distinct literal names must remain distinct; changing the schema or the customer's data is not a repair.

Inputs in this task use JSON-compatible schemas and well-formed Unicode scalar names. Unpaired UTF-16 surrogates and JavaScript functions embedded in schema objects are outside this input contract. Ordinary literal names that overlap JavaScript object properties remain in scope.

Keep the documented `require('/workspace/project')(schema, options)(value)` API and its established schema-directed behavior. In particular, keep declared-field filtering, required-field failures, union selection, defaults, referenced schemas and normal scalar/array serialization. Returning `JSON.stringify(value)` for every schema, ignoring schema constraints, deleting validation, or special-casing the report inputs does not satisfy the contract. You may reorganize implementation files and add helpers or regression tests; no particular implementation or changed-file list is required.

Do not change the supplied task, reproduction, dependencies, license, README, documentation, types, or existing tests. Added test files are permitted. Final delivery is the complete physical project as edited in this workspace; final chat prose is not scored. All regular project files and deletions are captured, including nonstandard extensions. New or changed symbolic links cannot be replayed by this delivery profile and will be reported as an artifact unknown rather than a functional failure.

Use the `run_js` tool to read, search, edit and run the project. It runs a real Node.js program with `fs` and `child_process` available. Working directory is `/workspace`. Each tool program has a whole 120-second limit; the complete trajectory has 40 minutes and at most 24 assistant responses. No package installation, network access or additional tools are available. You can use `node --test` directly for existing tests; coverage and TypeScript developer tools are not installed.

Assessment is based on actual emitted JSON or actual exceptions under this contract and normal API compatibility. It accepts alternative correct repairs. These are development evaluation cases, not a claim of an unseen production test set or a complete certification of the library.

The four score groups are literal property identity (35), nested objects and union behavior (25), local and external references (20), and normal API compatibility (20). Within each group the functional cases have equal weight. A failed case is counted once, without additional penalties for repeated error messages or implementation style.
