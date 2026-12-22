"""Generate a Nova row descriptor for the flat Task experiment."""
import re


def generate(descriptor):
    fields = {}
    enums = {}
    lines = iter(descriptor.splitlines())
    if next(lines) != 'record Task':
        raise ValueError('Expected Task')
    current = None
    for line in lines:
        parts = line.split(' ')
        if not all(re.fullmatch('[a-zA-Z_][a-zA-Z_0-9]*', p) for p in parts):
            raise ValueError('Only identifier-shaped wire names supported')
        kind, key, *args = parts
        if kind == 'case' and current is not None and not args:
            current.append(key)
            continue
        if key in fields:
            raise ValueError('Duplicate wire name')
        current = None
        if kind == 'enum':
            name, = args
            if name in enums:
                raise ValueError('One field per enum supported')
            current = enums[name] = []
            fields[key] = name + 'Column'
        elif kind in ('str', 'bool') and not args:
            fields[key] = 'TextColumn' if kind == 'str' else 'FlagColumn'
        else:
            raise ValueError('Unsupported field')

    output = ['module kanban_min', '', 'import ui.{TextColumn, FlagColumn, itemField, RowFilter}', '']
    for name, variants in enums.items():
        if not variants:
            raise ValueError('Empty enum')
        output += [f'type {name}Column {{ name str }}',
                   f'fn {name}Column @eq(value {name}) -> RowFilter {{',
                   '    ro label = match value {']
        output += [f'        {case} => "{case}"' for case in variants]
        output += ['    }', '    itemField(@name).eq(label)', '}', '']
    output += ['type TaskFields {', ',\n'.join(f'    {k} {v}' for k, v in fields.items()),
               '}', '', 'fn taskFields() -> TaskFields => {',
               ',\n'.join(f'    {k}: {v} {{ name: "{k}" }}' for k, v in fields.items()), '}', '']
    return '\n'.join(output)
