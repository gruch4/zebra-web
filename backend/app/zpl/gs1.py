"""GS1 element strings, written as "(01)09501101530003(10)ABC" for GS1-128 bar codes.

The rules are those of the GS1 General Specifications (release 26, sections 5.4 and 7.8) and of
the GS1 Syntax Dictionary.
"""

import re
import string
from collections.abc import Callable
from dataclasses import dataclass

from app.render.barcodes import mod10
from app.zpl.templating import VAR_RE

# First two digits of the identifiers with a "predefined length" (Table 7-6, which "will remain
# unchanged"). Every other element string needs a separator (FNC1) before the next one, even if
# its length is fixed.
_PREDEFINED = {
    "00", "01", "02", "03", "04", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
    "31", "32", "33", "34", "35", "36", "41",
}  # fmt: skip
# Shortest and longest data of the identifiers, "N" for digits only (GS1 Syntax Dictionary).
_FORMATS = """
N1-1 4321-4323 7252
N1-4 7004
N1-6 242
N1-8 30 37
N1-10 8019
N1-12 8011
N1-15 3900-3909 3920-3929
N2-2 20 7241
N3-3 422 424 426
N3-15 423 425
N4-4 3940-3943 8111
N4-18 3910-3919 3930-3939
N6-6 11-13 15-17 3950-3955 4326 7006 8005
N6-10 7011
N6-12 7007
N8-8 7250
N8-12 8008
N10-10 4324-4325 7003
N12-12 7251
N13-13 410-417 7001
N13-25 255
N14-14 01-03 8001
N15-15 8040-8041
N17-17 402
N18-18 00 8006 8017-8018 8026
N18-20 8043
N20-20 4309
N32-32 8042
X1-2 7010
X1-3 427 7008
X1-4 7041
X1-10 7009 7255
X1-12 7005
X1-20 10 21-22 243 254 420 710-717 4318 7020-7022 7240 8002 8012
X1-25 7242 8013-8014 8020
X1-28 235
X1-30 90 240-241 250-251 400-401 403 4308 4319 7002 7023 8004 8010
X1-34 8007
X1-35 4300-4301 4310-4311 4320
X1-40 7253-7254 7259
X1-50 8009
X1-70 4302-4306 4312-4316 7257 8110 8112 8200
X1-90 91-99 7256 8030
X2-2 4307 4317
X3-3 7258
X3-30 7230-7239
X4-4 7040
X4-12 421
X4-30 7030-7039
X6-7 4330-4333
X13-30 253
X14-30 8003
"""


def _data_formats() -> dict[str, tuple[int, int, bool]]:
    """Shortest and longest data of each identifier, and whether it has digits only."""
    formats = {}
    for line in _FORMATS.split("\n")[1:-1]:
        spec, *ranges = line.split()
        shortest, longest = map(int, spec[1:].split("-"))
        for first, _, last in (item.partition("-") for item in ranges):
            for number in range(int(first), int(last or first) + 1):
                formats[str(number).zfill(len(first))] = (shortest, longest, spec[0] == "N")
    # Measures like (3103): the last digit is the number of decimals.
    for kind in (*range(310, 317), *range(320, 338), *range(340, 358), *range(360, 370)):
        formats |= {f"{kind}{decimals}": (6, 6, True) for decimals in range(6)}
    return formats


_DATA = _data_formats()
# Identifiers whose data starts with a number that ends in a mod 10 check digit: its length.
_CHECKED = {
    "00": 18, "01": 14, "02": 14, "03": 14, "253": 13, "255": 13, "402": 17,
    **{f"41{n}": 13 for n in range(8)},
    "8003": 14, "8006": 14, "8017": 18, "8018": 18, "8026": 14,
}  # fmt: skip
_GTIN = {"01", "02", "03"}
_DATES = {"11", "12", "13", "15", "16", "17", "4326", "7006"}  # YYMMDD
_CHARACTERS = set(string.ascii_letters + string.digits + "!\"%&'()*+,-./:;<=>?_")  # set 82
MAX_CHARACTERS = 48  # data characters of a GS1-128, separators included (5.4.6)

_IDENTIFIER = re.compile(r"\(([0-9]{2,4})\)")
_ISO_DATE = re.compile(r"[0-9]{2}([0-9]{2})-([0-9]{2})-([0-9]{2})")


class Gs1Error(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class Gs1Data:
    elements: list[tuple[str, str]]  # application identifier and data
    complete: bool  # False while a value still has {{placeholders}}

    @property
    def text(self) -> str:
        """The human readable text."""
        return "".join(
            f"({identifier}){value}" if identifier else value for identifier, value in self.elements
        )

    @property
    def parts(self) -> list[str]:
        """The data to encode, split where a separator (FNC1) belongs."""
        parts = [""]
        for index, (identifier, value) in enumerate(self.elements):
            parts[-1] += identifier + value
            if identifier[:2] not in _PREDEFINED and index < len(self.elements) - 1:
                parts.append("")
        return parts


def parse_gs1(data: str, fill: Callable[[str], str] = lambda text: text) -> Gs1Data:
    """The element strings of `data`, with `fill` replacing the placeholders in their values.

    The identifiers are found before the values are filled in, so a value may contain
    parentheses. Only data that does not start with one, like "{{gs1}}", is filled in first.
    Of values that still have placeholders only the characters around them are checked.
    """
    text = data.strip()
    if not _IDENTIFIER.match(text):
        text, fill = fill(text).strip(), lambda value: value
    found = list(_IDENTIFIER.finditer(text))
    if not found or found[0].start() > 0:
        if VAR_RE.search(text):
            _check_characters("GS1-128 data", VAR_RE.sub("", text))
            return Gs1Data([("", text)], complete=False)
        raise Gs1Error(
            "GS1-128 data starts with an application identifier in parentheses, "
            "like (01)09501101530003(10)ABC"
        )
    elements = []
    complete = True
    ends = [match.start() for match in found[1:]] + [len(text)]
    for match, end in zip(found, ends, strict=True):
        identifier = match.group(1)
        if identifier not in _DATA:
            raise Gs1Error(f"({identifier}) is not a GS1 application identifier")
        value = fill(text[match.end() : end]).strip()
        if VAR_RE.search(value):
            complete = False
            _check_characters(f"({identifier})", VAR_RE.sub("", value))
        else:
            value = _checked_value(identifier, value)
        elements.append((identifier, value))
    result = Gs1Data(elements, complete)
    if complete:
        length = sum(map(len, result.parts)) + len(result.parts) - 1
        if length > MAX_CHARACTERS:
            raise Gs1Error(
                f"GS1-128 holds {MAX_CHARACTERS} characters, but the data has {length} "
                "(with identifiers and separators); use two bar codes"
            )
    return result


def _checked_value(identifier: str, value: str) -> str:
    name = f"({identifier})"
    if not value:
        raise Gs1Error(f"{name} has no data")
    if identifier in _DATES:
        value = _date(name, value)
    if identifier in _GTIN and value.isdecimal() and len(value) in (8, 12, 13):
        value = value.zfill(14)  # shorter GTINs are padded, their check digit stays the same
    _check_characters(name, value)
    shortest, longest, digits_only = _DATA[identifier]
    if not shortest <= len(value) <= longest or (digits_only and not value.isdecimal()):
        length = longest if shortest == longest else f"{shortest} to {longest}"
        unit = "digits" if digits_only else "characters"
        raise Gs1Error(f"{name} needs {length} {unit}, not {value!r}")
    checked = _CHECKED.get(identifier)
    if checked is not None:
        number = value[:checked]
        if not (number.isdecimal() and len(number) == checked):
            raise Gs1Error(f"{name} starts with {checked} digits, not {value!r}")
        expected = mod10(number[:-1])
        if number[-1] != expected:
            raise Gs1Error(
                f"{name} has the wrong check digit {number[-1]}; it should be {expected}"
            )
    return value


def _check_characters(name: str, value: str) -> None:
    invalid = sorted(set(value) - _CHARACTERS)
    if invalid:
        shown = " ".join("space" if ch == " " else ch for ch in invalid)
        raise Gs1Error(f"{name} has characters GS1 does not allow: {shown}")


def _date(name: str, value: str) -> str:
    """A date as YYMMDD, the GS1 format; dates of variables are YYYY-MM-DD."""
    iso = _ISO_DATE.fullmatch(value)
    date = "".join(iso.groups()) if iso else value
    # Day 00 is allowed: the end of the month, or no day at all.
    if not re.fullmatch(r"[0-9]{2}(0[1-9]|1[0-2])([0-2][0-9]|3[01])", date):
        raise Gs1Error(f"{name} needs a date as YYMMDD or YYYY-MM-DD, not {value!r}")
    return date
