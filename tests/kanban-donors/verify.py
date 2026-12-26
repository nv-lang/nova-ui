"""Check a fixed wire corpus independently against each adapter."""
import json
import subprocess
from pathlib import Path

from jsonschema import Draft202012Validator
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, ValidationError, field_validator

HERE = Path(__file__).resolve().parent


class Patch(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    task_title: str = Field(default='', validation_alias=AliasChoices('task_title', 'title'))
    progress: int = Field(default=0, ge=0, le=100)
    note: str | None = None

    @field_validator('task_title')
    @classmethod
    def validate_title(cls, value):
        if not value.strip() or len(value.encode('utf-16-le')) > 320:
            raise ValueError('title')
        return value


def pydantic(raw):
    try:
        return Patch.model_validate_json(raw).model_dump(exclude_unset=True)
    except ValidationError:
        return None


TITLE = {'type': 'string', 'maxLength': 160, 'pattern': r'\S'}
SCHEMA = {
    '$schema': 'https://json-schema.org/draft/2020-12/schema',
    'type': 'object', 'additionalProperties': False,
    'properties': {
        'title': TITLE, 'task_title': TITLE,
        'progress': {'type': 'integer', 'minimum': 0, 'maximum': 100},
        'note': {'type': ['string', 'null']},
    },
    'not': {'required': ['title', 'task_title']},
}


def expand(obj):
    if set(obj) == {'repeat', 'value'} or set(obj) == {'repeat', 'value', 'suffix'}:
        return obj['value'] * obj['repeat'] + obj.get('suffix', '')
    return obj


def run(*cmd, data=None):
    result = subprocess.run(cmd, cwd=HERE, input=data, stdout=subprocess.PIPE,
                            timeout=180, encoding='utf8')
    if result.returncode:
        raise RuntimeError(f'{cmd} exited {result.returncode}\n{result.stdout}')
    return result.stdout


def check(name, condition):
    if not condition:
        raise AssertionError(name)


def verify():
    cases = json.loads((HERE / 'cases.json').read_text(encoding='utf8'), object_hook=expand)
    check('case inventory', len(set(c['name'] for c in cases)) == len(cases) == 28)
    raw = [json.dumps(c['input'], separators=(',', ':'), ensure_ascii=False) for c in cases]
    data = '\n'.join(raw) + '\n'
    run('node', 'node_modules/typescript/bin/tsc', '--strict', '--exactOptionalPropertyTypes',
        '--module', 'nodenext', '--target', 'es2022', '--noEmit', 'patch.mts')
    results = {'Pydantic': [pydantic(line) for line in raw]}
    for name, command in [
        ('Zod + Standard Schema', ['node', 'patch.mts']),
        ('Serde', ['cargo', 'run', '--locked', '--quiet', '--bin', 'patch']),
    ]:
        # U+0085 is data in a JSON string, only LF separates records.
        results[name] = [json.loads(line) for line in run(*command, data=data).removesuffix('\n').split('\n')]
    Draft202012Validator.check_schema(SCHEMA)
    schema = Draft202012Validator(SCHEMA)
    differences = []
    for case in cases:
        valid = schema.is_valid(case['input'])
        if valid != (case['expected'] is not None):
            differences.append(case['name'])
        expected = case.get('pythonRust', case['expected'])
        check('JSON Schema ' + case['name'], valid == case.get('codepoints', expected is not None))
    check('JSON Schema differences', differences == ['emoji-over', 'bom', 'nel'])
    print('JSON Schema:', len(cases), 'checks, expected differences:', differences)
    for name, observations in results.items():
        differences = []
        for case, actual in zip(cases, observations, strict=True):
            expected = case['expected']
            if actual != expected:
                differences.append(case['name'])
            if name in ('Pydantic', 'Serde'):
                expected = case.get('pythonRust', expected)
            check((name, case['name'], actual), actual == expected)
        print(name, len(observations), 'checks, expected differences:', differences)
    print('TypeScript: positive fixture and 3 expected type errors OK')


if __name__ == '__main__':
    verify()
