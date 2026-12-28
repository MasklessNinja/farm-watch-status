[... earlier output omitted: 2653 lines, 115794 characters dropped from the start ...]
    btcWrap.centerAlignContent();
    btcWrap.url = TANGEM_WALLET_URL;
    const btc = btcWrap.addText("BTC $" + commas(data.btc_price_usd));
    btc.font = Font.semiboldSystemFont(10.5);
    btc.textColor = new Color("#F2A900");
    btc.lineLimit = 1;
    btc.minimumScaleFactor = 0.7;
    hdr.addSpacer(3);
  }

  // After a manual refresh, the header time is followed by a short result note for 30 min
  // (e.g. "9:43 AM ✓10:01", "✓10:01 new", "✕10:01", "AI✓10:01").
  const refreshNote = refreshStatusNote(Date.now());
  // With a refresh mark, drop AM/PM from the feed time so "✓new" and "AI✓" still fit.
  const feedClock = String(data.updated_pt || "");
  const feedClockShown = feedClock.replace(/\s?[AP]M$/, "");
  const upd = hdr.addText((cached ? "Cached " : "") + feedClockShown + (refreshNote ? " " + compactRefreshMark(refreshNote.text) : ""));
  upd.font = Font.systemFont(11);
  const feedAgeMin = feedAgeMinutes(data);
  upd.textColor = feedAgeMin != null && feedAgeMin > 90 ? C.red : (feedAgeMin != null && feedAgeMin > 45 ? C.amber : C.muted);
  if (refreshNote && !(feedAgeMin != null && feedAgeMin > 45)) upd.textColor = refreshNote.color;
  upd.lineLimit = 1;
  upd.minimumScaleFactor = 0.7;

  w.addSpacer(3);

  // Precompute nighttime sunrise status so a red shortfall can also surface in the alert bar
  const pvNowKw = num(data.wildcat_pv_kw) ?? 0;
  const srInfo = (data.weather_is_day === false && pvNowKw <= 0.05) ? nextSunriseInfo(new Date()) : null;
  const srStatus = sunriseStatus(data, srInfo);

  // ---------- Alert bar (always visible) ----------
  let alert = alertDisplay(data, feedAgeMin);
  const feedStaleForAlert = feedAgeMin != null && feedAgeMin > 45;
  const trimShown = (!feedStaleForAlert) ? overnightTrimForDisplay(data, srStatus) : null;
  const offlineShown = restartBarShowsOffline(alert) && restartOfflineRigs(data).length > 0;
  const bothAlerts = !!(trimShown && offlineShown && String(data.alert_level || "none") !== "none");
  if (trimShown && !bothAlerts && String(data.alert_level || "none") === "none" && !feedStaleForAlert) {
    alert = { text: "\u26a0 " + trimShown.fullNote, color: new Color("#FF7B72"), bg: "#5C1A1B" };
  }
  const alertBar = w.addStack();
  alertBar.layoutHorizontally();
  alertBar.centerAlignContent();
  alertBar.backgroundColor = new Color(bothAlerts ? "#5C1A1B" : alert.bg);
  alertBar.cornerRadius = 8;
  alertBar.setPadding(3, 9, 3, 9);
  // Miner update: small "⬆" at the left end of the alert bar, only while the feed says a
  // newer OneZeroMiner release relevant to the CMP 170HX Pearl rigs is available in HiveOS.
  // Hidden otherwise, so the bar is unchanged. Its own tap shows which update it is.
  const minerUpd = minerUpdateInfo(data);
  if (minerUpd) {
    const muSlot = alertBar.addStack();
    muSlot.layoutHorizontally();
    muSlot.centerAlignContent();
    const muT = muSlot.addText("⬆");
    muT.font = Font.boldSystemFont(12);
    muT.textColor = new Color("#58A6FF");
    muT.lineLimit = 1;
    muSlot.url = minerUpdateTapUrl(minerUpd);
    alertBar.addSpacer(6);
  }
  if (bothAlerts) {
    // Same single bar, two separately tappable sides. Compact trim text keeps both readable.
    const offlineSide = alertBar.addStack();
    offlineSide.layoutHorizontally();
    offlineSide.centerAlignContent();
    const offlineTxt = offlineSide.addText(alert.text);
    offlineTxt.font = Font.semiboldSystemFont(12);
    offlineTxt.textColor = alert.color;
    offlineTxt.lineLimit = 1;
    offlineTxt.minimumScaleFactor = 0.6;
    const restartTap = restartTapAction(data, alert, feedAgeMin, cached);
    if (restartTap) offlineSide.url = restartTap.url;
    alertBar.addSpacer(8);
    const trimSide = alertBar.addStack();
    trimSide.layoutHorizontally();
    trimSide.centerAlignContent();
    const trimTxt = trimSide.addText("\u26a0 " + trimShown.shortNote);
    trimTxt.font = Font.semiboldSystemFont(12);
    trimTxt.textColor = new Color("#FF7B72");
    trimTxt.lineLimit = 1;
    trimTxt.minimumScaleFactor = 0.6;
    if (!cached && feedAgeMin != null && feedAgeMin <= 45) trimSide.url = sunriseTrimTapUrl(data, trimShown);
    alertBar.addSpacer();
  } else {
    alertBar.addSpacer();
    const alertTxt = alertBar.addText(alert.text);
    alertTxt.font = Font.semiboldSystemFont(12);
    alertTxt.textColor = alert.color;
    alertTxt.lineLimit = 1;
    alertTxt.minimumScaleFactor = 0.6;
    alertBar.addSpacer();
    const alertTap = dynamicAlertTap(data, alert, srStatus, feedAgeMin, cached);
    if (alertTap) alertBar.url = alertTap.url;
  }
  // Chat with Oakley: small icon at the right end of the always-visible alert bar.
  // Opens Oakley's chat in the Grok Bot app. Its own tap target; the rest of the bar
  // keeps its existing tap. The link is a placeholder in the published copy and is
  // filled in by the loader on the iPhone.
  {
    alertBar.addSpacer(6);
    const chatSlot = alertBar.addStack();
    chatSlot.layoutHorizontally();
    chatSlot.centerAlignContent();
    const ct = chatSlot.addText("💬");
    ct.font = Font.systemFont(12);
    ct.lineLimit = 1;
    chatSlot.url = "__FARM_P_CHAT_URL__";
  }

  w.addSpacer(3);

  // ---------- Row 1: Hashrate / Solar / PRL ----------
  const topRow = w.addStack();
  topRow.layoutHorizontally();
  topRow.spacing = 7;

  const cHash = makeCard(topRow, 6);
  cHash.url = HIVEOS_FARM_URL;
  const hashTop = cHash.addStack();
  hashTop.layoutHorizontally();
  hashTop.centerAlignContent();
  label(hashTop, "FARM");
  hashTop.addSpacer();

  const acceptedPct = poolShareData ? num(poolShareData.acceptedPct) : null;
  // Floor so that any rejected shares prevent displaying 100%.
  const acceptedText = acceptedPct != null
    ? (Math.floor(acceptedPct * 100 + 1e-8) / 100).toFixed(2) + "%" : "—";
  const acceptedT = hashTop.addText(acceptedText);
  acceptedT.font = Font.semiboldSystemFont(10);
  acceptedT.textColor = acceptedPct == null ? C.muted :
    (acceptedPct >= 99 ? C.greenBright : (acceptedPct >= 95 ? C.amber : C.red));
  acceptedT.lineLimit = 1;
  acceptedT.minimumScaleFactor = 0.7;
  cHash.addSpacer(2);
  const farmPh = num(data.farm_ph);
  line(cHash, farmPh != null ? farmPh.toFixed(2) + " PH" : "n/a", Font.boldSystemFont(22),
    farmHashrateColor(data, feedAgeMin));
  cHash.addSpacer(2);
  const usd = num(data.daily_usd) != null ? "$" + Math.round(data.daily_usd) : "n/a";
  const prlD = num(data.prl_24h) != null ? Math.round(data.prl_24h) + " PRL" : "";
  line(cHash, usd + "/d" + (prlD ? " · " + prlD : ""), Font.mediumSystemFont(12.5), C.text);
  cHash.addSpacer(1);
  const btcUsdHash = num(data.btc_price_usd);
  const dailyUsdHash = num(data.daily_usd);
  const satsDay = (dailyUsdHash != null && dailyUsdHash > 0 && btcUsdHash != null && btcUsdHash > 0)
    ? Math.round((dailyUsdHash / btcUsdHash) * 1e8) : null;
  if (satsDay != null) {
    const satsTxt = satsDay >= 1000 ? Math.round(satsDay / 1000) + "k sats/d" : satsDay + " sats/d";
    const prevSats = num(data.sats_previous_day);
    let satsColor = C.muted;
    if (prevSats != null && prevSats > 0) {
      const satsChange = (satsDay - prevSats) / prevSats * 100;
      satsColor = satsChange > 2 ? C.greenBright : (satsChange < -2 ? C.red : C.amber);
    }
    const projUsdS = num(data.proj_24h_usd);
    line(cHash, projUsdS != null ? satsTxt + " →$" + Math.round(projUsdS) : satsTxt, Font.semiboldSystemFont(12), satsColor);
  } else {
    const projUsdG = num(data.proj_24h_usd);
    line(cHash, projUsdG != null ? "→$" + Math.round(projUsdG) + " next 24h" : "24 GPUs · 4 rigs", Font.systemFont(12), C.muted);
  }

  const cSol = makeCard(topRow, 6);
  cSol.url = EG4_MONITOR_URL;
  const solTop = cSol.addStack();
  solTop.layoutHorizontally();
  solTop.centerAlignContent();
  const solLbl = solTop.addText("SOLAR");
  solLbl.font = Font.semiboldSystemFont(10.5);
  solLbl.textColor = C.muted;
  solLbl.lineLimit = 1;
  if (!srStatus) {
    const ssH = nextSunsetHours(new Date());
    if (ssH != null && ssH > 0.02) {
      const ssMin = Math.round(ssH * 60);
      const sh = Math.floor(ssMin / 60);
      const sm = ssMin % 60;
      const ssTxt = sh > 0 ? "☀ " + sh + "h " + sm + "m" : "☀ " + sm + "m";
      solTop.addSpacer();
      const ssT = solTop.addText(ssTxt);
      ssT.font = Font.semiboldSystemFont(10.5);
      ssT.textColor = new Color("#F2CC60");
      ssT.lineLimit = 1;
      ssT.minimumScaleFactor = 0.7;
    }
  }
  cSol.addSpacer(2);
  line(cSol, fixed(data.wildcat_pv_kw, 1, " kW"), Font.boldSystemFont(22), solarKwColor(data, feedAgeMin));
  cSol.addSpacer(2);
  const w1pv = num(data.wildcat1_pv_kw);
  const w2pv = num(data.wildcat2_pv_kw);
  if (srStatus) {
    line(cSol, srStatus.text, Font.semiboldSystemFont(12.5), srStatus.color);
  } else {
    line(cSol, "W1 " + (w1pv != null ? w1pv.toFixed(1) : "?") + " · W2 " + (w2pv != null ? w2pv.toFixed(1) : "?"),
      Font.mediumSystemFont(12.5), C.text);
  }
  cSol.addSpacer(1);
  if (srStatus && srStatus.isRed && srStatus.shortNote) {
    line(cSol, srStatus.shortNote, Font.semiboldSystemFont(12), C.amber);
  } else {
    const w1k = num(data.wildcat1_pv_today_kwh);
    const w2k = num(data.wildcat2_pv_today_kwh);
    const kwhTxt = (v) => v == null ? "?" : (v < 10 ? v.toFixed(1) : String(Math.round(v)));
    line(cSol, "W1 " + kwhTxt(w1k) + " · W2 " + kwhTxt(w2k) + " kWh",
      Font.systemFont(12), C.muted);
  }

  const sell = data.prl_sell_signal === true;
  const cPrl = makeCard(topRow, 6, sell ? "#1B4332" : C.card);
  cPrl.url = SAFETRADE_PEARL_URL;
  const prlTop = cPrl.addStack();
  prlTop.layoutHorizontally();
  prlTop.centerAlignContent();
  const prlLbl = prlTop.addText("PRL");
  prlLbl.font = Font.semiboldSystemFont(10);
  prlLbl.textColor = C.muted;
  prlLbl.lineLimit = 1;
  prlTop.addSpacer();
  let prlVolTxt = "Vol n/a";
  if (prlVolume != null) {
    const vol = prlVolume >= 1000000 ? (prlVolume / 1000000).toFixed(1) + "M" :
      (prlVolume >= 1000 ? (prlVolume / 1000).toFixed(1) + "K" : Math.round(prlVolume).toString());
    prlVolTxt = "Vol " + vol;
  }
  const prlVolT = prlTop.addText(prlVolTxt);
  prlVolT.font = Font.semiboldSystemFont(10);
  prlVolT.textColor = C.muted;
  if (prlVolumeChange != null) {
    prlVolT.textColor = prlVolumeChange > 2 ? C.greenBright :
      (prlVolumeChange < -2 ? C.red : C.amber);
  }
  prlVolT.lineLimit = 1;
  prlVolT.minimumScaleFactor = 0.7;
  cPrl.addSpacer(2);
  const chg = num(data.prl_change_24h_pct);
  const prlPrice = num(data.prl_price);
  const prlTxt = (prlPrice != null ? "$" + prlPrice.toFixed(2) : "n/a") +
    (chg != null ? " " + signed(chg, 1, "%") : (trends.prl ? " " + trends.prl : ""));
  // Green: sell zone. Yellow: within 5% of the sell target. Red: hold.
  const sellTarget = num(data.prl_sell_target);
  let prlColor = C.bright;
  if (prlPrice != null) {
    if (sell || (sellTarget != null && sellTarget > 0 && prlPrice >= sellTarget)) {
      prlColor = C.greenBright;
    } else if (sellTarget != null && sellTarget > 0) {
      prlColor = prlPrice >= sellTarget * 0.95 ? C.amber : C.red;
    }
  }
  line(cPrl, prlTxt, Font.boldSystemFont(19), prlColor);
  cPrl.addSpacer(2);
  const target = num(data.prl_sell_target);
  line(cPrl, sell ? "★ SELL ZONE" : (target != null ? "Sell ≥ $" + target.toFixed(2) : "Sell zone n/a"),
    sell ? Font.boldSystemFont(12.5) : Font.mediumSystemFont(12.5),
    sell ? C.greenBright : C.muted);
  cPrl.addSpacer(1);
  const prlHi = num(data.prl_high_24h);
  const prlLo = num(data.prl_low_24h);
  line(cPrl, "H " + (prlHi != null ? "$" + prlHi.toFixed(2) : "n/a") + " · L " + (prlLo != null ? "$" + prlLo.toFixed(2) : "n/a"),
    Font.systemFont(12), C.muted);

  w.addSpacer();

  // ---------- Row 2: Batteries (streamlined for bigger readable text) ----------
  const battRow = w.addStack();
  battRow.layoutHorizontally();
  battRow.spacing = 7;

  const cW = makeCard(battRow, 6);
  const wTop = cW.addStack();
  wTop.layoutHorizontally();
  wTop.centerAlignContent();
  const wLbl = wTop.addText("WILDCAT");
  wLbl.font = Font.semiboldSystemFont(12.5);
  wLbl.textColor = C.muted;
  wTop.addSpacer();
  const wRun = batterySlotDisplay(data, "wildcat", runtimeDisplay(data.wildcat_hours_to_cutoff, data.wildcat_cutoff_eta_pt, "49V"));
  // The card opens the eufy cameras; only the "Not full today" label gets its own tap.
  cW.url = EUFY_CAMERAS_URL;
  const wCutWrap = wTop.addStack();
  wCutWrap.layoutHorizontally();
  wCutWrap.centerAlignContent();
  const wCut = wCutWrap.addText(wRun.text);
  if (data.weather_is_day === true && wRun.text === "Not full today") wCutWrap.url = chargeTapUrl("wildcat", data);
  wCut.font = wRun.estimated ? Font.semiboldSystemFont(12.5) : Font.systemFont(12.5);
  wCut.textColor = wRun.color;
  wCut.lineLimit = 1;
  wCut.minimumScaleFactor = 0.65;
  cW.addSpacer(2);
  const wv = num(data.wildcat_v);
  // Charge % sits at the right of the voltage line: the label line is already
  // full when the right side shows "Not full today" or a cutoff countdown.
  {
    const wVoltRow = cW.addStack();
    wVoltRow.layoutHorizontally();
    wVoltRow.centerAlignContent();
    const wVoltT = wVoltRow.addText((wv != null ? wv.toFixed(1) + "V" : "n/a") + (trends.w ? " " + trends.w : ""));
    wVoltT.font = Font.boldSystemFont(26);
    wVoltT.textColor = voltColor(wv, 50.5, 49.5);
    wVoltT.lineLimit = 1;
    wVoltT.minimumScaleFactor = 0.5;
    addBankSocText(wVoltRow, data.wildcat_soc_est_pct);
  }
  cW.addSpacer(2);
  const wcPvToday = num(data.wildcat_pv_today_kwh);
  const w1Kwh = num((rigs.wildcat1 || {}).daily_kwh);
  const w2Kwh = num((rigs.wildcat2 || {}).daily_kwh);
  const wcKwh = (w1Kwh != null || w2Kwh != null) ? ((w1Kwh ?? 0) + (w2Kwh ?? 0)) : null;
  const wIn = num((rigs.wildcat2 || {}).intake_c) ?? num((rigs.wildcat1 || {}).intake_c);
  const wcFoot = cW.addStack();
  wcFoot.layoutHorizontally();
  wcFoot.centerAlignContent();
  if (wcPvToday != null) {
    const wcPvT = wcFoot.addText("☀" + Math.round(wcPvToday));
    wcPvT.font = Font.semiboldSystemFont(12.5);
    wcPvT.textColor = C.amber;
    wcPvT.lineLimit = 1;
    wcPvT.minimumScaleFactor = 0.7;
  }
  const wcRestTxt = (wcPvToday != null ? "/" : "") +
    (wcKwh != null ? wcKwh.toFixed(1) + " kWh" : "n/a") +
    (wIn != null ? " · In " + Math.round(wIn) + "°C" : "");
  const wcRestT = wcFoot.addText(wcRestTxt);
  wcRestT.font = Font.mediumSystemFont(12.5);
  wcRestT.textColor = C.text;
  wcRestT.lineLimit = 1;
  wcRestT.minimumScaleFactor = 0.7;

  const cP = makeCard(battRow, 6);
  const prTop = cP.addStack();
  prTop.layoutHorizontally();
  prTop.centerAlignContent();
  const prLbl = prTop.addText("PRINT");
  prLbl.font = Font.semiboldSystemFont(12.5);
  prLbl.textColor = C.muted;
  prTop.addSpacer();
  const prRun = batterySlotDisplay(data, "printroom", runtimeDisplay(data.printroom_hours_to_cutoff, data.printroom_cutoff_eta_pt, "47.5V"));
  cP.url = EUFY_CAMERAS_URL;
  const prCutWrap = prTop.addStack();
  prCutWrap.layoutHorizontally();
  prCutWrap.centerAlignContent();
  const prCut = prCutWrap.addText(prRun.text);
  if (data.weather_is_day === true && prRun.text === "Not full today") prCutWrap.url = chargeTapUrl("printroom", data);
  prCut.font = prRun.estimated ? Font.semiboldSystemFont(12.5) : Font.systemFont(12.5);
  prCut.textColor = prRun.color;
  prCut.lineLimit = 1;
  prCut.minimumScaleFactor = 0.65;
  cP.addSpacer(2);
  const pv = num(data.printroom_v);
  {
    const pVoltRow = cP.addStack();
    pVoltRow.layoutHorizontally();
    pVoltRow.centerAlignContent();
    const pVoltT = pVoltRow.addText((pv != null ? pv.toFixed(1) + "V" : "n/a") + (trends.p ? " " + trends.p : ""));
    pVoltT.font = Font.boldSystemFont(26);
    pVoltT.textColor = voltColor(pv, 49.5, 48.5);
    pVoltT.lineLimit = 1;
    pVoltT.minimumScaleFactor = 0.5;
    addBankSocText(pVoltRow, data.printroom_soc_est_pct);
  }
  cP.addSpacer(2);
  const prRig = rigs.printroom || {};
  const prKwh = num(prRig.daily_kwh);
  const prIn = num(prRig.intake_c);
  const prSub = "⛏️" + (prKwh != null ? prKwh.toFixed(1) + " kWh/24h" : "n/a") +
    (prIn != null ? " · In " + Math.round(prIn) + "°C" : "");
  line(cP, prSub, Font.mediumSystemFont(12.5), C.text);

  w.addSpacer();

  // ---------- Steve Market Action strip (2-line full-width for clear price levels) ----------
  if (data.steve_summary || data.steve_stance) {
    const stBar = w.addStack();
    stBar.url = steveLatestVideoUrl(data);
    stBar.layoutVertically();
    stBar.backgroundColor = new Color(C.card);
    stBar.cornerRadius = 8;
    stBar.setPadding(3, 10, 3, 10);

    const stTop = stBar.addStack();
    stTop.layoutHorizontally();
    stTop.centerAlignContent();
    const stLbl = stTop.addText("STEVE");
    stLbl.font = Font.semiboldSystemFont(10.5);
    stLbl.textColor = C.muted;
    stTop.addSpacer(6);

    const scName = String(data.steve_color || "amber").toLowerCase();
    const scColor = scName === "green" ? C.green : (scName === "red" ? C.red : (scName === "blue" ? C.blue : C.amber));
    if (data.steve_stance) {
      const stStance = stTop.addText(String(data.steve_stance));
      stStance.font = Font.boldSystemFont(11.5);
      stStance.textColor = scColor;
      stStance.lineLimit = 1;
    }
    stTop.addSpacer();
    const stAge = steveVideoAgeText(data);
    if (stAge) {
      const stAgeT = stTop.addText(stAge);
      stAgeT.font = Font.mediumSystemFont(10.5);
      stAgeT.textColor = C.muted;
      stAgeT.lineLimit = 1;
      stAgeT.minimumScaleFactor = 0.8;
    }

    if (data.steve_summary) {
      stBar.addSpacer(1);
      const stSum = stBar.addText(String(data.steve_summary));
      stSum.font = Font.mediumSystemFont(12);
      stSum.textColor = C.bright;
      stSum.lineLimit = 2;
      stSum.minimumScaleFactor = 0.8;
    }

    w.addSpacer();
  }

  // ---------- Row 3: Rig temps & details (2x2 grid for larger readable text) ----------
  const rigRows = [
    [
      { key: "yurt", name: "YURT", temp: data.yurt_max_c, intake: data.yurt_intake_c, gpus: 7 },
      { key: "printroom", name: "PRINT", temp: data.printroom_max_c, intake: null, gpus: 4 },
    ],
    [
      { key: "wildcat1", name: "W1", temp: data.wildcat1_max_c, intake: null, gpus: 6 },
      { key: "wildcat2", name: "W2", temp: data.wildcat2_max_c, intake: null, gpus: 7 },
    ],
  ];

  // Precompute TH/W per rig so the most efficient rig's efficiency label turns green
  const rigThPerW = {};
  let bestThPerW = null;
  for (const row of rigRows) {
    for (const r of row) {
      const d = rigs[r.key] || {};
      const pw = num(d.power_w) ?? (num(d.power_kw) != null ? num(d.power_kw) * 1000 : null);
      const hr = num(d.hashrate_ph) ?? num(d.hashrate_24h_ph);
      const eff = (pw != null && pw > 10 && hr != null && hr > 0.05) ? ((hr * 1000) / pw) : null;
      rigThPerW[r.key] = eff;
      if (eff != null && (bestThPerW == null || eff > bestThPerW)) bestThPerW = eff;
    }
  }

  const rigModeList = rigStatusSymbols(data);
  const rigModeSymbols = { yurt: rigModeList[0], printroom: rigModeList[1], wildcat1: rigModeList[2], wildcat2: rigModeList[3] };

  for (let ri = 0; ri < rigRows.length; ri++) {
    if (ri > 0) w.addSpacer(4);
    const tRow = w.addStack();
    tRow.layoutHorizontally();
    tRow.spacing = 4;

    for (const r of rigRows[ri]) {
      const d = rigs[r.key] || {};
      const temp = num(d.max_c) ?? num(r.temp);
      const gpus = num(d.gpus) ?? r.gpus;
      const hot = d.hot_gpu != null && d.hot_gpu !== "" ? " G" + d.hot_gpu : "";

      const tile = makeCard(tRow, 6);
      tile.setPadding(5, 2, 5, 2);
      tile.url = EUFY_CAMERAS_URL;

      // Line 1: Rig name + hottest GPU on left, TH/W efficiency in middle, big temp on right
      const topR = tile.addStack();
      topR.layoutHorizontally();
      topR.centerAlignContent();
      // Mode symbol for this rig, same dynamic symbol as the header (sun, eco leaf,
      // sleeping, powered-down cloud, unexpected alert), just before the rig name.
      const modeSym = rigModeSymbols[r.key];
      if (modeSym) {
        const symT = topR.addText(modeSym);
        symT.font = Font.systemFont(10);
        symT.lineLimit = 1;
      }
      const nameT = topR.addText(r.name + hot);
      nameT.font = Font.semiboldSystemFont(13);
      // Label color follows this rig's header mode symbol (same logic as rigStatusSymbols).
      nameT.textColor = rigModeLabelColor(rigModeSymbols[r.key]);
      nameT.lineLimit = 1;
      nameT.minimumScaleFactor = 0.72;
      topR.addSpacer();
      const thPerW = rigThPerW[r.key];
      if (thPerW != null) {
        const isBestEff = bestThPerW != null && Math.abs(thPerW - bestThPerW) < 0.005;
        const effT = topR.addText(thPerW.toFixed(2) + " TH/W");
        effT.font = isBestEff ? Font.semiboldSystemFont(10) : Font.mediumSystemFont(10);
        effT.textColor = isBestEff ? C.green : C.text;
        effT.lineLimit = 1;
        effT.minimumScaleFactor = 0.7;
        topR.addSpacer(3);
      }
      const tempT = topR.addText(temp != null ? Math.round(temp) + "°" : "n/a");
      tempT.font = Font.boldSystemFont(18);
      tempT.textColor = tempColor(temp);
      tempT.lineLimit = 1;
      tempT.minimumScaleFactor = 0.7;
      tile.addSpacer(1);

      // Line 2: current hashrate, 24h average beside it, colored power limit on right
      const midR = tile.addStack();
      midR.layoutHorizontally();
      midR.centerAlignContent();
      const pl = d.pl_text || "";
      const hrPh = num(d.hashrate_ph) ?? num(d.hashrate_24h_ph);
      const hrAvg = num(d.hashrate_24h_avg_ph);
      const fmtHr = (ph) => ph == null ? "—" : (ph >= 1 ? ph.toFixed(2) + " PH" : Math.round(ph * 1000) + " TH");
      const usePhPair = hrPh != null && hrAvg != null && (hrPh >= 1) !== (hrAvg >= 1) && hrPh >= 0.1 && hrAvg >= 0.1;
      let hrTxt;
      if (hrPh != null) hrTxt = usePhPair ? hrPh.toFixed(2) + " PH" : fmtHr(hrPh);
      else hrTxt = gpus + " GPUs";
      const sameHrUnit = hrPh != null && hrAvg != null && (hrPh >= 1) === (hrAvg >= 1);
      // Keep the unit once when current and 24h average share it, so Yurt's
      // longer power limit does not truncate the average.
      const hrHigh = rigHashrateHighPh(r.key, d);
      const hrPct = (hrHigh != null && hrPh != null && hrPh > 0) ? Math.min(999, 100 * hrPh / hrHigh) : (hrHigh != null && d.online === false ? 0 : null);
      const subT = midR.addText(hrTxt);
      subT.font = Font.mediumSystemFont(9);
      subT.textColor = (hrPh != null && hrAvg != null && hrPh > hrAvg) ? C.green : C.text;
      subT.lineLimit = 1;
      subT.minimumScaleFactor = 0.65;
      // Hashrate % of this rig's historical high, right after the current hashrate.
      if (hrPct != null) {
        midR.addSpacer(2);
        const hpT = midR.addText(Math.round(hrPct) + "%");
        hpT.font = Font.semiboldSystemFont(9);
        hpT.textColor = hrPct >= 95 ? C.greenBright : (hrPct >= 80 ? C.text : C.amber);
        hpT.lineLimit = 1;
        hpT.minimumScaleFactor = 0.7;
      }
      midR.addSpacer(2);
      const avgBody = hrAvg == null ? "—" : (usePhPair ? hrAvg.toFixed(2) : (sameHrUnit ? fmtHr(hrAvg).split(" ")[0] : fmtHr(hrAvg)));
      const avgT = midR.addText("/24h " + avgBody);
      avgT.font = Font.semiboldSystemFont(9);
      avgT.textColor = C.blue;
      avgT.lineLimit = 1;
      avgT.minimumScaleFactor = 0.6;
      midR.addSpacer(2);
      midR.addSpacer();
      if (pl) {
        const pls = Array.isArray(d.power_limits_w) ? d.power_limits_w.map(num).filter(v => v != null) : [];
        let plColor = C.text;
        if (pls.length > 0) {
          const minPl = Math.min(...pls);
          // Eco power limits (175W or lower, same test as the 🍃 eco label) use the
          // eco-mode label green instead of red, so 160W does not look like a problem.
          if (rigEcoActive(d)) plColor = C.greenBright;
          else if (minPl >= 250) plColor = C.green;
          else plColor = C.amber;
        }
        const plT = midR.addText(pl);
        plT.font = Font.semiboldSystemFont(9);
        plT.textColor = plColor;
        plT.lineLimit = 1;
        plT.minimumScaleFactor = 0.7;
      }
      // Per-rig mining power % moves to line 4 (centered), so line 2 can show the full power limit.
      const rigPct = rigMiningPowerPct(r.key, d);
      tile.addSpacer(1);

      // Line 3: live wattage + external fan avg % and (min-max), 24h restarts on right
      const pw = num(d.power_w) ?? (num(d.power_kw) != null ? num(d.power_kw) * 1000 : null);
      const fan = num(d.avg_fan_pct);
      const fMin = num(d.fan_min_pct);
      const fMax = num(d.fan_max_pct);
      const fanTxt = fan == null ? "—" : Math.round(fan) + "%";
      const fanRange = (fMin != null && fMax != null) ? " (" + Math.round(fMin) + "–" + Math.round(fMax) + ")" : "";
      const pwrR = tile.addStack();
      pwrR.layoutHorizontally();
      pwrR.centerAlignContent();
      const pwrT = pwrR.addText((pw != null ? Math.round(pw) + "W" : "n/a") + "🌀" + fanTxt + fanRange);
      pwrT.font = Font.semiboldSystemFont(10.5);
      pwrT.textColor = C.blue;
      pwrT.lineLimit = 1;
      pwrT.minimumScaleFactor = 0.55;
      pwrR.addSpacer();
      const rst = num(d.restarts_24h);
      const downH = num(d.downtime_24h_h);
      const downTxt = downH == null ? "" : (downH < 0.05 ? " 0h" : " " + downH.toFixed(1) + "h");
      let rstColor = C.muted;
      if (rst != null || downH != null) {
        if ((rst != null && rst > 4) || (downH != null && downH >= 4)) rstColor = C.red;
        else if ((rst != null && rst > 2) || (downH != null && downH >= 2)) rstColor = C.amber;
        else if ((rst == null || rst === 0) && (downH == null || downH < 0.05)) rstColor = C.green;
      }
      const rstT = pwrR.addText("↻" + (rst != null ? Math.round(rst) : "—") + downTxt);
      rstT.font = Font.semiboldSystemFont(10.5);
      rstT.textColor = rstColor;
      rstT.lineLimit = 1;
      rstT.minimumScaleFactor = 0.55;
      tile.addSpacer(1);

      // Line 4: Mined $/day on left, daily kWh & SDG&E cost on right
      const botR = tile.addStack();
      botR.layoutHorizontally();
      botR.centerAlignContent();
      const mined = num(d.daily_usd);
      // The Yurt line also carries the battery %, so it drops the word "Mined" to fit "🔋100%".
      const ySocShown = r.key === "yurt" && !!bankSocText(data.yurt_soc_est_pct);
      const minedT = botR.addText((ySocShown ? "" : "Mined ") + (mined != null ? "$" + Math.round(mined) : "n/a"));
      minedT.font = Font.semiboldSystemFont(10.5);
      minedT.textColor = C.green;
      minedT.lineLimit = 1;
      minedT.minimumScaleFactor = 0.75;
      // Hot Water Shed (Yurt) charge %, right after the mined amount.
      if (r.key === "yurt") {
        const ySocTxt = bankSocText(data.yurt_soc_est_pct);
        if (ySocTxt) {
          botR.addSpacer(2);
          const ySocT = botR.addText("🔋" + ySocTxt);
          ySocT.font = Font.boldSystemFont(9);
          ySocT.textColor = C.blue;
          ySocT.lineLimit = 1;
          ySocT.minimumScaleFactor = 0.7;
        }
      }
      botR.addSpacer();
      // Per-rig mining power %, centered on the mined line so line 2 can show the full power limit.
      // While this rig is shut down, that slot shows the estimated $ lost since the shutdown
      // (feed field shutdown_lost_usd) instead of the 0% mining-power figure.
      const lostUsd = num(d.shutdown_lost_usd);
      const rigDown = d.online === false || (d.online === true && num(d.hashrate_ph) != null && num(d.hashrate_ph) <= 0.01);
      if (rigDown && lostUsd != null) {
        const lostT = botR.addText("-$" + lostUsd.toFixed(2));
        lostT.font = Font.semiboldSystemFont(9.5);
        lostT.textColor = C.amber;
        lostT.lineLimit = 1;
        lostT.minimumScaleFactor = 0.7;
        botR.addSpacer();
      } else if (rigPct != null) {
        const rpT = botR.addText(Math.round(rigPct) + "%");
        rpT.font = Font.semiboldSystemFont(9.5);
        rpT.textColor = rigPct >= 95 ? C.greenBright : (rigPct >= 60 ? C.text : C.amber);
        rpT.lineLimit = 1;
        rpT.minimumScaleFactor = 0.7;
        botR.addSpacer();
      }
      const dk = num(d.daily_kwh);
      const sc = num(d.sdge_daily_cost_usd);
      const kwhTxt = dk != null ? (dk >= 10 ? Math.round(dk) : dk.toFixed(1)) + "kWh" : "n/a";
      const costT = botR.addText(kwhTxt + "·" + (sc != null ? "$" + Math.round(sc) : "n/a"));
      costT.font = Font.semiboldSystemFont(10.5);
      costT.textColor = C.amber;
      costT.lineLimit = 1;
      costT.minimumScaleFactor = 0.75;
    }
  }

  w.addSpacer();

  // ---------- Farm Power & Economics strip ----------
  const econBar = w.addStack();
  econBar.url = HIVEOS_FARM_URL;
  econBar.layoutHorizontally();
  econBar.centerAlignContent();
  econBar.backgroundColor = new Color(C.card);
  econBar.cornerRadius = 8;
  econBar.setPadding(3, 10, 3, 10);

  const econLbl = econBar.addText("FARM");
  econLbl.font = Font.semiboldSystemFont(11);
  econLbl.textColor = C.muted;
  econBar.addSpacer(6);

  const farmKw = num(data.farm_power_kw);
  const used = num(data.farm_used_kwh);
  const minedUsd = num(data.daily_usd);
  const centsKwh = (minedUsd != null && used != null && used > 0) ? ((minedUsd / used) * 100) : null;
  const drawTxt = (farmKw != null ? farmKw.toFixed(1) + " kW" : "n/a") +
    " · " + (used != null ? Math.round(used) : "?") + " kWh";
  const drawT = econBar.addText(drawTxt);
  drawT.font = Font.semiboldSystemFont(11);
  drawT.textColor = C.bright;
  drawT.lineLimit = 1;
  drawT.minimumScaleFactor = 0.6;

  if (centsKwh != null) {
    const cSep = econBar.addText(" · ");
    cSep.font = Font.semiboldSystemFont(11);
    cSep.textColor = C.muted;
    const cT = econBar.addText(centsKwh.toFixed(1) + "¢/kWh");
    cT.font = Font.semiboldSystemFont(11);
    cT.textColor = C.green;
    cT.lineLimit = 1;
    cT.minimumScaleFactor = 0.6;
  }

  econBar.addSpacer();

  const sdgeUsd = num(data.sdge_daily_cost_usd);
  const minedBarT = econBar.addText("$" + (minedUsd != null ? Math.round(minedUsd) : "?"));
  minedBarT.font = Font.semiboldSystemFont(11);
  minedBarT.textColor = C.green;
  minedBarT.lineLimit = 1;
  minedBarT.minimumScaleFactor = 0.65;

  const sepT = econBar.addText(" vs ");
  sepT.font = Font.systemFont(11);
  sepT.textColor = C.muted;

  const sdgeBarT = econBar.addText("SDG&E $" + (sdgeUsd != null ? Math.round(sdgeUsd) : "?"));
  sdgeBarT.font = Font.semiboldSystemFont(11);
  sdgeBarT.textColor = C.amber;
  sdgeBarT.lineLimit = 1;
  sdgeBarT.minimumScaleFactor = 0.65;

  w.addSpacer(3);

  // ---------- PRL Network strip: hashrate, difficulty, 24h average pool luck ----------
  const netBar = w.addStack();
  netBar.layoutHorizontally();
  netBar.centerAlignContent();
  netBar.backgroundColor = new Color(C.card);
  netBar.cornerRadius = 8;
  netBar.setPadding(3, 5, 3, 5);

  const netLbl = netBar.addText("PRL NET");
  netLbl.font = Font.semiboldSystemFont(11);
  netLbl.textColor = C.muted;
  netBar.addSpacer(4);

  const netHr = data.prl_net_hashrate_text || "n/a";
  const netDiff = data.prl_net_difficulty_text || "n/a";
  const netEm = data.prl_daily_emission_text || "";
  const netMain = netBar.addText(netHr + " · " + netDiff + (netEm ? " · " + netEm : ""));
  netMain.font = Font.semiboldSystemFont(11.5);
  netMain.textColor = C.bright;
  netMain.lineLimit = 1;
  netMain.minimumScaleFactor = 0.65;

  const netEh = num(data.prl_net_hashrate_eh);
  const slicePct = (farmPh != null && farmPh > 0 && netEh != null && netEh > 0)
    ? ((farmPh / (netEh * 1000)) * 100) : null;
  if (slicePct != null) {
    const slSep = netBar.addText(" · ");
    slSep.font = Font.semiboldSystemFont(11.5);
    slSep.textColor = C.muted;
    const slT = netBar.addText(slicePct.toFixed(4) + "%");
    slT.font = Font.semiboldSystemFont(11.5);
    slT.textColor = prlSliceChange == null ? C.muted :
      (prlSliceChange > 2 ? C.greenBright : (prlSliceChange < -2 ? C.red : C.amber));
    slT.lineLimit = 1;
    slT.minimumScaleFactor = 0.65;
  }

  netBar.addSpacer(2);
  netBar.addSpacer();

  const luck = num(data.prl_luck_24h_pct);
  const luckColor = luck == null ? C.muted : (luck <= 100 ? C.green : (luck <= 125 ? C.amber : C.red));
  const luckT = netBar.addText("Luck " + (luck != null ? Math.round(luck) + "%" : "n/a"));
  luckT.font = Font.semiboldSystemFont(12);
  luckT.textColor = luckColor;
  luckT.lineLimit = 1;
  luckT.minimumScaleFactor = 0.75;

  w.addSpacer(3);

  // ---------- 24h Rig Downtime & Lost Earnings strip ----------
  const downBar = w.addStack();
  downBar.layoutHorizontally();
  downBar.centerAlignContent();
  downBar.backgroundColor = new Color(C.card);
  downBar.cornerRadius = 8;
  downBar.setPadding(3, 10, 3, 10);

  const downLbl = downBar.addText("24H DOWN");
  downLbl.font = Font.semiboldSystemFont(11);
  downLbl.textColor = C.muted;
  downBar.addSpacer(6);

  const dtH = num(data.downtime_24h_rig_hours);
  const upPct = num(data.uptime_24h_pct);
  const uptime = upPct != null ? upPct :
    (dtH != null ? Math.max(0, Math.min(100, 100 * (1 - dtH / 96))) : null);
  const dtColor = uptime == null ? C.muted :
    (uptime < 95 ? C.red : (uptime < 100 ? C.amber : C.green));
  downLbl.textColor = uptime == null ? C.muted : dtColor;
  // Don't round a partial uptime up to a higher threshold.
  const upShown = uptime == null ? null : Math.floor(uptime);
  let dtTxt = "n/a";
  if (dtH != null) {
    if (dtH === 0 && (uptime == null || uptime >= 100)) {
      dtTxt = "0h · 100% up";
    } else {
      dtTxt = dtH.toFixed(1) + " rig-hrs" + (upShown != null ? " · " + upShown + "% up" : "");
    }
  }
  const dtT = downBar.addText(dtTxt);
  dtT.font = Font.semiboldSystemFont(12);
  dtT.textColor = dtColor;
  dtT.lineLimit = 1;
  dtT.minimumScaleFactor = 0.72;

  downBar.addSpacer();

  const lostUsd = num(data.lost_24h_usd);
  const lostPrl = num(data.lost_24h_prl);
  const lostTxt = lostUsd == null ? "Lost n/a" :
    (lostUsd < 0.05 ? "Lost $0" : "Lost ~$" + lostUsd.toFixed(2) + (lostPrl != null && lostPrl > 0 ? " · " + lostPrl.toFixed(1) + " PRL" : ""));
  const lostT = downBar.addText(lostTxt);
  lostT.font = Font.semiboldSystemFont(12);
  lostT.textColor = lostUsd == null ? C.muted : (lostUsd < 0.05 ? C.green : (lostUsd <= 8 ? C.amber : C.red));
  lostT.lineLimit = 1;
  lostT.minimumScaleFactor = 0.72;

  w.addSpacer(3);

  // ---------- SafeTrade balances strip ----------
  // "$177.52 (+11.1%) · 53.3 PRL ($76.73) · 5.58 QTC ($100.79)". Dust NOID is shown only if
  // worth > $0.50, and the open-orders count only when > 0, so the line stays short.
  const st = data.safetrade && typeof data.safetrade === "object" ? data.safetrade : null;
  if (st && (num(st.total_usd_live) != null || num(st.total_usd) != null || num(st.pearl) != null)) {
    const balBar = w.addStack();
    balBar.layoutHorizontally();
    balBar.centerAlignContent();
    balBar.backgroundColor = new Color(C.card);
    balBar.cornerRadius = 8;
    balBar.setPadding(3, 10, 3, 10);
    // Tapping the balance row (BAL, PRL and QTC balances) opens SafeTrade, same link as the PRL price.
    balBar.url = SAFETRADE_PEARL_URL;

    const balLbl = balBar.addText("BAL");
    balLbl.font = Font.semiboldSystemFont(11);
    balLbl.textColor = C.muted;
    balBar.addSpacer(6);

    const stUsd = num(st.total_usd_live) != null ? num(st.total_usd_live) : num(st.total_usd);
    const stPnl = num(st.pnl_pct);
    const usdT = balBar.addText(stUsd != null ? "$" + stUsd.toFixed(2) : "n/a");
    usdT.font = Font.boldSystemFont(11.5);
    usdT.textColor = C.bright;
    usdT.lineLimit = 1;
    usdT.minimumScaleFactor = 0.6;

    if (stPnl != null) {
      const pnlT = balBar.addText(" (" + signed(stPnl, 1, "%") + ")");
      pnlT.font = Font.semiboldSystemFont(11.5);
      pnlT.textColor = stPnl > 0 ? C.green : (stPnl < 0 ? C.red : C.muted);
      pnlT.lineLimit = 1;
      pnlT.minimumScaleFactor = 0.6;
    }

    const stPearl = num(st.pearl);
    const stPearlUsd = num(st.pearl_usd_live);
    const stQtc = num(st.qtc);
    const stQtcUsd = num(st.qtc_usd_live);
    const qtcSym = st.qtc_symbol ? String(st.qtc_symbol) : "QTC";
    const coinParts = [];
    const pearlSell = prlPrice != null &&
      (sell || (sellTarget != null && sellTarget > 0 && prlPrice >= sellTarget));
    if (stPearl != null) {
      coinParts.push({
        text: " · " + stPearl.toFixed(1) + " PRL" + (stPearlUsd != null ? " ($" + stPearlUsd.toFixed(2) + ")" : ""),
        sell: pearlSell
      });
    }
    if (stQtc != null) {
      coinParts.push({
        text: " · " + stQtc.toFixed(2) + " " + qtcSym + (stQtcUsd != null ? " ($" + stQtcUsd.toFixed(2) + ")" : ""),
        sell: quantusSell
      });
    }
    let rest = "";
    const stNoid = num(st.noid);
    const noidUsd = num(st.noid_usd);
    if (stNoid != null && noidUsd != null && noidUsd > 0.5) rest += " · " + stNoid.toFixed(2) + " NOID";
    const orders = num(st.open_orders);
    if (orders != null && orders > 0) rest += " · " + Math.round(orders) + (orders === 1 ? " order" : " orders");
    if (rest) coinParts.push({ text: rest, sell: false });
    for (const part of coinParts) {
      const coinsT = balBar.addText(part.text);
      coinsT.font = part.sell ? Font.boldSystemFont(11.5) : Font.semiboldSystemFont(11.5);
      coinsT.textColor = part.sell ? C.greenBright : C.text;
      coinsT.lineLimit = 1;
      coinsT.minimumScaleFactor = 0.55;
    }
    balBar.addSpacer();

    w.addSpacer(3);
  }

// ---------- Footer: weather & power-save countdown ----------
  // Single footer row: weather (tap opens Apple Weather) | refresh buttons | power-save countdown.
  // The widget is full top to bottom, so no second row. Horizontal padding and gaps are
  // tightened slightly to leave the weather as much width as possible.
  const foot = w.addStack();
  foot.layoutHorizontally();
  foot.centerAlignContent();
  foot.backgroundColor = new Color(C.card);
  foot.cornerRadius = 10;
  foot.setPadding(4, 6, 4, 6);

  const wxRow = foot.addStack();
  wxRow.layoutHorizontally();
  wxRow.centerAlignContent();
  wxRow.url = APPLE_WEATHER_URL;

  const nowF = num(data.weather_now_f);
  const hiF = num(data.weather_hi_f);
  const loF = num(data.weather_lo_f);
  const sky = num(data.weather_sky_pct);
  const short = data.weather_short || "";
  const sl = short.toLowerCase();
  let icon = "🌤";
  if (sl.includes("thunder")) icon = "⛈";
  else if (sl.includes("snow")) icon = "🌨";
  else if (sl.includes("rain") || sl.includes("shower")) icon = "🌧";
  else if (sl.includes("fog")) icon = "🌫";
  else if (sl.includes("partly") || sl.includes("mostly sunny") || sl.includes("mostly clear")) icon = "🌤";
  else if (sl.includes("cloud") || sl.includes("overcast")) icon = "☁️";
  else if (data.weather_is_day === false) icon = "🌙";
  else if (sl.includes("sunny") || sl.includes("clear")) icon = "☀️";

  // Compact wording so the weather fits beside both refresh buttons and the countdown:
  // "☀️ 55° Sunny · H60°/L42° · 2% sky" (H = today's high, L = today's low, high first).
  let wx = icon + " " + (nowF != null ? Math.round(nowF) + "°" : "n/a");
  if (short) wx += " " + short;
  if (hiF != null || loF != null) {
    wx += " · H" + (hiF != null ? Math.round(hiF) + "°" : "?") + "/L" + (loF != null ? Math.round(loF) + "°" : "?");
  }
  if (sky != null) wx += " · " + Math.round(sky) + "% sky";

  const wxT = wxRow.addText(wx);
  wxT.font = Font.systemFont(12);
  wxT.textColor = C.text;
  wxT.lineLimit = 1;
  wxT.minimumScaleFactor = 0.5;

  foot.addSpacer();

  // Basic refresh: opens this script through the same scriptable:///run link style the
  // alert bar uses, reloads the published feed and public prices, no AI credits.
  {
    const refreshSlot = foot.addStack();
    refreshSlot.layoutHorizontally();
    refreshSlot.centerAlignContent();
    refreshSlot.setPadding(2, 7, 2, 7);
    refreshSlot.backgroundColor = new Color("#1F3A5F");
    refreshSlot.cornerRadius = 7;
    const rt = refreshSlot.addText("↻");
    rt.font = Font.boldSystemFont(16);
    rt.textColor = new Color("#79C0FF");
    rt.lineLimit = 1;
    refreshSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + REFRESH_ACTION_ID;
  }

  foot.addSpacer(4);

  // Full refresh: asks Oakley (webhook) to check everything and publish. Uses AI credits.
  {
    const fullSlot = foot.addStack();
    fullSlot.layoutHorizontally();
    fullSlot.centerAlignContent();
    fullSlot.setPadding(2, 6, 2, 6);
    fullSlot.backgroundColor = new Color("#4A3410");
    fullSlot.cornerRadius = 7;
    const ft = fullSlot.addText("AI↻");
    ft.font = Font.boldSystemFont(13);
    ft.textColor = new Color("#FFC857");
    ft.lineLimit = 1;
    fullSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + FULL_REFRESH_KIND;
  }

  foot.addSpacer(4);

  foot.addSpacer();

  // Bottom-right: live countdown until power-save should start ahead of the
  // next cloudy/rainy day (5:00 PM PT the evening before). Computed from
  // power_save_start_iso on every refresh so it ticks down between feed pushes.
  const ps = powerSaveDisplay(data);
  // Same green leaf as the header while eco mode is active; otherwise keep the usual symbol.
  let psShown = ps.text;
  if (data.eco_mode === true && psShown.indexOf("⚡") === 0) {
    psShown = "🍃" + psShown.slice(1).replace(/^️/, "");
  }
  const saveStack = foot.addStack();
  saveStack.layoutHorizontally();
  saveStack.centerAlignContent();
  // Tap only this countdown, including "Save NOW", to confirm power save.
  saveStack.url = powerSaveTapUrl(ps.text);
  const tgt = saveStack.addText(psShown);
  tgt.font = Font.semiboldSystemFont(12);
  tgt.textColor = ps.color;
  tgt.lineLimit = 1;
  tgt.minimumScaleFactor = 0.7;
}

if (config.runsInWidget) {
  Script.setWidget(w);
} else {
  await w.presentLarge();
  await alertManualSetupPrompt();
}

}
}
Script.complete();
