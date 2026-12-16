# تشغيل التطبيق على Firebase

الخادم مدمج داخل التطبيق (`js/server.js`)، والبيانات محفوظة في **Cloud Firestore**، وتسجيل الدخول يتم عبر **Firebase Authentication**.
إعدادات المشروع في `js/firebase-config.js` (المشروع: `step-ecbb5`).

## خطوات لمرة واحدة في Firebase Console

1. **تفعيل تسجيل الدخول:** Build ← Authentication ← Get started ← Sign-in method ← **Email/Password** ← Enable ← Save.
2. **إنشاء قاعدة البيانات:** Build ← Firestore Database ← Create database. اختر موقعاً قريباً (مثل `eur3` أو `europe-west1`)، ثم Production mode.
3. **نشر قواعد الأمان:** Firestore Database ← تبويب **Rules**. امسح الموجود، والصق محتوى الملف `firestore.rules` كاملاً، ثم اضغط **Publish**.
   أو من سطر الأوامر: `firebase deploy --only firestore:rules`.
4. **السماح بنطاق الموقع:** Authentication ← Settings ← **Authorized domains** ← Add domain ← أضف `sindbadmasry.github.io`.

## الاستضافة على Firebase Hosting

رابط التطبيق: **https://step-ecbb5.web.app** (أو https://step-ecbb5.firebaseapp.com).
هذان النطاقان مسموحان لتسجيل الدخول تلقائياً.

### النشر التلقائي من GitHub (يتم عند كل تحديث على main)
1. فعّل الاستضافة: Build ← **Hosting** ← Get started (اضغط Next حتى النهاية، ولا تحتاج تشغيل أي أمر).
2. أنشئ مفتاح حساب خدمة: ⚙️ Project settings ← **Service accounts** ← **Generate new private key**، فيتم تنزيل ملف JSON.
3. في GitHub: المستودع ← Settings ← Secrets and variables ← Actions ← **New repository secret**:
   - الاسم: `FIREBASE_SERVICE_ACCOUNT_STEP_ECBB5`
   - القيمة: محتوى ملف JSON كاملاً.
4. من تبويب **Actions** في المستودع ← «Deploy to Firebase Hosting» ← **Run workflow**. بعدها يُنشر تلقائياً مع كل تحديث.

### أو النشر يدوياً من الكمبيوتر
```
npm i -g firebase-tools
firebase login
firebase deploy --only hosting,firestore:rules
```

## أول تشغيل

افتح التطبيق، وستظهر شاشة **«إعداد النظام لأول مرة»**. أدخل فيها اسم المحل، واسم مستخدم وكلمة مرور المدير، ورصيد الدرج.
بعدها أضف الموظفين من **الإعدادات ← المستخدمون**.

## ملاحظات

- **العمل بدون إنترنت:** نسخة من البيانات محفوظة على كل جهاز. العمليات التي تتم بدون إنترنت تُرفع تلقائياً عند عودة الاتصال.
- **المزامنة:** أي عملية على جهاز تظهر فوراً على باقي الأجهزة.
- **كلمات المرور:** يغيّرها كل مستخدم بنفسه من قائمته (تغيير كلمة المرور). لمنع موظف من الدخول، أوقف حسابه من الإعدادات.
- **النسخ الاحتياطي:** من الإعدادات ← تنزيل نسخة احتياطية (ملف JSON)، ويمكن استعادتها من نفس المكان.
- **الصلاحيات:** القواعد في `firestore.rules` تمنع أي شخص غير مسجل أو موقوف من القراءة أو الكتابة. إدارة المستخدمين وسجل التدقيق للمديرين فقط.
