# ממיר נ.צ. טקטי

[![CI](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml/badge.svg)](https://github.com/moshe-sharabi/tactical-map/actions/workflows/ci.yml)

**לאתר:** https://moshe-sharabi.github.io/tactical-map/

כלי וובי להמרת נקודות ציון (UTM, אזור 36) מתוך הודעות טקסט חופשיות לקישורי Google Maps.
הכלי מציג את הנקודות על מפה, מזהה באילו פוליגונים של "מפת בראשית" הן נמצאות, ומייצא אותן ל-KML ולקובץ מרשם (`.pr`) של רחפני Evo.

הכל רץ בדפדפן. שום מידע לא נשלח לשרת, חוץ מבקשות לאריחי המפה.

## שימוש

1. מדביקים הודעה עם נ.צ. בפורמט `724021/547439` או `724021/3547439`.
2. לוחצים **המר**, או **הדבק וסע** כדי לקרוא ישר מהלוח (גם `Ctrl+Enter` ממיר).
3. אחרי ההמרה אפשר להציג את הנקודות על מפה, להעתיק את הטקסט עם הקישורים, או לייצא ל-KML ולקובץ מרשם.

שם הנקודה נלקח מהטקסט שלפני הנ.צ. באותה שורה, ואם אין שם טקסט, מהשורה הקודמת.

## פיתוח

צריך Node.js 20 ומעלה.

```bash
npm install
npm start            # שרת מקומי בכתובת http://localhost:8080
npm test             # בדיקות יחידה (node:test)
npm run test:e2e     # בדיקות דפדפן (Playwright, דסקטופ ומובייל)
npm run check        # lint + בדיקת פורמט + בדיקות יחידה
npm run format       # פורמט אוטומטי (Prettier)
```

בהרצה ראשונה של בדיקות הדפדפן צריך להתקין את הדפדפן: `npx playwright install chromium`.

האתר הוא קבצים סטטיים בלבד, בלי שלב build. GitHub Pages מגיש את הענף `main` כמו שהוא.

### מבנה

```
index.html                 מבנה הדף
css/style.css              עיצוב
js/app.js                  ממשק: כפתורים, מצבי תצוגה, הורדות
js/map.js                  המפה (Leaflet) ושכבות הרקע
js/lib/                    לוגיקה טהורה בלי DOM, מכוסה בבדיקות יחידה
  coords.js                המרת UTM ל-WGS84
  parser.js                זיהוי נ.צ. בטקסט, שמות נקודות, HTML בטוח
  geometry.js              נקודה בתוך פוליגון
  export.js                KML וקובץ מרשם
  escape.js                escaping ל-HTML/XML
data/bereshit-polygons.js  פוליגוני מפת בראשית
vendor/leaflet-1.9.4/      Leaflet (BSD-2), מוגש מהאתר עצמו ולא מ-CDN
tests/unit/                בדיקות יחידה
tests/e2e/                 בדיקות דפדפן
scripts/serve.js           שרת סטטי לפיתוח ולבדיקות
```

## תהליך עבודה

- כל שינוי נעשה בענף נפרד ונכנס ל-`main` דרך Pull Request.
- CI (GitHub Actions) מריץ lint, בדיקת פורמט, בדיקות יחידה ובדיקות דפדפן על כל PR ועל כל push ל-`main`.
- שינוי שמשתמשים יראו נרשם ב-[`CHANGELOG.md`](CHANGELOG.md), עם עדכון הגרסה ב-`package.json` ובתחתית `index.html` (בדיקה מוודאת ששני המקומות זהים).

## דיוק

ההמרה נבדקת מול PROJ על נקודות מצפון הארץ ועד אילת. הסטייה המקסימלית היא פחות מ-10 ס"מ.
