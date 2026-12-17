"""Put a processed build on the iOS App Store version and submit it for review.

  python3 scripts/asc_release.py preflight <build>   # read-only report
  python3 scripts/asc_release.py submit <build>      # attach + submit

Submit mode: sets <build> on the editable iOS version with release type
AFTER_APPROVAL (released automatically once Apple approves), submits every
in-app purchase that is READY_TO_SUBMIT, then adds the version to a review
submission and submits it. It stops before any write if the build is not
VALID, or if the app's content-rights declaration has not been answered
(that one is the account holder's own statement, so the script never sets it).
Needs ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, ASC_APP_ID. Prints no secrets.
"""
import json, os, sys, time, urllib.request, urllib.error
import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com/v1"
EDITABLE = {"PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED",
            "INVALID_BINARY", "DEVELOPER_REMOVED_FROM_SALE"}


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1100, "aud": "appstoreconnect-v1"},
        os.environ["ASC_KEY_P8"], algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"})


TOKEN = token()


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method, headers={
        "Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            err = json.loads(raw)
        except ValueError:
            err = {"raw": raw[:500].decode(errors="replace")}
        return e.code, err


def errors(resp):
    out = []
    for e in resp.get("errors", []):
        out.append(f"{e.get('code')}: {e.get('title')} - {e.get('detail')}")
        meta = e.get("meta") or {}
        for k, errs in (meta.get("associatedErrors") or {}).items():
            for a in errs:
                out.append(f"  [{k}] {a.get('code')}: {a.get('title')} - {a.get('detail')}")
    return "; ".join(out) or json.dumps(resp)[:500]


def get(path):
    code, resp = call("GET", path)
    if code >= 400:
        print(f"GET {path.split('?')[0]} -> HTTP {code}: {errors(resp)}")
        return {}
    return resp


def review_iaps(app):
    """Show each in-app purchase's review details and try to submit it (no other change)."""
    for i in get(f"/apps/{app}/inAppPurchasesV2?limit=50&fields[inAppPurchases]=productId,state,reviewNote").get("data", []):
        pid, iid = i["attributes"]["productId"], i["id"]
        locs = get(f"/inAppPurchasesV2/{iid}/inAppPurchaseLocalizations").get("data", [])
        shot = get(f"/inAppPurchasesV2/{iid}/appStoreReviewScreenshot").get("data")
        avail = get(f"/inAppPurchasesV2/{iid}/inAppPurchaseAvailability").get("data")
        price = get(f"/inAppPurchasesV2/{iid}/iapPriceSchedule").get("data")
        print(f"iap {pid}: state={i['attributes']['state']} locales={[l['attributes'].get('locale') for l in locs]} "
              f"reviewShot={'yes' if shot else 'no'}"
              f"{'(' + str((shot or {}).get('attributes', {}).get('assetDeliveryState', {}).get('state')) + ')' if shot else ''} "
              f"availability={'yes' if avail else 'no'} priceSchedule={'yes' if price else 'no'}")
        code, resp = call("POST", "/inAppPurchaseSubmissions", {"data": {
            "type": "inAppPurchaseSubmissions",
            "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iid}}}}})
        print(f"  submit -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
        if code >= 400:
            print("  raw: " + json.dumps(resp)[:1500])


def resubmit(app, want):
    """Take the version out of review, then submit it again with the in-app purchases in the same
    submission (Apple needs the first non-consumable to go in with an app version)."""
    # Check the new build is ready before pulling anything out of review.
    pre = get(f"/builds?filter[app]={app}&filter[version]={want}&fields[builds]=version,processingState,usesNonExemptEncryption").get("data", [])
    if not pre:
        print(f"STOP: build {want} not found in App Store Connect yet; nothing was changed")
        sys.exit(1)
    pa = pre[0]["attributes"]
    print(f"build {want}: processing={pa['processingState']} usesNonExemptEncryption={pa.get('usesNonExemptEncryption')}")
    if pa["processingState"] != "VALID" or pa.get("usesNonExemptEncryption") is None:
        print(f"STOP: build {want} is not ready to submit; nothing was changed")
        sys.exit(1)
    subs = get(f"/reviewSubmissions?filter[app]={app}&filter[platform]=IOS&fields[reviewSubmissions]=state").get("data", [])
    for s in subs:
        print(f"reviewSubmission {s['id']}: state={s['attributes']['state']}")
    active = [s for s in subs if s["attributes"]["state"] in ("WAITING_FOR_REVIEW", "UNRESOLVED_ISSUES")]
    for s in active:
        code, resp = call("PATCH", f"/reviewSubmissions/{s['id']}", {"data": {
            "type": "reviewSubmissions", "id": s["id"], "attributes": {"canceled": True}}})
        print(f"cancel reviewSubmission {s['id']} -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
        if code >= 400:
            sys.exit(1)
    # wait for the version to become editable again
    version = None
    for attempt in range(40):
        vs = get(f"/apps/{app}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=versionString,appStoreState").get("data", [])
        version = next((v for v in vs if v["attributes"]["appStoreState"] in EDITABLE), None)
        states = [s["attributes"]["state"] for s in get(f"/reviewSubmissions?filter[app]={app}&filter[platform]=IOS&fields[reviewSubmissions]=state").get("data", [])]
        print(f"wait {attempt}: versions={[v['attributes']['appStoreState'] for v in vs]} submissions={states}")
        if version and "CANCELING" not in states:
            break
        time.sleep(15)
    if not version:
        print("STOP: version did not become editable")
        sys.exit(1)
    build = get(f"/builds?filter[app]={app}&filter[version]={want}&fields[builds]=version,processingState").get("data", [None])[0]
    code, resp = call("PATCH", f"/appStoreVersions/{version['id']}", {"data": {
        "type": "appStoreVersions", "id": version["id"],
        "attributes": {"releaseType": "AFTER_APPROVAL"},
        "relationships": {"build": {"data": {"type": "builds", "id": build["id"]}}}}})
    print(f"set build {want} + AFTER_APPROVAL -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    subs = get(f"/reviewSubmissions?filter[app]={app}&filter[platform]=IOS&fields[reviewSubmissions]=state").get("data", [])
    sub = next((s for s in subs if s["attributes"]["state"] == "READY_FOR_REVIEW"), None)
    if not sub:
        code, resp = call("POST", "/reviewSubmissions", {"data": {
            "type": "reviewSubmissions", "attributes": {"platform": "IOS"},
            "relationships": {"app": {"data": {"type": "apps", "id": app}}}}})
        print(f"create reviewSubmission -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
        if code >= 400:
            sys.exit(1)
        sub = resp["data"]
    code, resp = call("POST", "/reviewSubmissionItems", {"data": {
        "type": "reviewSubmissionItems",
        "relationships": {
            "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub["id"]}},
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": version["id"]}}}}})
    print(f"add version to reviewSubmission -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    iap_ok = 0
    iaps = get(f"/apps/{app}/inAppPurchasesV2?limit=50&fields[inAppPurchases]=productId,state").get("data", [])
    for i in iaps:
        if i["attributes"]["state"] != "READY_TO_SUBMIT":
            continue
        code, resp = call("POST", "/inAppPurchaseSubmissions", {"data": {
            "type": "inAppPurchaseSubmissions",
            "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": i["id"]}}}}})
        iap_ok += code < 400
        print(f"submit iap {i['attributes']['productId']} -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    items = get(f"/reviewSubmissions/{sub['id']}/items").get("data", [])
    print(f"reviewSubmission items: {len(items)} {[list((it.get('relationships') or {}).keys()) for it in items][:2]}")
    code, resp = call("PATCH", f"/reviewSubmissions/{sub['id']}", {"data": {
        "type": "reviewSubmissions", "id": sub["id"], "attributes": {"submitted": True}}})
    print(f"submit for review -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    if code >= 400:
        sys.exit(1)
    print(f"RESUBMITTED: state={resp.get('data', {}).get('attributes', {}).get('state')} iaps_accepted={iap_ok}")
    for i in get(f"/apps/{app}/inAppPurchasesV2?limit=50&fields[inAppPurchases]=productId,state").get("data", []):
        print(f"iap {i['attributes']['productId']}: state={i['attributes']['state']}")


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "iaps":
        return review_iaps(os.environ["ASC_APP_ID"])
    if len(sys.argv) == 3 and sys.argv[1] == "resubmit":
        return resubmit(os.environ["ASC_APP_ID"], sys.argv[2])
    if len(sys.argv) != 3 or sys.argv[1] not in ("preflight", "submit"):
        sys.exit(__doc__)
    mode, want = sys.argv[1], sys.argv[2]
    app = os.environ["ASC_APP_ID"]
    problems = []

    # Build
    builds = get(f"/builds?filter[app]={app}&filter[version]={want}&fields[builds]=version,processingState,usesNonExemptEncryption").get("data", [])
    build = builds[0] if builds else None
    if not build:
        print(f"build {want}: not found yet (Apple may still be processing the upload)")
        problems.append("build missing")
    else:
        a = build["attributes"]
        print(f"build {want}: processing={a['processingState']} usesNonExemptEncryption={a.get('usesNonExemptEncryption')}")
        if a["processingState"] != "VALID":
            problems.append(f"build {want} is {a['processingState']}")

    # Content rights (account holder's declaration)
    appinfo = get(f"/apps/{app}?fields[apps]=name,bundleId,contentRightsDeclaration").get("data", {}).get("attributes", {})
    print(f"app: {appinfo.get('name')} ({appinfo.get('bundleId')}) contentRightsDeclaration={appinfo.get('contentRightsDeclaration')}")
    if not appinfo.get("contentRightsDeclaration"):
        problems.append("content rights declaration not answered (account holder's step)")

    # Version
    versions = get(f"/apps/{app}/appStoreVersions?filter[platform]=IOS&include=build"
                   "&fields[appStoreVersions]=versionString,appStoreState,releaseType,build").get("data", [])
    version = None
    for v in versions:
        va = v["attributes"]
        cur = (v.get("relationships", {}).get("build", {}).get("data") or {}).get("id")
        print(f"version {va['versionString']}: state={va['appStoreState']} releaseType={va.get('releaseType')} buildId={cur}")
        if va["appStoreState"] in EDITABLE and version is None:
            version = v
    if not version:
        problems.append("no editable iOS version")

    # In-app purchases
    iaps = get(f"/apps/{app}/inAppPurchasesV2?limit=50&fields[inAppPurchases]=productId,name,state").get("data", [])
    for i in iaps:
        print(f"iap {i['attributes']['productId']}: state={i['attributes']['state']}")

    # Open review submissions
    subs = get(f"/reviewSubmissions?filter[app]={app}&filter[platform]=IOS&fields[reviewSubmissions]=state,submittedDate").get("data", [])
    for s in subs:
        print(f"reviewSubmission {s['id']}: state={s['attributes']['state']}")

    if problems:
        print("STOP: " + "; ".join(problems))
        sys.exit(1 if mode == "submit" else 0)
    if mode == "preflight":
        print("PREFLIGHT OK: ready to submit")
        return

    # 1. Build + automatic release on the version
    code, resp = call("PATCH", f"/appStoreVersions/{version['id']}", {"data": {
        "type": "appStoreVersions", "id": version["id"],
        "attributes": {"releaseType": "AFTER_APPROVAL"},
        "relationships": {"build": {"data": {"type": "builds", "id": build["id"]}}}}})
    print(f"set build {want} + AFTER_APPROVAL on version -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    if code >= 400:
        sys.exit(1)

    # 2. In-app purchases (first ones go in with this version)
    for i in iaps:
        if i["attributes"]["state"] != "READY_TO_SUBMIT":
            continue
        code, resp = call("POST", "/inAppPurchaseSubmissions", {"data": {
            "type": "inAppPurchaseSubmissions",
            "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": i["id"]}}}}})
        print(f"submit iap {i['attributes']['productId']} -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))

    # 3. Review submission with the version, then submit
    sub = next((s for s in subs if s["attributes"]["state"] == "READY_FOR_REVIEW"), None)
    if not sub:
        code, resp = call("POST", "/reviewSubmissions", {"data": {
            "type": "reviewSubmissions", "attributes": {"platform": "IOS"},
            "relationships": {"app": {"data": {"type": "apps", "id": app}}}}})
        print(f"create reviewSubmission -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
        if code >= 400:
            sys.exit(1)
        sub = resp["data"]
    code, resp = call("POST", "/reviewSubmissionItems", {"data": {
        "type": "reviewSubmissionItems",
        "relationships": {
            "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub["id"]}},
            "appStoreVersion": {"data": {"type": "appStoreVersions", "id": version["id"]}}}}})
    print(f"add version to reviewSubmission -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    if code >= 400 and code != 409:
        sys.exit(1)
    code, resp = call("PATCH", f"/reviewSubmissions/{sub['id']}", {"data": {
        "type": "reviewSubmissions", "id": sub["id"], "attributes": {"submitted": True}}})
    print(f"submit for review -> HTTP {code}" + ("" if code < 400 else f": {errors(resp)}"))
    if code >= 400:
        sys.exit(1)
    print(f"SUBMITTED: reviewSubmission state={resp.get('data', {}).get('attributes', {}).get('state')}")
    for i in get(f"/apps/{app}/inAppPurchasesV2?limit=50&fields[inAppPurchases]=productId,state").get("data", []):
        print(f"iap {i['attributes']['productId']}: state={i['attributes']['state']}")


main()
