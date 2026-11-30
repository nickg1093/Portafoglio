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
from subprocess import run, PIPE

LIMIT = 8_000_000
EXPANDED = 80_000_000
TARGETS = {'FOI': 'IT0005532723', 'HICP': 'IT0004545890'}
URLS = {
    "FOI": "https://www.euronext.com/sites/default/files/MONTE_TITOLI/Coefficienti_Istat/2026/11/Istat_20261101.zip",
    "HICP": "https://www.euronext.com/sites/default/files/MONTE_TITOLI/Coefficienti_Eurostat/2026/11/Eurostat_Definitivo_20261101.zip",
}
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def probe(series, url, target=None):
    target=target or TARGETS[series]
    req = Request(url, headers={"User-Agent": "Portafoglio personal market-data/1.0", "Accept": "application/zip,application/octet-stream"})
    with build_opener(NoRedirect()).open(req, timeout=15) as r:
        raw = r.read(LIMIT+1)
    if len(raw)>LIMIT:
        raise ValueError("ZIP_LIMIT")
    with ZipFile(BytesIO(raw)) as z:
        members=[i for i in z.infolist() if not i.is_dir()]
        if len(members)>600 or sum(i.file_size for i in members)>EXPANDED:
            raise ValueError("ZIP_EXPANSION_LIMIT")
        result=[]
        for i in members:
            name=PurePosixPath(i.filename).name
            if name != target+'.pdf':
                continue
            if i.flag_bits & 1 or i.file_size>500_000:
                raise ValueError("ZIP_MEMBER_LIMIT")
            data=z.read(i)
            record={"name":name,"bytes":len(data)}
            result_pdf=run(['pdftotext','-layout','-enc','UTF-8','-','-'],input=data,stdout=PIPE,stderr=PIPE,timeout=15,check=True)
            if len(result_pdf.stdout)>200_000: raise ValueError('PDF_TEXT_LIMIT')
            record['pdf_text']=result_pdf.stdout.decode('utf-8')
            if PurePosixPath(i.filename).suffix.lower() in {".txt",".csv",".dat",".asc"}:
                try: text=data.decode("utf-8-sig")
                except UnicodeDecodeError: text=data.decode("cp1252")
                lines=text.splitlines()
                record["sample"]=lines[:3]
                record["target"]=[line for line in lines if "IT0005532723" in line or "IT0005532715" in line][:4]
            result.append(record)
        return {"series":series,"member_count":len(members),"members":result,"target_found":bool(result)}
if __name__=="__main__":
    if len(sys.argv)==4:
        series, target, month=sys.argv[1:]
        if series not in URLS or not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d",target) or not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])",month):
            sys.exit("INVALID_ARGUMENT")
        # Known monthly archive path structure; HTTP absence is not a data value.
        y,m=month.split("-")
        url=URLS[series].replace("/2026/11/",f"/{y}/{m}/").replace("20261101",f"{y}{m}01")
        result=probe(series,url,target)
        if not result["target_found"]: sys.exit("ISIN_NOT_IN_ARCHIVE")
        print(json.dumps({"sourceUrl":url,"text":result["members"][0]["pdf_text"]},ensure_ascii=False))
        sys.exit(0)
    failed=False
    for series,url in URLS.items():
        try: print(json.dumps(probe(series,url),ensure_ascii=False))
        except Exception as e:
            failed=True
            print(json.dumps({"series":series,"error":type(e).__name__,"code":getattr(e,"code",None),"detail":str(e)[:100]}))
    sys.exit(1 if failed else 0)
