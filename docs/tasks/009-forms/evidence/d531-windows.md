# Проверка кандидата D531 для формы

Nova 1f8a787226b1a94baf242683474c857ee0bf9ee1, Windows, Clang. Состав выборки для проверки совместимости. Полный набор Nova не запускался.

## Компилятор release

Из корня Nova с собранной командой nova в PATH выполните в PowerShell

```powershell
$cases = @(git ls-files 'spec_tests/conformance/*d531_*.nv' 'spec_tests/conformance/*d525_*.nv' 'spec_tests/conformance/*d511_*.nv' 'spec_tests/conformance/*d238_*.nv' 'spec_tests/conformance/*d240_*.nv' | Where-Object { $_ -notmatch 'support|/src/' })
nova test @cases --toolchain clang --timeout 180 --jobs 3
```

Прошли все 91 проверки. Имена из отчёта приведены без расширения.

```text
spec_tests/conformance/d238_index_key_type_pos
spec_tests/conformance/d238_index_protocol
spec_tests/conformance/d240_mut_index_protocol
spec_tests/conformance/neg/carina_d511_dup_neg
spec_tests/conformance/neg/carina_d511_item_type_neg
spec_tests/conformance/neg/carina_d511_no_builder_neg
spec_tests/conformance/neg/carina_d511_no_ctor_neg
spec_tests/conformance/neg/carina_d511_no_finish_neg
spec_tests/conformance/neg/carina_d511_no_push_neg
spec_tests/conformance/neg/carina_d511_return_neg
spec_tests/conformance/neg/carina_d511_target_neg
spec_tests/conformance/neg/d238_index_key_other_repr_neg
spec_tests/conformance/neg/d238_index_key_type_read_neg
spec_tests/conformance/neg/d240_index_key_type_compound_neg
spec_tests/conformance/neg/d240_index_key_type_tuple_neg
spec_tests/conformance/neg/d240_index_key_type_write_neg
spec_tests/conformance/neg/d511_from_items_arg_neg
spec_tests/conformance/neg/d511_from_items_dup_neg
spec_tests/conformance/neg/d511_from_items_generic_neg
spec_tests/conformance/neg/d511_from_items_item_type_neg
spec_tests/conformance/neg/d511_from_items_no_builder_neg
spec_tests/conformance/neg/d511_from_items_no_ctor_neg
spec_tests/conformance/neg/d511_from_items_no_finish_neg
spec_tests/conformance/neg/d511_from_items_no_push_neg
spec_tests/conformance/neg/d511_from_items_return_neg
spec_tests/conformance/neg/d511_from_items_target_neg
spec_tests/conformance/neg/d511_generic_neg
spec_tests/conformance/neg/d525_binder
spec_tests/conformance/neg/d525_condition
spec_tests/conformance/neg/d525_cycle
spec_tests/conformance/neg/d525_default_changed
spec_tests/conformance/neg/d525_descriptor_attrs
spec_tests/conformance/neg/d525_descriptor_in_type
spec_tests/conformance/neg/d525_descriptor_serde
spec_tests/conformance/neg/d525_descriptor_serde_other
spec_tests/conformance/neg/d525_field_iteration_open
spec_tests/conformance/neg/d525_field_iteration_unowned
spec_tests/conformance/neg/d525_key_module_a
spec_tests/conformance/neg/d525_key_module_b
spec_tests/conformance/neg/d525_member_collides
spec_tests/conformance/neg/d525_member_collides_first
spec_tests/conformance/neg/d525_member_missing
spec_tests/conformance/neg/d525_member_type
spec_tests/conformance/neg/d525_multiple
spec_tests/conformance/neg/d525_read_field_unknown
spec_tests/conformance/neg/d525_read_requires_all
spec_tests/conformance/neg/d525_read_target
spec_tests/conformance/neg/d525_read_undefined
spec_tests/conformance/neg/d525_read_unknown
spec_tests/conformance/neg/d525_scope
spec_tests/conformance/neg/d525_source
spec_tests/conformance/neg/d525_source_private
spec_tests/conformance/neg/d525_source_sum
spec_tests/conformance/neg/d531_capture
spec_tests/conformance/neg/d531_escape
spec_tests/conformance/neg/d531_type_args
spec_tests/conformance/neg/d531_unknown
spec_tests/conformance/neg/d531_write
spec_tests/conformance/neg/d531_wrong_owner
spec_tests/conformance/standalone/carina_d511_builder
spec_tests/conformance/standalone/carina_d511_component
spec_tests/conformance/standalone/carina_d511_digits
spec_tests/conformance/standalone/carina_d511_explicit_self
spec_tests/conformance/standalone/carina_d511_flow
spec_tests/conformance/standalone/carina_d511_locals
spec_tests/conformance/standalone/carina_d511_method
spec_tests/conformance/standalone/d511_from_items_body
spec_tests/conformance/standalone/d511_from_items_effects
spec_tests/conformance/standalone/d511_from_items_finish
spec_tests/conformance/standalone/d511_from_items_generic
spec_tests/conformance/standalone/d511_from_items_nested
spec_tests/conformance/standalone/d511_from_items_slot
spec_tests/conformance/standalone/d511_generic
spec_tests/conformance/standalone/d525_attribute_reads
spec_tests/conformance/standalone/d525_default_carry
spec_tests/conformance/standalone/d525_family_example
spec_tests/conformance/standalone/d525_family_plain
spec_tests/conformance/standalone/d525_family_specialization
spec_tests/conformance/standalone/d525_key_array_a
spec_tests/conformance/standalone/d525_key_array_b
spec_tests/conformance/standalone/d531_builder
spec_tests/conformance/standalone/d531_control
spec_tests/conformance/standalone/d531_empty
spec_tests/conformance/standalone/d531_forms
spec_tests/conformance/standalone/d531_generic
spec_tests/conformance/standalone/d531_index
spec_tests/conformance/standalone/d531_nested
spec_tests/conformance/standalone/d531_private
spec_tests/conformance/standalone/d531_reverse
spec_tests/conformance/standalone/d531_syntax_example
spec_tests/conformance/standalone/d531_types_example
```

## Отдельные программы

В отладочной сборке компилятора выполнено `python -B docs/dev/research/17-metaprogramming/check_ui009.py`. Скрипт проверяет точный вывод или отказ проверки типов в строгом режиме эффектов.

```text
qualified PASS
generic PASS
library PASS
alias PASS
overload PASS
control_public PASS
control_private PASS
control_index PASS
visible PASS
both PASS
nested PASS
control PASS
control_effect PASS
bound PASS
bound_effect PASS
inline PASS
metadata PASS
pair PASS
wrong_owner PASS
19/19 passed
```
