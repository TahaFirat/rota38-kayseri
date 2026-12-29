#!/usr/bin/env python3
"""
Rota38 — App Store 2026 Pre-Flight Audit (Capacitor iOS + Assets + Privacy + Zero Secrets).
Exits non-zero if any mandatory Apple review check fails.
"""

import json
import plistlib
import re
import sys
from pathlib import Path
from typing import List, Tuple
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent


def run_audit() -> List[Tuple[str, bool, str]]:
    results: List[Tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str) -> None:
        results.append((name, ok, detail))

    # 1. capacitor.config.ts
    cap_cfg = ROOT / "capacitor.config.ts"
    cap_text = cap_cfg.read_text(encoding="utf-8") if cap_cfg.exists() else ""
    check(
        "Capacitor Config (com.tahafirat.rota38, webDir: client/dist, CapacitorHttp)",
        all(k in cap_text for k in ("com.tahafirat.rota38", "client/dist", "CapacitorHttp")),
        "capacitor.config.ts",
    )

    # 2. Bundled offline Kayseri transit pack
    pack_path = ROOT / "client" / "public" / "data" / "kayseri-pack.json.gz"
    check(
        "Bundled Kayseri offline transit pack exists (< 5 MB)",
        pack_path.exists() and 100_000 < pack_path.stat().st_size < 5_000_000,
        f"{pack_path.stat().st_size // 1024} KB" if pack_path.exists() else "Missing",
    )

    # 3. Info.plist mandatory Apple fields & clean permissions
    info_path = ROOT / "ios" / "App" / "App" / "Info.plist"
    try:
        info = plistlib.loads(info_path.read_bytes())
        has_versions = (
            info.get("CFBundleShortVersionString") == "$(MARKETING_VERSION)"
            and info.get("CFBundleVersion") == "$(CURRENT_PROJECT_VERSION)"
        )
        check("Info.plist version placeholders", has_versions, "ios/App/App/Info.plist")
        check(
            "Info.plist ITSAppUsesNonExemptEncryption = false",
            info.get("ITSAppUsesNonExemptEncryption") is False,
            "ios/App/App/Info.plist",
        )
        locs = info.get("CFBundleLocalizations", [])
        check(
            "Info.plist localization (tr + en)",
            info.get("CFBundleDevelopmentRegion") == "tr" and "tr" in locs and "en" in locs,
            f"region={info.get('CFBundleDevelopmentRegion')}, locs={locs}",
        )
        check(
            "Info.plist UIApplicationSceneManifest (SceneDelegate)",
            "UIApplicationSceneManifest" in info
            and "SceneDelegate" in json.dumps(info["UIApplicationSceneManifest"]),
            "ios/App/App/Info.plist",
        )
        loc_desc = info.get("NSLocationWhenInUseUsageDescription", "")
        check(
            "Info.plist Turkish NSLocationWhenInUseUsageDescription",
            isinstance(loc_desc, str) and len(loc_desc) > 25,
            loc_desc[:60] + "..." if loc_desc else "Missing",
        )
        forbidden = (
            "NSUserTrackingUsageDescription",
            "NSLocationAlwaysUsageDescription",
            "NSLocationAlwaysAndWhenInUseUsageDescription",
            "NSCameraUsageDescription",
            "NSContactsUsageDescription",
            "NSMicrophoneUsageDescription",
        )
        leaked = [k for k in forbidden if k in info]
        check(
            "Info.plist zero unused/tracking permissions (No IDFA/Camera/Always-Location)",
            len(leaked) == 0,
            "Clean" if not leaked else f"Unexpected keys: {leaked}",
        )
    except Exception as exc:
        check("Info.plist valid XML plist", False, str(exc))

    # 4. PrivacyInfo.xcprivacy
    priv_path = ROOT / "ios" / "App" / "App" / "PrivacyInfo.xcprivacy"
    try:
        priv = plistlib.loads(priv_path.read_bytes())
        api_types = {
            item["NSPrivacyAccessedAPIType"]: item.get("NSPrivacyAccessedAPITypeReasons", [])
            for item in priv.get("NSPrivacyAccessedAPITypes", [])
        }
        has_reasons = (
            "CA92.1" in api_types.get("NSPrivacyAccessedAPICategoryUserDefaults", [])
            and "C617.1" in api_types.get("NSPrivacyAccessedAPICategoryFileTimestamp", [])
            and "E174.1" in api_types.get("NSPrivacyAccessedAPICategoryDiskSpace", [])
        )
        check(
            "PrivacyInfo.xcprivacy (NSPrivacyTracking=false + CA92.1/C617.1/E174.1)",
            priv.get("NSPrivacyTracking") is False and has_reasons,
            "ios/App/App/PrivacyInfo.xcprivacy",
        )
    except Exception as exc:
        check("PrivacyInfo.xcprivacy valid XML plist", False, str(exc))

    # 5. project.pbxproj linkage & iOS 16.4+ target
    pbx_path = ROOT / "ios" / "App" / "App.xcodeproj" / "project.pbxproj"
    pbx_text = pbx_path.read_text(encoding="utf-8") if pbx_path.exists() else ""
    check(
        "project.pbxproj links PrivacyInfo.xcprivacy in Resources",
        "PrivacyInfo.xcprivacy in Resources" in pbx_text,
        "ios/App/App.xcodeproj/project.pbxproj",
    )
    check(
        "project.pbxproj links MainViewController.swift & SceneDelegate.swift",
        "MainViewController.swift in Sources" in pbx_text and "SceneDelegate.swift in Sources" in pbx_text,
        "ios/App/App.xcodeproj/project.pbxproj",
    )
    targets = re.findall(r"IPHONEOS_DEPLOYMENT_TARGET\s*=\s*([0-9.]+)\s*;", pbx_text)
    check(
        "project.pbxproj IPHONEOS_DEPLOYMENT_TARGET >= 16.4",
        bool(targets) and all(float(t) >= 16.4 for t in targets),
        f"targets={targets}",
    )

    # 6. AppIcon 1024x1024 RGB NO ALPHA
    icon_path = ROOT / "ios" / "App" / "App" / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon-512@2x.png"
    try:
        with Image.open(icon_path) as img:
            check(
                "AppIcon-512@2x.png is 1024x1024 RGB without alpha channel",
                img.size == (1024, 1024) and img.mode == "RGB",
                f"size={img.size}, mode={img.mode}",
            )
    except Exception as exc:
        check("AppIcon-512@2x.png check", False, str(exc))

    # 7. Safe-Area & Zero iOS Input Zoom
    main_vc_path = ROOT / "ios" / "App" / "App" / "MainViewController.swift"
    main_vc = main_vc_path.read_text(encoding="utf-8") if main_vc_path.exists() else ""
    css_tokens = (ROOT / "client" / "src" / "styles" / "theme.css").read_text(encoding="utf-8")
    check(
        "Safe-Area: contentInsetAdjustmentBehavior = .never + CSS --safe-top/--safe-bottom",
        "contentInsetAdjustmentBehavior = .never" in main_vc
        and "--native-safe-top" in main_vc
        and "env(safe-area-inset-top" in css_tokens
        and "env(safe-area-inset-bottom" in css_tokens,
        "MainViewController.swift + theme.css",
    )

    # 8. Zero committed signing secrets
    secret_globs = ("*.p8", "*.p12", "*.mobileprovision")
    found_secrets = [
        str(p.relative_to(ROOT))
        for g in secret_globs
        for p in ROOT.rglob(g)
        if "node_modules" not in p.parts
    ]
    check(
        "Zero committed signing secrets (.p8 / .p12 / .mobileprovision)",
        len(found_secrets) == 0,
        "Clean" if not found_secrets else f"Found: {found_secrets}",
    )

    # 9. GitHub Pages Legal docs + GitHub Actions ios-build.yml
    wf = (ROOT / ".github" / "workflows" / "ios-build.yml").read_text(encoding="utf-8")
    req_secrets = (
        "APP_STORE_CONNECT_API_KEY",
        "APP_STORE_CONNECT_KEY_ID",
        "APP_STORE_CONNECT_ISSUER_ID",
        "BUILD_CERTIFICATE_BASE64",
        "P12_PASSWORD",
    )
    check(
        "GitHub Actions ios-build.yml has all 5 required Secrets + xcrun altool",
        all(s in wf for s in req_secrets) and "xcrun altool" in wf and "--upload-app" in wf,
        ".github/workflows/ios-build.yml",
    )
    check(
        "Privacy Policy & Support pages exist in docs/pages/",
        (ROOT / "docs" / "pages" / "privacy.html").exists() and (ROOT / "docs" / "pages" / "index.html").exists(),
        "docs/pages/privacy.html + index.html",
    )

    return results


def main() -> None:
    results = run_audit()
    failed = 0
    print("\n=== Rota38 — App Store Pre-Flight Audit ===")
    for name, ok, detail in results:
        tag = "PASS" if ok else "FAIL"
        if not ok:
            failed += 1
        print(f"[{tag}] {name} — {detail}")
    print(f"\nSummary: {len(results) - failed}/{len(results)} checks passed.\n")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
