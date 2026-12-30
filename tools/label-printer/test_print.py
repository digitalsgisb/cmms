"""Print one test label without the CMMS.

  python test_print.py                      # S-ME-RF-GENL-B004, sent straight to the printer
  python test_print.py S-ME-PU-XXXX-A001 2  # another code, 2 copies
  python test_print.py --name="BEARING 6204"  # set the part name under the QR
  python test_print.py --dry-run            # only show the TSPL
  python test_print.py --calibrate          # feed a few labels so the printer learns the gaps
  python test_print.py --tear=off           # try without tear-off feeding (also --tear=on)
  python test_print.py --via-service        # go through the running service on :9123
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request

import label_service

DEFAULT_CODE = "S-ME-RF-GENL-B004"
DEFAULT_NAME = "TEST PART NAME"


def main(argv: list[str]) -> int:
    flags = {arg for arg in argv if arg.startswith("--")}
    args = [arg for arg in argv if not arg.startswith("--")]
    part_code = args[0] if args else DEFAULT_CODE
    qty = int(args[1]) if len(args) > 1 else 1
    name = next((flag[7:] for flag in flags if flag.startswith("--name=")), DEFAULT_NAME)
    job = {"part_code": part_code, "part_name": name, "qty": qty}
    config = label_service.load_config()

    for flag in flags & {"--tear=on", "--tear=off"}:
        config["label"]["tear_off"] = flag == "--tear=on"

    if "--calibrate" in flags:
        label_service.send_raw(config["printer_name"], label_service.build_calibration_tspl(config["label"]), "CMMS Label Calibration")
        print("Calibration sent. The printer feeds a few blank labels, then stops.")
        return 0

    if "--via-service" in flags:
        url = f"http://127.0.0.1:{config['port']}"
        headers = {"Content-Type": "application/json"}
        if config.get("print_token"):
            headers["X-Print-Token"] = config["print_token"]
        try:
            with urllib.request.urlopen(f"{url}/health", timeout=3) as response:
                print("health:", response.read().decode())
            request = urllib.request.Request(f"{url}/print", data=json.dumps(job).encode(), headers=headers, method="POST")
            with urllib.request.urlopen(request, timeout=15) as response:
                print("print:", response.read().decode())
        except urllib.error.HTTPError as error:
            print("print failed:", error.code, error.read().decode())
            return 1
        except urllib.error.URLError as error:
            print("service not reachable:", error.reason)
            return 1
        return 0

    try:
        item = label_service.validate_item(job, config)
    except label_service.JobError as error:
        print("invalid:", error)
        return 2
    tspl = label_service.build_job_tspl([item], config["label"])
    # Show the commands but not the raw pixels of the text bitmaps.
    print(re.sub(rb"(BITMAP [\d,]+,0,).*?\r\n(?=BITMAP|PRINT)", rb"\1<pixels>\r\n", tspl, flags=re.S).decode("ascii"))
    if "--dry-run" in flags:
        return 0

    printer = config["printer_name"]
    print(f"Printer '{printer}' online: {label_service.printer_online(printer)}")
    label_service.send_raw(printer, tspl, "CMMS Test Label")
    print(f"Sent {qty} label(s) for {part_code}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
