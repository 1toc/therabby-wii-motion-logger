"""Read-only Windows Bluetooth Classic inquiry, independent of the pairing UI.

No authentication, service changes, unpairing, radio toggles, or HID writes.
"""
import argparse
import ctypes as c
from ctypes import wintypes as w
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

TARGET = 0x001AE9236D90  # Device used in the user's H01–H03 recordings.


class SystemTime(c.Structure):
    _fields_ = [(name, w.WORD) for name in (
        "year", "month", "dayOfWeek", "day", "hour", "minute", "second", "millisecond")]


class RadioParams(c.Structure):
    _fields_ = [("size", w.DWORD)]


class RadioInfo(c.Structure):
    _fields_ = [("size", w.DWORD), ("address", c.c_ulonglong),
                ("name", w.WCHAR * 248), ("deviceClass", w.DWORD),
                ("subversion", w.USHORT), ("manufacturer", w.USHORT)]


class SearchParams(c.Structure):
    _fields_ = [("size", w.DWORD), ("authenticated", w.BOOL),
                ("remembered", w.BOOL), ("unknown", w.BOOL),
                ("connected", w.BOOL), ("inquiry", w.BOOL),
                ("timeout", c.c_ubyte), ("radio", w.HANDLE)]


class DeviceInfo(c.Structure):
    _fields_ = [("size", w.DWORD), ("address", c.c_ulonglong),
                ("deviceClass", w.DWORD), ("connected", w.BOOL),
                ("remembered", w.BOOL), ("authenticated", w.BOOL),
                ("seen", SystemTime), ("used", SystemTime),
                ("name", w.WCHAR * 248)]


def stamp(value):
    if not value.year:
        return None
    return (f"{value.year:04}-{value.month:02}-{value.day:02}T"
            f"{value.hour:02}:{value.minute:02}:{value.second:02}.{value.millisecond:03}")


def device_data(value):
    return {"name": value.name, "address": f"{value.address:012x}",
            "isH01Device": value.address == TARGET,
            "connected": bool(value.connected), "remembered": bool(value.remembered),
            "authenticated": bool(value.authenticated), "lastSeenSystemTime": stamp(value.seen)}


class BluetoothDiagnostic:
    def __init__(self, include_unnamed=False):
        self.include_unnamed=include_unnamed
        if sys.platform != "win32":
            raise RuntimeError("Windows Bluetooth Classic API is required")
        self.api = c.WinDLL("bthprops.cpl", use_last_error=True)
        self.kernel = c.WinDLL("kernel32", use_last_error=True)
        signatures = [
            ("BluetoothFindFirstRadio", [c.POINTER(RadioParams), c.POINTER(w.HANDLE)], w.HANDLE),
            ("BluetoothFindNextRadio", [w.HANDLE, c.POINTER(w.HANDLE)], w.BOOL),
            ("BluetoothFindRadioClose", [w.HANDLE], w.BOOL),
            ("BluetoothGetRadioInfo", [w.HANDLE, c.POINTER(RadioInfo)], w.DWORD),
            ("BluetoothIsConnectable", [w.HANDLE], w.BOOL),
            ("BluetoothFindFirstDevice", [c.POINTER(SearchParams), c.POINTER(DeviceInfo)], w.HANDLE),
            ("BluetoothFindNextDevice", [w.HANDLE, c.POINTER(DeviceInfo)], w.BOOL),
            ("BluetoothFindDeviceClose", [w.HANDLE], w.BOOL),
        ]
        for name, args, result in signatures:
            function = getattr(self.api, name)
            function.argtypes = args
            function.restype = result
        self.kernel.CloseHandle.argtypes = [w.HANDLE]
        self.kernel.CloseHandle.restype = w.BOOL

    def devices(self, radio, inquiry, timeout):
        params = SearchParams(c.sizeof(SearchParams), True, True, True, True,
                              inquiry, timeout if inquiry else 0, radio)
        device = DeviceInfo()
        device.size = c.sizeof(device)
        c.set_last_error(0)
        finder = self.api.BluetoothFindFirstDevice(c.byref(params), c.byref(device))
        if not finder:
            error = c.get_last_error()
            return {"devices": [], "error": None if error == 259 else error,
                    "noMoreItems": error == 259}
        devices = []
        try:
            while True:
                # Do not include unrelated nearby devices in the saved report.
                if ("nintendo" in device.name.lower() or "rvl-" in device.name.lower()
                        or device.address == TARGET or self.include_unnamed and not device.name):
                    devices.append(device_data(device))
                device.size = c.sizeof(device)
                c.set_last_error(0)
                if not self.api.BluetoothFindNextDevice(finder, c.byref(device)):
                    error = c.get_last_error()
                    return {"devices": devices, "error": None if error == 259 else error}
        finally:
            self.api.BluetoothFindDeviceClose(finder)

    def run(self, inquiry=False, rounds=1, timeout=8):
        report = {"readOnly": True, "inquiryRequested": inquiry,
                  "startedAt": datetime.now(timezone.utc).isoformat(), "radios": []}
        params = RadioParams(c.sizeof(RadioParams))
        radio = w.HANDLE()
        c.set_last_error(0)
        finder = self.api.BluetoothFindFirstRadio(c.byref(params), c.byref(radio))
        if not finder:
            report["radioEnumerationError"] = c.get_last_error()
            return report
        try:
            index = 0
            while True:
                try:
                    info = RadioInfo()
                    info.size = c.sizeof(info)
                    status = self.api.BluetoothGetRadioInfo(radio, c.byref(info))
                    cached = self.devices(radio, False, timeout)
                    entry = {"index": index, "radioInfoStatus": status,
                             "manufacturerId": info.manufacturer if status == 0 else None,
                             "connectable": bool(self.api.BluetoothIsConnectable(radio)),
                             "cached": cached, "inquiries": []}
                    report["radios"].append(entry)
                    previous = {d["address"]: d for d in cached["devices"]}
                    if inquiry:
                        for number in range(rounds):
                            print(f"Scanning radio {index + 1}, round {number + 1}/{rounds}...", flush=True)
                            result = self.devices(radio, True, timeout)
                            for device in result["devices"]:
                                old = previous.get(device["address"])
                                device["lastSeenChanged"] = (device["lastSeenSystemTime"] is not None and
                                    (old is None or old["lastSeenSystemTime"] != device["lastSeenSystemTime"]))
                            entry["inquiries"].append(result)
                            previous = {d["address"]: d for d in result["devices"]}
                finally:
                    self.kernel.CloseHandle(radio)
                index += 1
                c.set_last_error(0)
                if not self.api.BluetoothFindNextRadio(finder, c.byref(radio)):
                    error = c.get_last_error()
                    if error != 259:
                        report["nextRadioError"] = error
                    break
        finally:
            self.api.BluetoothFindRadioClose(finder)
        report["endedAt"] = datetime.now(timezone.utc).isoformat()
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inquiry", action="store_true", help="Perform a fresh Bluetooth Classic inquiry")
    parser.add_argument("--interactive", action="store_true", help="Wait for the user to press SYNC before inquiry")
    parser.add_argument("--include-unnamed", action="store_true", help="Include anonymous inquiry results for a new device; never automatically classify them as Wii Remotes")
    parser.add_argument("--rounds", type=int, default=1, choices=range(1, 4))
    parser.add_argument("--timeout", type=int, default=8, choices=range(1, 11), help="Inquiry duration in units of 1.28 seconds")
    args = parser.parse_args()
    if args.interactive:
        print("Read-only Bluetooth diagnostic. No pairing or settings changes.")
        print("Press the Wii Remote's red SYNC button, then press Enter here immediately.")
        input()
    report = BluetoothDiagnostic(args.include_unnamed).run(inquiry=args.inquiry or args.interactive,
                                        rounds=args.rounds, timeout=args.timeout)
    output = Path(__file__).resolve().parent.parent / "docs/validation/bluetooth-inquiry-latest.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=True, indent=2))
    print(f"Saved: {output}")
    if args.interactive:
        print("Finished. Please tell Codex the diagnostic has finished.")
        input("Press Enter to close.")


if __name__ == "__main__":
    main()
