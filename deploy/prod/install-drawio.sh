#!/usr/bin/env bash
# Pinned upstream release; no public drawing service is used by document editors.
set -euo pipefail
version=v32.8.2
checksum=371035a600894ef033b1f7b0e673e067718f70d29983e3e3b223fbeeaee295f2
destination="/var/www/scofendoc/drawio/$version"
if [[ -f "$destination/.upstream-sha256" ]] && [[ "$(cat "$destination/.upstream-sha256")" == "$checksum" ]]; then exit 0; fi
archive="$(mktemp /var/tmp/scofendoc-drawio.XXXXXXXX.war)"
trap 'rm -f -- "$archive"' EXIT
if [[ -f "/var/tmp/scofendoc-drawio-$version.war" ]]; then
  cp "/var/tmp/scofendoc-drawio-$version.war" "$archive"
else
  if ! curl -fL --max-time 180 --connect-timeout 15 "https://github.com/jgraph/drawio/releases/download/$version/draw.war" -o "$archive"; then
    # Public upstream artifact only; the same upstream checksum is mandatory for either transport.
    curl -fL --max-time 300 --connect-timeout 15 "https://ghfast.top/https://github.com/jgraph/drawio/releases/download/$version/draw.war" -o "$archive"
  fi
fi
printf '%s  %s\n' "$checksum" "$archive" | sha256sum -c -
python3 - "$archive" "$destination" "$checksum" <<'PY'
import os, sys, zipfile, tempfile
from pathlib import Path
source, destination, checksum = sys.argv[1:]
target = Path(destination)
target.parent.mkdir(parents=True, exist_ok=True)
stage = Path(tempfile.mkdtemp(prefix='.install-', dir=str(target.parent)))
with zipfile.ZipFile(source) as archive:
    for entry in archive.infolist():
        name = Path(entry.filename)
        if name.is_absolute() or '..' in name.parts:
            raise RuntimeError('Unsafe archive entry')
        if not name.parts or name.parts[0] in ('WEB-INF', 'META-INF') or name.suffix in ('.jsp', '.class', '.java'):
            continue
        archive.extract(entry, str(stage))
(stage / '.upstream-sha256').write_text(checksum)
if not (stage / 'index.html').is_file() or not (stage / 'js/app.min.js').is_file():
    raise RuntimeError('Incomplete draw.io release')
os.rename(str(stage), str(target))
for directory, dirs, files in os.walk(str(target)):
    os.chmod(directory, 0o755)
    for name in files: os.chmod(os.path.join(directory, name), 0o644)
print('Installed pinned draw.io release at ' + str(target))
PY
