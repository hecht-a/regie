# Fabrique l'empreinte de QR codes de référence (bibliothèque Python « qrcode ») pour
# chaque version 1 à 5 et chaque masque : le test Go compare ses matrices à ces empreintes.
import hashlib
import json
import sys

import qrcode
from qrcode.util import MODE_8BIT_BYTE, QRData

texts = [
    "",
    "VM",
    "http://10.0.0.2/",                                   # 16 octets : version 1
    "http://192.168.1.20:8787/?k=abcd",                   # 32 octets : version 2 pleine
    "http://192.168.100.200:8787/?k=abcdefghjk",          # version 3
    "http://192.168.100.200:8787/?k=" + "z9" * 11,        # 53 octets : version 3 pleine
    "http://pc-du-salon.example:8787/?k=abcdefghjk&vue=console-tablette",  # version 4
    "Télécommande Voicemeeter, accents et octets UTF-8 : é è à ç ù € " + "x" * 30,  # version 5
    "y" * 106,                                            # version 5 pleine
]
cases = []
for text in texts:
    raw = text.encode("utf-8")
    for mask in range(8):
        qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_L, mask_pattern=mask, border=0)
        qr.add_data(QRData(raw, mode=MODE_8BIT_BYTE, check_data=False))
        qr.make(fit=True)
        rows = "\n".join("".join("1" if module else "0" for module in row) for row in qr.modules)
        cases.append({"text": text, "mask": mask, "version": qr.version, "sha256": hashlib.sha256(rows.encode()).hexdigest()})

with open(sys.argv[1], "w", encoding="utf-8") as output:
    json.dump(cases, output, ensure_ascii=False, indent=1)
print(len(cases), "cas ; versions :", sorted({case["version"] for case in cases}))
