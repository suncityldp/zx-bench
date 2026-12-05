# Development reference — review A

Status: accept. Independently derived from public/task.json and public/evaluation.json, with only the two official standards named by the task consulted. This is a same-system fresh-role reference, not a human or independent-foundation review. C61 and C67 are separate case obligations within one mother group. Their conclusions do not earn credit for each other.

The supplied signature, supported-algorithm, time and revocation facts are accepted as synthetic premises. No DER, cryptographic execution, solver, API candidate or normal candidate was used.

## C61

| Path | Result | Sufficient case-specific basis |
| --- | --- | --- |
| h31 = c17 / c36 / c82 | Accept | c36 has equal subject and issuer DN, hence is self-issued despite its new key. As an intermediate it consumes no non-self-issued CA slot under c17's pathLenConstraint=0; its outside DNS SAN is exempt from the inherited name check. c82 is checked and ops.cedar.example fits cedar.example. The key sequence is r7 → k8 → k8b → u14. Every certificate carries policy .11. |
| h74 = c17 / c52 / c95 | Reject | c52 is a non-self-issued intermediate CA after c17, exceeding c17's zero allowance. Its matching DNS name and the otherwise matching policy/signing chain cannot cure this failure. |

r23 is backed by h31, leaf key-u14 and URI customer C9. Apply its present phone key as null. r58 has no valid path and has no effect.

```json
{
  "caseId": "C61",
  "paths": {"h31": true, "h74": false},
  "finalProfile": {
    "customerId": "C9",
    "name": "杉禾设备",
    "phone": null,
    "contact": "陈予"
  },
  "appliedIds": ["r23"]
}
```

## C67

For readability only, A=.11, B=.22 and C=.33 denote the full OIDs under 1.3.6.1.4.1.55555.

| Path | Result | Sufficient case-specific basis |
| --- | --- | --- |
| h26 = d14 / d43 / d68 | Accept | Mapping is enabled: d14's A→B and d43's B→C preserve an A-rooted policy branch ending at d68's C. This satisfies the explicit initial A requirement. The two CA path limits and keyCertSign usages are sufficient. |
| h85 = d14 / d43 / d91 | Reject | After A→B→C, d91 asserts A rather than expected C. There is no anyPolicy or alternative surviving branch; explicit policy is required. Merely finding A in this leaf does not establish an A-rooted valid path. |

The h26 leaf binds buyer/p47 and key-p47 to e35. Execute acceptanceChanged only. e72 fails path validation. p47 and v28 share a name but are different identities.

```json
{
  "caseId": "C67",
  "paths": {"h26": true, "h85": false},
  "purchaseOrder": "PO6",
  "confirmedBy": {"personId": "p11", "name": "陶然"},
  "acceptanceContact": {"personId": "p47", "name": "顾宁"},
  "vendorManager": {"personId": "v21", "name": "叶舟"},
  "appliedEventIds": ["e35"]
}
```

## Standard basis and assessment

The self-issued, path-length and name-check conclusions follow [RFC5280](https://www.rfc-editor.org/rfc/rfc5280), sections 4.2.1.9, 4.2.1.10 and 6.1. The mapped policy branch is also expressible by the equivalent graph algorithm in [RFC9618](https://www.rfc-editor.org/rfc/rfc9618.html), sections 5.4–5.5. Either correct equivalent algorithm or sufficient equivalent reasoning is acceptable; no implementation or numbered procedure is required.

No substantive definition defect was found. Public certificates and inputs suffice for all requested decisions. The evaluation's same-cause rule correctly separates a path error from its inevitable downstream effect, without declaring incorrect support correct. No extra private solution hints are needed. This author-side standard consultation qualifies a reference under the stated professional-knowledge premise; it is not closed-book, budget-matched candidate evidence or a difficulty validation.