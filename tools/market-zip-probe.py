"""Read-only bounded probe of Euronext Securities public coefficient archives.
Only official URLs linked from the public ISTAT/Eurostat archive pages.
No unzip to disk, no personal data, no bypass of access restrictions.
"""
from io import BytesIO
from pathlib import PurePosixPath
from urllib.request import Request, urlopen, HTTPRedirectHandler, build_opener
from zipfile import ZipFile
import re
import sys
import json

LIMIT = 2_000_000
EXPANDED = 10_000_000
URLS = {
    "FOI": "https://www.euronext.com/sites/default/files/MONTE_TITOLI/Coefficienti_Istat/2026/11/Istat_20261101.zip",
    "HICP": "https://www.euronext.com/sites/default/files/MONTE_TITOLI/Coefficienti_Eurostat/2026/11/Eurostat_Definitivo_20261101.zip",
}
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def probe(series, url):
    req = Request(url, headers={"User-Agent": "Portafoglio personal market-data/1.0", "Accept": "application/zip,application/octet-stream"})
    with build_opener(NoRedirect()).open(req, timeout=15) as r:
        raw = r.read(LIMIT+1)
    if len(raw)>LIMIT:
        raise ValueError("ZIP_LIMIT")
    with ZipFile(BytesIO(raw)) as z:
        members=[i for i in z.infolist() if not i.is_dir()]
        if len(members)>100 or sum(i.file_size for i in members)>EXPANDED:
            raise ValueError("ZIP_EXPANSION_LIMIT")
        result=[]
        for i in members:
            if i.flag_bits & 1 or i.file_size>EXPANDED:
                raise ValueError("ZIP_MEMBER_LIMIT")
            data=z.read(i)
            record={"name":PurePosixPath(i.filename).name,"bytes":len(data)}
            if PurePosixPath(i.filename).suffix.lower() in {".txt",".csv",".dat",".asc"}:
                try: text=data.decode("utf-8-sig")
                except UnicodeDecodeError: text=data.decode("cp1252")
                lines=text.splitlines()
                record["sample"]=lines[:3]
                record["target"]=[line for line in lines if "IT0005532723" in line or "IT0005532715" in line][:4]
            result.append(record)
        return {"series":series,"members":result}
if __name__=="__main__":
    failed=False
    for series,url in URLS.items():
        try: print(json.dumps(probe(series,url),ensure_ascii=False))
        except Exception as e:
            failed=True
            print(json.dumps({"series":series,"error":type(e).__name__,"code":getattr(e,"code",None)}))
    sys.exit(1 if failed else 0)
