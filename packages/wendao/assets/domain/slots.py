"""Slot-based text normalization shared by the translation importer and service.

The same ``extract`` function runs over dictionary keys, dictionary values and
query text alike (symmetric normalization) — this is what makes concrete
numbered text ("Adds 5 to 10 Fire Damage") match template keys
("Adds {0} to {1} Fire Damage").
"""

from __future__ import annotations

import re

_RANGE = re.compile(r"\(\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*\)")
_NUM = re.compile(r"-?\d+(?:\.\d+)?")
_PLACEHOLDER = re.compile(r"\{\d+\}")


def extract(text: str) -> tuple[str, list[str]]:
    """Return (template key, number tokens) for any English or Chinese text.

    Existing ``{n}`` placeholders, GGG ``#`` markers, ``(3-9)`` ranges (kept
    as one token "3-9") and bare numbers all collapse into ordered slots; the
    key spells every slot as ``{0}``.
    """
    tokens: list[str] = []
    t = _PLACEHOLDER.sub("\x00", text)
    t = t.replace("#", "\x00")
    t = _RANGE.sub(lambda m: (tokens.append(f"{m.group(1)}-{m.group(2)}") or "\x00"), t)
    t = _NUM.sub(lambda m: (tokens.append(m.group(0)) or "\x00"), t)
    return t.replace("\x00", "{0}"), tokens


def make_template(zh: str, slot_count: int) -> str:
    """Turn a Chinese value into a fillable template.

    Values that already carry ``{n}`` placeholders are used verbatim.
    Otherwise the Chinese numbers are replaced with ordered placeholders —
    but only when their count equals the English slot count (mismatch means
    the pairing is unsafe, so the literal text is kept).
    """
    if _PLACEHOLDER.search(zh):
        return zh
    parts: list[str] = []
    buf = ""
    index = 0
    for ch in zh:
        if ch.isdigit() or (buf and ch == "."):
            buf += ch
        else:
            if buf:
                parts.append("{%d}" % index)
                index += 1
                buf = ""
            parts.append(ch)
    if buf:
        parts.append("{%d}" % index)
    template = "".join(parts)
    return template if index == slot_count else zh


def fill(template: str, tokens: list[str]) -> str:
    """Fill slot placeholders with tokens in order (any ``{n}`` spelling).

    Extra tokens beyond the placeholder count are dropped — translations are
    legitimately asymmetric (e.g. Chinese spells out "1 power charge" where
    the English template leaves the count implicit). Too FEW tokens however
    means misalignment, and the raw template is returned instead of a wrong
    translation.
    """
    iterator = iter(tokens)
    exhausted = False

    def replace(match: re.Match[str]) -> str:
        nonlocal exhausted
        try:
            return next(iterator)
        except StopIteration:
            exhausted = True
            return match.group(0)

    result = _PLACEHOLDER.sub(replace, template)
    if exhausted:
        return template
    return result
