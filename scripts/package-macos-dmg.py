#!/usr/bin/env python3
"""Deterministic, headless-safe macOS DMG packager with Retina background and hidden-file icon layout."""

from __future__ import annotations

import argparse
import base64
import os
import plistlib
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import ds_store
import mac_alias


WINDOW_WIDTH = 660
WINDOW_HEIGHT = 400
APP_POS = (175, 198)
APPS_POS = (485, 198)

HIDDEN_ITEM_POSITIONS = {
    ".background": (80, 540),
    ".DS_Store": (190, 540),
    ".VolumeIcon.icns": (300, 540),
    ".fseventsd": (410, 540),
    ".Trashes": (520, 540),
    ".TemporaryItems": (630, 540),
    ".metadata_never_index": (740, 540),
}


def run(cmd: list[str], *, check: bool = True, capture: bool = False) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        check=check,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
    )


def set_hidden(path: Path) -> None:
    setfile = shutil.which("SetFile")
    if setfile:
        res = run([setfile, "-a", "V", str(path)], check=False)
        if res.returncode == 0:
            return
    chflags = shutil.which("chflags")
    if chflags:
        run([chflags, "hidden", str(path)], check=False)


def create_native_bookmark(file_path: Path) -> bytes:
    """Create a macOS NSURL bookmark blob via JXA, falling back to mac_alias.Bookmark."""
    jxa = """
ObjC.import("Foundation");
function run(argv) {
  var p = argv[0];
  var url = $.NSURL.fileURLWithPath(p);
  var err = Ref();
  var data = url.bookmarkDataWithOptionsIncludingResourceValuesForKeysRelativeToURLError(0, $(), $(), err);
  if (!data) {
    throw new Error("NSURL bookmarkDataWithOptions failed for " + p);
  }
  return data.base64EncodedStringWithOptions(0).js;
}
""".strip()
    try:
        res = run(["/usr/bin/osascript", "-l", "JavaScript", "-e", jxa, str(file_path)], capture=True)
        b64 = res.stdout.strip()
        if b64:
            return base64.b64decode(b64)
    except Exception as exc:
        print(f"Warning: JXA bookmark generation failed ({exc}); falling back to mac_alias.Bookmark.")

    return mac_alias.Bookmark.for_file(str(file_path)).to_bytes()


def detach_with_retry(dev_entry: str, attempts: int = 5) -> None:
    for attempt in range(1, attempts + 1):
        res = run(["/usr/bin/hdiutil", "detach", dev_entry], check=False, capture=True)
        if res.returncode == 0:
            return
        if attempt == attempts:
            res_force = run(["/usr/bin/hdiutil", "detach", "-force", dev_entry], check=False, capture=True)
            if res_force.returncode == 0:
                return
            raise RuntimeError(
                f"Failed to detach {dev_entry} after {attempts} attempts: {res.stderr.strip()} / {res_force.stderr.strip()}"
            )
        time.sleep(attempt)


def dir_size_mb(path: Path) -> int:
    total_bytes = 0
    for root, dirs, files in os.walk(path, followlinks=False):
        root_p = Path(root)
        for name in files + dirs:
            p = root_p / name
            try:
                if p.is_symlink():
                    total_bytes += len(os.readlink(p))
                elif p.is_file():
                    total_bytes += p.stat().st_size
            except OSError:
                pass
    return max(1, (total_bytes // (1024 * 1024)) + 1)


def package_dmg(
    app_path: Path,
    output_dmg: Path,
    volname: str,
    background_path: Path,
    volicon_path: Path | None,
    sign_identity: str | None,
) -> None:
    if not app_path.is_dir():
        raise FileNotFoundError(f"App bundle not found: {app_path}")
    if not background_path.is_file():
        raise FileNotFoundError(f"Background image not found: {background_path}")
    if volicon_path is not None and not volicon_path.is_file():
        raise FileNotFoundError(f"Volume icon not found: {volicon_path}")

    output_dmg.parent.mkdir(parents=True, exist_ok=True)
    if output_dmg.exists():
        output_dmg.unlink()

    with tempfile.TemporaryDirectory(prefix="sw-dmg-") as tmp_str:
        tmp_dir = Path(tmp_str)
        stage_dir = tmp_dir / "stage"
        stage_dir.mkdir()

        staged_app = stage_dir / app_path.name
        print(f"Staging {app_path.name}...")
        run(["/usr/bin/ditto", str(app_path), str(staged_app)])

        # Applications drop symlink
        os.symlink("/Applications", stage_dir / "Applications")

        # Background image inside hidden .background directory
        bg_dir = stage_dir / ".background"
        bg_dir.mkdir()
        staged_bg = bg_dir / background_path.name
        shutil.copy2(background_path, staged_bg)

        if volicon_path is not None:
            shutil.copy2(volicon_path, stage_dir / ".VolumeIcon.icns")

        (stage_dir / ".metadata_never_index").write_text("", encoding="utf-8")

        size_mb = dir_size_mb(stage_dir) + 32
        rw_dmg = tmp_dir / f"{volname}-rw.dmg"

        print(f"Creating writable HFS+ DMG ({size_mb} MB)...")
        run(
            [
                "/usr/bin/hdiutil",
                "create",
                "-srcfolder",
                str(stage_dir),
                "-volname",
                volname,
                "-fs",
                "HFS+",
                "-fsargs",
                "-c c=64,a=16,e=16",
                "-format",
                "UDRW",
                "-size",
                f"{size_mb}m",
                str(rw_dmg),
            ]
        )

        print("Attaching writable DMG...")
        attach_proc = subprocess.run(
            [
                "/usr/bin/hdiutil",
                "attach",
                "-readwrite",
                "-noverify",
                "-noautoopen",
                "-nobrowse",
                "-plist",
                str(rw_dmg),
            ],
            check=True,
            stdout=subprocess.PIPE,
        )
        attach_info = plistlib.loads(attach_proc.stdout)
        dev_entry = None
        mount_point = None
        for entity in attach_info.get("system-entities", []):
            if entity.get("mount-point"):
                mount_point = Path(entity["mount-point"])
                dev_entry = entity.get("dev-entry") or dev_entry
            elif not dev_entry and entity.get("dev-entry"):
                dev_entry = entity["dev-entry"]

        if not mount_point or not dev_entry:
            raise RuntimeError(f"Could not determine mount point from hdiutil attach output: {attach_info}")

        try:
            print(f"Mounted at {mount_point} ({dev_entry})")

            # Set Finder attributes
            set_hidden(mount_point / ".background")
            set_hidden(mount_point / ".metadata_never_index")
            if volicon_path is not None and (mount_point / ".VolumeIcon.icns").exists():
                set_hidden(mount_point / ".VolumeIcon.icns")
                setfile = shutil.which("SetFile")
                if setfile:
                    run([setfile, "-a", "C", str(mount_point)], check=False)

            bg_on_mount = mount_point / ".background" / background_path.name
            bg_alias_bytes = mac_alias.Alias.for_file(str(bg_on_mount)).to_bytes()
            bg_bookmark_bytes = create_native_bookmark(bg_on_mount)

            ds_store_path = mount_point / ".DS_Store"
            if ds_store_path.exists():
                ds_store_path.unlink()

            print("Writing deterministic .DS_Store layout...")
            with ds_store.DSStore.open(str(ds_store_path), "w+") as store:
                store["."]["vSrn"] = ("long", 1)
                store["."]["bwsp"] = {
                    "ContainerShowSidebar": False,
                    "ShowPathbar": False,
                    "ShowSidebar": False,
                    "ShowStatusBar": False,
                    "ShowTabView": False,
                    "ShowToolbar": False,
                    "WindowBounds": f"{{{{200, 120}}, {{{WINDOW_WIDTH}, {WINDOW_HEIGHT}}}}}",
                }
                store["."]["icvp"] = {
                    "arrangeBy": "none",
                    "backgroundColorBlue": 0.98,
                    "backgroundColorGreen": 0.96,
                    "backgroundColorRed": 0.94,
                    "backgroundImageAlias": bg_alias_bytes,
                    "backgroundImageBookmark": bg_bookmark_bytes,
                    "backgroundType": 2,
                    "gridOffsetX": 0.0,
                    "gridOffsetY": 0.0,
                    "gridSpacing": 100.0,
                    "iconSize": 128.0,
                    "labelOnBottom": True,
                    "showIconPreview": True,
                    "showItemInfo": False,
                    "textSize": 13.0,
                    "viewOptionsVersion": 1,
                }

                # Primary visible icons
                store[app_path.name]["Iloc"] = APP_POS
                store["Applications"]["Iloc"] = APPS_POS

                # Lay out all hidden files cleanly below the 400pt viewport fold
                for hidden_name, coords in HIDDEN_ITEM_POSITIONS.items():
                    store[hidden_name]["Iloc"] = coords

            set_hidden(ds_store_path)

            # Match Tauri/create-dmg hygiene: make non-world-writable and remove fseventsd
            run(["/bin/chmod", "-Rf", "go-w", str(mount_point)], check=False)
            fseventsd = mount_point / ".fseventsd"
            if fseventsd.exists():
                shutil.rmtree(fseventsd, ignore_errors=True)

            os.sync()
        finally:
            print(f"Detaching {dev_entry}...")
            detach_with_retry(dev_entry)

        print(f"Compressing DMG -> {output_dmg}...")
        run(
            [
                "/usr/bin/hdiutil",
                "convert",
                str(rw_dmg),
                "-format",
                "UDZO",
                "-imagekey",
                "zlib-level=9",
                "-o",
                str(output_dmg),
            ]
        )

    if sign_identity:
        print(f"Signing DMG with identity: {sign_identity}")
        run(
            [
                "/usr/bin/codesign",
                "--force",
                "--sign",
                sign_identity,
                "--timestamp",
                str(output_dmg),
            ]
        )
        run(["/usr/bin/codesign", "--verify", "--verbose=2", str(output_dmg)])

    print(f"DMG ready: {output_dmg}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Package ScriptureWorks.app into a styled macOS DMG.")
    parser.add_argument("--app", required=True, type=Path, help="Path to ScriptureWorks.app")
    parser.add_argument("--output", required=True, type=Path, help="Output .dmg path")
    parser.add_argument("--volname", default="ScriptureWorks", help="DMG volume name")
    parser.add_argument("--background", required=True, type=Path, help="Path to background image (.tiff or .png)")
    parser.add_argument("--volicon", type=Path, default=None, help="Optional path to .VolumeIcon.icns source")
    parser.add_argument("--sign", default=None, help="Optional Apple Developer ID signing identity")
    args = parser.parse_args()

    package_dmg(
        app_path=args.app.resolve(),
        output_dmg=args.output.resolve(),
        volname=args.volname,
        background_path=args.background.resolve(),
        volicon_path=args.volicon.resolve() if args.volicon else None,
        sign_identity=args.sign or None,
    )


if __name__ == "__main__":
    main()
