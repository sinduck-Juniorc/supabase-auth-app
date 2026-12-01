"""자격 증명을 읽거나 네트워크 호출을 하지 않는 에코 트레킹 작업 재개 검사."""
import json
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]

def git(*args):
    p = subprocess.run(['git', '--no-optional-locks', '-C', str(root), *args],
                       capture_output=True, text=True, encoding='utf-8', timeout=15)
    return p.stdout.strip() if p.returncode == 0 else None

state = json.loads((root / 'project-state.json').read_text(encoding='utf-8'))
branch = git('branch', '--show-current')
baseline = git('rev-parse', state['baseline_tag'] + '^{commit}')
manifest = root / 'android' / 'eco-trekking' / 'AndroidManifest.xml'
try:
    attributes = ET.parse(manifest).getroot().attrib
except (OSError, ET.ParseError):
    attributes = {}
android = '{http://schemas.android.com/apk/res/android}'
version = attributes.get(android + 'versionName')
version_code = attributes.get(android + 'versionCode')
handoff = root / state['handoff']
handoff_text = handoff.read_text(encoding='utf-8') if handoff.is_file() else ''
handoff_version = re.search(r'^현재 작업 버전은 `([\d.]+)` \(`versionCode=(\d+)`\)', handoff_text, re.M)
status = git('status', '--porcelain')
checks = {
    'development_branch_matches': branch == state['development_branch'],
    'baseline_matches': baseline == state['baseline_commit'],
    'eco_trekking_source_exists': manifest.is_file(),
    'manifest_matches_state': (version == state['app_version']
                               and version_code == str(state.get('version_code'))
                               and attributes.get('package') == state['package']),
    'handoff_matches_manifest': bool(handoff_version and handoff_version.groups() == (version, version_code)),
    'changelog_exists': (root / state['changelog']).is_file(),
    'working_tree_status_available': status is not None,
}
report = {
    'service': state['service_name'],
    'app_version': state['app_version'],
    'manifest_version': version,
    'manifest_version_code': version_code,
    'branch': branch,
    'head': git('rev-parse', 'HEAD'),
    'checks': checks,
    'working_tree_has_changes': bool(status) if status is not None else None,
    'last_completed': state['last_completed'],
    'next_work': state['next_work'],
    'handoff': state['handoff'],
}
print(json.dumps(report, ensure_ascii=False, indent=2))
sys.exit(0 if all(checks.values()) else 2)
