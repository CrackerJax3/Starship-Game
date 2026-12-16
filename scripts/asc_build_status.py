"""Print the processing and TestFlight state of the app's latest builds.

Read-only: it only GETs from the App Store Connect API. Needs ASC_KEY_ID,
ASC_ISSUER_ID, ASC_KEY_P8 and ASC_APP_ID in the environment. Prints no secrets.
"""
import json, os, sys, time, urllib.request, urllib.error
import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com/v1"


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
        os.environ["ASC_KEY_P8"], algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"})


TOKEN = token()


def get(path):
    req = urllib.request.Request(API + path, headers={"Authorization": f"Bearer {TOKEN}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print(f"GET {path.split('?')[0]} -> HTTP {e.code}: {e.read()[:300]!r}")
        return {}


app = os.environ["ASC_APP_ID"]
builds = get(f"/builds?filter[app]={app}&sort=-uploadedDate&limit=6"
             "&fields[builds]=version,processingState,uploadedDate,expired,usesNonExemptEncryption,buildAudienceType")
for b in builds.get("data", []):
    a = b["attributes"]
    print(f"build {a.get('version')}: processing={a.get('processingState')} uploaded={a.get('uploadedDate')} "
          f"expired={a.get('expired')} usesNonExemptEncryption={a.get('usesNonExemptEncryption')}")
    d = get(f"/builds/{b['id']}/buildBetaDetail").get("data", {}).get("attributes", {})
    print(f"   internal={d.get('internalBuildState')} external={d.get('externalBuildState')} autoNotify={d.get('autoNotifyEnabled')}")
    groups = get(f"/betaGroups?filter[builds]={b['id']}&fields[betaGroups]=name,isInternalGroup").get("data", [])
    print("   groups=" + ", ".join(f"{g['attributes']['name']}(internal={g['attributes']['isInternalGroup']})" for g in groups))
if not builds.get("data"):
    sys.exit("no builds returned")
