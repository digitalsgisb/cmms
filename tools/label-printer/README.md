# CMMS label print service (TSC TTP-244 Pro)

A small program that runs on the store PC with the label printer. The CMMS
(https://cmms.sugidigital.org) calls it from the browser to print spare-part QR
labels. It listens on `127.0.0.1:9123` only, so nothing on the network can reach it.

| | |
|---|---|
| Printer | TSC TTP-244 Pro, 203 dpi (8 dots/mm), USB, TSC (Seagull) Windows driver |
| Label | 40 mm x 25 mm die-cut, 3 mm gap, thermal transfer (ribbon) = 320 x 200 dots |
| QR link | `https://cmms.sugidigital.org/spare-parts/issue/{PART_CODE}` |

## 1. Install

1. Install the TSC driver and check the printer is listed in **Settings → Printers**
   as `TSC TTP-244 Pro` (or note the exact name it has).
2. Copy `cmms-label-service.exe`, `test-print.exe` and `config.json` into one folder,
   for example `C:\CMMS-Label\`. (To build them, see section 5.)
3. Set `printer_name` in `config.json` (section 2).
4. Print a test label (section 3).
5. Make it start automatically (section 4).
6. Open `http://127.0.0.1:9123/health` in a browser. You should see
   `{"ok": true, "printer": "TSC TTP-244 Pro", "online": true, ...}`.

## 2. config.json

```json
{
  "printer_name": "TSC TTP-244 Pro",
  "port": 9123,
  "allowed_origin": "https://cmms.sugidigital.org",
  "url_template": "https://cmms.sugidigital.org/spare-parts/issue/{PART_CODE}",
  "print_token": "",
  "log_file": "label_service.log",
  "label": { "center_x": 158, "top": 12, "bottom": 194, "qr_cell_width": 4, "code_size": 16, "name_size": 20, ... }
}
```

Restart the service after any change (end `cmms-label-service.exe` in Task Manager,
then start it again or log off and on).

**Change the printer name.** It must match Windows exactly. Get it with:

```powershell
Get-Printer | Select-Object Name
```

**Print token (optional).** Put any long random string in `print_token`. Then every
`/print` request must send the header `X-Print-Token` with the same value. In the CMMS,
open the spare part page, click **Printer settings** under the Print label button, and
paste the same token (it is stored in that browser only).

**Log.** Every job is written to `label_service.log` next to the .exe: time, part
codes, quantities, and OK or the error.

## 3. Test print (without the CMMS)

```powershell
.\test-print.exe
```

prints one label for `S-ME-RF-GENL-B004` straight to the printer. Other forms:

```powershell
.\test-print.exe S-ME-PU-XXXX-A001 2
.\test-print.exe --name="BEARING 6204"
.\test-print.exe --dry-run
.\test-print.exe --via-service
```

`--dry-run` only shows the TSPL; `--via-service` sends through the running service
(tests the HTTP side too). From source: `python test_print.py` with the same arguments.

## Adjusting the QR and text position

Every label has the part number on top, the QR code in the middle and the part name at
the bottom, all centred. Positions are in dots (8 dots = 1 mm) from the top-left corner.
Edit the `label` block in `config.json`, then restart the service:

| key | default | meaning |
|---|---|---|
| `center_x` | 158 | centre line of the label. Raise to move everything right, lower to move left |
| `top` | 12 | top of the part number |
| `bottom` | 194 | bottom of the part name. Raise `top` and `bottom` together to move everything down |
| `text_width` | 256 | widest the text may be |
| `gap` | 7 | smallest space between the QR and the text |
| `qr_cell_width` | 4 | size of one QR module. At 4 the QR is ~132 dots (16.5 mm) |
| `qr_ecc` | L | error correction L/M/Q/H. Higher = larger QR |
| `code_size`, `name_size` | 16, 20 | largest text size, in dots |
| `name_min_size` | 15 | smallest size for a one-line part name |
| `font_file` | Arial Bold | any Windows .ttf font |
| `direction` | 1 | 0 or 1: flips the print 180° |
| `speed`, `density` | 4, 8 | print speed (ips) and darkness 0-15. Raise density if print is faint |

- Part names shrink to fit one line. Longer names wrap to two lines and the QR gets one
  size smaller to make room; names too long for two lines end with "...".
- Upside down → change `direction`.
- Labels skip or print across the gap → run the printer's **gap calibration**
  (hold the FEED button with power on until the light flashes, or use the TSC
  Diagnostic Tool → Calibrate Sensor), and check `gap_mm` is 3.

`python test_print.py --dry-run` shows the TSPL. The text is sent as `BITMAP` images so it
can be centred exactly; the QR is a normal `QRCODE` command.

## 4. Start automatically

Choose one.

**A. Task Scheduler (recommended).** In the install folder run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-startup.ps1
```

It creates the task "CMMS Label Service" (at log on, restart on failure) and starts it.
Remove with `Unregister-ScheduledTask -TaskName "CMMS Label Service"`.

**B. Startup folder.** Press `Win+R`, type `shell:startup`, and put a shortcut to
`cmms-label-service.exe` there. Set the shortcut's **Start in** to the install folder.

**C. Windows service (NSSM).** Runs even when nobody is logged on. Download NSSM from
https://nssm.cc, then in an administrator PowerShell:

```powershell
nssm install CMMSLabelService C:\CMMS-Label\cmms-label-service.exe
nssm set CMMSLabelService AppDirectory C:\CMMS-Label
nssm start CMMSLabelService
```

A service runs as LocalSystem, which may not see a printer that was added for one
user only. If printing fails as a service, add the printer for all users, or set the
service to log on as the store user (`nssm set CMMSLabelService ObjectName .\user password`
or in `services.msc`).

## 5. Build the .exe

On a Windows PC with Python 3.10+:

```powershell
.\build.bat
```

It makes a `.venv`, installs `pywin32`, `pillow` and `pyinstaller`, and writes
`dist\cmms-label-service.exe`, `dist\test-print.exe` and `dist\config.json`.
To run from source instead: `pip install pywin32 pillow` then `python label_service.py`.

## HTTP API

- `GET /health` → `{"ok": true, "printer": "<name>", "online": true|false, "version": "1.1.0"}`
- `POST /print` with JSON
  - `{"part_code": "S-ME-RF-GENL-B004", "qty": 1}`
  - optional `"part_name"`, printed under the QR (cut at 200 characters)
  - optional `"url"` to replace the default QR link
  - or a batch: `{"items": [{"part_code": "...", "qty": 2}, ...]}` (max 200 items)
  - → `{"ok": true, "printed": 3, "items": 2}` or `{"ok": false, "error": "..."}`

Rules: `part_code` must match `^[A-Z0-9-]{1,40}$`, `qty` is 1-100, and `part_code` and
`url` may not contain double quotes or newlines (they would break TSPL). Bad input gets HTTP 400,
a wrong token 401, a printer failure 500.

Only the origin `https://cmms.sugidigital.org` is allowed by CORS. Requests from any
other website are refused with 403. Preflight replies include
`Access-Control-Allow-Private-Network: true`, which Chrome and Edge need before an
https site may call `127.0.0.1`. Newer Chrome/Edge versions instead show a one-time
prompt **"cmms.sugidigital.org wants to access devices on your local network"**:
click **Allow**. If it was blocked, click the icon at the left of the address bar →
Site settings → Local network access → Allow.

## Troubleshooting

- **"Label printer service not running on this PC"** in the CMMS → the .exe is not
  running, or the browser blocked local network access (see above). Check
  `http://127.0.0.1:9123/health`.
- **`online: false`** → Windows reports the printer queue offline/paused/in error,
  or the name in `config.json` does not match. Windows cannot always see a USB printer
  that is switched off, so `online: true` does not prove the printer is ready.
- **The printer must show the green ON-LINE light.** If it blinks red: out of labels,
  out of ribbon, or the head is open.
- **Labels come out blank** → this is the ribbon or print head, not the software:
  ribbon missing, ribbon wound the wrong way (ink side must face the label), wrong
  ribbon type for the labels, or the head not closed/latched. The label still feeds,
  which shows the data arrived.
- **Faint print** → raise `density` (try 10-12) or lower `speed`.
