"""Offline delivery projection. All evidence values are tri-state observations."""
from math import isfinite

FIELDS = ("business", "compliance", "finalAnswer", "observable", "delivery",
          "executionFailure", "missingExecution", "noAction")


def assess(q, result, evidence=None):
    """Preserve the numerical grader result. Strict delivery requires positive evidence.

    observable=True also covers a fully visible text answer without a required
    execution. A known execution failure is a failure even with other logs missing.
    """
    if not isinstance(q, dict) or not isinstance(result, dict):
        raise TypeError("q and result must be dictionaries")
    if evidence is None:
        evidence = {}
    if not isinstance(evidence, dict):
        raise TypeError("invalid evidence")
    proof = None
    if "raw" in evidence:
        if __package__:
            from .contracts import extract
        else:
            from contracts import extract
        derived, proof = extract(q, evidence["raw"], evidence.get("observations") or {})
        evidence = dict(evidence)
        for key, value in derived.items():
            if value is not None and (value is False or evidence.get(key) is None):
                evidence[key] = value
    score, full = result.get("score"), result.get("full")
    if score is not None and (type(score) not in (int, float) or not isfinite(score) or not 0 <= score <= 100):
        raise ValueError("score must be finite and between 0 and 100 or null")
    if full is not None and type(full) is not bool:
        raise ValueError("full must be bool or null")
    for key in FIELDS:
        if evidence.get(key) is not None and type(evidence[key]) is not bool:
            raise ValueError(key + " must be bool or null")
    business, compliance, final, observable, delivery, failed, missing, no_action = (
        evidence.get(key) for key in FIELDS)
    if missing:
        observable = False
    if failed or no_action:
        business = False
    components = {"business": business, "compliance": compliance,
                  "finalAnswer": final, "observable": observable}
    failures = [k for k, v in (("noAction", no_action), ("executionFailure", failed)) if v]
    failures += [k for k in ("business", "compliance", "finalAnswer") if components[k] is False]
    if delivery is False:
        failures.append("delivery")
    unknown = [k for k, v in components.items() if v is not True]
    if failures:
        strict, reason = False, "failed:" + ",".join(failures)
    elif unknown:
        strict, reason = None, "missing:" + ",".join(unknown)
    else:
        strict, reason = True, "verified"
    return {"score": 0 if failed or no_action else score,
            "full": False if strict is False else full,
            **components, "delivery": strict, "reason": reason,
            "originalScore": score, "originalFull": full,
            **({"proof": proof} if proof is not None else {})}
