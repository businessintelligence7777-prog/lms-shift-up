/**
 * Shift Up LMS: شيت الطلبات بيتحدث لوحده كل دقيقة.
 *
 * بيسحب الطلبات من نفس الرابط اللي في معادلة الخانة A1، وبيضيف كل طلب جديد كصف في الآخر.
 * كل طلب بيتعرف برقمه (عمود J)، فالسيلز يقدروا يرتبوا ويفلتروا براحتهم والملاحظات ما تتلخبطش،
 * والطلب اللي نزل في الشيت بيفضل فيه حتى لو اتمسح من قاعدة البيانات.
 *
 * التشغيل مرة واحدة: Extensions > Apps Script، الزق الكود ده، Save، اختار setup واضغط Run، ووافق على الصلاحيات.
 *
 * @OnlyCurrentDoc
 */
var COLS = 10;       // من A لـ J: بيانات الطلب
var ID_COL = 10;     // J: رقم الطلب
var WA_COL = 4;      // D: واتساب
var STATUS_COL = 11; // K: الحالة

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  var m = String(sheet_().getRange('A1').getFormula()).match(/https:\/\/[^"]+lms-leads-sheet\?key=[0-9a-f]+/);
  if (m) props.setProperty('url', m[0]);
  if (!props.getProperty('url')) {
    ss.toast('مش لاقي رابط الطلبات في الخانة A1', 'Shift Up', 15);
    return;
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pull') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('pull').timeBased().everyMinutes(1).create();
  pull();
  ss.toast('تمام: الشيت هيتحدث لوحده كل دقيقة', 'Shift Up', 15);
}

function pull() {
  var url = PropertiesService.getScriptProperties().getProperty('url');
  if (!url) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      console.warn('lms-leads-sheet answered ' + res.getResponseCode());
      return;
    }
    var rows = Utilities.parseCsv(res.getContentText('UTF-8'));
    if (!rows.length || rows[0].length < COLS) return;
    var sh = sheet_();

    // أول مرة: معادلة IMPORTDATA (بتتحدث كل ساعة) بتتشال، وخانة التحديث اليدوي ما بقاش ليها لازمة.
    if (sh.getRange('A1').getFormula()) {
      sh.getRange('A1').clearContent();
      SpreadsheetApp.flush();
      sh.getRange(1, 1, 1, COLS).setValues([rows[0].slice(0, COLS)]);
      sh.getRange('O1:O3').clear();
      sh.setRowHeight(3, 21);
      sh.getRange(2, 1, sh.getMaxRows() - 1, COLS).setNumberFormat('@');
    }

    var last = sh.getLastRow();
    var have = {};
    if (last > 1) {
      sh.getRange(2, ID_COL, last - 1, 1).getValues().forEach(function (r) {
        if (r[0] !== '') have[String(r[0])] = true;
      });
    }
    var add = rows.slice(1)
      .filter(function (r) { return r.length >= COLS && r[ID_COL - 1] && !have[r[ID_COL - 1]]; })
      .map(function (r) { return r.slice(0, COLS); });
    if (!add.length) return;

    var start = last + 1;
    // نص عادي عشان الموبايل يفضل بالصفر اللي على الشمال
    sh.getRange(start, 1, add.length, COLS).setNumberFormat('@').setValues(add);
    sh.getRange(start, WA_COL, add.length, 1).setRichTextValues(add.map(function (r) {
      var link = r[WA_COL - 1];
      var v = SpreadsheetApp.newRichTextValue().setText(link ? 'فتح واتساب' : '');
      return [link ? v.setLinkUrl(link).build() : v.build()];
    }));
    sh.getRange(start, STATUS_COL, add.length, 1).setValues(add.map(function () { return ['جديد']; }));
  } finally {
    lock.releaseLock();
  }
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName('الطلبات') || ss.getSheets()[0];
}
