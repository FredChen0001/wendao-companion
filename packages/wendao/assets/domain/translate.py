"""Bidirectional keyword/template matching service over the translations dataset."""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any


from slots import extract, fill, make_template

MAX_SPAN_CHARS = 120


class TranslationError(RuntimeError):
    """A user-facing translation service error."""


def _is_cjk(ch: str) -> bool:
    code = ord(ch)
    return (
        0x3000 <= code <= 0x9FFF
        or 0xFF00 <= code <= 0xFFEF
        or 0x20000 <= code <= 0x3FFFF
    )


class TranslationService:
    """Load the translations dataset and match keywords/templates in free text.

    Custom entries stored in the control database (managed from the admin
    page) are merged on top of the imported dictionary and take precedence,
    so they can both extend and correct the official translations.
    """

    def __init__(self, data_root: Path, control_database=None):
        self.data_root = data_root
        self.db_path = data_root
        self.control_database = control_database
        self._key: tuple[int, int] | None = None
        self._forward: dict[str, str] = {}
        self._reverse: dict[str, str] = {}
        self._start_chars: set[str] = set()
        self._prefix2: set[str] = set()
        self._custom_key: tuple[int, int] | None = None
        self._custom_forward: dict[str, str] = {}
        self._custom_reverse: dict[str, str] = {}
        self._merged_start_chars: set[str] = set()
        self._merged_prefix2: set[str] = set()
        self._entries = 0
        self._files: list[str] = []
        self._updated_at: str | None = None

    # ------------------------------------------------------------------ load

    def _load(self) -> None:
        if not self.db_path.is_file():
            return
        stat = self.db_path.stat()
        key = (stat.st_mtime_ns, stat.st_size)
        if self._key == key:
            return
        connection = sqlite3.connect(
            self.db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10
        )
        try:
            rows = connection.execute(
                "SELECT en, zh, en_key, zh_key, source_file FROM translation_entries"
            ).fetchall()
        finally:
            connection.close()
        forward: dict[str, str] = {}
        reverse: dict[str, str] = {}
        start_chars: set[str] = set()
        prefix2: set[str] = set()
        for en, zh, en_key, zh_key, _source in rows:
            forward.setdefault(en_key, zh)
            reverse.setdefault(zh_key, en)
            if zh_key:
                start_chars.add(zh_key[0])
                if len(zh_key) >= 2 and _is_cjk(zh_key[0]):
                    prefix2.add(zh_key[:2])
        self._forward = forward
        self._reverse = reverse
        # Case-insensitive English lookups: "shaper" resolves to "Shaper".
        self._forward_ci: dict[str, str] = {}
        for key, value in forward.items():
            self._forward_ci.setdefault(key.lower(), value)
        self._start_chars = start_chars
        self._prefix2 = prefix2
        # Seed the merged pruning sets so matching works even when no control
        # database (and therefore no custom entries) is attached.
        self._merged_start_chars = set(start_chars)
        self._merged_prefix2 = set(prefix2)
        self._entries = len(rows)
        self._key = key
        self._files = self._read_manifest_files()
        self._updated_at = key[0]

    def _read_manifest_files(self) -> list[str]:
        manifest_path = self.db_path.parent / "manifest.json"
        if not manifest_path.is_file():
            return []
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            return list(manifest.get("files", []))
        except (OSError, json.JSONDecodeError):
            return []

    def _require_index(self) -> None:
        self._load()
        if not self.db_path.is_file():
            raise TranslationError(
                "translations dataset is not built; run "
                "`wendao-translations-import --source <PoeCharm>/Data/Translate/zh-rCN` first"
            )

    # ------------------------------------------------------------------ custom

    def _refresh_custom(self) -> None:
        """Merge control-DB custom entries over the imported dictionary."""
        if self._custom_key is not None:
            return
        key = (0, 0)
        with sqlite3.connect(
            self.db_path.resolve().as_uri() + "?mode=ro", uri=True
        ) as db:
            db.row_factory = sqlite3.Row
            rows = (
                db.execute("select en,zh from translation_overrides").fetchall()
                if db.execute(
                    "select 1 from sqlite_schema where name='translation_overrides'"
                ).fetchone()
                else []
            )
        forward: dict[str, str] = {}
        reverse: dict[str, str] = {}
        start_chars: set[str] = set(self._start_chars)
        prefix2: set[str] = set(self._prefix2)
        for row in rows:
            en_key, _ = extract(str(row["en"]))
            zh_key, _ = extract(str(row["zh"]))
            forward[en_key] = str(row["zh"])
            reverse[zh_key] = str(row["en"])
            if zh_key:
                start_chars.add(zh_key[0])
                if len(zh_key) >= 2 and _is_cjk(zh_key[0]):
                    prefix2.add(zh_key[:2])
        self._custom_forward = forward
        self._custom_reverse = reverse
        self._custom_forward_ci = {key.lower(): value for key, value in forward.items()}
        self._custom_key = key
        # Refresh the merged pruning sets used by span enumeration.
        self._merged_start_chars = start_chars
        self._merged_prefix2 = prefix2

    def _lookup(self, key: str) -> tuple[str, str] | None:
        """(direction, value) with custom entries taking precedence.

        English keys also resolve case-insensitively ("shaper" -> "Shaper");
        the first match wins so the cased dictionary keys keep priority.
        """
        for source in (self._custom_forward, self._forward):
            if key in source:
                return ("forward", source[key])
        for source in (self._custom_reverse, self._reverse):
            if key in source:
                return ("reverse", source[key])
        lowered = key.lower()
        for source in (getattr(self, "_custom_forward_ci", {}), self._forward_ci):
            if lowered in source:
                return ("forward", source[lowered])
        return None

    # ------------------------------------------------------------------ api

    def status(self) -> dict[str, Any]:
        self._load()
        if not self.db_path.is_file():
            return {"built": False, "path": str(self.db_path)}
        return {
            "built": True,
            "path": str(self.db_path),
            "entries": self._entries,
            "files": self._files,
            "forward_keys": len(self._forward),
            "reverse_keys": len(self._reverse),
            "custom_entries": len(self._custom_forward),
        }

    def display_labels(self, terms: list[str], target: str) -> dict[str, str]:
        """Translate whole display labels. Leave unmatched and ambiguous fragments intact."""
        self._require_index()
        self._refresh_custom()
        labels = {}
        for term in terms:
            key, tokens = extract(term)
            found = self._lookup(key)
            if not found:
                continue
            direction, value = found
            if direction == "forward" and target == "zh":
                template = make_template(value, len(tokens))
            elif direction == "reverse" and target == "en":
                template = extract(value)[0]
            else:
                continue
            positions = [int(n) for n in re.findall(r"\{(\d+)\}", template)]
            if len(positions) != len(tokens):
                continue
            # Read numeric values in source order, including ranges mixed with flat rolls.
            matches = re.finditer(r"\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)|-?\d+(?:\.\d+)?", term)
            ordered = [m[0] for m in matches]
            if len(ordered) != len(tokens):
                continue
            if sorted(positions) == list(range(len(tokens))):
                labels[term] = re.sub(r"\{(\d+)\}", lambda m: ordered[int(m[1])], template)
            elif all(pos == 0 for pos in positions):
                labels[term] = fill(template, ordered)
        return labels

    def match(self, text: str) -> list[dict[str, str]]:
        self._require_index()
        self._refresh_custom()
        hits = self._collect_hits(text)
        hits.sort(key=lambda hit: (-(hit[1] - hit[0]), hit[0]))
        chosen: list[dict[str, str]] = []
        taken: list[tuple[int, int]] = []
        for start, end, key, tokens in hits:
            if any(start < e and s < end for s, e in taken):
                continue
            taken.append((start, end))
            span = text[start:end]
            found = self._lookup(key)
            if found is None:
                continue
            direction, value = found
            if direction == "forward":
                translation = fill(make_template(value, len(tokens)), tokens)
            else:
                translation = fill(extract(value)[0], tokens)
            if translation == span:
                continue  # nothing useful to report
            chosen.append({"matched": span, "translation": translation})
        if not chosen:
            return self._loose_lookup(text)
        # Long texts hit the same term many times — report each distinct
        # matched text once, keeping first-occurrence order.
        seen: set[str] = set()
        unique: list[dict[str, str]] = []
        for item in chosen:
            if item["matched"] in seen:
                continue
            seen.add(item["matched"])
            unique.append(item)
        return unique

    def _loose_lookup(self, text: str) -> list[dict[str, str]]:
        """Fallback for words the dictionary carries only inside longer
        entries (e.g. 仿品 appears solely as a 【仿品】 name suffix).

        When exact matching returned nothing, return up to THREE dictionary
        entries whose keys contain the query text (shortest first) — the
        pairs are enough context for a model even though they are not
        word-level translations. ASCII queries must match on word boundaries
        ("shaper" must not hit "Waveshaper").
        """
        query = text.strip()
        if len(query) < 2:
            return []
        ascii_query = query.isascii()
        pattern = None
        if ascii_query:
            pattern = re.compile(
                rf"(?:^|[^A-Za-z0-9]){re.escape(query)}(?:[^A-Za-z0-9]|$)",
                re.IGNORECASE,
            )

        def contains(key: str) -> bool:
            if pattern is not None:
                return pattern.search(key) is not None
            return query in key

        candidates: dict[str, tuple[str, str]] = {}
        for source in (
            self._custom_forward,
            self._forward,
            self._custom_reverse,
            self._reverse,
        ):
            for key, value in source.items():
                if contains(key) and key not in candidates:
                    candidates[key] = (key, value)
        ranked = sorted(candidates.values(), key=lambda pair: len(pair[0]))[:3]
        return [
            {"matched": key, "translation": translation} for key, translation in ranked
        ]

    # ------------------------------------------------------------------ spans

    def _collect_hits(self, text: str) -> list[tuple[int, int, str, list[str]]]:
        hits: list[tuple[int, int, str, list[str]]] = []
        starts = self._start_positions(text)
        boundaries = self._boundary_positions(text)
        for start in starts:
            for end in boundaries:
                if end <= start:
                    continue
                if end - start > MAX_SPAN_CHARS:
                    break
                span = text[start:end]
                if (
                    len(span) >= 2
                    and span[0] not in "({#0123456789"
                    and _is_cjk(span[0])
                ):
                    if span[:2] not in self._merged_prefix2:
                        continue
                key, tokens = extract(span)
                if self._lookup(key) is not None:
                    hits.append((start, end, key, tokens))
        return hits

    def _start_positions(self, text: str) -> list[int]:
        positions: list[int] = []
        previous = ""
        for index, ch in enumerate(text):
            if ch.isascii() and (ch.isalnum() or ch == "'"):
                if not (previous.isascii() and (previous.isalnum() or previous == "'")):
                    positions.append(index)
            elif ch == "(" or ch in self._merged_start_chars:
                # '(' opens range-style templates like "(5-15)% increased Damage".
                positions.append(index)
            previous = ch
        return positions

    def _boundary_positions(self, text: str) -> list[int]:
        boundaries: list[int] = []
        for index, ch in enumerate(text):
            following = text[index + 1] if index + 1 < len(text) else " "
            is_word_end = not (
                following.isascii() and (following.isalnum() or following == "'")
            )
            if _is_cjk(ch) or is_word_end:
                boundaries.append(index + 1)
        boundaries.append(len(text))
        return sorted(set(boundaries))
