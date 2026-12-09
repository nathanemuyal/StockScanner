# הקמת הפרויקט (פעם אחת)

1. היכנס ל-https://console.firebase.google.com ← **Add project** (תוכנית Spark החינמית מספיקה, בלי Analytics).
2. **Build ← Authentication ← Get started ← Sign-in method**: הפעל **Anonymous** ו-**Email/Password**.
3. **Build ← Firestore Database ← Create database** (מצב production, אזור קרוב, למשל `eur3`).
4. **Project settings ← General ← Your apps ← Web (`</>`)**: רשום אפליקציה והעתק את ה-config.
5. בתיקיית `web/` העתק `.env.example` ל-`.env` ומלא את ערכי `VITE_FIREBASE_*` (השאר `VITE_USE_EMULATOR` ריק).
6. צור משתמש מנהל: **Authentication ← Users ← Add user** (אימייל + סיסמה). העתק את ה-**User UID**.
7. **Firestore ← Start collection**: אוסף `config`, מסמך `admins`, שדה `uids` מסוג array ובו ה-UID כמחרוזת (אפשר להוסיף גם `owner` = אותו UID; אם חסר, הפאנל קובע את האיבר הראשון כבעלים).
   מנהלים נוספים מוסיפים אחר כך מהפאנל, בלשונית "מנהלים" (רק הבעלים).
   צור גם מסמך `config/settings` עם: `joinToken` (מחרוזת אקראית ארוכה), `areaMode` = `assigned`,
   `catalogVersion` = 0 (number), `catalogChunks` = 0 (number).
8. פרוס (מתיקיית `web/`):
   ```
   npm install
   npx firebase login
   npx firebase use --add        # בחר את הפרויקט
   npm run build
   npx firebase deploy
   ```
   (הפריסה מעלה את האתר, את `firestore.rules` ואת `firestore.indexes.json`.)
9. היכנס ל-`https://<project>.web.app/admin` עם המשתמש המנהל, העלה קובץ מוצרים, והצג את קוד ה-QR לעובדים.

פיתוח מקומי בלי פרויקט אמיתי: `VITE_USE_EMULATOR=1` ב-`.env`, ואז `npm run emulators` ובחלון שני `npm run dev`.

## עבודה באזורים ללא קליטה (מצב לא מקוון)

- כל עובד צריך לפתוח את האפליקציה **פעם אחת עם קליטה** (למשל בכניסה למחסן) לפני שהולך לאזורים בלי קליטה, כדי שהאפליקציה, מנוע הסריקה והקטלוג יישמרו במכשיר.
- מומלץ "להוסיף למסך הבית" (Safari: שיתוף ← הוסף למסך הבית; Chrome: תפריט ← התקן אפליקציה).
- ספירות שנעשו בלי קליטה נשמרות במכשיר ויישלחו אוטומטית כשהקליטה תחזור; מוצג "X ספירות ממתינות לשליחה". יש להשאיר את האפליקציה פתוחה עד שהמונה נעלם.
