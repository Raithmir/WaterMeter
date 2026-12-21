/** @OnlyCurrentDoc */
// Publishes the Wio Tracker survey for residents. The phone page's Publish button posts
// survey.csv and history.csv here (house labels already removed); they are kept in this
// spreadsheet and served as JSON to the residents' view of the phone page (…/web/?view).
// Setup: see wio-wmbus-survey/README.md, "Publishing for residents".
//
// survey: replaced on each publish. history: rows merged in (by utc + id), so deleting
// history.csv on the tracker doesn't remove what was already published.
//
// Opting out: put a meter's ID or printed number in column A of a tab named "hidden" (one per
// row). doGet leaves those meters out; nothing needs re-publishing.

function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('KEY');
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ error: 'bad request' });
  }
  if (!key || body.key !== key) return json({ error: 'wrong key' });
  const survey = rows(body.survey);
  if (!survey.length || survey[0][0] !== 'id') return json({ error: 'not a survey.csv' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActive();
    put(sheet(ss, 'survey'), survey);
    const added = body.history ? merge(sheet(ss, 'history'), rows(body.history)) : 0;
    const updated = new Date().toISOString();
    props.setProperty('UPDATED', updated);
    return json({ ok: true, meters: survey.length - 1, historyAdded: added, updated });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  const ss = SpreadsheetApp.getActive();
  const hidden = new Set(read(sheet(ss, 'hidden')).map((r) => String(r[0]).trim().toUpperCase().replace(/^0X/, ''))
    .filter(Boolean));
  return json({
    survey: csv(sheet(ss, 'survey'), hidden),
    history: csv(sheet(ss, 'history'), hidden),
    updated: PropertiesService.getScriptProperties().getProperty('UPDATED') || '',
  });
}

// CSV text -> rows of strings, without any label column. No field holds a comma or a quote
// (see src/survey.h), so a plain split is enough.
function rows(text) {
  const all = String(text || '').split(/\r?\n/).filter((l) => l && l[0] !== '#').map((l) => l.split(','));
  if (!all.length) return all;
  const drop = all[0].indexOf('label');
  const width = all[0].length;
  return all.map((r) => {
    const out = r.slice(0, width);
    while (out.length < width) out.push('');
    return drop < 0 ? out : out.filter((_, i) => i !== drop);
  });
}

function sheet(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

// Written as plain text, so IDs like 21245E10 aren't turned into numbers.
function put(sh, data) {
  sh.clearContents();
  if (!data.length) return;
  const range = sh.getRange(1, 1, data.length, data[0].length);
  range.setNumberFormat('@');
  range.setValues(data);
}

function read(sh) {
  return sh.getLastRow() ? sh.getDataRange().getDisplayValues() : [];
}

// The sheet as CSV, without the rows whose id or serial is in `hidden`.
function csv(sh, hidden) {
  const data = read(sh);
  if (!data.length) return '';
  const ii = data[0].indexOf('id'), is = data[0].indexOf('serial');
  const shown = (r) => !hidden || !(hidden.has(String(r[ii]).toUpperCase()) ||
    (is >= 0 && r[is] && hidden.has(String(r[is]).toUpperCase())));
  return [data[0]].concat(data.slice(1).filter(shown)).map((r) => r.join(',')).join('\n');
}

// Adds the rows not already there (same utc and id), mapped onto the sheet's columns by name.
function merge(sh, incoming) {
  if (!incoming.length) return 0;
  const have = read(sh);
  if (!have.length) {
    put(sh, incoming);
    return incoming.length - 1;
  }
  const head = have[0], inHead = incoming[0];
  const iu = head.indexOf('utc'), ii = head.indexOf('id');
  const seen = new Set(have.slice(1).map((r) => r[iu] + '|' + r[ii]));
  const fresh = [];
  for (const r of incoming.slice(1)) {
    const row = head.map((h) => {
      const j = inHead.indexOf(h);
      return j < 0 ? '' : r[j];
    });
    const k = row[iu] + '|' + row[ii];
    if (seen.has(k)) continue;
    seen.add(k);
    fresh.push(row);
  }
  if (!fresh.length) return 0;
  const body = have.slice(1).concat(fresh);
  body.sort((a, b) => (a[iu] < b[iu] ? -1 : a[iu] > b[iu] ? 1 : 0));
  put(sh, [head].concat(body));
  return fresh.length;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
