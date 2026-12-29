#!/usr/bin/env python3
"""
Rota38 — App Store Connect Automatic Version Management & Review Submission.
"""

import argparse
import base64
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

import jwt
import requests

ASC_API = "https://api.appstoreconnect.apple.com/v1"
PBXPROJ_PATH = Path(__file__).resolve().parent.parent / "ios" / "App" / "App.xcodeproj" / "project.pbxproj"


def normalize_p8_pem(raw: str) -> str:
    text = raw.strip().replace("\\n", "\n")
    if "BEGIN" not in text:
        try:
            decoded = base64.b64decode(re.sub(r"\s+", "", text)).decode("utf-8")
            if "BEGIN" in decoded:
                text = decoded
        except Exception:
            pass
    body = re.sub(r"-----[^-]+-----", "", text)
    body = re.sub(r"\s+", "", body)
    lines = [body[i : i + 64] for i in range(0, len(body), 64)]
    return "-----BEGIN PRIVATE KEY-----\n" + "\n".join(lines) + "\n-----END PRIVATE KEY-----\n"


def read_marketing_version() -> str:
    text = PBXPROJ_PATH.read_text(encoding="utf-8")
    matches = re.findall(r"MARKETING_VERSION\s*=\s*([0-9]+\.[0-9]+(?:\.[0-9]+)?)\s*;", text)
    return matches[0] if matches else "1.0.0"


def make_jwt(key_id: str, issuer_id: str, private_key_pem: str) -> str:
    now = int(time.time())
    payload = {"iss": issuer_id, "iat": now - 10, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"}
    token = jwt.encode(payload, normalize_p8_pem(private_key_pem), algorithm="ES256", headers={"kid": key_id, "typ": "JWT"})
    return token if isinstance(token, str) else token.decode("utf-8")


def asc_req(method: str, path: str, token: str, **kwargs: Any) -> Dict[str, Any]:
    headers = kwargs.pop("headers", {})
    headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    resp = requests.request(method, f"{ASC_API}{path}", headers=headers, timeout=30, **kwargs)
    if resp.status_code >= 400:
        raise RuntimeError(f"ASC {method} {path} -> HTTP {resp.status_code}: {resp.text}")
    return resp.json() if resp.content else {}


def resolve_app_id(token: str, bundle_id: str) -> str:
    apps = asc_req("GET", f"/apps?filter[bundleId]={bundle_id}", token).get("data", [])
    if not apps:
        raise RuntimeError(
            f"App '{bundle_id}' not found in App Store Connect. Create the app record once in App Store Connect first."
        )
    return apps[0]["id"]


def cancel_active_review_if_needed(token: str, app_id: str) -> None:
    subs = asc_req("GET", f"/reviewSubmissions?filter[app]={app_id}&filter[state]=WAITING_FOR_REVIEW", token).get("data", [])
    for sub in subs:
        sub_id = sub["id"]
        asc_req("PATCH", f"/reviewSubmissions/{sub_id}", token, json={"data": {"type": "reviewSubmissions", "id": sub_id, "attributes": {"canceled": True}}})
        time.sleep(10)
        for _ in range(12):
            state = asc_req("GET", f"/reviewSubmissions/{sub_id}", token).get("data", {}).get("attributes", {}).get("state")
            if state != "CANCELING":
                break
            time.sleep(5)


def ensure_editable_version(token: str, app_id: str, marketing_version: str) -> str:
    versions: List[Dict[str, Any]] = asc_req("GET", f"/apps/{app_id}/appStoreVersions?filter[platform]=IOS&limit=10", token).get("data", [])
    editable = {"PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED"}
    for ver in versions:
        attrs = ver.get("attributes", {})
        v_str = attrs.get("versionString")
        state = attrs.get("appStoreState")
        print(f"[ASC] Version {v_str} (id={ver['id']}): state={state}")
        if v_str == marketing_version and state == "READY_FOR_SALE":
            raise RuntimeError(f"Version {marketing_version} is already READY_FOR_SALE. Bump MARKETING_VERSION first.")
        if state == "WAITING_FOR_REVIEW":
            print(f"[ASC] Canceling active WAITING_FOR_REVIEW submission for version {v_str} so new build can attach...")
            cancel_active_review_if_needed(token, app_id)
            for _ in range(12):
                cur_state = asc_req("GET", f"/appStoreVersions/{ver['id']}", token).get("data", {}).get("attributes", {}).get("appStoreState")
                print(f"[ASC] Version {v_str} post-cancel state={cur_state}")
                if cur_state in editable:
                    break
                time.sleep(5)
            return ver["id"]
        if state in editable:
            return ver["id"]

    created = asc_req(
        "POST",
        "/appStoreVersions",
        token,
        json={
            "data": {
                "type": "appStoreVersions",
                "attributes": {"platform": "IOS", "versionString": marketing_version, "releaseType": "AFTER_APPROVAL"},
                "relationships": {"app": {"data": {"type": "apps", "id": app_id}}},
            }
        },
    )
    return created["data"]["id"]


def wait_for_valid_build(token: str, app_id: str, build_number: str, timeout_sec: int = 600) -> str:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        builds = asc_req("GET", f"/builds?filter[app]={app_id}&filter[version]={build_number}&limit=5", token).get("data", [])
        for b in builds:
            state = b.get("attributes", {}).get("processingState")
            print(f"[ASC] Build {build_number}: processingState={state}")
            if state == "VALID":
                return b["id"]
            if state in ("FAILED", "INVALID"):
                raise RuntimeError(f"Build {build_number} rejected ({state}).")
        time.sleep(15)
    raise TimeoutError(f"Timed out waiting for build {build_number}.")


def attach_build_to_version(token: str, version_id: str, build_id: str) -> None:
    asc_req("PATCH", f"/appStoreVersions/{version_id}/relationships/build", token, json={"data": {"type": "builds", "id": build_id}})
    print(f"[ASC] Attached build {build_id} to version {version_id}")


def update_whats_new(token: str, version_id: str, whats_new_tr: str, whats_new_en: str) -> None:
    locs = asc_req("GET", f"/appStoreVersions/{version_id}/appStoreVersionLocalizations", token).get("data", [])
    for loc in locs:
        locale = loc.get("attributes", {}).get("locale", "en-US")
        note = whats_new_tr if locale.lower().startswith("tr") else whats_new_en
        try:
            asc_req(
                "PATCH",
                f"/appStoreVersionLocalizations/{loc['id']}",
                token,
                json={"data": {"type": "appStoreVersionLocalizations", "id": loc["id"], "attributes": {"whatsNew": note}}},
            )
        except RuntimeError as exc:
            if "whatsNew" not in str(exc):
                raise


def submit_for_review(token: str, app_id: str, version_id: str) -> str:
    existing = asc_req("GET", f"/reviewSubmissions?filter[app]={app_id}&filter[state]=READY_FOR_REVIEW", token).get("data", [])
    if existing:
        sub_id = existing[0]["id"]
    else:
        sub = asc_req(
            "POST",
            "/reviewSubmissions",
            token,
            json={"data": {"type": "reviewSubmissions", "attributes": {"platform": "IOS"}, "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}},
        )
        sub_id = sub["data"]["id"]

    items = asc_req("GET", f"/reviewSubmissions/{sub_id}/items", token).get("data", [])
    if not items:
        asc_req(
            "POST",
            "/reviewSubmissionItems",
            token,
            json={
                "data": {
                    "type": "reviewSubmissionItems",
                    "relationships": {
                        "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub_id}},
                        "appStoreVersion": {"data": {"type": "appStoreVersions", "id": version_id}},
                    },
                }
            },
        )
    final = asc_req(
        "PATCH",
        f"/reviewSubmissions/{sub_id}",
        token,
        json={"data": {"type": "reviewSubmissions", "id": sub_id, "attributes": {"submitted": True}}},
    )
    return final.get("data", {}).get("attributes", {}).get("state", "UNKNOWN")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle-id", default=os.environ.get("APP_BUNDLE_ID", "com.tahafirat.rota38"))
    parser.add_argument("--app-id", default=os.environ.get("APP_STORE_APP_ID", ""))
    parser.add_argument("--build-number", required=True)
    parser.add_argument("--marketing-version", default="")
    parser.add_argument("--whats-new-tr", default="Canlı tramvay ve otobüs takibi, akıllı aktarma süreleri ve çevrimdışı rota planlama.")
    parser.add_argument("--whats-new-en", default="Live Kayseri tram and bus tracking, smart transfer wait times, and offline routing.")
    parser.add_argument("--skip-submit", action="store_true")
    args = parser.parse_args()

    token = make_jwt(
        os.environ["APP_STORE_CONNECT_KEY_ID"].strip(),
        os.environ["APP_STORE_CONNECT_ISSUER_ID"].strip(),
        os.environ["APP_STORE_CONNECT_API_KEY"].strip(),
    )
    app_id = args.app_id.strip() or resolve_app_id(token, args.bundle_id)
    version_id = ensure_editable_version(token, app_id, args.marketing_version.strip() or read_marketing_version())
    build_id = wait_for_valid_build(token, app_id, str(args.build_number))
    attach_build_to_version(token, version_id, build_id)
    update_whats_new(token, version_id, args.whats_new_tr, args.whats_new_en)
    if not args.skip_submit:
        state = submit_for_review(token, app_id, version_id)
        print(f"[ASC] Submitted -> state={state}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ASC RELEASE ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
