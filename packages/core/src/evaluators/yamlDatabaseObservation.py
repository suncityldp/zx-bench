"""Parse data only; emit structural evidence, never execute candidate YAML tags."""
import json
import math
import re
import sys
import yaml
from yaml.nodes import MappingNode, ScalarNode, SequenceNode
from yaml.tokens import ScalarToken


def observe(raw):
    if len(raw) > 200000:
        return {"kind": "unavailable", "reason": "input_resource_limit"}
    try:
        tokens = list(yaml.scan(raw, Loader=yaml.SafeLoader))
        if len(tokens) > 20000:
            return {"kind": "unavailable", "reason": "token_resource_limit"}
        documents = list(yaml.compose_all(raw, Loader=yaml.SafeLoader))
    except yaml.YAMLError:
        return {"kind": "measured", "checks": {"yaml_document": "fail"}, "fields": [], "comments": []}
    if len(documents) != 1 or not isinstance(documents[0], MappingNode):
        return {"kind": "measured", "checks": {"yaml_document": "fail"}, "fields": [], "comments": []}

    checks = {"yaml_document": "pass"}
    root = documents[0]
    entries = [(k.value, k, v) for k, v in root.value if isinstance(k, ScalarNode) and k.tag == "tag:yaml.org,2002:str"]
    database = [v for name, _, v in entries if name == "database"]
    db = database[0] if len(database) == 1 and isinstance(database[0], MappingNode) else None
    checks["database_top_level_mapping"] = "pass" if db is not None else "fail"
    required = ["host", "port", "name", "username", "pool_size"]
    direct = [(k.value, v) for k, v in db.value if isinstance(k, ScalarNode) and k.tag == "tag:yaml.org,2002:str"] if db is not None else []
    checks["required_direct_fields"] = "pass" if db is not None and all(any(name == key for name, _ in direct) for key in required) else "fail"
    loader = yaml.SafeLoader("")
    try:
        for key, expected in [("port", 5432), ("pool_size", None)]:
            matches = [node for name, node in direct if name == key]
            if db is None or len(matches) > 1:
                checks[key + "_numeric"] = "unmeasured"
                continue
            node = matches[0] if matches else None
            numeric = isinstance(node, ScalarNode) and node.tag in ["tag:yaml.org,2002:int", "tag:yaml.org,2002:float"]
            value = loader.construct_object(node) if numeric else None
            finite = type(value) in (int, float) and (not isinstance(value, float) or math.isfinite(value))
            status = "pass" if finite and (expected is None or value == expected) else "fail"
            if numeric and expected is None and not finite:
                status = "unmeasured"
            if numeric and (":" in node.value or re.fullmatch(r"[+-]?0[0-9_]+", node.value)):
                status = "unmeasured"
            if isinstance(node, ScalarNode) and node.style is None and not numeric and node.value:
                if node.value[0] in "+-.0123456789":
                    status = "unmeasured"
            checks[key + "_numeric"] = status
    finally:
        loader.dispose()
    visited, active, maps = set(), set(), []

    def visit(node):
        if id(node) in active:
            raise ValueError("recursive_alias")
        if id(node) in visited:
            return
        visited.add(id(node))
        if len(visited) > 10000:
            raise ValueError("node_resource_limit")
        active.add(id(node))
        if isinstance(node, MappingNode):
            names = []
            for key, value in node.value:
                if not isinstance(key, ScalarNode) or key.tag != "tag:yaml.org,2002:str":
                    raise ValueError("non_string_mapping_key")
                if key.value == "<<":
                    raise ValueError("merge_key_semantics")
                names.append(key.value)
                visit(value)
            if len(set(names)) != len(names):
                checks["unique_mapping_keys"] = "fail"
            maps.append(node)
        elif isinstance(node, SequenceNode):
            for item in node.value:
                visit(item)
        active.remove(id(node))

    try:
        visit(documents[0])
    except (ValueError, RecursionError) as error:
        checks.setdefault("unique_mapping_keys", "unmeasured")
        checks.update({"mapping_graph_review": "unmeasured", "field_comment_presence": "unmeasured", "comments_explanatory": "unmeasured"})
        return {"kind": "measured", "reason": str(error) or "parser_depth_limit", "checks": checks,
                "fields": [], "comments": [], "partialObservation": True,
                "partialObservationScope": "Unexpanded source-node predicates only; not resolved YAML semantics or task failure."}
    checks.setdefault("unique_mapping_keys", "pass")
    # Scalar token spans cover quoted hashes and entire block scalars. A # within
    # those spans is content, never a YAML comment or field explanation.
    spans = [(t.start_mark.index, t.end_mark.index) for t in tokens if isinstance(t, ScalarToken)]
    comments, offset = [], 0
    lines = raw.splitlines(keepends=True)
    span_index = 0
    for line_index, line in enumerate(lines):
        for column, char in enumerate(line):
            position = offset + column
            while span_index < len(spans) and spans[span_index][1] <= position:
                span_index += 1
            in_scalar = span_index < len(spans) and spans[span_index][0] <= position < spans[span_index][1]
            if char == "#" and not in_scalar and (column == 0 or line[column - 1].isspace()):
                comments.append({"line": line_index + 1, "column": column, "text": line[column + 1:].strip(),
                                 "standalone": not line[:column].strip()})
                break
        offset += len(line)

    fields = []

    # Evidence for all actual keys, including the database container and extra
    # fields. Ambiguous association in flow syntax is retained as unmeasured.
    for mapping in maps:
        same_line = {}
        for key, _ in mapping.value:
            same_line[key.start_mark.line] = same_line.get(key.start_mark.line, 0) + 1
        for key, value in mapping.value:
            row, col = key.start_mark.line, key.start_mark.column
            attached = []
            if not mapping.flow_style and same_line[row] == 1:
                attached += [c for c in comments if c["line"] == value.end_mark.line + 1
                             and not c["standalone"] and c["column"] >= value.end_mark.column]
                cursor = row - 1
                while cursor >= 0:
                    if not lines[cursor].strip():
                        cursor -= 1
                        continue
                    matches = [c for c in comments if c["line"] == cursor + 1 and c["standalone"] and c["column"] >= col]
                    if not matches:
                        break
                    attached = matches + attached
                    cursor -= 1
            status = "pass" if attached else "unmeasured"
            nonempty = "pass" if any(c["text"] for c in attached) else "fail" if attached else "unmeasured"
            scope = "required_database_field" if mapping is db and key.value in required else "database_container" if mapping is root and key.value == "database" else "other_mapping_field"
            fields.append({"key": key.value, "line": row + 1, "column": col, "comments": attached,
                           "scope": scope, "commentPresence": status, "commentTextNonempty": nonempty,
                           "note": "Presence/association only; explanatory meaning needs semantic review."})
    required_fields = [f for f in fields if f["scope"] == "required_database_field"]
    checks["field_comment_presence"] = "pass" if len(required_fields) == 5 and all(f["commentPresence"] == "pass" for f in required_fields) else "unmeasured"
    checks["required_comment_text_nonempty"] = "fail" if any(f["commentTextNonempty"] == "fail" for f in required_fields) else "pass" if len(required_fields) == 5 and all(f["commentTextNonempty"] == "pass" for f in required_fields) else "unmeasured"
    containers = [f for f in fields if f["scope"] == "database_container"]
    checks["container_comment_presence"] = containers[0]["commentPresence"] if len(containers) == 1 else "unmeasured"
    if not comments:
        checks["field_comment_presence"] = "fail"
    checks["comments_explanatory"] = "unmeasured"
    return {"kind": "measured", "checks": checks, "fields": fields, "comments": comments,
            "dialect": "PyYAML 6.0.3 SafeLoader; numeric dialect gaps remain unmeasured"}


try:
    assert yaml.__version__ == "6.0.3"
    request = json.load(sys.stdin)
    result = observe(request["raw"])
except Exception as error:
    result = {"kind": "unavailable", "reason": type(error).__name__}
print(json.dumps(result, ensure_ascii=True, allow_nan=False))
