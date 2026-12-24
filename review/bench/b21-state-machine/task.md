# Config state machine

The workspace holds `config.schema.json`: a JSON Schema (draft 2020-12 subset)
describing a configuration object, and `README.md` describing two helper
functions to build on top of it.

Write `statecheck.py` exposing:

```python
def validate(cfg, schema) -> list[str]
def apply_overlays(cfg, overlays) -> dict
```

`validate` returns a list of human-readable error strings (empty when valid);
`apply_overlays` returns a new config with overlays applied in order.

## validate(cfg, schema)

`schema` is a dict with:

- `type`: `"object"` (the only type supported at the top level).
- `properties`: mapping name → sub-schema.
- `required`: list of property names that must be present.

Each sub-schema has `type` one of `"string"`, `"integer"`, `"number"`,
`"boolean"`, `"array"`, and optionally:

- `enum`: list of allowed values (for string/integer/number/boolean).
- `minimum` / `maximum`: inclusive bounds (for integer/number).
- `minLength` / `maxLength`: bounds on string length (for string).
- `items`: sub-schema for array elements (for array; one level of nesting).
- `pattern`: regex a string must fully match (for string).

Rules:

1. A missing required property is an error: `missing: <name>`.
2. A present property whose type does not match its sub-schema `type` is an
   error: `<name>: expected <type>, got <json-type>`, where `<json-type>` is
   one of `string`, `integer`, `number`, `boolean`, `array`, `object`, `null`.
   Note: in JSON Schema an integer is also a valid number, but here `integer`
   and `number` are distinct expectations — a float `1.5` fails `integer`, and
   an int `2` passes `number`.
3. `enum` violation: `<name>: not in enum`.
4. `minimum`/`maximum` violation: `<name>: out of range [min, max]`.
5. `minLength`/`maxLength` violation: `<name>: length n out of [a, b]`.
6. `pattern` violation: `<name>: does not match pattern`.
7. Array element errors are reported as `<name>[<i>]: <sub-error>` where
   `<sub-error>` is the element's own error in the same format (recursively
   for nested arrays one level deep). Only the FIRST failing element of an
   array is reported; later bad elements are not.
8. Errors are returned in a deterministic order: first by property name as
   declared in `properties` (declaration order), then within a property by
   rule number above. Only the FIRST failing rule per property is reported
   (type error suppresses enum/range/etc. for that property).
9. Unknown properties (present in `cfg` but not in `properties`) are errors:
   `<name>: unknown property`. They sort after all known properties, in
   `cfg` insertion order.
10. `cfg` and `schema` are not mutated.

## apply_overlays(cfg, overlays)

`overlays` is a list of dicts. Each overlay is either:

- `{"set": {name: value}}` — set/replace those keys (deep-merge one level:
  a dict value replaces the whole value, it is not merged deeper), or
- `{"unset": [name, ...]}` — remove those keys (missing keys are ignored).

Rules:

1. Overlays apply in order; later overlays win.
2. `set` with a non-dict value replaces; `set` with a dict value replaces the
   whole key (no deep merge).
3. The result is a new dict; the input `cfg` is not mutated.
4. Unknown keys in `set` are allowed (they just appear in the result).

## Files and tests

Standard library only. Add `test_statecheck.py` covering: valid config, each
error kind, integer-vs-number distinction, nested array errors, declaration
order, unknown properties, overlay set/unset ordering, and non-mutation.