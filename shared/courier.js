// Turns the order's "Courier / tracking" text (e.g. "Delhivery: 1234567890")
// into a tracking link. Known couriers open their own page; any other number
// opens 17TRACK, which follows most Indian couriers.
(function () {
  const COURIERS = [
    [/delhivery/i, "Delhivery", (n) => `https://www.delhivery.com/track/package/${n}`],
    [/shiprocket/i, "Shiprocket", (n) => `https://shiprocket.co/tracking/${n}`],
    [/blue\s*dart/i, "Blue Dart", (n) => `https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo=${n}`]
  ];
  function courierLink(text) {
    const value = String(text || "").trim();
    const awb = (value.match(/\b(?=[A-Z0-9]*\d)[A-Z0-9]{8,20}\b/i) || [])[0];
    if (!awb) return null;
    const hit = COURIERS.find(([re]) => re.test(value));
    const n = encodeURIComponent(awb);
    return { awb, courier: hit ? hit[1] : "", url: hit ? hit[2](n) : `https://t.17track.net/en#nums=${n}` };
  }
  window.courierLink = courierLink;
})();
