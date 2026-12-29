#!/usr/bin/env python3
"""
Rota38 — End-to-End App Store Connect API Full Setup & Submission Script.
Configures Bundle ID (com.tahafirat.rota38), Categories (NAVIGATION + TRAVEL),
TR & EN-US Localizations, 2026 23-field Age Rating (4+), Reviewer Notes,
1290x2796 RGB App Store Screenshots, and optionally attaches Build & Submits for Review.
"""

import argparse
import hashlib
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional

import jwt
import requests

ASC_API = "https://api.appstoreconnect.apple.com/v1"
ROOT = Path(__file__).resolve().parent.parent
PBXPROJ_PATH = ROOT / "ios" / "App" / "App.xcodeproj" / "project.pbxproj"

METADATA = {
    "tr": {
        "name": "Rota38: Kayseri Ulaşım",
        "subtitle": "Canlı Tramvay, Otobüs & Rota",
        "keywords": "kayseri,ulaşım,tramvay,kayseray,otobüs,saatleri,rota,durak,kart38,erciyes,aktarma",
        "promotionalText": "Kayseri tramvay ve otobüs hatlarında anlık canlı varış süreleri, akıllı aktarma hesabı ve 3B şehir haritası.",
        "description": (
            "Rota38, Kayseri'de tramvay ve otobüsle her yere en hızlı ve en kolay şekilde ulaşmanız için tasarlanmış canlı ulaşım rehberidir.\n\n"
            "Öne Çıkan Özellikler:\n"
            "• Canlı Tramvay & Otobüs Takibi: T1, T2, T3, T4 Kayseray hatları ve 400+ Kayseri otobüs hattında anlık yaklaşan araç dakikaları.\n"
            "• Akıllı Aktarma & Varış Planlayıcı: Kapıdan kapıya yürüme mesafesi, tramvaydan inince otobüsün kaç dakika sonra geleceği, kaçırırsanız bir sonraki sefer ve ders/iş saatine göre çıkış alarmı.\n"
            "• Tek Dokunuşla En Yakın Canlı Durak: Konumunuzdaki en yakın tramvay istasyonu ve otobüs durağının 5 saniyede bir güncellenen canlı varış kartı.\n"
            "• Erciyes Üniversitesi & Şehir Rehberi: Fakülte durakları, 462 Kart38 dolum noktası, otoparklar, nöbetçi eczaneler, Erciyes Dağı ulaşımı ve 14 tarihi Kayseri anıtı.\n"
            "• Çevrimdışı Hazır: İnternet bağlantınız zayıfken bile tüm 400+ hat, 7.600+ durak ve tarife saatleri cihazınızda anında çalışır.\n\n"
            "Not: Rota38 bağımsız bir toplu ulaşım yardımcı uygulamasıdır; Kayseri Büyükşehir Belediyesi veya Kayseri Ulaşım A.Ş.'nin resmi uygulaması değildir."
        ),
        "whatsNew": "İlk sürüm: Canlı Kayseray tramvay ve 400+ otobüs hattı takibi, akıllı aktarma bekleme hesabı, 3B Kayseri haritası ve çevrimdışı rota planlayıcı.",
    },
    "en-US": {
        "name": "Rota38: Kayseri Transit",
        "subtitle": "Live Tram, Bus & Route Guide",
        "keywords": "kayseri,transit,tram,kayseray,bus,schedule,route,stops,kart38,erciyes,turkey",
        "promotionalText": "Live Kayseri tram and bus arrivals, door-to-door multimodal transfer timing, and interactive 3D city map.",
        "description": (
            "Rota38 is your fast, modern public transit companion for Kayseri — combining live tram & bus arrivals, smart multimodal routing, and local city guides.\n\n"
            "Key Features:\n"
            "• Live Tram & Bus Tracking: Real-time approaching vehicles across Kayseray lines T1–T4 and 400+ Kayseri bus routes.\n"
            "• Smart Transfer & Commute Planner: Exact walking times, post-alight transfer wait minutes, backup departure times, and arrive-by departure alarms.\n"
            "• One-Tap Nearest Live Stops: Instant radar showing the closest tram station and bus stop with live auto-refreshing countdowns.\n"
            "• Kayseri City & Heritage Explorer: 462 Kart38 top-up locations, parking, on-duty pharmacies, Erciyes University campus gates, Mount Erciyes access, and 14 historic Kayseri landmarks.\n"
            "• Offline-Ready Network: All 400+ lines, 7,600+ stops, and full schedules work locally on-device even without signal.\n\n"
            "Disclaimer: Rota38 is an independent public transit guide and is not affiliated with Kayseri Metropolitan Municipality or Kayseri Ulaşım A.Ş."
        ),
        "whatsNew": "Initial release with live Kayseri tram & bus tracking, multimodal transfer routing, 3D city map, and offline schedules.",
    },
}

REVIEWER_NOTES = (
    "No account, login, or payment is required to test any feature.\n\n"
    "1. Works Globally & Offline (Including Cupertino / Airplane Mode):\n"
    "- The app bundles the complete Kayseri public transit graph (7,628 stops, 414 tram & bus lines, schedules, transfer links, Kart38 points, and 14 landmarks) locally on-device.\n"
    "- Default origin automatically falls back to Cumhuriyet Meydanı (Kayseri city center) if location permission is denied or the reviewer is outside Kayseri.\n\n"
    "2. Quick Test Flow:\n"
    "- On the Rota tab, tap 'Erciyes Üni.' (or 'Otogar') to calculate real door-to-door multimodal routes.\n"
    "- Tap any route card to open the Wake-Up / Leave-Home calculator, 3D Kayseri panoramic strip, and step-by-step transfer instructions.\n"
    "- Tap the GPS Radar button on the map to inspect the nearest tram & bus live countdown card.\n"
    "- Explore Duraklar (Nearby Stops), Kayseri (14 Cultural Landmarks, Passport, Kart38, Fares), and Hatlar (414 Lines).\n\n"
    "3. Independent App Disclaimer:\n"
    "- Clearly noted in description and legal pages that Rota38 is an independent transit companion using open public transit feeds."
)


def make_jwt(key_id: str, issuer_id: str, private_key_pem: str) -> str:
    now = int(time.time())
    payload = {"iss": issuer_id, "iat": now - 10, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"}
    token = jwt.encode(payload, private_key_pem, algorithm="ES256", headers={"kid": key_id, "typ": "JWT"})
    return token if isinstance(token, str) else token.decode("utf-8")


def asc_req(method: str, path: str, token: str, **kwargs: Any) -> Dict[str, Any]:
    headers = kwargs.pop("headers", {})
    headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    url = path if path.startswith("http") else f"{ASC_API}{path}"
    resp = requests.request(method, url, headers=headers, timeout=45, **kwargs)
    if resp.status_code >= 400:
        raise RuntimeError(f"ASC {method} {path} -> HTTP {resp.status_code}: {resp.text}")
    return resp.json() if resp.content else {}


def read_marketing_version() -> str:
    text = PBXPROJ_PATH.read_text(encoding="utf-8")
    matches = re.findall(r"MARKETING_VERSION\s*=\s*([0-9]+\.[0-9]+(?:\.[0-9]+)?)\s*;", text)
    return matches[0] if matches else "1.0.0"


def ensure_bundle_id(token: str, bundle_id: str) -> str:
    res = asc_req("GET", f"/bundleIds?filter[identifier]={bundle_id}&filter[platform]=IOS", token)
    for item in res.get("data", []):
        if item.get("attributes", {}).get("identifier") == bundle_id:
            print(f"[ASC] Bundle ID exists: {item['id']} ({bundle_id})")
            return item["id"]
    created = asc_req(
        "POST",
        "/bundleIds",
        token,
        json={"data": {"type": "bundleIds", "attributes": {"identifier": bundle_id, "name": "Rota38 Kayseri iOS", "platform": "IOS"}}},
    )
    print(f"[ASC] Registered Bundle ID: {created['data']['id']}")
    return created["data"]["id"]


def resolve_app_id(token: str, bundle_id: str) -> str:
    data = asc_req("GET", f"/apps?filter[bundleId]={bundle_id}", token).get("data", [])
    if not data:
        raise RuntimeError(
            f"App '{bundle_id}' does not exist in App Store Connect yet. Create the app record once in App Store Connect web UI first."
        )
    return data[0]["id"]


def configure_app_info(token: str, app_id: str, privacy_url: str) -> None:
    try:
        asc_req(
            "PATCH",
            f"/apps/{app_id}",
            token,
            json={"data": {"type": "apps", "id": app_id, "attributes": {"contentRightsDeclaration": "DOES_NOT_USE_THIRD_PARTY_CONTENT"}}},
        )
    except Exception as exc:
        print(f"[ASC WARN] contentRightsDeclaration skipped: {exc}")

    infos = asc_req("GET", f"/apps/{app_id}/appInfos?limit=5", token).get("data", [])
    if not infos:
        return
    app_info_id = infos[0]["id"]

    try:
        asc_req(
            "PATCH",
            f"/appInfos/{app_info_id}",
            token,
            json={
                "data": {
                    "type": "appInfos",
                    "id": app_info_id,
                    "relationships": {
                        "primaryCategory": {"data": {"type": "appCategories", "id": "NAVIGATION"}},
                        "secondaryCategory": {"data": {"type": "appCategories", "id": "TRAVEL"}},
                    },
                }
            },
        )
        print("[ASC] Updated App Categories: NAVIGATION / TRAVEL")
    except Exception as exc:
        print(f"[ASC WARN] Category update skipped: {exc}")

    existing_locs = asc_req("GET", f"/appInfos/{app_info_id}/appInfoLocalizations?limit=20", token).get("data", [])
    loc_map = {item["attributes"]["locale"]: item["id"] for item in existing_locs}
    for locale, meta in METADATA.items():
        attrs = {"name": meta["name"], "subtitle": meta["subtitle"], "privacyPolicyUrl": privacy_url}
        if locale in loc_map:
            asc_req("PATCH", f"/appInfoLocalizations/{loc_map[locale]}", token, json={"data": {"type": "appInfoLocalizations", "id": loc_map[locale], "attributes": attrs}})
        else:
            asc_req("POST", "/appInfoLocalizations", token, json={"data": {"type": "appInfoLocalizations", "attributes": {"locale": locale, **attrs}, "relationships": {"appInfo": {"data": {"type": "appInfos", "id": app_info_id}}}}})
        print(f"[ASC] Configured appInfoLocalization ({locale})")

    try:
        age = asc_req("GET", f"/appInfos/{app_info_id}/ageRatingDeclaration", token).get("data")
        if age and age.get("id"):
            asc_req(
                "PATCH",
                f"/ageRatingDeclarations/{age['id']}",
                token,
                json={
                    "data": {
                        "type": "ageRatingDeclarations",
                        "id": age["id"],
                        "attributes": {
                            "advertising": False,
                            "ageAssurance": False,
                            "alcoholTobaccoOrDrugUseOrReferences": "NONE",
                            "contests": "NONE",
                            "gambling": False,
                            "gamblingSimulated": "NONE",
                            "gunsOrOtherWeapons": "NONE",
                            "healthOrWellnessTopics": False,
                            "horrorOrFearThemes": "NONE",
                            "lootBox": False,
                            "matureOrSuggestiveThemes": "NONE",
                            "medicalOrTreatmentInformation": "NONE",
                            "messagingAndChat": False,
                            "parentalControls": False,
                            "profanityOrCrudeHumor": "NONE",
                            "sexualContentGraphicAndNudity": "NONE",
                            "sexualContentOrNudity": "NONE",
                            "socialMedia": False,
                            "unrestrictedWebAccess": False,
                            "userGeneratedContent": False,
                            "violenceCartoonOrFantasy": "NONE",
                            "violenceRealistic": "NONE",
                            "violenceRealisticProlongedGraphicOrSadistic": "NONE",
                        },
                    }
                },
            )
            print("[ASC] Configured Age Rating Declaration (4+)")
    except Exception as exc:
        print(f"[ASC WARN] Age Rating update skipped: {exc}")


def upload_screenshot_set(token: str, localization_id: str, folder: Path, display_type: str = "APP_IPHONE_67") -> None:
    pngs = sorted(folder.glob("*.png"))
    if not pngs:
        return
    sets = asc_req("GET", f"/appStoreVersionLocalizations/{localization_id}/appScreenshotSets?limit=20", token).get("data", [])
    set_id = next((s["id"] for s in sets if s.get("attributes", {}).get("screenshotDisplayType") == display_type), None)
    if not set_id:
        created = asc_req(
            "POST",
            "/appScreenshotSets",
            token,
            json={
                "data": {
                    "type": "appScreenshotSets",
                    "attributes": {"screenshotDisplayType": display_type},
                    "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": localization_id}}},
                }
            },
        )
        set_id = created["data"]["id"]

    existing = asc_req("GET", f"/appScreenshotSets/{set_id}/appScreenshots?limit=20", token).get("data", [])
    if len(existing) >= len(pngs):
        print(f"[ASC] Screenshot set {display_type} already populated ({len(existing)})")
        return

    for png in pngs:
        raw = png.read_bytes()
        md5_hex = hashlib.md5(raw).hexdigest()
        reserve = asc_req(
            "POST",
            "/appScreenshots",
            token,
            json={
                "data": {
                    "type": "appScreenshots",
                    "attributes": {"fileSize": len(raw), "fileName": png.name},
                    "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": set_id}}},
                }
            },
        )
        shot_id = reserve["data"]["id"]
        for op in reserve["data"]["attributes"].get("uploadOperations", []):
            chunk = raw[op["offset"] : op["offset"] + op["length"]]
            op_headers = {h["name"]: h["value"] for h in op.get("requestHeaders", [])}
            put_resp = requests.request(op["method"], op["url"], headers=op_headers, data=chunk, timeout=60)
            if put_resp.status_code >= 400:
                raise RuntimeError(f"Screenshot upload failed ({put_resp.status_code})")
        asc_req("PATCH", f"/appScreenshots/{shot_id}", token, json={"data": {"type": "appScreenshots", "id": shot_id, "attributes": {"uploaded": True, "sourceFileChecksum": md5_hex}}})
        print(f"[ASC] Uploaded screenshot: {png.name}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle-id", default="com.tahafirat.rota38")
    parser.add_argument("--privacy-url", default="https://tahafirat.github.io/rota38-kayseri/privacy.html")
    parser.add_argument("--support-url", default="https://tahafirat.github.io/rota38-kayseri/index.html")
    parser.add_argument("--copyright", default="Taha Firat")
    parser.add_argument("--contact-first", default="Taha")
    parser.add_argument("--contact-last", default="Firat")
    parser.add_argument("--contact-email", default="tafifirat@gmail.com")
    parser.add_argument("--contact-phone", default="+905000000000")
    parser.add_argument("--screenshots-dir", default=str(ROOT / "store_assets" / "screenshots"))
    parser.add_argument("--build-number", default="")
    parser.add_argument("--submit", action="store_true")
    args = parser.parse_args()

    token = make_jwt(
        os.environ["APP_STORE_CONNECT_KEY_ID"].strip(),
        os.environ["APP_STORE_CONNECT_ISSUER_ID"].strip(),
        os.environ["APP_STORE_CONNECT_API_KEY"].strip(),
    )
    ensure_bundle_id(token, args.bundle_id)
    app_id = resolve_app_id(token, args.bundle_id)
    configure_app_info(token, app_id, args.privacy_url)

    marketing_version = read_marketing_version()
    versions = asc_req("GET", f"/apps/{app_id}/appStoreVersions?filter[platform]=IOS&limit=10", token).get("data", [])
    editable = {"PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED"}
    version_id: Optional[str] = next((v["id"] for v in versions if v.get("attributes", {}).get("appStoreState") in editable), None)
    if not version_id:
        created = asc_req(
            "POST",
            "/appStoreVersions",
            token,
            json={"data": {"type": "appStoreVersions", "attributes": {"platform": "IOS", "versionString": marketing_version, "releaseType": "AFTER_APPROVAL", "copyright": f"2026 {args.copyright}"}, "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}},
        )
        version_id = created["data"]["id"]
    else:
        asc_req("PATCH", f"/appStoreVersions/{version_id}", token, json={"data": {"type": "appStoreVersions", "id": version_id, "attributes": {"versionString": marketing_version, "copyright": f"2026 {args.copyright}", "releaseType": "AFTER_APPROVAL"}}})

    locs = asc_req("GET", f"/appStoreVersions/{version_id}/appStoreVersionLocalizations?limit=20", token).get("data", [])
    loc_map = {item["attributes"]["locale"]: item["id"] for item in locs}
    has_prior = any(v.get("attributes", {}).get("appStoreState") == "READY_FOR_SALE" for v in versions)
    shots_dir = Path(args.screenshots_dir)

    for locale, meta in METADATA.items():
        attrs = {"description": meta["description"], "keywords": meta["keywords"], "promotionalText": meta["promotionalText"], "supportUrl": args.support_url}
        if has_prior:
            attrs["whatsNew"] = meta["whatsNew"]
        if locale in loc_map:
            loc_id = loc_map[locale]
            asc_req("PATCH", f"/appStoreVersionLocalizations/{loc_id}", token, json={"data": {"type": "appStoreVersionLocalizations", "id": loc_id, "attributes": attrs}})
        else:
            loc_id = asc_req("POST", "/appStoreVersionLocalizations", token, json={"data": {"type": "appStoreVersionLocalizations", "attributes": {"locale": locale, **attrs}, "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": version_id}}}}})["data"]["id"]
        lang_key = "tr" if locale == "tr" else "en"
        if (shots_dir / lang_key).exists():
            upload_screenshot_set(token, loc_id, shots_dir / lang_key, "APP_IPHONE_67")

    review_attrs = {
        "contactFirstName": args.contact_first,
        "contactLastName": args.contact_last,
        "contactEmail": args.contact_email,
        "contactPhone": args.contact_phone,
        "demoAccountRequired": False,
        "notes": REVIEWER_NOTES,
    }
    existing_detail = asc_req("GET", f"/appStoreVersions/{version_id}/appStoreReviewDetail", token).get("data")
    if existing_detail and existing_detail.get("id"):
        asc_req("PATCH", f"/appStoreReviewDetails/{existing_detail['id']}", token, json={"data": {"type": "appStoreReviewDetails", "id": existing_detail["id"], "attributes": review_attrs}})
    else:
        asc_req("POST", "/appStoreReviewDetails", token, json={"data": {"type": "appStoreReviewDetails", "attributes": review_attrs, "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": version_id}}}}})

    if args.build_number:
        from asc_release import attach_build_to_version, submit_for_review, wait_for_valid_build

        build_id = wait_for_valid_build(token, app_id, args.build_number)
        attach_build_to_version(token, version_id, build_id)
        if args.submit:
            state = submit_for_review(token, app_id, version_id)
            print(f"[ASC] Submitted for App Review -> state={state}")

    print("[ASC] Rota38 App Store setup completed cleanly!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ASC SETUP ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
