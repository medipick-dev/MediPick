"""Fetch exactly one HIRA basic-information page for a registered hospital.

The Node runner durably claims each page before invoking this worker. There are
no HTTP retries, redirects, broader searches, database writes, or logging of
upstream messages here. Pagination and Sunday's single retry belong to the runner.

Supported basic-list parameters (there is no ykiho request parameter):
https://www.data.go.kr/data/15001698/openapi.do
"""

import datetime as dt
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ENDPOINT = 'https://apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList'
REGIONS = frozenset(
    (
        '110000',
        '210000',
        '220000',
        '230000',
        '240000',
        '250000',
        '260000',
        '310000',
        '320000',
        '330000',
        '340000',
        '350000',
        '360000',
        '370000',
        '380000',
        '390000',
        '410000',
    )
)
MAX_XML_BYTES = 8 * 1024 * 1024
MAX_INPUT_BYTES = 32 * 1024
PAGE_SIZE = 100
TIMEOUT_SECONDS = 20


class FetchError(Exception):
    """Only fixed identifiers and optional two-digit result codes may escape."""

    def __init__(self, reason, result_code=None):
        super().__init__(reason)
        self.result_code = (
            result_code
            if isinstance(result_code, str) and re.fullmatch(r'[0-9]{2}', result_code)
            else None
        )

    def result(self):
        result = {'ok': False, 'reason': str(self)}
        if self.result_code is not None:
            result['resultCode'] = self.result_code
        return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        # Redirects would be an unclaimed second request and could expose the key.
        raise FetchError('upstream_redirect_rejected')


def validate_request(value):
    if not isinstance(value, dict):
        raise FetchError('invalid_request')
    name = value.get('name')
    identity = value.get('externalId')
    province = value.get('provinceCode')
    district = value.get('districtCode', '')
    page = value.get('pageNo')
    if (
        not isinstance(name, str)
        or not name.strip()
        or len(name) > 500
        or any(ord(c) < 32 for c in name)
    ):
        raise FetchError('invalid_hospital_name')
    if (
        not isinstance(identity, str)
        or not identity
        or identity.strip() != identity
        or len(identity) > 1000
    ):
        raise FetchError('invalid_hospital_identity')
    if not isinstance(province, str) or province not in REGIONS:
        raise FetchError('invalid_province_code')
    if not isinstance(district, str) or (district and not re.fullmatch(r'[0-9]{6}', district)):
        raise FetchError('invalid_district_code')
    if type(page) is not int or not 1 <= page <= 10000:
        raise FetchError('invalid_page_number')
    if type(value.get('numOfRows')) is not int or value['numOfRows'] != PAGE_SIZE:
        raise FetchError('invalid_page_size')
    return {
        'name': name.strip(),
        'externalId': identity,
        'provinceCode': province,
        'districtCode': district,
        'pageNo': page,
        'numOfRows': PAGE_SIZE,
    }


def integer(text, reason, minimum=0):
    if not isinstance(text, str) or not re.fullmatch(r'[0-9]{1,9}', text.strip()):
        raise FetchError(reason)
    value = int(text.strip())
    if value < minimum:
        raise FetchError(reason)
    return value


def parse_page(payload, request):
    if not isinstance(payload, bytes) or len(payload) > MAX_XML_BYTES:
        raise FetchError('invalid_xml_size')
    # This endpoint returns UTF-8. Reject other encodings before checking entity
    # declarations so UTF-16 cannot bypass the DOCTYPE/ENTITY prohibition.
    try:
        xml = payload.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise FetchError('invalid_xml_encoding') from None
    if '\x00' in xml or '<!DOCTYPE' in xml.upper() or '<!ENTITY' in xml.upper():
        raise FetchError('invalid_xml_declaration')
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        raise FetchError('invalid_xml') from None
    code = (root.findtext('.//resultCode') or root.findtext('.//returnReasonCode') or '').strip()
    if code in ('22', '23'):
        raise FetchError('upstream_call_limit', code)
    if code in ('01', '02', '04', '05', '99'):
        raise FetchError('upstream_service_unavailable', code)
    if code not in ('00', '0', 'INFO-000') or root.find('.//cmmMsgHeader') is not None:
        raise FetchError('upstream_result_not_success', code)
    body = root.find('./body')
    if body is None:
        raise FetchError('missing_body')
    page = integer(body.findtext('pageNo'), 'invalid_response_page', 1)
    total = integer(body.findtext('totalCount'), 'invalid_response_total')
    reported_size = integer(body.findtext('numOfRows'), 'invalid_response_page_size')
    if page != request['pageNo']:
        raise FetchError('page_number_mismatch')
    if page > max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE):
        raise FetchError('page_out_of_range')
    expected_count = max(0, min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE))
    # HIRA sometimes reports the actual final-page count instead of requested100.
    if reported_size not in (PAGE_SIZE, expected_count):
        raise FetchError('page_size_mismatch')
    items = body.findall('./items/item')
    if len(items) != expected_count:
        raise FetchError('page_row_count_mismatch')
    identities = set()
    matched = None
    for item in items:
        row = {}
        for field in item:
            if (
                len(field)
                or field.tag in row
                or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*', field.tag)
            ):
                raise FetchError('invalid_raw_field')
            value = field.text or ''
            if len(value) > 16384:
                raise FetchError('invalid_raw_field')
            row[field.tag] = value
        identity = row.get('ykiho', '')
        if not identity or identity.strip() != identity or not row.get('yadmNm', '').strip():
            raise FetchError('missing_hospital_identity')
        if identity in identities:
            raise FetchError('duplicate_hospital_identity')
        identities.add(identity)
        if row.get('sidoCd') != request['provinceCode']:
            raise FetchError('hospital_region_mismatch')
        if request['districtCode'] and row.get('sgguCd') != request['districtCode']:
            raise FetchError('hospital_district_mismatch')
        if identity == request['externalId']:
            if not row.get('addr', '').strip():
                raise FetchError('missing_hospital_address')
            matched = row
    return {
        'ok': True,
        'pageNo': page,
        'numOfRows': PAGE_SIZE,
        'totalCount': total,
        'fetchedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
        'matched': matched,
    }


def fetch_page(value, key, opener=None):
    request = validate_request(value)
    if not isinstance(key, str) or not key.strip() or len(key) > 4096:
        raise FetchError('missing_hira_key')
    parameters = {
        'serviceKey': urllib.parse.unquote(key.strip()),
        'pageNo': request['pageNo'],
        'numOfRows': PAGE_SIZE,
        'yadmNm': request['name'],
        'sidoCd': request['provinceCode'],
    }
    if request['districtCode']:
        parameters['sgguCd'] = request['districtCode']
    url = ENDPOINT + '?' + urllib.parse.urlencode(parameters)
    if opener is None:
        opener = urllib.request.build_opener(NoRedirect()).open
    try:
        with opener(url, timeout=TIMEOUT_SECONDS) as response:
            if response.status != 200:
                raise FetchError('unexpected_http_status')
            payload = response.read(MAX_XML_BYTES + 1)
    except urllib.error.HTTPError as error:
        error.close()
        reason = 'upstream_http_rejected' if error.code < 500 else 'upstream_transport_failed'
        raise FetchError(reason) from None
    except (TimeoutError, socket.timeout):
        raise FetchError('upstream_timeout') from None
    except urllib.error.URLError as error:
        reason = (
            'upstream_timeout'
            if isinstance(error.reason, (TimeoutError, socket.timeout))
            else 'upstream_transport_failed'
        )
        raise FetchError(reason) from None
    except (ConnectionError, OSError):
        raise FetchError('upstream_transport_failed') from None
    return parse_page(payload, request)


def main():
    try:
        payload = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
        if len(payload) > MAX_INPUT_BYTES:
            raise FetchError('invalid_request_size')
        try:
            request = json.loads(payload.decode('utf-8-sig'))
        except (ValueError, UnicodeDecodeError):
            raise FetchError('invalid_request_json') from None
        result = fetch_page(request, os.environ.get('HIRA_HOSPITAL_KEY', ''))
    except FetchError as error:
        result = error.result()
    except Exception:
        # Never print an exception repr/traceback: urllib may include serviceKey.
        result = {'ok': False, 'reason': 'worker_failed'}
    print(json.dumps(result, ensure_ascii=True, separators=(',', ':')), flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
