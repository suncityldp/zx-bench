# Filing-backed audit ledger

An account reconciliation needs a structured audit ledger reconstructed from the complete relevant XBRL filing below. This is an original synthetic business filing, not an actual issuer disclosure. Use XBRL 2.1 (2003 Recommendation, corrected errata to 2013-02-20), not Calculations1.1. The relationships are provided as raw discovered linkbases, not an already resolved relationship list.

The client account reference is `ledger-AC17`, entity identifier `AC17` under scheme `urn:ledger:entity`, currency USD. For each reported `CashNet` or `PortfolioNet` occurrence belonging to that entity and currency, create one ledger record under role `urn:ledger:role:r7`. Determine whether its calculation binds under the standard. For bound records, construct all actual contributing occurrence entries with their effective relationship weight and reported source value. For unbound records use an empty entries array. Do not include another entity or currency. Do not judge or correct numerical calculation consistency; this export records the reporting relationships, not a certified cash balance.

Return one JSON object with `accountId`, `currency`, `ledger`, `summary`.
- `accountId` is the client reference above and `currency` is its ISO code.
- `ledger` is an array of records `{sumFact,bound,reportedValue,entries}`; `sumFact` is the actual XML occurrence id, `bound` is boolean, and `reportedValue` is its reported numeric value or null. Each entry is `{sourceFact,concept,weight,value}`: actual contributing occurrence id, its expanded concept QName, effective numeric relationship weight, and its reported numeric value. Expanded QNames may use `{namespace-uri}local`; equivalent unambiguous QNames are accepted.
- `summary` is `{boundCount,unboundCount}`, the counts of the emitted record states.

Object/array order and equivalent decimal representations do not affect scoring. A ledger's relationship membership/state/sign and the corresponding values form one record; one initiating relationship error is not repeatedly charged through its dependent values or summary. Pure copied-value or summary errors are reported separately and cannot alone trigger the cloud contrast arm. No explanation or proof is required.

The package contains the relevant taxonomy, two reporting roles, all referenced linkbases, and the instance. There are no hidden taxonomy defaults, imported additional calculation relationships, or XDT dimensional relationships. Standard XBRL base schemas have their usual normative definitions. All custom schema documents and raw instance facts are included below.
