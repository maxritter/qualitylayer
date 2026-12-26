#!/usr/bin/env python3
"""Self-test: python3 test_rows.py  (values and keys, read from given outputs; nothing is run)."""
import json
import os
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True

from check_result import CannotCompare
from outputs import read_rows, row_difference
from plan import read_plan
from reasons import explain


def rows(*values):
    """JSON lines with one row per value, each given as JSON text."""
    return "\n".join(f'{{"id": {number}, "v": {value}}}' for number, value in enumerate(values, 1)).encode()


def differs(old, new, key=("id",)):
    return row_difference(old, new, list(key), [])


def moving_case(written=("", ""), **more):
    """The case as the comparison file gives it, so its own numbers are read the same way; `written` puts one in as text."""
    with tempfile.TemporaryDirectory() as folder:
        with open(os.path.join(folder, "compare.json"), "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"cases": [{"name": "Case", "run": "x", "output": "rows", "key": ["id"], "reasons": [], **more}]}).replace(*written))
        return read_plan(os.path.realpath(folder), "compare.json")["cases"][0]


def rules(old, new, **more):
    return [found["ruleId"].split("/")[1] for found in explain(moving_case(**more), old, new)[1]]


class ValuesTest(unittest.TestCase):
    def test_each_type_and_digit_counts(self):
        for was, now in (("true", "1"), ("1", '"1"'), ("null", '""'), ("0", "false"), ("1.10", "1.1"), ('{"a": 1}', '{"a": true}'),
                         ("100000000000000.01", "100000000000000.02"), ("[0.1]", "[0.10000000000000000001]")):
            with self.subTest(was=was, now=now):
                self.assertIsNone(differs(rows(was), rows(was)))
                self.assertIn("1 rows changed", differs(rows(was), rows(now)))
                self.assertEqual(rules(rows(was), rows(now)), ["no-reason"])

    def test_a_missing_field_is_not_null(self):
        old, new = b'{"id": 1, "v": null}', b'{"id": 1}'
        self.assertIn("v None -> missing", differs(old, new))
        self.assertEqual(rules(old, new), ["no-reason"])
        self.assertIn("1 of them only by the type of their key", differs(b'{"id": 1}', b'{"id": "1"}'))

    def test_a_tolerance_is_for_two_numbers(self):
        for was, now in (("null", "0"), ('""', '"0"'), ("true", "1"), ("1", '"1"'), ("0", "0.02")):
            with self.subTest(was=was, now=now):
                self.assertEqual(rules(rows(was), rows(now), tolerance=0.01), ["no-reason"])
        self.assertEqual(rules(rows("1.00"), rows("1.01"), tolerance=0.01), [])

    def test_totals_keep_every_digit(self):
        wei = "1000000000000.000000000000000001", "1000000000000.000000000000000002"
        reason = {"why": "One more.", "columns": ["v"], "keys": [1]}
        self.assertEqual(rules(rows(wei[0]), rows(wei[1]), reasons=[reason], totals={"v": 0}), ["total"])

    def test_a_sum_that_would_lose_digits_is_refused(self):
        def two(first, second):
            return f'{{"id": 1, "v": {first}}}\n{{"id": 2, "v": {second}}}'.encode()
        reason = {"why": "One more.", "columns": ["v"], "keys": [2]}
        old, new = two("1e100", 1), two("1e100", 2)
        with self.assertRaisesRegex(CannotCompare, "digits"):
            rules(old, new, reasons=[reason], totals={"v": 0})

    def test_bytes_that_are_no_text_and_blanks_at_the_end_count(self):
        self.assertIsNotNone(differs(b"id,v\n1,\xff\n", b"id,v\n1,\xfe\n"))
        self.assertIsNotNone(differs(b"id,v\n1,a \n", b"id,v\n1,a\n"))

    def test_a_name_that_stands_twice_is_refused(self):
        for raw, said in ((b"id,v,v\n1,2,3\n", "column `v` stands twice in the header"), (b'{"id": 1, "v": 2, "v": 3}', "field `v` stands twice")):
            with self.assertRaisesRegex(CannotCompare, said):
                read_rows(raw)
        self.assertIn("stands twice", differs(b"id,v\n1,2\n", b"id,v,v\n1,3,2\n"))

    def test_an_output_no_reader_takes_is_refused(self):
        with self.assertRaises(CannotCompare):
            read_rows(b"id,v\n1," + b"x" * 200_000 + b"\n")


class KeysTest(unittest.TestCase):
    OLD = b'a,b,v\n"X, Y",Z,1\nX,"Y, Z",1\n'

    def test_columns_of_a_key_are_never_run_together(self):
        reason = {"why": "Agreed.", "columns": ["v"], "keys": [["X", "Y, Z"]]}
        for old in (self.OLD.replace(b'X,"Y, Z",1\n', b""), self.OLD):
            new = old.replace(b'"X, Y",Z,1', b'"X, Y",Z,2')
            self.assertEqual(rules(old, new, key=["a", "b"], reasons=[reason]), ["no-reason", "did-not-move"])
            self.assertEqual(rules(old, new, key=["a", "b"], reasons=[{**reason, "keys": [["X, Y", "Z"]]}]), [])
            self.assertIsNone(differs(old, old, ("a", "b")))

    def test_a_key_keeps_its_type_in_json(self):
        old, new = b'[{"id": 1, "v": 1}, {"id": "1", "v": 1}]', b'[{"id": 1, "v": 2}, {"id": "1", "v": 1}]'
        self.assertIsNone(differs(old, old))
        for named, found in ((1, []), ("1", ["no-reason", "did-not-move"])):
            self.assertEqual(rules(old, new, reasons=[{"why": "Agreed.", "columns": ["v"], "keys": [named]}]), found)

    def test_a_key_of_another_type_is_named(self):
        reason = {"why": "Agreed.", "columns": ["v"], "keys": ["1"]}
        with self.assertRaisesRegex(CannotCompare, "row 1 by a value of another type"):
            rules(rows("1"), rows("2"), reasons=[reason])

    def test_a_number_as_a_key_is_named_as_it_is_written(self):
        for old, new in ((b'{"id": 1e-7, "v": 1}', b'{"id": 1e-7, "v": 2}'), (b"id,v\n1e-7,1\n", b"id,v\n1e-7,2\n")):
            case = moving_case(reasons=[{"why": "Agreed.", "columns": ["v"], "keys": ["KEY"]}], written=("\"KEY\"", "1e-7"))
            self.assertEqual(explain(case, old, new)[1], [])

    def test_a_key_of_another_length_is_refused(self):
        with self.assertRaisesRegex(CannotCompare, "each key"):
            moving_case(key=["a", "b"], reasons=[{"why": "Agreed.", "columns": ["v"], "keys": ["X, Y"]}])


if __name__ == "__main__":
    unittest.main(verbosity=2)
