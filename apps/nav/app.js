/* Qashqai Nav — app de navegação (QtWebKit 4.7 / ES5).
 * Fala com o qashqai-proxy em 127.0.0.1:8099 (TLS moderno terminado lá).
 *   tiles:   /tiles/{z}/{x}/{y}.png   (OpenStreetMap)
 *   geo:     /geo/v1/search?name=...  (open-meteo geocoding)
 *   rota:    /osrm/route/v1/driving/{lon},{lat};{lon},{lat}?steps=true
 * Guia curva-a-curva no ecrã central (seta + distância + voz best-effort).
 */
(function () {
  "use strict";
  var PROXY = "http://127.0.0.1:8099";
  var DEFAULT = [38.7257, -9.15]; // Lisboa, fallback até haver GPS

  var statusEl = document.getElementById("status");
  var perfEl = document.getElementById("perf");
  function setStatus(s) { statusEl.innerHTML = s; }

  // ---- mapa ----
  var map = L.map("map", { zoomControl: false, attributionControl: false })
             .setView(DEFAULT, 14);

  var tilesLoaded = 0, tilesErr = 0, tLoadStart = 0;
  var layer = L.tileLayer(PROXY + "/tiles/{z}/{x}/{y}.png", {
    maxZoom: 18, minZoom: 3, crossOrigin: true, updateWhenIdle: true
  });
  layer.on("loading", function () { tLoadStart = +new Date(); });
  layer.on("tileload", function () { tilesLoaded++; });
  layer.on("tileerror", function () { tilesErr++; });
  layer.on("load", function () {
    var ms = tLoadStart ? (+new Date() - tLoadStart) : 0;
    setStatus("mapa ok · " + tilesLoaded + " tiles · " + ms + " ms" +
              (tilesErr ? (" · " + tilesErr + " erros") : ""));
  });
  layer.addTo(map);

  var carMarker = null, destMarker = null, routeLine = null;

  // ---- medidor de fluidez durante o arrasto (o GATE) ----
  var frames = 0, fpsStart = 0, moving = false;
  function tick() { if (moving) { frames++; requestAnimationFrame(tick); } }
  map.on("movestart", function () {
    moving = true; frames = 0; fpsStart = +new Date();
    if (window.requestAnimationFrame) requestAnimationFrame(tick);
  });
  map.on("moveend", function () {
    moving = false;
    var dt = (+new Date() - fpsStart) / 1000;
    if (dt > 0.2 && frames > 0) perfEl.innerHTML = Math.round(frames / dt) + " fps";
  });

  // ---- HTTP helper (XHR, sem fetch) ----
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

  // ---- pesquisa (geocoding) ----
  var resultsEl = document.getElementById("results");
  function search() {
    var q = document.getElementById("q").value;
    if (!q) return;
    setStatus("a procurar \"" + q + "\"...");
    resultsEl.innerHTML = "";
    getJSON(PROXY + "/geo/v1/search?count=5&language=pt&name=" + encodeURIComponent(q), function (err, data) {
      if (err) { setStatus("erro na pesquisa: " + err.message); return; }
      var rs = (data && data.results) || [];
      if (!rs.length) { setStatus("sem resultados"); return; }
      setStatus(rs.length + " resultados");
      for (var i = 0; i < rs.length; i++) renderResult(rs[i]);
    });
  }
  function renderResult(r) {
    var div = document.createElement("div");
    div.className = "res";
    var adm = [r.admin1, r.country].filter(Boolean).join(", ");
    div.innerHTML = '<div class="nm">' + r.name + '</div><div class="ad">' + adm + "</div>";
    div.onclick = function () { chooseDest(r.latitude, r.longitude, r.name); };
    resultsEl.appendChild(div);
  }

  // ---- escolher destino + rota ----
  function chooseDest(lat, lon, name) {
    resultsEl.innerHTML = "";
    if (destMarker) map.removeLayer(destMarker);
    destMarker = L.marker([lat, lon]).addTo(map);
    var from = carMarker ? carMarker.getLatLng() : map.getCenter();
    routeTo(from.lat, from.lng, lat, lon, name);
  }
  function routeTo(flat, flon, tlat, tlon, name) {
    setStatus("a calcular rota para " + name + "...");
    var url = PROXY + "/osrm/route/v1/driving/" +
      flon + "," + flat + ";" + tlon + "," + tlat +
      "?overview=full&geometries=geojson&steps=true";
    getJSON(url, function (err, data) {
      if (err) { setStatus("erro na rota: " + err.message); return; }
      var rt = data && data.routes && data.routes[0];
      if (!rt) { setStatus("sem rota"); return; }
      drawRoute(rt);
      var km = (rt.distance / 1000).toFixed(1), min = Math.round(rt.duration / 60);
      var ri = document.getElementById("routeinfo");
      ri.style.display = "block";
      ri.innerHTML = "<b>" + name + "</b><br>" + km + " km · " + min + " min";
      startGuidance(rt);
      setStatus("rota pronta — toca na seta para simular");
    });
  }
  var routeCoords = []; // [ [lat,lon], ... ]
  function drawRoute(rt) {
    if (routeLine) map.removeLayer(routeLine);
    var cs = rt.geometry.coordinates; routeCoords = [];
    for (var i = 0; i < cs.length; i++) routeCoords.push([cs[i][1], cs[i][0]]);
    routeLine = L.polyline(routeCoords, { color: "#3af", weight: 6, opacity: 0.85 }).addTo(map);
    map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });
  }

  // ================= GUIA CURVA-A-CURVA =================
  var guideEl = document.getElementById("guide");
  var gicon = document.getElementById("gicon"), gdist = document.getElementById("gdist"),
      gstreet = document.getElementById("gstreet");
  var steps = [], stepIdx = 0, lastSpokenIdx = -1;

  // seta por tipo+modificador de manobra do OSRM
  function arrow(m) {
    var t = m.type, mod = m.modifier || "";
    if (t === "arrive") return "\uD83C\uDFC1";          // bandeira (chegada)
    if (t === "depart" || t === "continue") return "\u2191";
    if (t === "roundabout" || t === "rotary") return "\u21BB";
    if (t === "merge" || t === "fork" || t === "on ramp" || t === "off ramp")
      return mod.indexOf("left") >= 0 ? "\u2196" : (mod.indexOf("right") >= 0 ? "\u2197" : "\u2191");
    switch (mod) {
      case "left": return "\u2190";
      case "right": return "\u2192";
      case "slight left": return "\u2196";
      case "slight right": return "\u2197";
      case "sharp left": return "\u2199";
      case "sharp right": return "\u2198";
      case "straight": return "\u2191";
      case "uturn": return "\u21B6";
    }
    return "\u2191";
  }
  function phrase(m) {
    var mod = m.modifier || "";
    if (m.type === "arrive") return "Chegou ao destino";
    if (m.type === "depart") return "Siga em frente";
    if (m.type === "roundabout" || m.type === "rotary") return "Na rotunda, siga";
    var dir = { "left": "vire à esquerda", "right": "vire à direita",
      "slight left": "mantenha-se à esquerda", "slight right": "mantenha-se à direita",
      "sharp left": "vire acentuadamente à esquerda", "sharp right": "vire acentuadamente à direita",
      "straight": "siga em frente", "uturn": "inverta o sentido" };
    return dir[mod] || "siga em frente";
  }
  function startGuidance(rt) {
    steps = [];
    var legs = rt.legs || [];
    for (var l = 0; l < legs.length; l++) {
      var ss = legs[l].steps || [];
      for (var s = 0; s < ss.length; s++) steps.push(ss[s]);
    }
    stepIdx = 0; lastSpokenIdx = -1;
    guideEl.style.display = steps.length ? "block" : "none";
    renderStep();
  }
  function renderStep() {
    if (!steps.length || stepIdx >= steps.length) return;
    var st = steps[stepIdx], m = st.maneuver;
    gicon.innerHTML = arrow(m);
    gdist.innerHTML = fmtDist(st.distance);
    gstreet.innerHTML = st.name || phrase(m);
    if (stepIdx !== lastSpokenIdx) {
      lastSpokenIdx = stepIdx;
      speak(phrase(m) + (st.name ? (" para " + st.name) : ""));
    }
  }
  function fmtDist(mts) {
    if (mts >= 1000) return (mts / 1000).toFixed(1) + " km";
    return Math.round(mts / 10) * 10 + " m";
  }
  // distância (haversine) em metros
  function hav(a, b) {
    var R = 6371000, toR = Math.PI / 180;
    var dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
    var la1 = a[0] * toR, la2 = b[0] * toR;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function updateByPosition(lat, lon) {
    if (!steps.length || stepIdx >= steps.length) return;
    var m = steps[stepIdx].maneuver, loc = [m.location[1], m.location[0]];
    var d = hav([lat, lon], loc);
    gdist.innerHTML = fmtDist(d);
    if (d < 30) { // chegou ao ponto da manobra -> avançar
      if (stepIdx < steps.length - 1) { stepIdx++; renderStep(); }
      else { gdist.innerHTML = "chegou"; stopGuidance(true); }
    }
  }
  function stopGuidance(keepBanner) {
    simStop();
    if (!keepBanner) guideEl.style.display = "none";
    steps = []; stepIdx = 0;
  }
  document.getElementById("gstop").onclick = function () { stopGuidance(false); };

  // voz (ponte TTS do HUP; best-effort)
  function speak(text) {
    try {
      if (bridge) bridge.emit("HuApiEvent", JSON.stringify({ 0: "huTtsStartPlayback", 1: text, 2: "0" }));
    } catch (e) {}
    setStatus("\uD83D\uDD0A " + text);
  }

  // ---- simulação (bancada, sem carro): anima o carro pela rota ----
  var simTimer = null, simI = 0;
  function simStart() {
    if (!routeCoords.length) return;
    simStop(); simI = 0;
    setStatus("simulação a correr...");
    simTimer = setInterval(function () {
      if (simI >= routeCoords.length) { simStop(); return; }
      var p = routeCoords[simI];
      placeCar(p[0], p[1]);
      updateByPosition(p[0], p[1]);
      simI += 3; // passo (densidade da geometria)
    }, 250);
  }
  function simStop() { if (simTimer) { clearInterval(simTimer); simTimer = null; } }
  gicon.onclick = function () { if (simTimer) simStop(); else simStart(); };

  function placeCar(lat, lon) {
    if (carMarker) map.removeLayer(carMarker);
    carMarker = L.circleMarker([lat, lon], { radius: 8, color: "#fff", fillColor: "#2b6", fillOpacity: 1 }).addTo(map);
    map.panTo([lat, lon]);
  }

  // ---- GPS (best-effort via ponte socket.io) ----
  var bridge = null;
  function connectBridge() {
    if (bridge || !window.io) return bridge;
    try {
      bridge = window.io.connect("http://127.0.0.1:8090");
      bridge.on("aqNavInfoStatus", onNavInfo);
      bridge.on("NavInfoData", onNavInfo);
    } catch (e) { bridge = null; }
    return bridge;
  }
  function tryGps() {
    setStatus("GPS: a tentar ler posição da ponte...");
    if (!connectBridge()) { setStatus("GPS indisponível (sem socket.io)"); return; }
    try { bridge.emit("LocationEvent", JSON.stringify({ locationType: 0 })); }
    catch (e) { setStatus("GPS erro: " + e.message); }
  }
  function onNavInfo(d) {
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return; } }
    var S = 11930464.711111;
    var lat = (parseInt(d.s32Latitude, 10) - 0.5) / S, lon = (parseInt(d.s32Longitude, 10) - 0.5) / S;
    if (!lat && !lon) { setStatus("GPS sem fixo"); return; }
    placeCar(lat, lon);
    if (steps.length) updateByPosition(lat, lon);
    else setStatus("GPS: " + lat.toFixed(5) + ", " + lon.toFixed(5));
  }

  // ---- UI ----
  document.getElementById("go").onclick = search;
  document.getElementById("q").onkeyup = function (e) { if (e.keyCode === 13) search(); };
  document.getElementById("zin").onclick = function () { map.zoomIn(); };
  document.getElementById("zout").onclick = function () { map.zoomOut(); };
  document.getElementById("loc").onclick = tryGps;

  connectBridge();
  setStatus("pronto — arrasta o mapa p/ testar fluidez");
})();
