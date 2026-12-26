export type Scalar = string | number | boolean | null
export type Row = Readonly<Record<string, Scalar>>
export type Field = {
  wire?: string
  aliases?: readonly string[]
  skip?: boolean
  optional?: boolean
  nullable?: boolean
} & ({type?: 'string', nonblank?: boolean, maxLength?: number}
  | {type: 'integer', min?: number, max?: number}
  | {type: 'boolean'})
export type Rule = (row: Row) => false | null | undefined | {message: string, field?: string}
export type Result =
  | {value: Row, issues?: undefined}
  | {issues: readonly {path: readonly string[], message: string}[]}
export type SchemaOptions = {strict?: boolean, output?: boolean}
export interface Model {
  decode(input: unknown, base?: Row): Result
  parse(text: string, base?: Row): Result
  encode(row: Row): Record<string, Scalar>
  pick(keys: readonly string[]): Model
  omit(keys: readonly string[]): Model
  partial(): Model
  schema(options?: SchemaOptions): object
  openapi(options?: SchemaOptions): object
  readonly '~standard': {
    readonly version: 1
    readonly vendor: 'novaui'
    validate(input: unknown): Result
  }
}
export function model(definitions: Record<string, Field>, checks?: readonly Rule[]): Model
export function setFieldLabel(input: HTMLInputElement, text: string): void
