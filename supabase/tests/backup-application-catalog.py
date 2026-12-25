#!/usr/bin/env python3
"""Narrow CI restore compatibility helpers, never operate on a database."""
import re
import sys
from pathlib import Path

# Exactly the non-semantic change observed in Database Check #647.
NESTED = "CHECK ((((length(rule_key) >= 3) AND (length(rule_key) <= 80)) AND (rule_key ~ '^[a-z0-9_.-]+$'::text)))"
FLAT = "CHECK (((length(rule_key) >= 3) AND (length(rule_key) <= 80) AND (rule_key ~ '^[a-z0-9_.-]+$'::text)))"


def restore_toc(toc):
    pattern = re.compile(r"^\d+; \d+ \d+ SCHEMA - public pg_database_owner\s*$")
    lines = toc.splitlines(keepends=True)
    hits = [i for i, line in enumerate(lines) if pattern.fullmatch(line)]
    if len(hits) != 1:
        raise ValueError("Expected exactly one template public schema TOC entry")
    lines[hits[0]] = ";" + lines[hits[0]]
    return "".join(lines)


def fingerprint_sql(sql):
    old = "'definition',pg_get_constraintdef(c.oid),'validated',c.convalidated"
    if sql.count(old) != 1:
        raise ValueError("Unexpected schema fingerprint SQL")
    # Scope by schema, table and constraint. Compare every other expression
    # byte-for-byte and always compare the constraint's validation state.
    new = (
        "'definition',CASE WHEN t.ns='public' AND t.name='nlp_rules' "
        "AND c.conname='nlp_rules_rule_key_check' "
        f"AND pg_get_constraintdef(c.oid)=$check${NESTED}$check$ "
        f"THEN $check${FLAT}$check$ ELSE pg_get_constraintdef(c.oid) END,"
        "'validated',c.convalidated"
    )
    return sql.replace(old, new)


if __name__ == "__main__":
    command, filename = sys.argv[1:]
    source = Path(filename).read_text()
    sys.stdout.write({"toc": restore_toc, "fingerprint": fingerprint_sql}[command](source))
