// Shift Up LMS: بيستقبل طلبات العرض التجريبي من فورم صفحة /lms مباشرة
// (نفس اللحظة اللي الطلب بيتبعت فيها لـ Supabase) وبيضيف كل طلب كصف جديد في أول تبويب في الشيت.
// الأعمدة من L لـ N (الحالة، المسؤول، ملاحظات) لفريق السيلز، والسكربت ما بيكتبش فيها غير "جديد" أول مرة.

var HEADERS = ['رقم الطلب', 'التاريخ والوقت', 'الاسم', 'الموبايل', 'نوع النشاط', 'عدد الطلاب',
  'المصدر (utm_source)', 'الوسيلة (utm_medium)', 'الحملة (utm_campaign)', 'الإعلان (utm_content)', 'الكلمة (utm_term)',
  'الحالة', 'المسؤول', 'ملاحظات'];
var STATUSES = ['جديد', 'اتكلمنا', 'عرض متحدد', 'اتباع', 'مش مهتم'];

function doPost(e) {
  var d = (e.postData && e.postData.type === 'application/json') ? JSON.parse(e.postData.contents) : e.parameter;
  if (!d || !String(d.name || '').trim() || !String(d.phone || '').trim()) return out_('missing_fields');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    setupOnce_(sh);
    var id = String(d.lead_id || '').slice(0, 40);
    if (id && sh.getLastRow() > 1) {
      var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); });
      if (ids.indexOf(id) !== -1) return out_('duplicate');
    }
    var when = Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd HH:mm');
    sh.appendRow([id, when, safe_(d.name), safe_(d.phone, true), safe_(d.business_type), safe_(d.students),
      safe_(d.utm_source), safe_(d.utm_medium), safe_(d.utm_campaign), safe_(d.utm_content), safe_(d.utm_term),
      'جديد', '', '']);
    return out_('ok');
  } finally {
    lock.releaseLock();
  }
}

// افتح رابط الـ Web app في المتصفح: لو ظهرت الرسالة دي يبقى النشر شغال.
function doGet() {
  return out_('Shift Up LMS sheet hook is running');
}

// نص بيبتدي بـ = أو + أو - أو @ الشيت بيفهمه معادلة، فبنحط قبله ' عشان يتكتب زي ما هو.
// الموبايل دايمًا نص عشان الصفر اللي على الشمال ما يضيعش.
function safe_(v, asText) {
  v = v == null ? '' : String(v).trim().slice(0, 300);
  if (v && (asText || /^[=+\-@]/.test(v))) v = "'" + v;
  return v;
}

function setupOnce_(sh) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('setup_done')) return;
  if (sh.getLastRow() === 0) sh.appendRow(HEADERS);
  sh.setRightToLeft(true);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#F76E2D').setFontColor('#1B1726');
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(true).build();
  sh.getRange(2, 12, sh.getMaxRows() - 1, 1).setDataValidation(rule);
  props.setProperty('setup_done', '1');
}

function out_(result) {
  return ContentService.createTextOutput(JSON.stringify({ result: result })).setMimeType(ContentService.MimeType.JSON);
}
