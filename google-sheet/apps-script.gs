/**
 * Shift Up LMS: كل طلب من فورم الصفحة بينزل في الشيت في نفس اللحظة اللي بيتبعت فيها لقاعدة البيانات.
 * الصفحة بتبعت الطلب للاتنين مع بعض، فلو واحد فيهم وقع التاني بيفضل معاه نسخة، والصفحة بتعيد
 * المحاولة لحد ما الشيت يأكد إنه استلم.
 *
 * كل طلب بيتعرف برقمه (عمود J)، فلو اتبعت مرتين ما بيتكررش، والسيلز يقدروا يرتبوا ويفلتروا براحتهم.
 * الأعمدة من K لـ M (الحالة، المسؤول، ملاحظات) للسيلز، والسكريبت ما بيكتبش فيها غير "جديد" أول مرة.
 * عمود N (مهتم بـ): الميزات اللي العميل داس عليها في قسم "حاجات مش هتصدقها غير لما تشوفها".
 *
 * لو بتحدّث سكربت شغال: الزق الكود، Save، وبعدين Deploy > Manage deployments > القلم > Version: New version > Deploy.
 * الرابط بيفضل زي ما هو.
 *
 * التشغيل مرة واحدة:
 *   1. Extensions > Apps Script، الزق الكود ده، Save.
 *   2. اختار setup واضغط Run، ووافق على الصلاحيات.
 *   3. Deploy > New deployment > Web app: Execute as: Me، Who has access: Anyone > Deploy.
 *   4. ابعت رابط الـ Web app (آخره /exec)، وده اللي بيتحط في SHEET_URL في الصفحة.
 *
 * @OnlyCurrentDoc
 */
var HEADERS = ['التاريخ والوقت', 'الاسم', 'الموبايل', 'واتساب', 'نوع النشاط', 'عدد الطلاب',
  'جه منين', 'الحملة', 'الإعلان', 'رقم الطلب'];
var COLS = 10;       // من A لـ J: بيانات الطلب
var WA_COL = 4;      // D: واتساب
var ID_COL = 10;     // J: رقم الطلب
var STATUS_COL = 11; // K: الحالة
var INTEREST_COL = 14; // N: مهتم بـ
var INTEREST_HEADER = 'مهتم بـ';

function doPost(e) {
  var d = (e && e.parameter) || {};
  if (e && e.postData && e.postData.type === 'application/json') {
    try { d = JSON.parse(e.postData.contents); } catch (err) { return out_('missing_fields'); }
  }
  if (!clean_(d.name) || !clean_(d.phone)) return out_('missing_fields');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_();
    prepare_(sh);
    interestHeader_(sh);
    var id = clean_(d.lead_id).slice(0, 64) || Utilities.getUuid();
    var last = sh.getLastRow();
    if (last > 1) {
      var ids = sh.getRange(2, ID_COL, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return out_('duplicate');
    }
    var phone = phone_(d.phone);
    var when = d.submitted_at && !isNaN(new Date(d.submitted_at)) ? new Date(d.submitted_at) : new Date();
    var row = [
      Utilities.formatDate(when, 'Africa/Cairo', 'yyyy-MM-dd · HH:mm'),
      clean_(d.name),
      phone.text,
      '',
      clean_(d.business_type),
      clean_(d.students),
      clean_(d.utm_source) || clean_(d.first_utm_source) || host_(d.page_referrer) || 'مباشر',
      clean_(d.utm_campaign) || clean_(d.first_utm_campaign),
      clean_(d.utm_content),
      id
    ].map(safe_);
    var r = last + 1;
    sh.getRange(r, 1, 1, COLS).setNumberFormat('@').setValues([row]);
    if (phone.wa) {
      sh.getRange(r, WA_COL).setRichTextValue(
        SpreadsheetApp.newRichTextValue().setText('فتح واتساب').setLinkUrl('https://wa.me/' + phone.wa).build());
    }
    sh.getRange(r, STATUS_COL).setValue('جديد');
    var interest = safe_(d.interest);
    if (interest) sh.getRange(r, INTEREST_COL).setNumberFormat('@').setValue(interest);
    return out_('ok');
  } finally {
    lock.releaseLock();
  }
}

// افتح رابط الـ Web app في المتصفح: لو ظهرت الرسالة دي يبقى النشر شغال.
function doGet() {
  return out_('Shift Up LMS sheet hook is running');
}

// بتجهز الشيت وبتتأكد إن الصلاحيات اتوافق عليها.
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pull') ScriptApp.deleteTrigger(t); // من نسخة قديمة كانت بتسحب من قاعدة البيانات
  });
  var sh = sheet_();
  prepare_(sh);
  interestHeader_(sh);
  SpreadsheetApp.getActiveSpreadsheet().toast('تمام. فاضل Deploy كـ Web app وتبعت الرابط', 'Shift Up', 15);
}

// معادلة السحب من قاعدة البيانات (IMPORTDATA) وخانة التحديث بيتشالوا، ومكانهم عناوين ثابتة.
// الطلبات اللي كانت ظاهرة من المعادلة بتتكتب كصفوف عادية عشان ما تختفيش.
function prepare_(sh) {
  var a1 = sh.getRange('A1');
  if (!a1.getFormula() && a1.getValue() === HEADERS[0]) return;
  var keep = [];
  var last = sh.getLastRow();
  if (a1.getFormula() && last > 1) {
    keep = sh.getRange(2, 1, last - 1, COLS).getDisplayValues().filter(function (r) { return r[ID_COL - 1]; });
  }
  a1.clearContent();
  SpreadsheetApp.flush();
  sh.getRange(1, 1, 1, COLS).setValues([HEADERS]);
  sh.getRange('O1:O3').clear();
  sh.setRowHeight(3, 21);
  sh.getRange(2, 1, sh.getMaxRows() - 1, COLS).setNumberFormat('@');
  if (keep.length) {
    sh.getRange(2, 1, keep.length, COLS).setValues(keep.map(function (r) { return r.map(safe_); }));
    keep.forEach(function (r, i) {
      var p = phone_(r[2]);
      if (p.wa) sh.getRange(2 + i, WA_COL).setRichTextValue(
        SpreadsheetApp.newRichTextValue().setText('فتح واتساب').setLinkUrl('https://wa.me/' + p.wa).build());
      else sh.getRange(2 + i, WA_COL).setValue('');
    });
  }
}

// عنوان عمود N، بيتكتب لوحده أول مرة.
function interestHeader_(sh) {
  var h = sh.getRange(1, INTEREST_COL);
  if (h.getValue() !== INTEREST_HEADER) h.setValue(INTEREST_HEADER);
}

// موبايل مصري: 010 1234 5678 ومعاه رقم الواتساب. غير كده: الأرقام زي ما هي في مجموعات من 3،
// ولينك واتساب بس لو اتكتب بكود الدولة (+ أو 00).
function phone_(raw) {
  var typed = clean_(raw).replace(/[٠-٩]/g, function (c) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)); });
  var digits = typed.replace(/\D/g, '');
  var local = digits;
  if (/^20\d{10}$/.test(digits)) local = '0' + digits.slice(2);
  else if (/^0020\d{10}$/.test(digits)) local = '0' + digits.slice(4);
  else if (/^1\d{9}$/.test(digits)) local = '0' + digits;
  if (/^01\d{9}$/.test(local)) {
    return { text: local.slice(0, 3) + ' ' + local.slice(3, 7) + ' ' + local.slice(7), wa: '20' + local.slice(1) };
  }
  var wa = /^(\+|00)/.test(typed) && digits.length >= 10 ? digits.replace(/^00/, '') : '';
  return { text: digits.replace(/(\d{3})(?=\d)/g, '$1 ') || typed, wa: wa };
}

function host_(u) {
  var m = String(u || '').match(/^https?:\/\/(?:www\.)?([^\/?#:]+)/i);
  return m ? m[1] : '';
}

function clean_(v) {
  return v == null ? '' : String(v).replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
}

// نص بيبتدي بـ = أو + أو - أو @ الشيت بيفهمه معادلة، فبنحط قبله ' عشان يتكتب زي ما هو.
function safe_(v) {
  v = clean_(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName('الطلبات') || ss.getSheets()[0];
}

function out_(result) {
  return ContentService.createTextOutput(JSON.stringify({ result: result })).setMimeType(ContentService.MimeType.JSON);
}
