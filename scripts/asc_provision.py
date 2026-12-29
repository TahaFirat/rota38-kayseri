#!/usr/bin/env python3
"""
Rota38 — App Store Connect API Provisioning Automation (CI macOS Runner).
Matches local CI Keychain Distribution cert by SHA-1, ensures Bundle ID & IOS_APP_STORE profile,
writes exportOptions.plist, and patches ONLY the App target Release config (SPM-safe).
"""

import base64
import hashlib
import os
import plistlib
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional, Set

import jwt
import requests

ASC_API = "https://api.appstoreconnect.apple.com/v1"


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


def make_jwt(key_id: str, issuer_id: str, private_key_pem: str) -> str:
    now = int(time.time())
    payload = {
        "iss": issuer_id,
        "iat": now - 10,
        "exp": now + 15 * 60,
        "aud": "appstoreconnect-v1",
    }
    token = jwt.encode(
        payload,
        normalize_p8_pem(private_key_pem),
        algorithm="ES256",
        headers={"kid": key_id, "typ": "JWT"},
    )
    return token if isinstance(token, str) else token.decode("utf-8")


def asc_request(method: str, path: str, token: str, **kwargs: Any) -> Dict[str, Any]:
    headers = kwargs.pop("headers", {})
    headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    resp = requests.request(method, f"{ASC_API}{path}", headers=headers, timeout=30, **kwargs)
    if resp.status_code >= 400:
        raise RuntimeError(f"ASC API {method} {path} failed ({resp.status_code}): {resp.text}")
    return resp.json() if resp.content else {}


def ensure_bundle_id(token: str, bundle_identifier: str, app_name: str) -> str:
    data = asc_request(
        "GET",
        f"/bundleIds?filter[identifier]={bundle_identifier}&filter[platform]=IOS",
        token,
    )
    for item in data.get("data", []):
        if item.get("attributes", {}).get("identifier") == bundle_identifier:
            print(f"[ASC] Found existing Bundle ID: {item['id']} ({bundle_identifier})")
            return item["id"]

    created = asc_request(
        "POST",
        "/bundleIds",
        token,
        json={
            "data": {
                "type": "bundleIds",
                "attributes": {
                    "identifier": bundle_identifier,
                    "name": f"{app_name} iOS",
                    "platform": "IOS",
                },
            }
        },
    )
    bid = created["data"]["id"]
    print(f"[ASC] Registered new Bundle ID: {bid} ({bundle_identifier})")
    return bid


def get_local_keychain_sha1s() -> Set[str]:
    keychain = os.environ.get("KEYCHAIN_NAME", "").strip()
    cmd = ["security", "find-identity", "-v", "-p", "codesigning"]
    if keychain:
        cmd.append(keychain)
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        found = set(re.findall(r"\b([0-9A-Fa-f]{40})\b", proc.stdout))
        normalized = {s.upper() for s in found}
        if normalized:
            print(f"[ASC] Local Keychain signing SHA-1s: {sorted(normalized)}")
        return normalized
    except Exception as exc:
        print(f"[ASC] Warning: could not read local keychain identities: {exc}")
        return set()


def find_distribution_cert(token: str) -> tuple[str, str]:
    data = asc_request("GET", "/certificates?limit=100", token)
    candidates = [
        c
        for c in data.get("data", [])
        if c.get("attributes", {}).get("certificateType", "") in ("DISTRIBUTION", "IOS_DISTRIBUTION")
    ]
    if not candidates:
        raise RuntimeError("No active Apple/iOS Distribution certificate found in App Store Connect.")

    local_sha1s = get_local_keychain_sha1s()
    if local_sha1s:
        for cert in candidates:
            content_b64 = cert.get("attributes", {}).get("certificateContent", "")
            if not content_b64:
                continue
            sha1 = hashlib.sha1(base64.b64decode(content_b64)).hexdigest().upper()
            if sha1 in local_sha1s:
                ctype = cert.get("attributes", {}).get("certificateType", "DISTRIBUTION")
                print(f"[ASC] Matched EXACT Keychain Distribution Certificate: {cert['id']} (type={ctype}, sha1={sha1})")
                return cert["id"], ctype

    candidates.sort(key=lambda c: c.get("attributes", {}).get("expirationDate", ""), reverse=True)
    chosen = candidates[0]
    ctype = chosen.get("attributes", {}).get("certificateType", "DISTRIBUTION")
    print(f"[ASC] Selected Distribution Certificate (fallback): {chosen['id']} (type={ctype})")
    return chosen["id"], ctype


def ensure_app_store_profile(token: str, bundle_id_resource: str, cert_id: str, profile_name: str) -> bytes:
    data = asc_request(
        "GET",
        "/profiles?filter[profileType]=IOS_APP_STORE&include=bundleId,certificates&limit=100",
        token,
    )
    for prof in data.get("data", []):
        attrs = prof.get("attributes", {})
        rels = prof.get("relationships", {})
        bid_data = rels.get("bundleId", {}).get("data", {})
        cert_ids = {c.get("id") for c in rels.get("certificates", {}).get("data", [])}
        if (
            attrs.get("profileState") == "ACTIVE"
            and bid_data.get("id") == bundle_id_resource
            and cert_id in cert_ids
            and attrs.get("profileContent")
        ):
            print(f"[ASC] Reusing active IOS_APP_STORE profile: {attrs.get('name')} ({prof['id']})")
            return base64.b64decode(attrs["profileContent"])
        if attrs.get("name") == profile_name:
            asc_request("DELETE", f"/profiles/{prof['id']}", token)

    created = asc_request(
        "POST",
        "/profiles",
        token,
        json={
            "data": {
                "type": "profiles",
                "attributes": {"name": profile_name, "profileType": "IOS_APP_STORE"},
                "relationships": {
                    "bundleId": {"data": {"type": "bundleIds", "id": bundle_id_resource}},
                    "certificates": {"data": [{"type": "certificates", "id": cert_id}]},
                },
            }
        },
    )
    print(f"[ASC] Created new IOS_APP_STORE profile: {profile_name} ({created['data']['id']})")
    return base64.b64decode(created["data"]["attributes"]["profileContent"])


def decode_mobileprovision(profile_bytes: bytes) -> Dict[str, Any]:
    start = profile_bytes.find(b"<?xml")
    end = profile_bytes.find(b"</plist>")
    if start != -1 and end != -1:
        return plistlib.loads(profile_bytes[start : end + len(b"</plist>")])
    proc = subprocess.run(["security", "cms", "-D"], input=profile_bytes, capture_output=True, check=True)
    return plistlib.loads(proc.stdout)


def main() -> None:
    key_id = os.environ["APP_STORE_CONNECT_KEY_ID"].strip()
    issuer_id = os.environ["APP_STORE_CONNECT_ISSUER_ID"].strip()
    private_key = os.environ["APP_STORE_CONNECT_API_KEY"].strip()
    bundle_id = os.environ.get("APP_BUNDLE_ID", "com.tahafirat.rota38").strip()
    app_name = os.environ.get("APP_NAME", "Rota38").strip()
    export_plist_path = Path(os.environ.get("EXPORT_OPTIONS_PLIST", "ios/App/exportOptions.plist"))

    token = make_jwt(key_id, issuer_id, private_key)
    bundle_res_id = ensure_bundle_id(token, bundle_id, app_name)
    cert_id, cert_type = find_distribution_cert(token)
    signing_identity = "iPhone Distribution" if cert_type == "IOS_DISTRIBUTION" else "Apple Distribution"
    profile_bytes = ensure_app_store_profile(token, bundle_res_id, cert_id, f"{bundle_id} AppStore CI")

    profile_plist = decode_mobileprovision(profile_bytes)
    uuid: str = profile_plist["UUID"]
    name: str = profile_plist["Name"]
    team_id: str = profile_plist["TeamIdentifier"][0]

    profiles_dir = Path.home() / "Library" / "MobileDevice" / "Provisioning Profiles"
    profiles_dir.mkdir(parents=True, exist_ok=True)
    installed_path = profiles_dir / f"{uuid}.mobileprovision"
    installed_path.write_bytes(profile_bytes)
    print(f"[ASC] Installed provisioning profile: {installed_path}")

    export_options = {
        "method": "app-store",
        "signingStyle": "manual",
        "teamID": team_id,
        "signingCertificate": signing_identity,
        "stripSwiftSymbols": True,
        "uploadSymbols": True,
        "compileBitcode": False,
        "provisioningProfiles": {bundle_id: name},
    }
    export_plist_path.parent.mkdir(parents=True, exist_ok=True)
    with export_plist_path.open("wb") as f:
        plistlib.dump(export_options, f)
    print(f"[ASC] Generated {export_plist_path} (teamID={team_id}, cert={signing_identity}, profile={name})")

    gh_env: Optional[str] = os.environ.get("GITHUB_ENV")
    if gh_env:
        with open(gh_env, "a", encoding="utf-8") as env_file:
            env_file.write(f"PROFILE_UUID={uuid}\n")
            env_file.write(f"PROFILE_NAME={name}\n")
            env_file.write(f"TEAM_ID={team_id}\n")
            env_file.write(f"BUNDLE_ID={bundle_id}\n")

    pbxproj_env = os.environ.get("PATCH_PBXPROJ", "").strip()
    if pbxproj_env:
        pbx_path = Path(pbxproj_env)
        pbx_text = pbx_path.read_text(encoding="utf-8")
        marker = "504EC3181FED79650016851F /* Release */ = {"
        idx = pbx_text.find(marker)
        if idx == -1:
            raise RuntimeError(f"Could not find App target Release config in {pbx_path}")
        block_end = pbx_text.find("\n\t\t};", idx)
        block = pbx_text[idx:block_end]
        block = block.replace("CODE_SIGN_STYLE = Automatic;", "CODE_SIGN_STYLE = Manual;")
        injection = (
            f'\n\t\t\t\tCODE_SIGN_IDENTITY = "{signing_identity}";'
            f"\n\t\t\t\tDEVELOPMENT_TEAM = {team_id};"
            f'\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "{name}";'
        )
        block = block.replace("CODE_SIGN_STYLE = Manual;", "CODE_SIGN_STYLE = Manual;" + injection, 1)
        pbx_path.write_text(pbx_text[:idx] + block + pbx_text[block_end:], encoding="utf-8")
        print(f"[ASC] Patched App target Release signing in {pbx_path} ({signing_identity})")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ASC ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
