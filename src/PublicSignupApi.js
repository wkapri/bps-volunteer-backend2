/** Port of publicSignupApi.ts — keyless public sign-up sheet endpoint. */

var PUBLIC_ENDPOINT = "https://www.signupgenius.com/SUGboxAPI.cfm?go=s.getSignupInfo";

function urlKeyFromSignupUrl(signupUrl) {
  var m = /\/go\/([^/?#]+)/.exec(signupUrl);
  return m ? m[1] : null;
}

/** Whole response body. Throws on network/HTTP failure; callers decide the fallback. */
function fetchRawSignup(urlKey) {
  var res = UrlFetchApp.fetch(PUBLIC_ENDPOINT, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ forSignUpView: true, urlid: urlKey, portalid: "" }),
    muteHttpExceptions: true,
  });

  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error("getSignupInfo failed: HTTP " + code);
  }

  return JSON.parse(res.getContentText());
}

function fetchRawSlots(urlKey) {
  var body = fetchRawSignup(urlKey);
  return normalizeSlots((body.DATA && body.DATA.slots) || {});
}

/**
 * The endpoint has two layouts. Most sign-ups: one entry per date,
 * { slotid, starttime, items: [{item, qty, qtyTaken}] }. Some: one entry per
 * item, { item, qty, dates: [{starttime, slotid, qtyTaken}] }. Returns the
 * first form for both, merging items that fall on the same date.
 */
function normalizeSlots(slots) {
  var out = {};
  for (var key in slots) {
    var slot = slots[key];
    if (slot.items) {
      out[key] = slot;
      continue;
    }
    (slot.dates || []).forEach(function (d) {
      var day = "date " + (parseSugPublicDate(d.starttime) || d.starttime);
      if (!out[day]) out[day] = { slotid: d.slotid, starttime: d.starttime, items: [] };
      out[day].items.push({ item: slot.item, slotitemid: d.slotitemid, qty: slot.qty, qtyTaken: d.qtyTaken });
    });
  }
  return out;
}

/**
 * Map of ISO date -> { slotid, shifts } built straight from qty/qtyTaken.
 * Preferred canteen source (DESIGN.md section 5): capacity/filled from
 * SignUpGenius itself, plus the real per-date slotid for the deep link.
 */
function fetchCanteenSlots(urlKey) {
  var rawSlots = fetchRawSlots(urlKey);
  var map = {};
  for (var key in rawSlots) {
    var slot = rawSlots[key];
    var dateKey = parseSugPublicDate(slot.starttime);
    if (!dateKey) continue;

    var shifts = slot.items.map(function (item) {
      return { label: item.item, capacity: toCount(item.qty), filled: toCount(item.qtyTaken) };
    });
    map[dateKey] = { slotid: slot.slotid, shifts: shifts };
  }
  return map;
}

/**
 * Summed capacity/filled across the sign-up's UPCOMING slots, plus dates
 * (their distinct dates, soonest first) and nextDate (dates[0], null if none
 * are dated). A multi-day sign-up keeps counting only what's still ahead as
 * its first slots pass. Returns null (not an error) when legitimately empty;
 * throws on network/HTTP failure.
 */
function fetchSignupTotals(urlKey) {
  var rawSlots = fetchRawSlots(urlKey);
  var today = sydneyTodayIso();
  var anySlot = false;
  var capacity = 0;
  var filled = 0;
  var dates = [];

  for (var key in rawSlots) {
    var slot = rawSlots[key];
    if (slot.items.length === 0) continue;
    anySlot = true;

    var date = parseSugPublicDate(slot.starttime);
    if (date && date < today) continue; // past slot of a multi-day sign-up
    if (date) dates.push(date);

    slot.items.forEach(function (item) {
      capacity += toCount(item.qty);
      filled += toCount(item.qtyTaken);
    });
  }

  if (!anySlot) return null;
  dates = uniqueSorted(dates);
  return { capacity: capacity, filled: filled, nextDate: dates[0] || null, dates: dates };
}
