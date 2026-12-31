/* Qashqai Tempo — ES5 / QtWebKit 4.7. Dados via qashqai-proxy (open-meteo). */
(function () {
  "use strict";
  var PROXY = "http://127.0.0.1:8099";
  var DEF = { lat: 38.7257, lon: -9.15, name: "Lisboa" };

  var statusEl = document.getElementById("status");
  function setStatus(s) { statusEl.innerHTML = s; }

  // WMO weather codes -> {emoji, texto PT}
  function wx(code) {
    var m = {
      0: ["\u2600\uFE0F", "Céu limpo"],
      1: ["\uD83C\uDF24\uFE0F", "Pouco nublado"],
      2: ["\u26C5", "Parcialmente nublado"],
      3: ["\u2601\uFE0F", "Encoberto"],
      45: ["\uD83C\uDF2B\uFE0F", "Nevoeiro"], 48: ["\uD83C\uDF2B\uFE0F", "Nevoeiro gelado"],
      51: ["\uD83C\uDF26\uFE0F", "Chuviscos fracos"], 53: ["\uD83C\uDF26\uFE0F", "Chuviscos"], 55: ["\uD83C\uDF26\uFE0F", "Chuviscos fortes"],
      61: ["\uD83C\uDF27\uFE0F", "Chuva fraca"], 63: ["\uD83C\uDF27\uFE0F", "Chuva"], 65: ["\uD83C\uDF27\uFE0F", "Chuva forte"],
      66: ["\uD83C\uDF27\uFE0F", "Chuva gelada"], 67: ["\uD83C\uDF27\uFE0F", "Chuva gelada forte"],
      71: ["\u2744\uFE0F", "Neve fraca"], 73: ["\u2744\uFE0F", "Neve"], 75: ["\u2744\uFE0F", "Neve forte"],
      77: ["\u2744\uFE0F", "Grãos de neve"],
      80: ["\uD83C\uDF26\uFE0F", "Aguaceiros fracos"], 81: ["\uD83C\uDF26\uFE0F", "Aguaceiros"], 82: ["\u26C8\uFE0F", "Aguaceiros fortes"],
      85: ["\uD83C\uDF28\uFE0F", "Aguaceiros de neve"], 86: ["\uD83C\uDF28\uFE0F", "Aguaceiros de neve fortes"],
      95: ["\u26C8\uFE0F", "Trovoada"], 96: ["\u26C8\uFE0F", "Trovoada c/ granizo"], 99: ["\u26C8\uFE0F", "Trovoada forte c/ granizo"]
    };
    return m[code] || ["\u2753", "—"];
  }
  var DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

  function getJSON(url, cb) {
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 300) { try { cb(null, JSON.parse(x.responseText)); } catch (e) { cb(e); } }
      else cb(new Error("HTTP " + x.status));
    };
    x.send();
  }

  function load(lat, lon, name) {
    document.getElementById("place").innerHTML = name || "";
    setStatus("a carregar tempo...");
    var url = PROXY + "/w/v1/forecast?latitude=" + lat + "&longitude=" + lon +
      "&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m,apparent_temperature" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
      "&timezone=auto&forecast_days=7";
    getJSON(url, function (err, d) {
      if (err) { setStatus("erro: " + err.message); return; }
      renderCurrent(d.current);
      renderDaily(d.daily);
      setStatus("atualizado " + new Date().toLocaleTimeString());
    });
  }

  function renderCurrent(c) {
    if (!c) return;
    var w = wx(c.weather_code);
    document.getElementById("cicon").innerHTML = w[0];
    document.getElementById("ctemp").innerHTML = Math.round(c.temperature_2m) + "\u00B0";
    document.getElementById("cwx").innerHTML = w[1];
    document.getElementById("cmeta").innerHTML =
      "Sensação " + Math.round(c.apparent_temperature) + "\u00B0 \u00B7 " +
      "Humidade " + c.relative_humidity_2m + "% \u00B7 " +
      "Vento " + Math.round(c.wind_speed_10m) + " km/h";
  }

  function renderDaily(dd) {
    if (!dd || !dd.time) return;
    var host = document.getElementById("daily");
    host.innerHTML = "";
    for (var i = 0; i < dd.time.length && i < 7; i++) {
      var dt = new Date(dd.time[i] + "T00:00:00");
      var w = wx(dd.weather_code[i]);
      var div = document.createElement("div");
      div.className = "day";
      div.innerHTML =
        '<div class="dn">' + DOW[dt.getDay()] + '</div>' +
        '<div class="di">' + w[0] + '</div>' +
        '<div class="dmax">' + Math.round(dd.temperature_2m_max[i]) + '\u00B0</div>' +
        '<div class="dmin">' + Math.round(dd.temperature_2m_min[i]) + '\u00B0</div>';
      host.appendChild(div);
    }
  }

  function search() {
    var q = document.getElementById("q").value;
    if (!q) return;
    setStatus("a procurar cidade...");
    getJSON(PROXY + "/geo/v1/search?count=1&language=pt&name=" + encodeURIComponent(q), function (err, data) {
      if (err || !data.results || !data.results.length) { setStatus("cidade não encontrada"); return; }
      var r = data.results[0];
      load(r.latitude, r.longitude, r.name);
    });
  }

  function tryGps() {
    setStatus("GPS: a tentar ponte...");
    if (!window.io) { setStatus("GPS indisponível"); return; }
    try {
      var s = window.io.connect("http://127.0.0.1:8090");
      s.on("aqNavInfoStatus", onPos); s.on("NavInfoData", onPos);
      s.emit("LocationEvent", JSON.stringify({ locationType: 0 }));
    } catch (e) { setStatus("GPS erro: " + e.message); }
  }
  function onPos(d) {
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return; } }
    var S = 11930464.711111;
    var lat = (parseInt(d.s32Latitude, 10) - 0.5) / S, lon = (parseInt(d.s32Longitude, 10) - 0.5) / S;
    if (!lat && !lon) { setStatus("GPS sem fixo"); return; }
    load(lat, lon, "Aqui");
  }

  document.getElementById("go").onclick = search;
  document.getElementById("q").onkeyup = function (e) { if (e.keyCode === 13) search(); };
  document.getElementById("gps").onclick = tryGps;

  load(DEF.lat, DEF.lon, DEF.name); // arranque: Lisboa
})();
