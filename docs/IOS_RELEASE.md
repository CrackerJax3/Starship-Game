# iOS / App Store release

The iOS app is the same Vite web game wrapped with Capacitor 8, matching the
Android/Play build:

| | Value |
|---|---|
| Bundle ID | `com.crackerjax3.starshiplander` |
| Display name | Starship Launch Game 2 |
| Version (`MARKETING_VERSION`) | 2.0.1 |
| Build (`CURRENT_PROJECT_VERSION`) | 1 in the repo; CI sets it to the workflow run number |
| Devices | iPhone and iPad (iOS 15+) |
| Orientation | Portrait only (iPad: portrait + upside-down portrait, full screen), same as Android `screenOrientation="portrait"` |

There is **no Mac** for this project, so iOS builds only happen in GitHub
Actions (workflow file `ci/ios-testflight.yml`, see "Install the workflow" below). Never run `xcodebuild` or
`pod install` locally.

## What was done

- `npx cap add ios` with **Swift Package Manager** (no CocoaPods). `@capacitor/ios`
  is pinned to 8.3.0 to match `@capacitor/core`, `@capacitor/android` and `@capacitor/cli`.
- Xcode project: bundle ID, version 2.0.1, build 1, `OTHER_LDFLAGS = $(inherited) -ObjC`
  (Google Mobile Ads recommends it; also keeps the Cordova IAP class from being stripped).
- `ios/App/App/Info.plist`: display name, portrait orientation,
  `UIRequiresFullScreen`, `GADApplicationIdentifier` (**placeholder**),
  `NSUserTrackingUsageDescription`, Google's `SKAdNetworkItems` list,
  `ITSAppUsesNonExemptEncryption = false` (no export compliance question on each upload).
- App icon: single 1024×1024 `AppIcon` (no alpha) made from `public/favicon-512.png`.
  Launch screen: black with the light rocket tile in the middle, like the Android splash.
- `ios/.gitignore` is Capacitor's default: build products, `App/App/public`,
  the generated `capacitor.config.json`/`config.xml` and the copied Cordova plugin
  sources stay out of git; `npx cap sync ios` recreates them (CI does this).
- **Ads** (`admob.js`, new `adids.js`): ad unit IDs are chosen per platform.
  Android keeps its real IDs unchanged. iOS uses Google's iOS test IDs as clearly
  marked placeholders. The ad rules/caps in `adpolicy.js` are identical on both.
  On iOS the App Tracking Transparency prompt is requested (via the AdMob plugin's
  `trackingAuthorizationStatus` / `requestTrackingAuthorization`) before
  `AdMob.initialize`; declining is fine, ads just aren't personalised.
- **In-app purchases** (`products.js`, `inapppurchase.js`): all 9 products use the
  same store ID on iOS and Android; registered with `CdvPurchase.Platform.APPLE_APPSTORE`
  on iOS and `GOOGLE_PLAY` on Android.
  `cordova-plugin-purchase` is a Cordova plugin; Capacitor 8 supports Cordova plugins
  under SPM by generating a local Swift package for each one
  (`ios/capacitor-cordova-ios-plugins/sources/CordovaPluginPurchase`, referenced from
  `ios/App/CapApp-SPM/Package.swift`). The plugin is plain Objective-C + StoreKit with
  no CocoaPods dependencies, which is exactly the case SPM supports, so we stay on SPM.
  (`npx cap sync` prints "Some installed packages are not compatable with SPM": that is a
  count mismatch in the CLI because Cordova plugins have no own Package.swift; the plugin
  is still included.)
- **Restore Purchases**: the Hangar already has a "Restore purchases" button; the pause
  menu (next to "Remove ads") now has one too, shown only in the app. Both call
  `store.restorePurchases()` and show "Purchases restored."
- Tests: `tests/adids.test.js` and `tests/products.test.js`.
- The "Unofficial fan game. Not affiliated with SpaceX." text is unchanged everywhere.

## Install the workflow (one-time)

The workflow file is in `ci/ios-testflight.yml` instead of `.github/workflows/`
because the token used to push this branch lacks GitHub's `workflow` scope.
To install it: on GitHub open this branch, Add file > Create new file named
`.github/workflows/ios-testflight.yml`, paste the contents of `ci/ios-testflight.yml`,
commit to the branch, then delete `ci/ios-testflight.yml`. Or run
`git mv ci/ios-testflight.yml .github/workflows/` with a login that has the
`workflow` scope. It only runs when started by hand (workflow_dispatch).

## Running the workflow

GitHub → **Actions** → **iOS build → TestFlight** → **Run workflow** (pick the branch).
`upload_to_testflight` (default on) uploads the IPA to App Store Connect; turn it off to
only build a signed IPA (downloadable as a workflow artifact).

It runs: `npm ci` → `npm test` → `npm run build` → `npx cap sync ios` → latest stable
Xcode → build number = run number → `xcodebuild archive` with automatic signing through
the App Store Connect API key → export IPA (`app-store-connect`) → artifact → `altool`
upload. It never runs on push. If archive/export fails, read the `xcodebuild-logs-*`
artifact.

The build number must always increase for the same version; the run number does that.
To ship a new version, bump `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj`
(both Debug and Release) to match Android's `versionName`.

## Manual steps for Jackson

### 1. Apple Developer / App Store Connect setup
1. Apple Developer Program membership active.
2. **Business** (App Store Connect → Business): sign the **Paid Apps agreement** and fill
   in bank and tax info (Jackson does this himself). IAPs won't load until it's active.
3. Register the bundle ID `com.crackerjax3.starshiplander` (Certificates, Identifiers &
   Profiles → Identifiers; enable *In-App Purchase*). Automatic signing can create it, but
   doing it by hand avoids surprises.
4. Create the app record: App Store Connect → Apps → + → New App → iOS, name, primary
   language, bundle ID above, SKU (e.g. `starshiplander-ios`).

### 2. API key + GitHub secrets
1. App Store Connect → Users and Access → Integrations → App Store Connect API →
   Team Keys → **+**. Role **App Manager** (if automatic signing fails with a permission
   error creating the distribution certificate/profile, make a key with **Admin** instead).
2. Download the `.p8` (only possible once) and note the Key ID and Issuer ID.
3. GitHub repo → Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|---|---|
| `ASC_KEY_ID` | Key ID |
| `ASC_ISSUER_ID` | Issuer ID |
| `ASC_KEY_P8` | Whole contents of `AuthKey_XXXX.p8`, including `-----BEGIN/END PRIVATE KEY-----` |
| `APPLE_TEAM_ID` | 10-character Team ID (developer.apple.com → Membership) |

### 3. AdMob: replace the placeholder iOS IDs
Until this is done the iOS app only shows Google **test** ads and earns nothing.
1. AdMob → Apps → Add app → **iOS** (link it to the App Store listing once it exists).
2. Create an **Interstitial** and a **Rewarded** ad unit for it.
3. Replace the placeholders:
   - `adids.js`: `IOS_ADMOB_APP_ID_PLACEHOLDER`, `IOS_INTERSTITIAL_AD_ID_PLACEHOLDER`,
     `IOS_REWARDED_AD_ID_PLACEHOLDER` (you can drop the `_PLACEHOLDER` suffix and the TODO).
   - `ios/App/App/Info.plist`: `GADApplicationIdentifier` (must equal the iOS app ID;
     `tests/adids.test.js` checks they match). Remove the PLACEHOLDER comment.
   - Update the expected iOS values in `tests/adids.test.js`.
4. AdMob → Privacy & messaging: the GDPR message already exists for Android; add the
   iOS app to it, and optionally create an **IDFA explainer** message.
5. Add the iOS app to `app-ads.txt` coverage (same publisher ID, nothing to change if
   `app-ads.txt` is already on the developer website).
6. Optional: compare `SKAdNetworkItems` in `Info.plist` with Google's current list
   (developers.google.com/admob/ios/quick-start → "Update your Info.plist"); it changes
   occasionally.

### 4. In-app purchases (App Store Connect → the app → Monetization → In-App Purchases)
Create 9 **Non-Consumable** IAPs. The Product ID must match exactly:

| Product ID | Reference name / display | Price |
|---|---|---|
| `remove_ads` | Remove Ads | $1.99 (the Play checklist's suggested price; match what Play actually charges) |
| `cosmetics_bundle` | Hangar Pass (all liveries) | $2.99 |
| `skin_starship_stainless` | Starship livery: Stainless | $0.99 |
| `skin_starship_gold` | Starship livery: Gold Foil | $0.99 |
| `skin_starship_mars` | Starship livery: Mars Red | $0.99 |
| `skin_booster_gold` | Booster livery: Gold Foil | $0.99 |
| `skin_booster_midnight` | Booster livery: Midnight | $0.99 |
| `skin_starlink_gold` | Payload livery: Gold | $0.99 |
| `skin_starlink_neon` | Payload livery: Neon | $0.99 |

Each needs a display name, description, a review screenshot (a Hangar screenshot is
fine) and review notes. The first IAPs must be **submitted together with an app version**
(select them on the version page under "In-App Purchases and Subscriptions").
Test with a Sandbox tester (Users and Access → Sandbox) on a TestFlight build.

### 5. App Privacy ("nutrition labels")
App Store Connect → the app → App Privacy. Based on the code:

- **Google AdMob** (third party): *Identifiers → Device ID* (IDFA, only if the player
  allows tracking), *Usage Data → Advertising Data*, *Usage Data → Product Interaction*,
  *Diagnostics → Crash/Performance data*, *Location → Coarse Location* (IP-based).
  Purpose: Third-Party Advertising (and Analytics). **Used for tracking: Yes.**
  Not linked to the player's identity by us.
- **Leaderboard** (`leaderboard.js`, Firebase Firestore via REST, no Firebase SDK, no
  login): the callsign the player types, run times and ghost replays (*User Content →
  Gameplay Content / Other User Content*). Purpose: App Functionality. Not linked to
  identity, not used for tracking. The callsign is public on the leaderboard.
- **Analytics** (`analytics.js`, GA4 Measurement Protocol): currently **off** because the
  API secret is still `REPLACE_WITH_GA4_API_SECRET`. If you turn it on, add *Usage Data →
  Product Interaction* and *Identifiers → Device ID* (a random install ID), purpose
  Analytics, not linked, not tracking.
- Purchases are handled by Apple; we store no payment data.

Because tracking = Yes, the ATT prompt is required and already implemented.

### 6. Privacy policy URL
Required. Use the same privacy policy as the Play listing; make sure it mentions AdMob
(advertising ID/IDFA), the public leaderboard callsign, and in-app purchases.

### 7. Age rating
Answer the questionnaire honestly: cartoon/fantasy violence none (rockets explode, no
people), no gambling, no unrestricted web. It has **user-generated content** (callsigns on
a public leaderboard): say so. Guideline 1.2 wants filtering (moderation.js), a way to
hide/report (tap a name to hide it) and contact info; mention these in the review notes.
Expected rating: 4+ or 9+ depending on the UGC answers.

### 8. Screenshots
iPad is supported, so all three sets are needed (portrait):
- **iPhone 6.9"**: 1320×2868 or 1290×2796
- **iPhone 6.5"**: 1284×2778 or 1242×2688
- **iPad 13"**: 2064×2752 or 2048×2732

Simulator screenshots aren't possible without a Mac; take them on devices via
TestFlight, or render the web build at those sizes in a browser. Remember the
production-leaderboard caveat: a scripted win posts a real score.

### 9. Review risks
- **Name / trademark (Guideline 5.2.1)**: "Starship" in the title/icon/keywords may be
  rejected as using SpaceX's intellectual property, even with a disclaimer. If that
  happens, the neutral fallback title is **"Booster Catch: Rocket Launch & Landing"**
  (only the App Store name and `CFBundleDisplayName` in `Info.plist` need to change; the
  bundle ID stays). Avoid "SpaceX" in keywords.
- The **"Unofficial fan game. Not affiliated with SpaceX."** disclaimer must stay in the
  game (name screen, pause menu, noscript) and should also be in the App Store description.
- The Guideline 3.1.1 "Restore Purchases" requirement is covered (Hangar + pause menu).
- Ads must not appear before ATT is answered: the prompt runs before AdMob initialises.
