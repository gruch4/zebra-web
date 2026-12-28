"""GS1-128: parsing application identifiers, encoding, layout, and refusing wrong data."""

from pathlib import Path

import httpx
import pytest

from app.printer.emulator import PrinterEmulator
from app.render import barcodes
from app.render.renderer import render_zpl
from app.zpl.generator import BarcodeElement, Design, element_to_zpl, generate_zpl
from app.zpl.gs1 import Gs1Error, parse_gs1

T19 = Path(__file__).resolve().parents[2] / "docs" / "print-tests" / "T19_gs1_128.zpl"
GTIN = "(01)09501101530003"
FNC1 = 102


def gs1_element(data: str, **kwargs) -> BarcodeElement:
    return BarcodeElement(id="b", symbology="gs1_128", data=data, **kwargs)


def zpl_of(element: BarcodeElement, *, template: bool = False) -> str:
    return element_to_zpl(element, lambda text: text, template=template)


@pytest.mark.parametrize(
    ("data", "parts"),
    [
        # Predefined lengths (Table 7-6) need no separator, and neither does the last field.
        (f"{GTIN}(17)270331(10)ABC", ["01095011015300031727033110ABC"]),
        ("(3103)001500(10)A", ["310300150010A"]),
        # Everything else does, also identifiers whose length is fixed, like (422).
        ("(10)ABC(21)12345", ["10ABC", "2112345"]),
        ("(422)616(10)A", ["422616", "10A"]),
        # Shorter GTINs are padded to 14 digits, dates are written as YYMMDD.
        ("(01)9501101530003", ["0109501101530003"]),
        ("(17)2027-03-31", ["17270331"]),
        ("(17)270300", ["17270300"]),
        (" (01) 09501101530003 (10) A ", ["010950110153000310A"]),
    ],
)
def test_element_strings(data: str, parts: list[str]):
    assert parse_gs1(data).parts == parts


@pytest.mark.parametrize(
    ("data", "message"),
    [
        ("123456", "starts with an application identifier"),
        ("X(10)A", "starts with an application identifier"),
        ("(05)12", r"\(05\) is not a GS1 application identifier"),
        ("(310)001500", r"\(310\) is not a GS1 application identifier"),
        ("(01)123", "needs 14 digits"),
        ("(01)09501101530004", "should be 3"),
        ("(00)123456789012345678", "should be 5"),
        ("(414)9501101530004", "should be 3"),
        ("(10)", "has no data"),
        ("(10)A B", "does not allow: space"),
        ("(10)żó", "does not allow: ó ż"),
        ("(17)2027-13-01", "not '2027-13-01'"),
        ("(17)31.03.2027", "YYMMDD or YYYY-MM-DD"),
        ("(10)" + "A" * 21, "needs 1 to 20 characters"),
        ("(422)ABC", r"\(422\) needs 3 digits, not 'ABC'"),
        ("(37)123456789", "needs 1 to 8 digits"),
        ("(244)1", r"\(244\) is not a GS1 application identifier"),
        ("(3109)001500", r"\(3109\) is not a GS1 application identifier"),
        ("(253)9501101530004", "should be 3"),
        ("(91)" + "A" * 47, "has 49"),
    ],
)
def test_wrong_data_is_refused(data: str, message: str):
    with pytest.raises(Gs1Error, match=message):
        parse_gs1(data)


def test_the_limit_counts_identifiers_and_separators():
    data = "(10)" + "A" * 20 + "(91)" + "B" * 23  # 22 + separator + 25
    assert parse_gs1(data).complete
    with pytest.raises(Gs1Error, match="has 49"):
        parse_gs1(data + "B")


def test_identifiers_are_found_before_values_are_filled_in():
    values = {"{{lot}}": "A(21)B", "{{gs1}}": "(10)X(21)Y"}

    def fill(text: str) -> str:
        for name, value in values.items():
            text = text.replace(name, value)
        return text

    assert parse_gs1("(10){{lot}}(37)5", fill).elements == [("10", "A(21)B"), ("37", "5")]
    # Data without identifiers of its own takes them from the value.
    assert parse_gs1("{{gs1}}", fill).elements == [("10", "X"), ("21", "Y")]


@pytest.mark.parametrize(
    ("data", "field"),
    [
        (f"{GTIN}(10)ABC", ">;>8010950110153000310>6ABC"),
        ("(10)ABC(21)12345", ">:>810ABC>82>5112345"),
        # Digit pairs do not reach across a separator.
        ("(10)123(37)12", ">:>81>50123>83712"),
        ("(21)a>8", ">:>821a>08"),
    ],
)
def test_encoding(data: str, field: str):
    assert zpl_of(gs1_element(data, show_text=False)) == (
        f"^FO0,0^BY2,3.0,80^BCN,80,N,N,N^FD{field}^FS"
    )
    code = barcodes.code128(field)
    assert code.values[1] == FNC1
    assert code.warnings == []
    assert code.text == "".join(parse_gs1(data).parts)
    assert code.values.count(FNC1) == len(parse_gs1(data).parts)


@pytest.mark.parametrize("text_above", [False, True])
@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_text_stands_where_the_printer_puts_it(rotation: int, text_above: bool):
    """The text field takes the place of the interpretation line of the same bar code."""
    options = {"x": 300, "y": 300, "rotation": rotation, "text_above": text_above}
    zpl = zpl_of(gs1_element(f"{GTIN}(10)ABC", **options))
    bars, text = render_zpl(f"^XA{zpl}^XZ").fields
    assert (bars[0], bars[1]) == (300, 300)
    printer_zpl = zpl.split("^FS")[0].replace(",N,N,N^FD", f",Y,{'NY'[text_above]},N^FD")
    (x, y, width, height), *_ = render_zpl(f"^XA{printer_zpl}^FS^XZ").fields

    left, top = min(bars[0], text[0]), min(bars[1], text[1])
    right = max(bars[0] + bars[2], text[0] + text[2])
    bottom = max(bars[1] + bars[3], text[1] + text[3])
    along, across = ((left, right), (top, bottom)), ((x, x + width), (y, y + height))
    if rotation in (90, 270):
        along, across = along[::-1], across[::-1]
    assert along[1] == across[1]  # as far from the bars
    middle = 0 if rotation in (0, 180) else 1
    assert abs((2 * text[middle] + text[middle + 2]) - (2 * bars[middle] + bars[middle + 2])) <= 2


def test_text_that_does_not_fit_beside_the_bars_is_left_out():
    # Turned by 90 degrees the text is left of the bars, here off the label.
    assert "^AA" not in zpl_of(gs1_element(GTIN, x=10, y=10, rotation=90))
    assert "^AA" in zpl_of(gs1_element(GTIN, x=30, y=10, rotation=90))
    assert "^AA" not in zpl_of(gs1_element(GTIN, x=10, y=10, text_above=True))
    # A text longer than the bars starts at the edge of the label.
    wide = "(02)09501101530003(3103)001500(11)270331(17)270331"
    assert "^FO0,94^AAN" in zpl_of(gs1_element(wide, x=0, y=10))
    assert "^FO78,94^AAN" in zpl_of(gs1_element(wide, x=100, y=10))


@pytest.mark.parametrize(
    "element",
    [
        gs1_element(f"{GTIN}(17)270331(10)ABC", x=40, y=20, height=50),
        gs1_element("(10)ABC(21)12345", x=40, y=305, height=50),
        gs1_element(GTIN, x=640, y=20, height=60, rotation=90),
        gs1_element("(37)12", x=460, y=335, height=40, text_above=True),
    ],
)
def test_print_test_label_has_what_designs_send(element: BarcodeElement):
    """T19 checks designs on a real printer, so its bar codes must stay the same as theirs."""
    zpl = zpl_of(element).replace(f"^BY2,3.0,{element.height}", "^BY2")
    assert zpl in T19.read_text(encoding="utf-8")


def test_template_keeps_placeholders():
    data = "(01){{gtin}}(10){{lot}}(21)a>b"
    zpl = generate_zpl(Design(elements=[gs1_element(data)]))
    assert "^FD>:>801{{gtin}}10{{lot}}>821a>0b^FS" in zpl
    assert f"^FD{data}^FS" in zpl


@pytest.mark.parametrize("data", ["123", "(10)é{{lot}}", "é{{gs1}}", "(05){{x}}"])
def test_wrong_data_does_not_stop_the_design_from_being_saved(data: str):
    zpl = generate_zpl(Design(elements=[gs1_element(data)]))
    assert "^BCN,80,N,N,N^FD^FS" in zpl
    assert render_zpl(zpl).fields == []


async def test_wrong_values_are_not_printed(
    client: httpx.AsyncClient, printer, emulator: PrinterEmulator
):
    element = gs1_element("(01){{gtin}}(17){{expiry}}", name="Shipping code").model_dump()
    design = {"elements": [element]}
    label = (
        await client.post("/api/labels", json={"name": "L", "kind": "design", "design": design})
    ).json()
    right = {"gtin": "9501101530003", "expiry": "2027-03-31"}
    wrong = right | {"gtin": "9501101530004"}

    for content in ({"design": design}, {"label_id": label["id"]}):
        refused = await client.post("/api/print", json=content | {"variables": wrong})
        assert refused.status_code == 422
        assert refused.json()["detail"]["invalid"] == {
            "Shipping code": "(01) has the wrong check digit 4; it should be 3"
        }
        assert emulator.state.data == b""
    job = (await client.post("/api/print", json={"design": design, "variables": right})).json()
    assert job["status"] == "sent"
    assert "^FD>;>8010950110153000317270331^FS" in job["zpl"]


async def test_batch_reports_and_skips_rows_with_wrong_values(
    client: httpx.AsyncClient, app, printer, emulator: PrinterEmulator
):
    design = {"elements": [gs1_element("(01){{gtin}}", name="Code").model_dump()]}
    label = (
        await client.post("/api/labels", json={"name": "L", "kind": "design", "design": design})
    ).json()
    rows = [{"gtin": "9501101530003"}, {"gtin": "12"}, {"gtin": "95011015"}]
    error = "Code: (01) needs 14 digits, not '12'"

    body = {"label_id": label["id"], "rows": rows}
    checked = (await client.post("/api/batches/validate", json=body)).json()
    assert [row["errors"] for row in checked][1] == [error]
    text = "gtin\n9501101530003\n12\n"
    parsed = (
        await client.post(
            "/api/batches/parse", data={"label_id": label["id"], "text": text, "format": "csv"}
        )
    ).json()
    assert parsed["error_count"] == 1
    assert parsed["preview"][1]["errors"] == [error]

    batch = (await client.post("/api/batches", json=body | {"selected": [0, 1]})).json()
    await app.state.batch_runner.wait(batch["id"])
    done = (await client.get(f"/api/batches/{batch['id']}")).json()
    assert (done["status"], done["total"], done["sent"]) == ("done", 1, 1)
    assert emulator.state.data.count(b"^BCN") == 1


async def test_batch_retry_checks_the_rows_against_the_changed_label(
    client: httpx.AsyncClient, app, printer, emulator: PrinterEmulator, closed_port: int
):
    def label_with(data: str) -> dict:
        design = {"elements": [gs1_element(data, name="Code").model_dump()]}
        return {"name": "L", "kind": "design", "design": design}

    label = (await client.post("/api/labels", json=label_with("(10){{lot}}"))).json()
    address = {key: printer[key] for key in ("name", "host", "port")}
    path = f"/api/printers/{printer['id']}"
    assert (await client.put(path, json=address | {"port": closed_port})).status_code == 200
    body = {"label_id": label["id"], "rows": [{"lot": "ABC"}]}
    batch = (await client.post("/api/batches", json=body)).json()
    await app.state.batch_runner.wait(batch["id"])
    assert (await client.put(path, json=address)).status_code == 200

    changed = await client.put(f"/api/labels/{label['id']}", json=label_with("(37){{lot}}"))
    assert changed.status_code == 200
    refused = await client.post(f"/api/batches/{batch['id']}/retry-failed")
    assert refused.status_code == 422
    assert refused.json()["detail"] == "Row 1: Code: (37) needs 1 to 8 digits, not 'ABC'"
    assert emulator.state.data == b""


async def test_element_preview_tells_what_is_wrong(client: httpx.AsyncClient):
    element = gs1_element("(01){{gtin}}").model_dump()

    async def preview(values: dict[str, str]) -> dict:
        body = {"element": element, "values": values}
        return (await client.post("/api/designer/element-preview", json=body)).json()

    wrong = await preview({"gtin": "9501101530004"})
    assert wrong["image"] is None
    assert wrong["warnings"] == ["(01) has the wrong check digit 4; it should be 3"]
    right = await preview({"gtin": "9501101530003"})
    assert right["image"] is not None and right["warnings"] == []
    # Without a value the placeholder is shown, like for other bar codes.
    unfilled = await preview({})
    assert unfilled["image"] is not None and unfilled["warnings"] == []
