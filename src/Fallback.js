/**
 * Keyless mode: used by run() when the key API can't list sign-ups (e.g. the
 * paid subscription lapsed). Rebuilds the list from sign-up links we already
 * know, reading title/image/dates from the public endpoint. New sign-ups are
 * NOT discovered — paste their links into the EXTRA_SIGNUP_URLS property
 * (comma, space or newline separated). Switches back by itself once the key
 * works again.
 */

var KNOWN_URLS_PROPERTY = "KNOWN_SIGNUP_URLS";

function cleanSignupUrl(url) {
  return url.split("#")[0].split("?")[0].trim().replace(/\/+$/, "");
}

/** Links saved by the last successful key run (seeded from the last published data the first time) plus any extras. */
function knownSignupUrls(props) {
  var saved = props.getProperty(KNOWN_URLS_PROPERTY);
  if (!saved) {
    var last = JSON.parse(props.getProperty(DATA_PROPERTY_KEY) || "{}");
    var seed = (last.events || []).map(function (e) { return e.signupUrl; });
    if (last.canteen && last.canteen.signupUrl) seed.push(last.canteen.signupUrl);
    saved = JSON.stringify(seed);
    props.setProperty(KNOWN_URLS_PROPERTY, saved); // keep it even if a sign-up later drops out of the data
  }
  var extra = (props.getProperty("EXTRA_SIGNUP_URLS") || "").split(/[\s,]+/);
  return uniqueSorted(JSON.parse(saved).concat(extra).map(cleanSignupUrl).filter(Boolean));
}

/**
 * The same shape sugCreatedActive() returns, built from the public endpoint.
 * null for a link that isn't a sign-up, no longer exists, or has no dated
 * slots (nothing to show). Network errors throw, so the last good data stays.
 */
function publicSignup(url) {
  var urlKey = urlKeyFromSignupUrl(url);
  if (!urlKey) {
    console.error("keyless mode: not a sign-up link, skipped: " + url);
    return null;
  }

  var data = fetchRawSignup(urlKey).DATA || {};
  var slots = normalizeSlots(data.slots || {});
  var dates = [];
  for (var key in slots) {
    var date = parseSugPublicDate(slots[key].starttime);
    if (date) dates.push(date);
  }
  dates = uniqueSorted(dates);
  if (dates.length === 0 || !data.header) {
    console.error("keyless mode: sign-up gone or has no dated slots, skipped: " + url);
    return null;
  }

  var idMatch = /^[0-9A-Za-z]+-(\d+)/.exec(urlKey);
  return {
    signupid: idMatch ? Number(idMatch[1]) : Number(data.id),
    title: data.header.title,
    signupurl: url,
    startdate: isoDateToNoonUtc(dates[0]).getTime() / 1000,
    enddate: isoDateToNoonUtc(dates[dates.length - 1]).getTime() / 1000,
    mainimage: data.signupimage || "",
  };
}

function publicSignups(urls) {
  var found = urls.map(publicSignup).filter(Boolean);
  // The same sign-up can be listed under two spellings of its link; keep one.
  return found.filter(function (s, i) {
    return found.map(function (x) { return x.signupid; }).indexOf(s.signupid) === i;
  });
}
