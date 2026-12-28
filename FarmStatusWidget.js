[... earlier output omitted: 4773 lines, 207338 characters dropped from the start ...]
    voltColor: voltColor(wv, 50.5, 49.5),
    soc: data.wildcat_soc_est_pct,
    socColor: bankMorningColor(data, "wildcat"),
    pvToday: wcPvToday,
    kwhText: wcKwh != null ? wcKwh.toFixed(1) + " kWh" : "n/a"
  });

  const prRunOld = batterySlotDisplay(data, "printroom", runtimeDisplay(data.printroom_hours_to_cutoff, data.printroom_cutoff_eta_pt, "47.5V"));
  const prRun = bankRateDisplay(data, "printroom");
  const pv = num(data.printroom_v_num) ?? num(data.printroom_v);
  const prRig = rigs.printroom || {};
  const prKwh = num(prRig.daily_kwh);
  const prIn = num(prRig.intake_c);
  addBankCard({
    label: "PRINT",
    switchSymbol: xferLiveOn ? "xfer-in" : null,
    labelColor: bankModeLabelColor(data, "printroom"),
    intake: prIn,
    run: prRun,
    oldRunText: prRunOld.text,
    chargeBank: "printroom",
    volts: pv,
    // Print Room voltage is a PSU input reading that stops updating while the rig is
    // powered off. A "+" from an old 0.1V bounce is not charging, so hide the trend
    // while Print Room is off or the Power Station bank is discharging.
    trend: printTrendDisplay(data, trends.p),
    voltColor: voltColor(pv, 49.5, 48.5),
    soc: data.printroom_soc_est_pct,
    socColor: bankMorningColor(data, "printroom"),
    pvToday: num(data.printroom_pv_today_kwh),
    kwhText: prKwh != null ? prKwh.toFixed(1) + " kWh/24h" : "n/a"
  });

  // Water Heater Shed (Yurt). Voltage is the latest shunt reading, with no trend.
  // Its overnight countdown runs to empty (the shunt "remaining" time), not to a voltage cutoff.
  const yurtRig = rigs.yurt || {};
  const yKwh = num(yurtRig.daily_kwh);
  const yIn = num(data.yurt_intake_c) ?? num(yurtRig.intake_c);
  const yv = num(data.yurt_shunt_v);
  const yHours = num(data.yurt_hours_to_cutoff);
  let yNight;
  if (yHours == null) yNight = { text: "", color: C.dim, estimated: false };
  else {
    let yc = C.blue;
    if (yHours <= 1.5) yc = C.red;
    else if (yHours <= 3) yc = C.amber;
    yNight = { text: "~" + yHours.toFixed(1) + "h to empty", color: yc, estimated: true };
  }
  const yRunOld = batterySlotDisplay(data, "yurt", yNight);
  const yRun = bankRateDisplay(data, "yurt");
  addBankCard({
    label: "YURT",
    switchSymbol: h2oLiveOn ? "h2o" : null,
    labelColor: bankModeLabelColor(data, "yurt"),
    intake: yIn,
    run: yRun,
    chargeBank: null,
    volts: yv,
    trend: "",
    voltColor: yv == null ? C.muted : (yv < 36 ? C.amber : C.green),
    soc: data.yurt_soc_est_pct,
    socColor: bankMorningColor(data, "yurt"),
    pvToday: num(data.yurt_pv_today_kwh),
    kwhText: yKwh != null ? yKwh.toFixed(1) + " kWh" : "n/a"
  });

  w.addSpacer();

  // ---------- Steve Market Action strip (summary stays on one line) ----------
  if (data.steve_summary || data.steve_stance) {
    const stPending = steveTradePending(data);
    const stVideoUrl = steveLatestVideoUrl(data);
    const stBar = w.addStack();
    // Pending approval: the Steve bar opens Steve's chat. Otherwise it keeps opening the latest video.
    stBar.url = stPending ? steveChatUrl() : stVideoUrl;
    stBar.layoutVertically();
    stBar.backgroundColor = new Color(C.card);
    stBar.cornerRadius = 8;
    stBar.setPadding(3, 10, 3, 10);
    if (stPending) {
      stBar.borderWidth = 1.5;
      stBar.borderColor = new Color("#FFB800");
    }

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
    if (stPending) {
      stTop.addSpacer(6);
      const badge = stTop.addStack();
      badge.layoutHorizontally();
      badge.centerAlignContent();
      badge.url = steveChatUrl();
      const bi = badge.addImage(steveTradeApprovalIcon());
      bi.imageSize = new Size(52, 17);
    }
    stTop.addSpacer();
    const stAge = steveVideoAgeText(data);
    if (stAge) {
      let ageHost = stTop;
      if (stPending) {
        // Own tap target so the video age still opens the latest video while a trade is waiting.
        ageHost = stTop.addStack();
        ageHost.layoutHorizontally();
        ageHost.centerAlignContent();
        ageHost.url = stVideoUrl;
      }
      const stAgeT = ageHost.addText(stAge);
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
      // One line: shrink slightly instead of wrapping a short leftover such as "to BTC".
      stSum.lineLimit = 1;
      stSum.minimumScaleFactor = 0.7;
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
      if (modeSym === HEAT_WAVES) {
        addHeatWavesIcon(topR, 13);
        topR.addSpacer(1);
      } else if (modeSym === SINGLE_LEAF) {
        addSingleLeafIcon(topR, 13);
        topR.addSpacer(1);
      } else if (modeSym) {
        const symT = topR.addText(modeSym);
        symT.font = Font.systemFont(10);
        symT.lineLimit = 1;
      }
      const nameT = topR.addText(r.name + hot);
      nameT.font = Font.semiboldSystemFont(12);
      // Label color follows this rig's header mode symbol (same logic as rigStatusSymbols).
      nameT.textColor = rigModeLabelColor(rigModeSymbols[r.key]);
      nameT.lineLimit = 1;
      nameT.minimumScaleFactor = 0.6;
      // Mining power % (card limits vs 250W) sits right after the rig title (Dec 28, 2026).
      // Hidden for Print Room while it is powered down, so PRINT G2 stays clean.
      const titlePct = rigMiningPowerPct(r.key, d);
      if (titlePct != null && !stormDownEarlyFlag(r.key, d)) {
        topR.addSpacer(2);
        const tpT = topR.addText(Math.round(titlePct) + "%");
        tpT.font = Font.semiboldSystemFont(9);
        tpT.textColor = C.muted;
        tpT.lineLimit = 1;
        tpT.minimumScaleFactor = 0.6;
      }
      topR.addSpacer();
      const thPerW = rigThPerW[r.key];
      if (thPerW != null) {
        // Keep a gap between the title percentage and the efficiency label.
        if (titlePct != null && !stormDownEarlyFlag(r.key, d)) topR.addSpacer(2);
        const isBestEff = bestThPerW != null && Math.abs(thPerW - bestThPerW) < 0.005;
        // Compact "T/W" (Dec 28, 2026) so the efficiency never truncates to "0.83 T...".
        const effT = topR.addText(thPerW.toFixed(2) + " T/W");
        effT.font = isBestEff ? Font.semiboldSystemFont(9.5) : Font.mediumSystemFont(9.5);
        effT.textColor = isBestEff ? C.green : C.text;
        effT.lineLimit = 1;
        effT.minimumScaleFactor = 0.6;
        topR.addSpacer(2);
      }
      // Print Room storm tally. While the rig is powered down, the stale temperature
      // is replaced by the offline time, and the inactive power/fan readings are
      // replaced by the cumulative storm loss in dollars and PRL.
      const stormUsdEarly = r.key === "printroom" ? num(d.storm_lost_usd) : null;
      const stormPrlEarly = r.key === "printroom" ? num(d.storm_lost_prl) : null;
      const rigDownEarly = d.online === false || (d.online === true && num(d.hashrate_ph) != null && num(d.hashrate_ph) <= 0.01);
      const stormDown = stormUsdEarly != null && stormUsdEarly > 0 && rigDownEarly;
      const rstEarly = num(d.restarts_24h);
      const downHEarly = num(d.downtime_24h_h);
      const downTxtEarly = downHEarly == null ? "" : (downHEarly < 0.05 ? " 0h" : " " + downHEarly.toFixed(1) + "h");
      if (stormDown) {
        let rstColorEarly = C.muted;
        if (rstEarly != null || downHEarly != null) {
          if ((rstEarly != null && rstEarly > 4) || (downHEarly != null && downHEarly >= 4)) rstColorEarly = C.red;
          else if ((rstEarly != null && rstEarly > 2) || (downHEarly != null && downHEarly >= 2)) rstColorEarly = C.amber;
          else if ((rstEarly == null || rstEarly === 0) && (downHEarly == null || downHEarly < 0.05)) rstColorEarly = C.green;
        }
        const offT = topR.addText("↻" + (rstEarly != null ? Math.round(rstEarly) : "—") + downTxtEarly);
        offT.font = Font.semiboldSystemFont(10.5);
        offT.textColor = rstColorEarly;
        offT.lineLimit = 1;
        offT.minimumScaleFactor = 0.7;
      } else {
        const tempT = topR.addText(temp != null ? Math.round(temp) + "°" : "n/a");
        tempT.font = Font.boldSystemFont(18);
        tempT.textColor = tempColor(temp);
        tempT.lineLimit = 1;
        tempT.minimumScaleFactor = 0.7;
      }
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
        // Heat-mode Yurt: power-limit text uses the same orange as the rig label.
        if (r.key === "yurt" && rigModeSymbols.yurt === HEAT_WAVES) plColor = new Color("#FF9F43");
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
      if (stormDown) {
        const prlBit = stormPrlEarly != null ? " · " + stormPrlEarly.toFixed(2) + " PRL" : "";
        const pwrT = pwrR.addText("Storm loss −$" + stormUsdEarly.toFixed(2) + prlBit);
        pwrT.font = Font.semiboldSystemFont(10.5);
        pwrT.textColor = C.amber;
        pwrT.lineLimit = 1;
        pwrT.minimumScaleFactor = 0.62;
      } else {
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
      if (!stormDown) {
      const rstT = pwrR.addText("↻" + (rst != null ? Math.round(rst) : "—") + downTxt);
      rstT.font = Font.semiboldSystemFont(10.5);
      rstT.textColor = rstColor;
      rstT.lineLimit = 1;
      rstT.minimumScaleFactor = 0.55;
      }
      }
      tile.addSpacer(1);

      // Line 4: Mined $/day on left, daily kWh & SDG&E cost on right
      const botR = tile.addStack();
      botR.layoutHorizontally();
      botR.centerAlignContent();
      const mined = num(d.daily_usd);
      const minedT = botR.addText("Mined " + (mined != null ? "$" + Math.round(mined) : "n/a"));
      minedT.font = Font.semiboldSystemFont(10.5);
      minedT.textColor = C.green;
      minedT.lineLimit = 1;
      minedT.minimumScaleFactor = 0.75;
      botR.addSpacer();
      // Bottom-middle slot: this rig's own 24h lost dollars (feed lost_24h_usd / lost_24h_cause),
      // computed with the same baseline and math as the 24H DOWN bar. Green for eco / heat /
      // intentional loss, red for an unintentional outage. The mining power % moved next to
      // the rig title.
      const rigLost = num(d.lost_24h_usd);
      if (rigLost != null) {
        const rigCause = String(d.lost_24h_cause || "");
        const rlT = botR.addText(rigLost < 0.05 ? "$0" : "−$" + rigLost.toFixed(2));
        rlT.font = Font.semiboldSystemFont(9.5);
        rlT.textColor = rigLost < 0.05 ? C.muted : (rigCause === "outage" ? new Color("#FF6B63") : new Color("#52D681"));
        rlT.lineLimit = 1;
        rlT.minimumScaleFactor = 0.7;
      }
      botR.addSpacer();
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
  const luckT = netBar.addText("🎲 " + (luck != null ? Math.round(luck) + "%" : "n/a"));
  luckT.font = Font.semiboldSystemFont(12);
  luckT.textColor = luckColor;
  luckT.lineLimit = 1;
  luckT.minimumScaleFactor = 0.75;

  w.addSpacer(3);

// "Lost" drawn inside the symbol that explains the 24h loss (Dec 28, 2026).
// eco: horizontal green leaf (pointed tip on the right, small stem on the left), dark
//      translucent green fill with a bright eco-green outline.
// outage: red octagonal alert badge, dark translucent red fill with a bright red outline.
// Retina-scale DrawContext image; "Lost" is bold white and centered inside the shape.
function lostCauseIcon(cause) {
  const dc = new DrawContext();
  const outage = cause === "outage";
  const W = outage ? 124 : 150, H = 64;
  dc.size = new Size(W, H);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const outline = new Color(outage ? "#FF6B63" : "#52D681");
  const fill = new Color(outage ? "#5C1A1B" : "#143D2B", 0.95);
  const shape = new Path();
  if (outage) {
    // Octagonal alert badge, wide enough for the word.
    const x0 = 3, y0 = 3, x1 = W - 3, y1 = H - 3, c = 19;
    const pts = [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
    shape.move(new Point(pts[0][0], pts[0][1]));
    for (let i = 1; i < pts.length; i++) shape.addLine(new Point(pts[i][0], pts[i][1]));
    shape.closeSubpath();
  } else {
    // Horizontal leaf: rounded base at the left with a small stem, pointed tip at the right.
    shape.move(new Point(20, 8));
    shape.addCurve(new Point(W - 3, 32), new Point(70, 2), new Point(118, 8));
    shape.addCurve(new Point(20, 56), new Point(118, 56), new Point(70, 62));
    shape.addCurve(new Point(20, 8), new Point(4, 50), new Point(4, 14));
    shape.closeSubpath();
  }
  dc.setFillColor(fill);
  dc.addPath(shape);
  dc.fillPath();
  dc.setStrokeColor(outline);
  dc.setLineWidth(5);
  dc.addPath(shape);
  dc.strokePath();
  if (!outage) {
    // Small stem from the rounded base toward the lower left.
    const stem = new Path();
    stem.move(new Point(1, 62));
    stem.addLine(new Point(7, 54));
    stem.addLine(new Point(16, 44));
    stem.addLine(new Point(21, 49));
    stem.addLine(new Point(11, 58));
    stem.closeSubpath();
    dc.setFillColor(outline);
    dc.addPath(stem);
    dc.fillPath();
    // Short center vein.
    const vein = new Path();
    vein.move(new Point(30, 33));
    vein.addLine(new Point(62, 32));
    vein.addLine(new Point(62, 35));
    vein.addLine(new Point(30, 36));
    vein.closeSubpath();
    dc.setFillColor(new Color("#52D681", 0.55));
    dc.addPath(vein);
    dc.fillPath();
  }
  const fs = 36;
  dc.setFont(Font.boldSystemFont(fs));
  dc.setTextColor(Color.white());
  dc.setTextAlignedCenter();
  const cx = outage ? W / 2 : 80;
  dc.drawTextInRect("Lost", new Rect(cx - 50, H / 2 - fs * 0.62, 100, fs * 1.3));
  return dc.getImage();
}

// Cause of the 24h loss: feed field downtime_24h_cause ("eco" | "outage" | "none").
// Older feeds without it: outage if a rig is unintentionally offline, otherwise eco when
// eco mode, Yurt heat mode, an intentional stop, or reduced card limits are in effect.
function downtime24hCause(data) {
  const fed = String((data && data.downtime_24h_cause) || "").toLowerCase();
  if (fed === "eco" || fed === "outage" || fed === "none") return fed;
  const rigs = (data && data.rigs) || {};
  const unexpected = Array.isArray(data && data.unexpected_offline_rigs) ? data.unexpected_offline_rigs : [];
  const unintentional = FARM_RIG_KEYS.some(k => {
    const d = rigs[k] || {};
    if (d.online !== false) return false;
    if (typeof rigIntentionalOff === "function" && rigIntentionalOff(data, k)) return false;
    return d.stop_kind === "unexpected" || unexpected.indexOf(k) >= 0 || d.stop_kind == null;
  });
  if (unintentional) return "outage";
  if (data && (data.eco_mode === true || data.yurt_heat_mode === true)) return "eco";
  if (Array.isArray(data && data.intentional_stopped_rigs) && data.intentional_stopped_rigs.length) return "eco";
  const reduced = FARM_RIG_KEYS.some(k => {
    const d = rigs[k] || {};
    if (d.online !== true) return false;
    const lim = (Array.isArray(d.power_limits_w) ? d.power_limits_w : []).map(num).filter(x => x != null && x > 0).sort((a, b) => a - b);
    return lim.length && lim[Math.floor(lim.length / 2)] < 250;
  });
  return reduced ? "eco" : "none";
}

  // ---------- 24h Rig Downtime & Lost Earnings strip ----------
  const downBar = w.addStack();
  downBar.layoutHorizontally();
  downBar.centerAlignContent();
  downBar.backgroundColor = new Color(C.card);
  downBar.cornerRadius = 8;
  downBar.setPadding(3, 6, 3, 6);

  const downLbl = downBar.addText("24H DOWN");
  downLbl.font = Font.semiboldSystemFont(10.5);
  downLbl.textColor = C.muted;
  downBar.addSpacer(4);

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
  dtT.font = Font.semiboldSystemFont(11);
  dtT.textColor = dtColor;
  dtT.lineLimit = 1;
  dtT.minimumScaleFactor = 0.6;

  downBar.addSpacer();

  const lostUsd = num(data.lost_24h_usd);
  const lostPrl = num(data.lost_24h_prl);
  const lostCause = downtime24hCause(data);
  let lostIconShown = false;
  if ((lostCause === "eco" || lostCause === "outage") && typeof DrawContext === "function") {
    try {
      const li = downBar.addImage(lostCauseIcon(lostCause));
      li.imageSize = lostCause === "outage" ? new Size(32, 16) : new Size(34, 16);
      li.imageOpacity = 1;
      lostIconShown = true;
      downBar.addSpacer(3);
    } catch (e) { lostIconShown = false; }
  }
  const lostWord = lostIconShown ? "" : "Lost ";
  const lostTxt = lostUsd == null ? lostWord + "n/a" :
    (lostUsd < 0.05 ? lostWord + "$0" : lostWord + "~$" + lostUsd.toFixed(2) + (lostPrl != null && lostPrl > 0 ? " · " + lostPrl.toFixed(1) + " PRL" : ""));
  const lostT = downBar.addText(lostTxt);
  lostT.font = Font.semiboldSystemFont(11);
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


function ptYmd(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function daysBetweenYmd(a, b) {
  const da = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const db = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((db - da) / 86400000);
}
function currentLooksCloudy(data) {
  const sl = String(data.weather_short || "").toLowerCase();
  if (/partly|mostly sunny|mostly clear/.test(sl)) return false;
  if (/rain|shower|thunder|drizzle|storm|overcast|cloud/.test(sl)) return true;
  const skyNow = num(data.weather_sky_pct);
  return skyNow != null && skyNow >= 70 && !/sunny|clear/.test(sl);
}
function feedNextCloudDay(data) {
  const v = data && data.next_cloud_day;
  return (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : null;
}
// A day counts as clouds for the countdown when the plan calls it cloudy, or
// when it is a partly day that still cuts solar enough to matter for energy
// saving. The feed's next_cloud_day is that energy-saving cloud day (it already
// flags a mostly-cloudy morning even if the day class stays "partly").
// Light partly days (low sky cover, yield close to clear) do not count.
function dayCountsAsEnergyCloud(d, nextCloud) {
  if (!d || !d.date) return false;
  if (d.class === "cloudy") return true;
  if (d.class === "clear") return false;
  if (nextCloud && d.date === nextCloud) return true;
  const sky = num(d.sky);
  const yld = num(d.yield);
  return d.class === "partly" && sky != null && sky >= 55 && (yld == null || yld < 0.82);
}
// Days until the next cloudy stretch that matters for energy saving, and days
// until the sunny (clear) day that ends that stretch. Uses weather_plan_schedule
// plus next_cloud_day, so a partly day with real clouds is not skipped.
function energyWeatherCountdown(data) {
  const dash = "—";
  const sched = Array.isArray(data.weather_plan_schedule) ? data.weather_plan_schedule.filter(d => d && d.date) : [];
  const nextCloud = feedNextCloudDay(data);
  if (!sched.length && !nextCloud) return { cloud: dash, sun: dash };
  const today = ptYmd(new Date());
  const rows = sched.slice().sort((a, b) => a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
  const future = rows.filter(d => d.date >= today);
  const todayRow = rows.find(d => d.date === today) || null;
  let inClouds = false;
  if (todayRow) inClouds = dayCountsAsEnergyCloud(todayRow, nextCloud);
  else if (nextCloud === today) inClouds = true;
  else {
    const next = future[0];
    if (next && next.class === "cloudy" && currentLooksCloudy(data)) inClouds = true;
  }
  let cloudStart = null;
  let cloudDays = null;
  if (inClouds) {
    cloudStart = today;
    cloudDays = 0;
  } else {
    const firstCloud = future.find(d => dayCountsAsEnergyCloud(d, nextCloud));
    if (firstCloud) {
      cloudStart = firstCloud.date;
      cloudDays = Math.max(0, daysBetweenYmd(today, firstCloud.date));
    } else if (nextCloud && nextCloud >= today) {
      const ncRow = rows.find(d => d.date === nextCloud);
      if (!ncRow || ncRow.class !== "clear") {
        cloudStart = nextCloud;
        cloudDays = Math.max(0, daysBetweenYmd(today, nextCloud));
      }
    }
  }
  let sunDays = null;
  if (cloudStart) {
    const sun = rows.find(d => d.date > cloudStart && d.class === "clear");
    if (sun) sunDays = Math.max(0, daysBetweenYmd(today, sun.date));
  } else if ((todayRow && todayRow.class === "clear") || (!todayRow && /clear|sunny/.test(String(data.weather_short || "").toLowerCase()) && !/partly|mostly|cloud/.test(String(data.weather_short || "").toLowerCase()))) {
    sunDays = 0;
  } else {
    const sun = future.find(d => d.class === "clear");
    if (sun) sunDays = Math.max(0, daysBetweenYmd(today, sun.date));
  }
  const fmt = (n) => n == null ? dash : (String(n) + "d");
  return { cloud: fmt(cloudDays), sun: fmt(sunDays) };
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

  // Bottom-left weather: days until the upcoming cloudy stretch, and days until
  // the sunny day that ends it. Cloud and sun symbols only, no extra words.
  const wxCount = energyWeatherCountdown(data);
  let wx = "☁️ " + wxCount.cloud + "  ☀️ " + wxCount.sun;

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

  foot.addSpacer(3);

  // Shunt camera check: asks Oakley (webhook) to read the Nest shunt cameras and publish
  // the battery readings. Read-only. Same link style as the AI button.
  {
    const camSlot = foot.addStack();
    camSlot.layoutHorizontally();
    camSlot.centerAlignContent();
    camSlot.setPadding(2, 4, 2, 4);
    camSlot.backgroundColor = new Color("#143A3A");
    camSlot.cornerRadius = 7;
    addCameraIcon(camSlot, 15);
    camSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + SHUNT_CAMERA_KIND;
  }

  foot.addSpacer(3);

  // Power Transfer: opens a confirmation in this script. Color is the recommendation
  // from feed power_transfer.state: green = good time to run it, red = should be off,
  // slate = standby. Older feeds used "on"/"off" for the same colors.
  {
    const pt = (data.power_transfer && typeof data.power_transfer === "object") ? data.power_transfer : {};
    const ptState = (pt.state === "green" || pt.state === "on") ? "green" : ((pt.state === "red" || pt.state === "off") ? "red" : "neutral");
    const ptFg = ptState === "green" ? "#3DDC6E" : (ptState === "red" ? "#FF5A52" : "#8B949E");
    const ptBg = ptState === "green" ? "#123D22" : (ptState === "red" ? "#4A1717" : "#262C36");
    const xferSlot = foot.addStack();
    xferSlot.layoutHorizontally();
    xferSlot.centerAlignContent();
    xferSlot.setPadding(2, 5, 2, 5);
    xferSlot.backgroundColor = new Color(ptBg);
    xferSlot.cornerRadius = 7;
    // Switch actually ON: bright cyan outline, recommendation color of the icon unchanged.
    if (pt.is_on === true) {
      xferSlot.borderWidth = 1.5;
      xferSlot.borderColor = new Color("#3DF0FF");
    }
    addPowerTransferIcon(xferSlot, 16, ptFg);
    xferSlot.url = "scriptable:///run/" + encodeURIComponent(alertThisScriptName()) + "?v=1&kind=" + POWER_TRANSFER_KIND;
  }

  foot.addSpacer(3);

  foot.addSpacer();

  // Bottom-right: live countdown until power-save should start ahead of the
  // next cloudy/rainy day (5:00 PM PT the evening before). Computed from
  // power_save_start_iso on every refresh so it ticks down between feed pushes.
  const ps = powerSaveDisplay(data);
  // Same green leaf as the header while eco mode is active; otherwise keep the usual symbol.
  let psShown = ps.text;
  let psLeaf = false;
  // 14-day weather plan: show OK when the rigs are already at the planned settings
  // and no forecast stop is due right now. The bolt stays in ps.text so the eco leaf
  // and the eco color of the top-bar power percentage are unchanged.
  const planLabel = forecastButtonLabel(data);
  if (planLabel && psShown.indexOf("⚡") === 0) {
    psShown = "\u26a1 " + planLabel;
  }
  if (data.eco_mode === true && psShown.indexOf("⚡") === 0) {
    psShown = psShown.slice(1).replace(/^️/, "").replace(/^️/, "");
    psLeaf = true;
  }
  const saveStack = foot.addStack();
  saveStack.layoutHorizontally();
  saveStack.centerAlignContent();
  // Tap only this countdown, including "Save NOW", to confirm power save.
  saveStack.url = powerSaveTapUrl(ps.text);
  if (psLeaf) {
    addSingleLeafIcon(saveStack, 14);
    saveStack.addSpacer(2);
  }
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
