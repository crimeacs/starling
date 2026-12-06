# Cross-Harness Spec Checklist (Gemini Pro Explorer — Arm z)

## 1. voluptuous
- `Undefined.__bool__`: add `def __bool__(self): return False` (stub only has Py2 `__nonzero__`).
- `schema_builder.py` missing exports: `Self`, `default_factory`, `raises(exc, msg=None, regex=None)`, `message`, `validate`, `_args_to_dict`, `_merge_args_with_kwargs`, `Extra`, `Schema._compile*`, `Schema.extend`, `Schema.infer`.
- `_compile` order: `Self` -> `__voluptuous_compile__` -> `isinstance(schema, Object)` (MUST precede `Mapping` because `Object` subclasses `dict`!) -> `Mapping` -> `list`/`tuple` (`namedtuple` reconstructed via `type(data)(*out)`) -> `set`/`frozenset` -> `_compile_scalar`.
- Empty containers `{}` / `[]` / `()` / `set()` / `frozenset()` match empty containers ONLY (unless dict `ALLOW_EXTRA`/`REMOVE_EXTRA`).
- `Remove` hashes by identity; in dicts, if value fails `Remove` validator, treat key as extra rather than raising value error.
- `Exclusive` & `Inclusive` group errors append `VirtualPathComponent(group)` to `path`.
- Missing key with `default` (`Required`, `Optional`, `Inclusive`): call `default()` AND validate the default value through the value schema!
- `Schema.extend`: delete equal existing key before inserting overriding `Marker` key (`Required('a') == 'a'`).
- `SomeOf`: handle `max_valid=0` (`max_valid if max_valid is not None else len(validators)`).
- `MultipleInvalid`: delegates `.msg`, `.path`, `.error_message` to `self.errors[0]`; `add()` / `prepend()`.

## 2. tinydb
- `with_typehint(baseclass)`: MUST return `object` at runtime (`baseclass` only when `TYPE_CHECKING`), otherwise `TinyDB` inherits uninitialized `Table` methods instead of forwarding via `__getattr__` to `self.table(self.default_table_name)`!
- `utils.py`: define `_immutable` (`raise TypeError('Object is immutable')`), `freeze` (recursively converts `dict -> FrozenDict`, `list -> tuple`, `set -> frozenset`), and `LRUCache` (`length`, `lru`, `get` moving to end, `set` respecting `capacity == 0` and `None`, `clear`).
- `table.py`: handle JSON `str` keys vs `MemoryStorage` `int` keys in `_read_table`, `get(doc_id=..., doc_ids=...)`, `contains`, `_get_next_id`; return shallow copy from `search()` query cache; call `clear_cache()` on every write (`insert`, `insert_multiple`, `update`, `update_multiple`, `upsert`, `remove`, `truncate`); reject non-`Mapping` inserts (`ValueError`) and duplicate `Document.doc_id` (`ValueError`).
- `queries.py`: bare `Query()` without path raises `RuntimeError`/`ValueError` unless `allow_empty_path=True` (`noop`, `fragment`); freeze `rhs`/`args`/`items`/`cond` in `hashval` (`__lt__`/`__le__`/`__gt__`/`__ge__`, `test`, `one_of`, `any`, `all`, `fragment`); `where(key)` returns `Query()[key]`.
- `storages.py`: `JSONStorage.read()` returns `None` when file size is `0`; `JSONStorage.write(data)` MUST call `json.dumps(data, **self.kwargs)` BEFORE `seek(0)`/`truncate()` so unserializable input does not wipe the file!
- `middlewares.py`: `CachingMiddleware` flushes after `WRITE_CACHE_SIZE` writes and on `close()`.
