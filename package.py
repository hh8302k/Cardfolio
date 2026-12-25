"""Package the plain source files and license as an unsigned Firefox extension."""
from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parent
src = root / 'cardfolio'
version = json.loads((src / 'manifest.json').read_text(encoding='utf-8'))['version']
out = root / 'dist' / f'Cardfolio-{version}.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(src.rglob('*')):
        if path.is_file() and not path.is_symlink() and not path.name.startswith('.'):
            archive.write(path, path.relative_to(src))
    archive.write(root / 'LICENSE', 'LICENSE')
print(out)
