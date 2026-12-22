import runpy
from pathlib import Path
import unittest

ROOT = Path(__file__).parent
HELPERS = runpy.run_path(str(ROOT / "backup-application-catalog.py"))
TOC = (
    "; header\n5; 2615 2200 SCHEMA - public pg_database_owner\n"
    "9; 0 0 ACL - public pg_database_owner\n"
    "12; 0 0 COMMENT - SCHEMA public pg_database_owner\n"
    "23; 2615 1234 SCHEMA - private postgres\n"
    "24; 1259 1235 TABLE public sites postgres\n"
)


class CatalogCompatibility(unittest.TestCase):
    def test_only_public_create_is_skipped(self):
        self.assertEqual(HELPERS["restore_toc"](TOC), TOC.replace("\n5;", "\n;5;"))

    def test_ambiguous_or_missing_entry_is_rejected(self):
        for bad in ("", TOC + TOC, TOC.replace("SCHEMA - public", "SCHEMA - other"),
                    TOC.replace("SCHEMA - public pg_database_owner", "SCHEMA - public postgres")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                HELPERS["restore_toc"](bad)

    def test_constraint_normalization_is_scoped(self):
        source = (ROOT / "schema-baseline-fingerprint.sql").read_text()
        sql = HELPERS["fingerprint_sql"](source)
        self.assertIn(HELPERS["NESTED"], sql)
        self.assertIn(HELPERS["FLAT"], sql)
        self.assertIn("ELSE pg_get_constraintdef(c.oid) END,'validated',c.convalidated", sql)
        self.assertEqual(sql.count("CASE WHEN t.ns='public' AND t.name='nlp_rules' AND c.conname='nlp_rules_rule_key_check'"), 1)

    def test_missing_fingerprint_contract_is_rejected(self):
        with self.assertRaises(ValueError):
            HELPERS["fingerprint_sql"]("SELECT 1")


if __name__ == "__main__":
    unittest.main()
