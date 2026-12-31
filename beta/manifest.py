from pathlib import Path
import hashlib, json
manifest={}
for f in sorted(Path('public').rglob('*')):
 if f.is_file():
  data=f.read_bytes()
  manifest[str(f)[6:]]=dict(size=len(data),hash=hashlib.sha256(f.suffix.encode()+b'\0'+data).hexdigest()[:32])
Path('asset-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
