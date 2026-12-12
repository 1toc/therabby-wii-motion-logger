"""Pair only the known H01 Wii Remote using the red-SYNC address-derived PIN.

Default is a read-only preflight. --apply authenticates this one device and
enables its standard Bluetooth HID service. No unpairing or radio reset.
"""
import argparse
import ctypes as c
from ctypes import wintypes as w
from datetime import datetime, timezone
import json
import importlib.util
from pathlib import Path
import uuid
import time

_spec = importlib.util.spec_from_file_location("therabby_bluetooth_diagnostic", Path(__file__).with_name("bluetooth-diagnostic.py"))
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)
BluetoothDiagnostic, DeviceInfo, RadioInfo, RadioParams, TARGET, device_data = (
    _module.BluetoothDiagnostic, _module.DeviceInfo, _module.RadioInfo,
    _module.RadioParams, _module.TARGET, _module.device_data)

HID_SERVICE = uuid.UUID("00001124-0000-1000-8000-00805f9b34fb")


class Guid(c.Structure):
    _fields_ = [("a", w.DWORD), ("b", w.WORD), ("c", w.WORD), ("d", c.c_ubyte * 8)]


def pair_known(apply=False, interactive=False, legacy_hid=False, target=TARGET, one_two=False):
    diagnostic = BluetoothDiagnostic(include_unnamed=True)
    api, kernel = diagnostic.api, diagnostic.kernel
    for name, args in [
        ("BluetoothGetDeviceInfo", [w.HANDLE, c.POINTER(DeviceInfo)]),
        ("BluetoothAuthenticateDevice", [w.HWND, w.HANDLE, c.POINTER(DeviceInfo), c.POINTER(w.WCHAR), w.ULONG]),
        ("BluetoothEnumerateInstalledServices", [w.HANDLE, c.POINTER(DeviceInfo), c.POINTER(w.DWORD), c.POINTER(Guid)]),
        ("BluetoothSetServiceState", [w.HANDLE, c.POINTER(DeviceInfo), c.POINTER(Guid), w.DWORD]),
    ]:
        function = getattr(api, name)
        function.argtypes, function.restype = args, w.DWORD

    report = {"startedAt": datetime.now(timezone.utc).isoformat(), "apply": apply,
              "authenticationMethod": "legacy_hid_no_auth" if legacy_hid else "one_two_remote_address" if one_two else "red_sync_host_address", "target": f"{target:012x}",
              "pairedAndHidEnabled": False}
    params, radio = RadioParams(c.sizeof(RadioParams)), w.HANDLE()
    finder = api.BluetoothFindFirstRadio(c.byref(params), c.byref(radio))
    if not finder:
        report["error"] = f"Bluetooth radio unavailable: {c.get_last_error()}"
        return report
    try:
        info = RadioInfo()
        info.size = c.sizeof(info)
        status = api.BluetoothGetRadioInfo(radio, c.byref(info))
        if status or not info.address:
            raise RuntimeError(f"Radio info failed: {status}")
        device = DeviceInfo()
        device.size, device.address = c.sizeof(device), target
        status = api.BluetoothGetDeviceInfo(radio, c.byref(device))
        if status:
            if not apply:
                raise RuntimeError(f"Known Wii Remote not in inquiry cache: {status}; run diagnostic inquiry first")
            refresh=diagnostic.devices(radio,True,8)
            report["initialInquiryError"]=refresh["error"]
            if refresh["error"] is not None:
                raise RuntimeError(f"Initial inquiry failed: {refresh['error']}")
            for attempt in range(8):
                device=DeviceInfo()
                device.size,device.address=c.sizeof(device),target
                status=api.BluetoothGetDeviceInfo(radio,c.byref(device))
                if status==0 and device.name:
                    break
                time.sleep(0.25)
            if status:
                raise RuntimeError(f"Target could not be resolved after inquiry: {status}")
        report["before"] = device_data(device)
        if device.address != target or device.name not in ("Nintendo RVL-CNT-01", "Nintendo RVL-CNT-01-TR"):
            raise RuntimeError("Device identity guard failed; no changes made")
        if legacy_hid and device.name != "Nintendo RVL-CNT-01":
            raise RuntimeError("Legacy HID mode is restricted to the original RVL-CNT-01")
        if device.connected:
            report["alreadyConnected"] = True
            report["noChangesMade"] = True
            return report
        report["preflightPassed"] = True
        if not apply:
            return report

        if interactive:
            print(f"対象: {device.name} / {target:012x}")
            print("Windowsの機器追加画面を閉じてください。")
            print("リモコンの" + ("1と2を同時に" if legacy_hid else "赤いSYNCボタンを") + "押し、青LEDが点滅したら、すぐEnterを押してください。")
            input()

        # Use the identity-validated record immediately. Re-running a short
        # inquiry here can drop an unremembered remote from the Windows cache.
        # Actual connection success is checked by service enable + HID reads.

        if not legacy_hid and not device.authenticated:
            # WiiBrew documents the six Bluetooth address bytes, least-significant
            # first. Win32 takes WCHARs; length is explicit and a trailing NUL is added.
            pin = (w.WCHAR * 7)()
            pin_address=target if one_two else info.address
            for index, byte in enumerate(pin_address.to_bytes(8, "little")[:6]):
                pin[index] = chr(byte)
            status = api.BluetoothAuthenticateDevice(None, radio, c.byref(device), pin, 6)
            for index in range(7):
                pin[index] = "\0"
            report["authenticationStatus"] = status
            refreshed = DeviceInfo()
            refreshed.size, refreshed.address = c.sizeof(refreshed), target
            checked = api.BluetoothGetDeviceInfo(radio, c.byref(refreshed))
            if checked == 0:
                device = refreshed
            if status != 0 and not (status == 259 and checked == 0 and device.authenticated):
                raise RuntimeError(f"Authentication failed with Win32 status {status}")

        # Query installed/enabled profiles before enabling the standard HID
        # profile. This list is not the list of advertised SDP services.
        count = w.DWORD(0)
        status = api.BluetoothEnumerateInstalledServices(radio, c.byref(device), c.byref(count), None)
        report["serviceQueryStatus"] = status
        if status not in (0, 234) or count.value > 64:
            raise RuntimeError(f"Service query failed: {status}, count={count.value}")
        services = (Guid * max(1, count.value))()
        status = api.BluetoothEnumerateInstalledServices(radio, c.byref(device), c.byref(count), services)
        if status:
            raise RuntimeError(f"Service enumeration failed: {status}")
        identifiers = [uuid.UUID(bytes_le=bytes(guid)) for guid in services[:count.value]]
        report["services"] = [str(identifier) for identifier in identifiers]
        # This API lists installed/enabled services, not all advertised SDP
        # services. An empty list is expected before the first HID enable.
        hid = Guid.from_buffer_copy(HID_SERVICE.bytes_le)
        status = api.BluetoothSetServiceState(radio, c.byref(device), c.byref(hid), 1)
        report["hidEnableStatus"] = status
        if status:
            raise RuntimeError(f"HID enabling failed: {status}; authentication and HID exposure must be checked separately")
        report["hidServiceEnabled"] = True
        current = DeviceInfo()
        current.size, current.address = c.sizeof(current), target
        checked = api.BluetoothGetDeviceInfo(radio, c.byref(current))
        report["after"] = device_data(current) if checked == 0 else None
        report["pairedAndHidEnabled"] = checked == 0 and bool(current.authenticated)
    except Exception as error:
        report["error"] = str(error)
    finally:
        kernel.CloseHandle(radio)
        api.BluetoothFindRadioClose(finder)
        report["endedAt"] = datetime.now(timezone.utc).isoformat()
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--interactive", action="store_true")
    parser.add_argument("--legacy-hid", action="store_true", help="Original RVL-CNT-01 only: enable HID without requesting permanent authentication")
    parser.add_argument("--target", default=f"{TARGET:012x}", help="Explicit 12-hex Bluetooth address; must already be discovered as Nintendo RVL-CNT-01 or -TR")
    parser.add_argument("--one-two", action="store_true", help="Authenticate using the temporary 1+2 mode's address-derived PIN")
    args = parser.parse_args()
    if args.interactive and not args.apply:
        parser.error("--interactive requires --apply")
    if args.one_two and args.legacy_hid:
        parser.error('--one-two and --legacy-hid are separate connection methods')
    if len(args.target)!=12 or any(char not in '0123456789abcdefABCDEF' for char in args.target):
        parser.error('--target must contain exactly 12 hexadecimal digits')
    target=int(args.target,16)
    if target==0:
        parser.error('--target must not be zero')
    if args.interactive:
        print("Windowsの機器追加画面を閉じてください。")
        print(("1と2を同時に" if args.legacy_hid or args.one_two else "赤いSYNCボタンを")+"押し、青LEDが点滅したらすぐEnterを押してください。")
        input()
    report = pair_known(args.apply, False, args.legacy_hid,target,args.one_two)
    name = "bluetooth-pair-attempt.json" if args.apply else "bluetooth-pair-preflight.json"
    output = Path(__file__).resolve().parent.parent / "docs/validation" / name
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=True, indent=2))
    print(f"Saved: {output}")
    if args.interactive:
        input("結果を保存しました。Enterで閉じます。")
    return 1 if "error" in report else 0


if __name__ == "__main__":
    raise SystemExit(main())
