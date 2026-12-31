/* Qashqai Nav — app de navegação (QtWebKit 4.7 / ES5).
 * Fala com o qashqai-proxy em 127.0.0.1:8099 (TLS moderno terminado lá).
 *   tiles:   /tiles/{z}/{x}/{y}.png   (OpenStreetMap)
 *   geo:     /geo/v1/search?name=...  (open-meteo geocoding)
 *   rota:    /osrm/route/v1/driving/{lon},{lat};{lon},{lat}
 * Objetivo 1 (gate): provar que o QtWebKit renderiza o mapa com fluidez.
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
  function tick() {
    if (moving) { frames++; requestAnimationFrame(tick); }
  }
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
      if (x.status >= 200 && x.status < 300) {
        try { cb(null, JSON.parse(x.responseText)); }
        catch (e) { cb(e); }
      } else { cb(new Error("HTTP " + x.status)); }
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
    var url = PROXY + "/geo/v1/search?count=5&language=pt&name=" + encodeURIComponent(q);
    getJSON(url, function (err, data) {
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
    map.setView([lat, lon], 14);
    var from = carMarker ? carMarker.getLatLng() : map.getCenter();
    routeTo(from.lat, from.lng, lat, lon, name);
  }
  function routeTo(flat, flon, tlat, tlon, name) {
    setStatus("a calcular rota para " + name + "...");
    var url = PROXY + "/osrm/route/v1/driving/" +
      flon + "," + flat + ";" + tlon + "," + tlat +
      "?overview=full&geometries=geojson";
    getJSON(url, function (err, data) {
      if (err) { setStatus("erro na rota: " + err.message); return; }
      var rt = data && data.routes && data.routes[0];
      if (!rt) { setStatus("sem rota"); return; }
      drawRoute(rt);
      var km = (rt.distance / 1000).toFixed(1);
      var min = Math.round(rt.duration / 60);
      var ri = document.getElementById("routeinfo");
      ri.style.display = "block";
      ri.innerHTML = "<b>" + name + "</b><br>" + km + " km · " + min + " min";
      setStatus("rota pronta");
    });
  }
  function drawRoute(rt) {
    if (routeLine) map.removeLayer(routeLine);
    var cs = rt.geometry.coordinates, pts = [];
    for (var i = 0; i < cs.length; i++) pts.push([cs[i][1], cs[i][0]]); // lon,lat -> lat,lon
    routeLine = L.polyline(pts, { color: "#3af", weight: 6, opacity: 0.85 }).addTo(map);
    map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });
  }

  // ---- GPS (best-effort via ponte socket.io; pode não chegar) ----
  function tryGps() {
    setStatus("GPS: a tentar ler posição da ponte...");
    // A resposta aqNavInfoStatus pode não voltar ao socket.io; é só tentativa.
    if (!window.io) { setStatus("GPS indisponível (sem socket.io)"); return; }
    try {
      var s = window.io.connect("http://127.0.0.1:8090");
      s.on("aqNavInfoStatus", onNavInfo);
      s.on("NavInfoData", onNavInfo);
      s.emit("LocationEvent", JSON.stringify({ locationType: 0 }));
    } catch (e) { setStatus("GPS erro: " + e.message); }
  }
  function onNavInfo(d) {
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return; } }
    var S = 11930464.711111;
    var lat = (parseInt(d.s32Latitude, 10) - 0.5) / S;
    var lon = (parseInt(d.s32Longitude, 10) - 0.5) / S;
    if (!lat && !lon) { setStatus("GPS sem fixo"); return; }
    if (carMarker) map.removeLayer(carMarker);
    carMarker = L.circleMarker([lat, lon], { radius: 8, color: "#fff", fillColor: "#2b6", fillOpacity: 1 }).addTo(map);
    map.setView([lat, lon]);
    setStatus("GPS: " + lat.toFixed(5) + ", " + lon.toFixed(5));
  }

  // ---- UI ----
  document.getElementById("go").onclick = search;
  document.getElementById("q").onkeyup = function (e) { if (e.keyCode === 13) search(); };
  document.getElementById("zin").onclick = function () { map.zoomIn(); };
  document.getElementById("zout").onclick = function () { map.zoomOut(); };
  document.getElementById("loc").onclick = tryGps;

  setStatus("pronto — arrasta o mapa p/ testar fluidez");
})();
