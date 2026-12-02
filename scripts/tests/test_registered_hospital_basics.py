import importlib.util
import json
from pathlib import Path
import socket
import subprocess
import sys
import unittest
from unittest.mock import Mock
import urllib.error
import urllib.parse
import xml.etree.ElementTree as ET

WORKER = Path(__file__).parents[1] / 'fetch-registered-hospital-basics.py'
SPEC = importlib.util.spec_from_file_location('registered_basics_worker', WORKER)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def request(**changes):
    return {
        'name': '서울 병원',
        'provinceCode': '110000',
        'districtCode': '110019',
        'externalId': 'known-identity',
        'pageNo': 1,
        'numOfRows': 100,
        **changes,
    }


def row(identity='known-identity', **changes):
    return {
        'ykiho': identity,
        'yadmNm': '서울 병원',
        'sidoCd': '110000',
        'sgguCd': '110019',
        'addr': '서울특별시 중랑구 시험로 1',
        'postNo': '01234',
        'telno': '02-123-4567',
        'XPos': '127.1',
        'YPos': '37.5',
        **changes,
    }


def xml_page(rows=None, page=1, total=None, size=100, code='00'):
    rows = [row()] if rows is None else rows
    total = len(rows) if total is None else total
    root = ET.Element('response')
    header = ET.SubElement(root, 'header')
    ET.SubElement(header, 'resultCode').text = code
    ET.SubElement(header, 'resultMsg').text = 'https://example.invalid/?serviceKey=DO-NOT-LEAK'
    body = ET.SubElement(root, 'body')
    for key, value in {'pageNo': page, 'totalCount': total, 'numOfRows': size}.items():
        ET.SubElement(body, key).text = str(value)
    items = ET.SubElement(body, 'items')
    for record in rows:
        item = ET.SubElement(items, 'item')
        for key, value in record.items():
            ET.SubElement(item, key).text = value
    return ET.tostring(root, encoding='utf-8')


class Response:
    status = 200

    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *unused):
        pass

    def read(self, maximum):
        return self.payload[:maximum]


class RegisteredHospitalBasicsTest(unittest.TestCase):
    def assert_failure(self, reason, payload, value=None):
        with self.assertRaises(MODULE.FetchError) as context:
            MODULE.parse_page(payload, request() if value is None else value)
        self.assertEqual(reason, str(context.exception))
        self.assertNotIn('DO-NOT-LEAK', json.dumps(context.exception.result()))
        return context.exception

    def test_only_exact_identity_is_returned_from_same_name_candidates(self):
        result = MODULE.parse_page(xml_page([row('other-identity'), row()]), request())
        self.assertTrue(result['ok'])
        self.assertEqual('known-identity', result['matched']['ykiho'])
        self.assertEqual(2, result['totalCount'])
        self.assertNotIn('rows', result)

    def test_absent_identity_is_not_replaced_by_same_name_or_address(self):
        result = MODULE.parse_page(xml_page([row('other-identity')]), request())
        self.assertIsNone(result['matched'])

    def test_identity_match_can_refresh_name_and_address_changes(self):
        changed = row(yadmNm='새 병원 이름', addr='서울특별시 중랑구 변경로 2')
        result = MODULE.parse_page(xml_page([changed]), request())
        self.assertEqual(changed, result['matched'])

    def test_final_page_size_may_report_requested_or_actual_count(self):
        for size in (100, 1):
            result = MODULE.parse_page(xml_page(page=2, total=101, size=size), request(pageNo=2))
            self.assertEqual(100, result['numOfRows'])
            self.assertEqual(2, result['pageNo'])

    def test_empty_results_are_successful_no_match(self):
        for size in (100, 0):
            result = MODULE.parse_page(xml_page([], size=size), request())
            self.assertEqual(0, result['totalCount'])
            self.assertIsNone(result['matched'])

    def test_failed_xml_is_never_treated_as_an_empty_result(self):
        for code, reason in [
            ('99', 'upstream_service_unavailable'),
            ('22', 'upstream_call_limit'),
            ('23', 'upstream_call_limit'),
            ('30', 'upstream_result_not_success'),
        ]:
            error = self.assert_failure(reason, xml_page([], code=code))
            self.assertEqual(code, error.result_code)
        error = self.assert_failure('upstream_result_not_success', xml_page([], code='DO-NOT-LEAK'))
        self.assertIsNone(error.result_code)

    def test_gateway_error_does_not_leak_messages(self):
        payload = b'<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>99</returnReasonCode><returnAuthMsg>DO-NOT-LEAK</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>'
        self.assert_failure('upstream_service_unavailable', payload)

    def test_incomplete_or_different_pages_are_rejected(self):
        self.assert_failure('page_row_count_mismatch', xml_page(total=2))
        self.assert_failure('page_number_mismatch', xml_page(page=2, total=101))
        self.assert_failure('page_size_mismatch', xml_page(size=30))
        self.assert_failure('page_out_of_range', xml_page([], page=2, total=0), request(pageNo=2))

    def test_duplicate_identity_and_wrong_regions_are_rejected(self):
        self.assert_failure('duplicate_hospital_identity', xml_page([row(), row()]))
        self.assert_failure('hospital_region_mismatch', xml_page([row(sidoCd='310000')]))
        self.assert_failure('hospital_district_mismatch', xml_page([row(sgguCd='110001')]))
        self.assert_failure('missing_hospital_address', xml_page([row(addr=' ')]))

    def test_invalid_xml_entities_encodings_and_raw_fields_are_rejected(self):
        self.assert_failure('invalid_xml', b'<broken')
        self.assert_failure(
            'invalid_xml_declaration', b'<!DOCTYPE r [<!ENTITY secret "secret">]><r/>'
        )
        self.assert_failure('invalid_xml_declaration', '<!DOCTYPE r><r/>'.encode('utf-16-le'))
        self.assert_failure('invalid_xml_encoding', '<response/>'.encode('utf-16'))
        self.assert_failure('invalid_raw_field', xml_page([row(**{'illegal.key': 'ignored'})]))
        self.assert_failure('invalid_xml_size', b' ' * (MODULE.MAX_XML_BYTES + 1))

    def test_exact_one_http_request_uses_supported_filters_without_ykiho(self):
        opener = Mock(return_value=Response(xml_page()))
        MODULE.fetch_page(request(), 'fixture%2Bkey%3D', opener)
        opener.assert_called_once()
        url = opener.call_args.args[0]
        self.assertTrue(url.startswith(MODULE.ENDPOINT + '?'))
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        self.assertEqual(['서울 병원'], query['yadmNm'])
        self.assertEqual(['fixture+key='], query['serviceKey'])
        self.assertEqual(['110000'], query['sidoCd'])
        self.assertEqual(['110019'], query['sgguCd'])
        self.assertEqual(['100'], query['numOfRows'])
        self.assertNotIn('ykiho', query)
        self.assertEqual(MODULE.TIMEOUT_SECONDS, opener.call_args.kwargs['timeout'])

    def test_province_only_query_omits_district_filter(self):
        opener = Mock(return_value=Response(xml_page()))
        MODULE.fetch_page(request(districtCode=''), 'fixture-key', opener)
        self.assertNotIn('sgguCd=', opener.call_args.args[0])

    def test_transport_failures_never_retry_or_leak_urls(self):
        for error, reason in [
            (socket.timeout('DO-NOT-LEAK'), 'upstream_timeout'),
            (urllib.error.URLError(socket.timeout('DO-NOT-LEAK')), 'upstream_timeout'),
            (urllib.error.URLError('DO-NOT-LEAK'), 'upstream_transport_failed'),
            (
                urllib.error.HTTPError(
                    'https://secret/?serviceKey=DO-NOT-LEAK', 429, 'DO-NOT-LEAK', {}, None
                ),
                'upstream_http_rejected',
            ),
        ]:
            opener = Mock(side_effect=error)
            with self.assertRaises(MODULE.FetchError) as context:
                MODULE.fetch_page(request(), 'fixture-key', opener)
            opener.assert_called_once()
            self.assertEqual(reason, str(context.exception))
            self.assertNotIn('DO-NOT-LEAK', json.dumps(context.exception.result()))

    def test_redirects_are_not_followed(self):
        with self.assertRaisesRegex(MODULE.FetchError, '^upstream_redirect_rejected$'):
            MODULE.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://example.invalid')

    def test_invalid_inputs_do_not_make_requests(self):
        for value in [
            request(name=''),
            request(provinceCode='000000'),
            request(districtCode='invalid'),
            request(pageNo=True),
            request(numOfRows=30),
            request(externalId=' '),
        ]:
            opener = Mock()
            with self.assertRaises(MODULE.FetchError):
                MODULE.fetch_page(value, 'fixture-key', opener)
            opener.assert_not_called()

    def test_cli_bad_input_returns_single_safe_json_without_traceback(self):
        result = subprocess.run(
            [sys.executable, str(WORKER)],
            input=b'not-json-DO-NOT-LEAK',
            capture_output=True,
            check=True,
        )
        self.assertEqual({'ok': False, 'reason': 'invalid_request_json'}, json.loads(result.stdout))
        self.assertEqual(b'', result.stderr)


if __name__ == '__main__':
    unittest.main()
