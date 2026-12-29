"""Bounded immutable, separately CC BY-SA source excerpt reader, offline only."""

from pathlib import Path
import hashlib
import json

SOURCE = Path(__file__).with_name('source-excerpts.json')
SOURCE_SHA = '89161f8206e4cf41113d0cd763699029ca7cdeda500448fe9b1473a7cec5ae03'
COMMIT = '27b9e725d757eb61dccb38dcb7e1a3cbe7250799'


def fixture():
    if not __debug__:
        raise ValueError('Certificate assertions must be enabled')
    raw = SOURCE.read_bytes()
    if SOURCE.is_symlink() or hashlib.sha256(raw).hexdigest() != SOURCE_SHA:
        raise ValueError('Exact licensed source excerpt fixture differs')
    data = json.loads(raw)
    if data['source_commit'] != COMMIT or data['license'] != 'https://creativecommons.org/licenses/by-sa/4.0/':
        raise ValueError('Exact source rights or edition differs')
    return data


def load_topic(topic):
    rows = fixture()['source_rows_by_topic'][topic]
    result = {r['locator']: r for r in rows}
    if len(rows) != len(result):
        raise ValueError('Duplicate author source locator')
    return result


def beam_context():
    context = fixture()['beam_context']
    return context['excerpt'], context['source_file_sha256']
