Implement `template.py` exposing `render(template, context)` and `TemplateError(ValueError)`.

A small mustache-style template renderer:

- `{{name}}` inserts the value of `name` from `context`, HTML-escaped (`&`, `<`, `>`,
  `"`, `'` become `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`). Missing names and `None`
  render as the empty string; `False` renders as `False`, `0` as `0`.
- `{{{name}}}` inserts the value without escaping.
- Dotted names like `{{user.name}}` walk dicts. A name that is present but not a dict in
  the middle of a path is a `TemplateError`. A numeric segment indexes a list
  (`{{items.0}}`).
- Sections: `{{#name}}...{{/name}}` render the body once per item when the value is a
  non-empty list, once when it is a truthy non-list value (the value becomes the
  context inside), and never when it is falsey (`None`, `False`, `0`, `""`, `[]`, `{}`).
  Inside a list section the current item is looked up first: if it is a dict its keys
  shadow the outer context (names it does not have fall back to the outer context), and
  the special name `.` refers to the item itself (also `{{#list}}{{.}}{{/list}}` for a
  list of strings). A truthy non-list section value becomes the context for the body
  (again falling back to the outer context).
- Inverted sections: `{{^name}}...{{/name}}` render the body when `name` is falsey or
  missing, otherwise produce nothing.
- Comments: `{{! ... }}` produce nothing and may contain anything except `}}`.
- Sections nest; `{{#a}}` must be closed by `{{/a}}` in the right order or raise
  `TemplateError`. Stray closing tags or section names with whitespace or invalid
  characters raise `TemplateError`. A non-string template raises `TemplateError`.
  Whitespace around a tag name is trimmed (`{{ name }}` equals `{{name}}`); a name
  containing internal whitespace (like `{{a b}}`) is a `TemplateError`.
- Everything else is literal text (including a lone `{` and `}}` outside a tag, which
  is literal text).
- Standard library only. Add `test_template.py` covering escaping, sections, inverted
  sections, nested sections, dotted paths, comments, and error cases.
