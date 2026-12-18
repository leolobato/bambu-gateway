"""Tests for HMS array parsing in MQTT client."""

from __future__ import annotations

from app.config import PrinterConfig
from app.models import HMSCode
from app.mqtt_client import BambuMQTTClient, parse_hms_entries


def _make_client() -> BambuMQTTClient:
    return BambuMQTTClient(PrinterConfig(
        ip="1.2.3.4", access_code="0000", serial="P01",
    ))


def test_hms_codes_parsed_from_print_info():
    client = _make_client()
    client._update_status({
        "hms": [
            {"attr": "0300200000010001", "code": "0001000A"},
            {"attr": "07008001", "code": "00020001"},
        ]
    })
    status = client._status
    assert status.hms_codes == [
        HMSCode(attr="0300200000010001", code="0001000A"),
        HMSCode(attr="07008001", code="00020001"),
    ]


def test_empty_hms_clears_existing_codes():
    client = _make_client()
    client._update_status({"hms": [{"attr": "a", "code": "b"}]})
    assert len(client._status.hms_codes) == 1
    client._update_status({"hms": []})
    assert client._status.hms_codes == []


def test_hms_missing_key_leaves_codes_unchanged():
    client = _make_client()
    client._update_status({"hms": [{"attr": "a", "code": "b"}]})
    client._update_status({"nozzle_temper": 200.0})
    assert len(client._status.hms_codes) == 1


def test_malformed_hms_entry_is_skipped():
    client = _make_client()
    client._update_status({
        "hms": [
            {"attr": "a", "code": "b"},
            {"attr": "only_attr"},  # missing code
            "not a dict",
        ]
    })
    assert client._status.hms_codes == [HMSCode(attr="a", code="b")]


def test_numeric_hms_entry_from_h2s_is_decoded():
    # Full push_status HMS payload an H2S sent after rejecting a LAN command.
    client = _make_client()
    client._update_status({"hms": [{"attr": 83887360, "code": 65543}]})
    assert client._status.hms_codes == [
        HMSCode(attr="0500050000010007", code="00010007"),
    ]


def test_numeric_hms_entry_resolves_description():
    from app.hms_codes import describe_hms_code

    [entry] = parse_hms_entries([{"attr": 83887360, "code": 65543}])
    assert describe_hms_code(entry.attr).startswith("MQTT Command verification failed.")


def test_numeric_hms_entry_keeps_leading_zeroes():
    assert parse_hms_entries([{"attr": 0x00000001, "code": 0}]) == [
        HMSCode(attr="0000000100000000", code="00000000"),
    ]


def test_numeric_hms_accepts_u32_bounds():
    assert parse_hms_entries([{"attr": 0xFFFFFFFF, "code": 0xFFFFFFFF}]) == [
        HMSCode(attr="FFFFFFFFFFFFFFFF", code="FFFFFFFF"),
    ]


def test_invalid_numeric_hms_entries_are_skipped():
    assert parse_hms_entries([
        {"attr": True, "code": 1},  # bool is not a code
        {"attr": 1, "code": False},
        {"attr": -1, "code": 1},  # negative
        {"attr": 1, "code": -1},
        {"attr": 0x1_0000_0000, "code": 1},  # overflows 32 bits
        {"attr": 1, "code": 0x1_0000_0000},
        {"attr": 1.0, "code": 1},  # float
        {"attr": "05000500", "code": 65543},  # mixed str/int
    ]) == []


def test_mixed_string_and_numeric_entries():
    assert parse_hms_entries([
        {"attr": "0300200000010001", "code": "0001000A"},
        {"attr": 83887360, "code": 65543},
    ]) == [
        HMSCode(attr="0300200000010001", code="0001000A"),
        HMSCode(attr="0500050000010007", code="00010007"),
    ]


def test_numeric_hms_change_is_logged_with_parsed_code(caplog):
    client = _make_client()
    with caplog.at_level("INFO", logger="app.mqtt_client"):
        client._update_status({"hms": [{"attr": 83887360, "code": 65543}]})
    assert any(
        "HMS codes changed" in r.message and "0500050000010007" in r.message
        for r in caplog.records
    )
