# Stock Scanner Cloud (web) — architecture spec

Browser app (iPhone Safari + Android Chrome) for 15 workers + 1 admin counting stock
together, synced live through Firebase (free Spark plan — NO Cloud Functions, NO Cloud
Storage; only Auth + Firestore + Hosting). The native Android app in `app/` is untouched.

All UI text is **Hebrew, RTL** (`<html dir="rtl" lang="he">`). Mobile-first, big touch targets.

## Stack
- Vite + React 18 + TypeScript, in `web/`. Firebase JS SDK v10 (modular).
- Excel: `xlsx` (SheetJS) for import/export in the browser.
- Barcode scanning: `barcode-detector` npm polyfill (zxing-wasm; works on iOS Safari) over
  `getUserMedia` (rear camera). Formats: qr_code, data_matrix, ean_13, ean_8, upc_a, upc_e,
  code_128, code_39, itf.
- QR display in admin: `qrcode` npm package.
- Tests: Vitest for pure logic; Firestore rules tested with `@firebase/rules-unit-testing`
  against the Firestore emulator (`firebase-tools` as devDependency, run via `npx`).

## Roles & auth
- **Admin ("master user")**: Firebase Email/Password account. Admin uid(s) listed in
  `config/admins` doc `{ uids, owner, members: { [uid]: { email, addedAt } } }` (created once by
  hand / setup script with `uids` only). `owner` = the master; if missing, `uids[0]` is treated as
  owner and `owner` is written on the first admin-management action.
- **Co-admins**: every uid in `uids` gets the full admin panel. Only the owner can change
  `config/admins` (tab "מנהלים": create the Email/Password account via a secondary Firebase app so
  the owner stays signed in, or add by UID; remove = arrayRemove, the login account remains).
- **Opening the app (`/`) as an admin** goes straight to `/admin`: a signed-in email account always, a promoted
  worker once `config/admins` confirms it.
  Admins have no worker screen: they count from the panel's "ספירה" tab, a promoted worker under their own name.
- **Changing roles** (owner): promoting writes `config/admins` and `users/{uid}.admin = true` in one batch and frees the
  worker's area; the flag only makes the open worker app look at `config/admins`, so the panel opens by itself, once the
  product being filled in is saved. A held worker cannot be promoted before the decision. Demoting removes both, and the
  open panel goes back to the worker screen. Counts always stay under the same uid.
- **Blocking** (after a confirmation) keeps the saved counts, frees the worker's area and shelf, and removes admin access.
  Counts the phone had not sent yet are refused by the server; the blocked screen warns about them. `blockedBy` records
  who blocked: the owner's block can be lifted, or the user deleted, only by the owner. A new join request with the phone
  number of a blocked worker is marked. Deleting is not blocking: the person can ask to join again.
- **Owner's product check**: "זיהוי מוצר" in the panel's header (`ProductScan`, owner only) opens the camera and shows
  which product a barcode is. Nothing is counted; an unknown barcode can be linked to an existing catalog מקט
  (`barcodeAliases`), never to a new one. The מקט of any barcode can be changed, one of the Excel too (`over: true` on the alias, which then
  beats the Excel, also a later upload), and cancelled, which brings back the Excel's. Open phones follow (`watchAliases`).
- **Worker**: Firebase **Anonymous** auth. Joins by scanning a QR → URL
  `https://<host>/join?t=<joinToken>`. Enters name + phone → creates `users/{uid}` with
  `status: "pending"`. Admin approves → `"approved"` (or `"blocked"`). Worker waits on a
  "waiting for approval" screen that listens live and continues automatically.
  Anonymous session persists in the browser (IndexedDB) so the worker stays logged in.

## Firestore data model
```
config/admins      { uids: string[], owner: string, members: { [uid]: { email, addedAt } } }
config/settings    { joinToken: string, areaMode: "assigned" | "self",
                     catalogVersion: number, catalogChunks: number,
                     catalogFileName: string, catalogUploadedAt: Timestamp,
                     secondaryVersion?, secondaryChunks? (0 = removed), secondaryFileName?, secondaryUploadedAt? }
catalog/{chunkIdx} { idx: number, version: number, products: Product[] }   // ≤ 400 products/chunk
                   // secondary catalog: ids s{version}_{idx}, `secondaryVersion` instead of `version`
areas/{areaId}     { name: string, locationPrefixes: string[], assignedUid: string | null,
                     createdAt }
users/{uid}        { name, phone, status: "pending"|"approved"|"blocked",
                     areaId: string | null, joinToken, createdAt, lastSeen,
                     hold?, allowedShelves? }   // left by an older version, ignored
alerts/{id}        { type: "shelf"|"streak", uid, userName, location, skus, shelves?, inRow?, status: "open"|"done",
                     createdAt, resolvedAt?, resolvedBy?, countAction?, workerAction?, deleted? }   // see "Unusual shelves"
counts/{countId}   { sku, barcode, description, location, areaId, uid, userName,
                     quantityType: "יחידות"|"אריזות"|"מעורב" (Android strings), packageContent, packageCount,
                     looseUnits, quantity, createdAt (first count = Android rowOrder), updatedAt }
unknownItems/{id}  { barcode, description, quantity, location, areaId, uid, userName,
                     status: "open"|"linked"|"added"|"rejected", sku?, createdAt }
barcodeAliases/{aliasId(barcode)} { barcode, sku ("" = cancelled), over?, createdAt (last change) }                                  // admin only write
extraProducts/{sku}      { sku, barcode, description, location, extra, barcodes?, manual, createdBy, createdAt }
                         // מקטים added by hand by the owner (catalog tab); older docs without `manual` are read-only
```
- Unknown barcode flow: a worker scanning a barcode not in the catalog creates an `unknownItems`
  doc (worker: create own "open" + read own; admin: all). Admin tab "לא מוכרים" links it to an
  existing SKU (alias + quantity added to `counts`) or rejects it. Unknown barcodes never create a מקט: they only
  link to catalog מקטים.
- Manual מקטים: the one other way to create a מקט. The owner adds a product missing from the Excel in the catalog tab
  ("הוסף מקט": מקט, תאור, מיקום, barcodes — the first is the primary `barcode`, the rest go to `barcodes` like rows of
  the "ברקודים כפולים" sheet). `validateManualSku` (admin/logic.ts) refuses an existing מקט and a barcode that already
  belongs to a מקט (aliases and other spellings of the code included). Stored in `extraProducts/{sku}` with
  `manual: true`, outside the catalog chunks, so re-importing the Excel keeps them; if the new Excel has the same מקט
  the Excel row wins. Rules: create only (never overwrite) by the owner, delete only manual docs, no update.
  A worker whose scan misses reads the admin additions made since the last load (`refreshCatalog`, chunks stay cached) before reporting
  the code as unknown, so a just-added מקט is found without reloading. When the admin counts
  (tab "ספירה") and scans an unknown code, it is linked to a catalog מקט right there and counted.
  `loadCatalog()` merges aliases/extraProducts over the chunked catalog;
  export includes extra products plus a "לא מוכרים" sheet of still-open items.
- Unknown barcode: the worker must photograph the product; the item carries `barcode` + `photo`. Only the app requires the
  photo: the rules still accept a barcode without one, so a phone on an older version does not lose its item.
- Both requests carry the quantity as units / packages / mixed (`quantityType`, `packageContent`, `packageCount`, `looseUnits`;
  `quantity` = total units), kept when linked. Deploy the rules before the site: old rules refuse the added fields.
- Photo request: a worker who cannot find the barcode sends a photo instead (`unknownItems` with `barcode: ""` and
  `photo` = JPEG data URL ≤ 200k chars, compressed client-side by `lib/photo.ts`; no Firebase Storage on the free plan).
  The admin sees the picture in "לא מוכרים" and links it to a catalog מקט: counted under the product's own barcode, no alias.
- `Product` = `{ sku, barcode, description, location, extra: Record<string,string> }`
  (`extra` keeps every other column of the original Excel). Optional `barcodes: {barcode, role, content, seq}[]`
  = rows of the "ברקודים כפולים" sheet (Android BarcodeEntity), indexed in `loadCatalog` (`byBarcode`, `info`, `barcodeRows`).
  `sku` (מקט) is ALWAYS a string — never lose leading zeros.
- Catalog is chunked (not one doc per product) to stay far below the free-tier read quota:
  a worker loads all chunks once per `catalogVersion` and caches them (Firestore persistent
  cache). Upload of a new Excel: write chunks with `version = old+1` under new ids (`v{version}_{idx}`, never over the
  chunks in use), then bump `config/settings.catalogVersion`/`catalogChunks`, then delete the old chunks. A load whose
  chunk count does not match `catalogChunks` is refused rather than counted against.
- Reads (the free plan gives 50,000 a day; when they run out every transaction fails with "Quota exceeded" until about
  10:00, `lib/quota.ts`). Never listen to the whole `counts` or `unknownItems` collection from the tab the panel opens on
  or from something always on screen: the workers tab and the "לא מוכרים" badge use `getCountFromServer` (one read), a
  worker's rows are read when their list is opened, handled unknown items when asked for. Aliases and manual מקטים are
  kept on the device and only changes are read (`readOverlay`). The progress, lookup and alerts tabs still read all counts.
- Secondary catalog (catalog tab, "קטלוג נוסף"): a second Excel that only fills gaps. `applyOverlay` takes from it the
  מקטים that are neither in the main Excel nor manual, marked `secondary: true` in memory. A barcode that already belongs
  to a מקט (main, manual or link, also in another spelling) is not taken. It is merged at load time, so replacing either
  file recomputes what is missing. The progress tab ignores its uncounted מקטים.
- `countId` = `${location}__${sku}__${barcode}` (lib/counts.ts, like Android's (sku, location, barcode) row; a package
  and a unit barcode on one shelf are two rows). Old `${location}__${sku}` docs are still read. A second worker
  counting the same row overwrites it (last-write-wins). Scanning a מקט instead of a barcode counts under the primary barcode.
- `quantity` is always the total units: units → quantity; packages → packageContent*packageCount;
  mixed → packageContent*packageCount + looseUnits.

- Name suggestion: in the quantity form a worker can suggest a better product name (`counts.nameNote` + `nameNoteBy`), behind its own button and a second confirmation. It is a
  remark only: shown live in the progress tab and in the "הערה" column of the export; the catalog is never changed.
  Deploy the rules before the site: old rules refuse a count carrying it.

## Excel (parity with the Android app — spec at the top of `lib/excel.ts`)
Import: first sheet `מקט`, `ברקוד` required (`תאור`, `מיקום` optional); optional 2nd sheet "ברקודים כפולים"
(`מקט`, `ברקוד`, `תפקיד`, `תכולה`). Export (admin ExportTab) downloads two files:
`<date>_<base>_original_locations_quantities.xlsx` (Sheet1 detail + "סיכום" identical to Android apart from the last column "הערה", plus web-only
"לפי מיקום" and "לא מוכרים") and `<date>_<base>_original_multiple_barcodes.xlsx`. Only counted rows are written.

## Areas
- `areaMode = "assigned"`: admin assigns an area to each worker; worker sees only that area.
- `areaMode = "self"`: worker picks an area from the list (one worker per area —
  taken areas are shown disabled; worker can release theirs).
- Admin toggles the mode in the panel. An area may define `locationPrefixes`; when a worker
  scans a shelf QR outside their area's prefixes, show a warning (allow override).

## Finished-location lock (worker)
- A location is **finished** for a worker once they have a count there and it is not their active location
  (`finishedLocations` in `worker/logic.ts`; compared trimmed + upper-case). Workers' `Counting` runs with `lockFinished`;
  the admin's "ספירה" tab does not, so admin views are unchanged.
- "המיקומים שלי" lists finished locations only as "✓ נספר" (no items, nothing to tap). Typing a finished location —
  in the manual field or the scanner's manual fallback — is refused: "המיקום הזה כבר נספר — סרוק את ה-QR של המיקום כדי להוסיף".
- Scanning the location's QR (live or from a photo) reopens it for a **recount**: earlier counts stay hidden (no list, no
  "כבר נספר" figure, no edit/delete); a new quantity **replaces** the earlier one (the last count wins, whoever made it);
  the screen shows only what was counted on this visit (kept in localStorage `revisitLocation:*`).
- This is a **UI-level lock**. Rules cannot enforce it cheaply: "finished" is not stored on the server, the unlock
  (a QR scan) happens only on the phone, and workers may read counts by location/area/uid for the live lists,
  `PendingWrites` and the area total.

## Safety copies (nothing counted is lost silently)
- Firestore keeps unsent writes on the phone, also when the app is closed or the quota is used up. A write the server
  *refuses* is dropped, though. So every count and unknown item is also kept in IndexedDB (`worker/safetyCopies.ts`) until
  the server has it; use `safeSet`/`safeDelete` for them, not `setDoc`/`deleteDoc`.
- What was refused, or is missing on the server after a restart, is shown by `SafetyNotice`: send again (under the area of
  now; a newer count of the row wins), save to a CSV file, or delete. Never sent again by itself: it may have been deleted
  on the server on purpose (a count reset).

## Shelf lock (one person per shelf)
- Opening a location takes `shelfLocks/{location}` `{ location, uid, userName, at }` in a transaction
  (`worker/shelfLock.ts`, admin counting included). Anyone else sees "המדף נעול" and gets in by themselves once it is free.
- Released by "סיים מיקום" / "מיקום הבא", by an admin (tab "התקדמות", or on the locked shelf), or taken over after 30
  minutes without a count (each count renews it, at most one write per 5 minutes).
- Offline it cannot be checked: counting continues with a warning. `counts` rules do not enforce the lock, so a count made
  offline is never refused; the last write wins.

## Unusual shelves (alerts)
- Limits in `lib/anomalies.ts`. Checked on the worker's phone at each save (`Counting` with `watchShelves`); the admin's own
  counting is not checked. No Cloud Functions, so nothing is sent when the admin panel is closed: the alert waits.
- **No alert stops a worker** (the owner's decision: a stop held up the work, and with the quota used up no admin could
  release it). Do not bring back `users/{uid}.hold`; the rules refuse it and nothing reads it.
- **More than 10 מקטים** by one worker on one shelf: the count is saved, then `alerts/shelf_{uid}_{day}_{location}`
  (`type: "shelf"`). Fixed id, so one alert a day per worker and shelf.
- **More than 3 shelves in a row with more than 7 מקטים each**: `type: "streak"`, information only. Deterministic id, so
  one run alerts at its 4th, 8th, ... shelf.
- Admin: `AlertPopup` in the corner of every tab, the page stays usable (sound + vibration), tab "חריגים" (open alerts,
  loaded shelves, figures per worker, history). An alert is closed with "ראיתי", or by deleting the shelf's count; deleted
  rows are recorded on the alert. Blocking a worker is done in the workers tab.
- The count reset clears alerts, holds and allowed shelves.

## Security rules (summary — `web/firestore.rules`)
- `isAdmin()` = uid in `config/admins.uids`. `config/admins` write: only `owner` (who must stay in
  `uids` and cannot change); legacy doc without `owner`: an admin may set owner to themselves.
- `config/*`, `catalog/*`, `areas/*` write: admin only. `config/settings` read: any signed-in
  user (needed to validate joinToken). `catalog`, `areas` read: approved users + admin.
- `users/{uid}` create: self only, `status == "pending"`, `joinToken` equals
  `config/settings.joinToken`. Update by self: only `lastSeen`, and `areaId` when areaMode
  is `self`. Admin: full write. Read: self or admin. (Workers in self mode need to see which
  areas are taken → that comes from `areas/{id}.assignedUid`, which a worker in self mode may
  set to own uid / clear if it is own uid or null.)
- `counts/*` read/write: approved users (write must set `uid == request.auth.uid`, `areaId ==`
  own user doc's `areaId`) + admin full. Delete: admin, or the worker who wrote it.

## Layout of `web/`
```
web/
  index.html, vite.config.ts, package.json, tsconfig.json
  firebase.json, .firebaserc, firestore.rules, firestore.indexes.json
  .env.example                      # VITE_FIREBASE_* keys
  src/
    firebase.ts                     # init app/auth/db (persistent cache), emulator switch
    types.ts                        # all shared types above
    lib/excel.ts                    # parse Excel -> Product[], build export workbook
    lib/catalog.ts                  # upload (admin) / load+index by barcode & sku (worker)
    lib/quantity.ts                 # total-units calc
    lib/areas.ts                    # prefix matching
    main.tsx, App.tsx               # router: /join, /, /admin
    worker/...                      # worker screens (agent B)
    admin/...                       # admin screens (agent C)
    ui/...                          # shared small components + RTL styles
  tests/                            # vitest + rules tests
```
Local dev: `npm run dev` with `VITE_USE_EMULATOR=1` + `npx firebase emulators:start`
(auth + firestore, project id `demo-stockscanner`), so everything runs without a real project.

## Full backup (owner only, export tab)
`lib/backup.ts`: one JSON file with counts, unknown items (photos included), aliases, manual מקטים, areas and users (no join
token). By hand, before a reset, and once a day by itself while the panel is open on a computer (`AutoBackup`). The free
plan has no server backups. Always `getDocsFromServer`: a failure is shown, never a partial file; the Excel export too.
Restore writes only what the server does not have, in transactions; users are not restored. The catalog is the owner's Excel.

## Count reset (owner only)
`ExportTab` ends with a danger section (`ResetSection`) shown only to `config/admins.owner`. Flow: re-type
password -> `reauthenticateWithCredential` (wrong password = nothing happens; password is never stored) ->
optional full backup + export (a failure stops the reset) -> audit doc `resets/{id}` {by, byEmail, at, counts, unknownItems} -> delete all
`counts` and `unknownItems` in batches of 400. Catalog, aliases, extraProducts, areas, users, settings stay.
Rules: `resets` create requires `isOwner() && recentLogin()` (auth_time within 5 min) and `by == uid`;
read admin; immutable. Workers' live listeners just see their rows vanish; a later save creates a new row.
