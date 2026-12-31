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

  // Mostra qualquer erro JS no próprio ecrã — sem isto, um erro silencioso
  // deixa a página "presa" num estado antigo e nada se vê na consola do carro.
  window.onerror = function (msg, url, line) {
    setStatus("\u26A0\uFE0F erro JS: " + msg + " (L" + line + ")");
    return false;
  };

  // ---- mapa ----
  var map = L.map("map", { zoomControl: false, attributionControl: false })
             .setView(DEFAULT, 14);

  // Se o #map tiver tamanho 0 (ou errado) no instante do L.map(), o Leaflet
  // calcula a grelha de tiles mal e fica um quadrado preto / tiles cortados
  // no fim. Forçar invalidateSize várias vezes apanha o layout tardio do
  // shell do HMI (o container pode só ganhar o tamanho final depois).
  function fixSize() { map.invalidateSize(false); }
  fixSize();
  setTimeout(fixSize, 300);
  setTimeout(fixSize, 1000);
  setTimeout(fixSize, 2500);
  if (window.addEventListener) window.addEventListener("resize", fixSize, false);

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

  // ---- HTTP helper ----
  // A página carrega de file:// (não há servidor http para apps/); o
  // QtWebKit antigo bloqueia a LEITURA da resposta de um XHR de file:// para
  // http://127.0.0.1 (mesmo com CORS permissivo) — por isso /geo e /osrm
  // davam "HTTP 0" mesmo o proxy respondendo bem. Como as imagens dos tiles
  // não sofrem essa restrição, usamos o mesmo truque para JSON: um <script>
  // (JSONP), que o proxy sabe envolver quando se pede ?callback=nome.
  var jsonpN = 0;
  function getJSON(url, cb) {
    var cbName = "qjsonp" + (jsonpN++) + "_" + (+new Date());
    var sep = url.indexOf("?") >= 0 ? "&" : "?";
    var script = document.createElement("script");
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      cleanup();
      cb(new Error("timeout"));
    }, 12000);
    function cleanup() {
      clearTimeout(timer);
      delete window[cbName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }
    window[cbName] = function (data) {
      if (done) return;
      done = true;
      cleanup();
      cb(null, data);
    };
    script.onerror = function () {
      if (done) return;
      done = true;
      cleanup();
      cb(new Error("falha ao carregar"));
    };
    script.src = url + sep + "callback=" + cbName;
    document.getElementsByTagName("head")[0].appendChild(script);
  }

  // ---- teclado virtual próprio ----
  // O HMI não tem API real para o teclado nativo (hmiEnableKeyboard é um
  // stub morto na ponte: só regista log, não envia comando nenhum). As apps
  // nativas desenham o próprio teclado; fazemos o mesmo aqui.
  var kbdEl = document.getElementById("kbd");
  var qInput = document.getElementById("q");
  var KBD_ROWS = [
    ["1","2","3","4","5","6","7","8","9","0"],
    ["q","w","e","r","t","y","u","i","o","p"],
    ["a","s","d","f","g","h","j","k","l","\u00E7"],
    ["z","x","c","v","b","n","m","-","\u2190"]
  ];
  function buildKeyboard() {
    kbdEl.innerHTML = "";
    for (var r = 0; r < KBD_ROWS.length; r++) {
      var row = document.createElement("div");
      row.className = "krow";
      var keys = KBD_ROWS[r];
      for (var k = 0; k < keys.length; k++) {
        (function (ch) {
          var b = document.createElement("button");
          b.innerHTML = (ch === "\u2190") ? "\u2190" : ch;
          b.onclick = function (ev) {
            if (ev && ev.preventDefault) ev.preventDefault();
            if (ch === "\u2190") qInput.value = qInput.value.slice(0, -1);
            else qInput.value += ch;
          };
          row.appendChild(b);
        })(keys[k]);
      }
      kbdEl.appendChild(row);
    }
    var last = document.createElement("div");
    last.className = "krow";
    var sp = document.createElement("button");
    sp.className = "space"; sp.innerHTML = "espaço";
    sp.onclick = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); qInput.value += " "; };
    var ok = document.createElement("button");
    ok.className = "wide"; ok.innerHTML = "Procurar";
    ok.onclick = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); hideKeyboard(); search(); };
    var cl = document.createElement("button");
    cl.className = "wide"; cl.innerHTML = "Fechar";
    cl.onclick = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); hideKeyboard(); };
    last.appendChild(sp); last.appendChild(ok); last.appendChild(cl);
    kbdEl.appendChild(last);
  }
  function showKeyboard() { kbdEl.style.display = "block"; }
  function hideKeyboard() { kbdEl.style.display = "none"; }
  buildKeyboard();
  qInput.onclick = function () { showKeyboard(); };
  qInput.onfocus = function () { showKeyboard(); };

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
  function bearing(a, b) {
    var toR = Math.PI / 180, toD = 180 / Math.PI;
    var la1 = a[0] * toR, la2 = b[0] * toR, dLon = (b[1] - a[1]) * toR;
    var y = Math.sin(dLon) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
    return (Math.atan2(y, x) * toD + 360) % 360;
  }
  function simStart() {
    if (!routeCoords.length) return;
    simStop(); simI = 0;
    setStatus("simulação a correr...");
    simTimer = setInterval(function () {
      if (simI >= routeCoords.length) { simStop(); return; }
      var p = routeCoords[simI];
      var next = routeCoords[Math.min(simI + 3, routeCoords.length - 1)];
      placeCar(p[0], p[1], true, bearing(p, next));
      updateByPosition(p[0], p[1]);
      simI += 3; // passo (densidade da geometria)
    }, 250);
  }
  function simStop() { if (simTimer) { clearInterval(simTimer); simTimer = null; } }
  gicon.onclick = function () { if (simTimer) simStop(); else simStart(); };

  // Seta estilo Waze (não um círculo simples): um divIcon rodado por CSS
  // consoante o heading (direção) que o /pos (ou a simulação) nos dá.
  function carIcon(heading) {
    return L.divIcon({
      className: "",
      html: '<div style="width:0;height:0;' +
        'border-left:10px solid transparent;border-right:10px solid transparent;' +
        'border-bottom:22px solid #2b8fff;filter:drop-shadow(0 0 2px #fff);' +
        'transform:rotate(' + (heading || 0) + 'deg);transform-origin:50% 60%;"></div>',
      iconSize: [20, 22], iconAnchor: [10, 11]
    });
  }
  function placeCar(lat, lon, recenter, heading) {
    if (carMarker) map.removeLayer(carMarker);
    carMarker = L.marker([lat, lon], { icon: carIcon(heading) }).addTo(map);
    // recenter por omissão (simulação quer sempre); o polling de GPS real só
    // centra na 1ª vez, para não "puxar" o mapa enquanto o utilizador o navega.
    if (recenter !== false) map.panTo([lat, lon]);
  }

  // ---- ponte socket.io: só usada para a voz (TTS); GPS vem do /pos ----
  var bridge = null;
  function connectBridge() {
    if (bridge || !window.io) return bridge;
    try {
      bridge = window.io.connect("http://127.0.0.1:8090");
    } catch (e) { bridge = null; }
    return bridge;
  }
  // GPS real: o proxy expõe /pos lendo o log da ponte diretamente (a ponte
  // socket.io recebe a posição mas nunca a reenvia à página — ver
  // docs/cca-nav-ipc.md / README). Fazemos polling simples em vez de esperar
  // por um evento que nunca chega.
  // A posição segue-se sozinha desde o arranque (ver startGpsTracking() mais
  // abaixo) — o botão GPS não "liga" nada, só força recentrar o mapa em ti.
  var posPollTimer = null, firstGpsFix = true, forceRecenter = false;
  function pollPos() {
    getJSON(PROXY + "/pos", function (err, d) {
      if (err || !d || !d.ok) {
        setStatus(err ? ("GPS erro: " + err.message) : "GPS: sem posição ainda");
        return;
      }
      var doRecenter = firstGpsFix || forceRecenter;
      placeCar(d.lat, d.lon, doRecenter, d.heading);
      firstGpsFix = false; forceRecenter = false;
      if (steps.length) updateByPosition(d.lat, d.lon);
      else setStatus("GPS: " + d.lat.toFixed(5) + ", " + d.lon.toFixed(5) +
                     " (" + Math.round(d.age_sec) + "s)");
    });
  }
  function startGpsTracking() {
    if (posPollTimer) return;
    pollPos();
    posPollTimer = setInterval(pollPos, 4000);
  }
  function tryGps() { // botão: recentra já no carro
    forceRecenter = true;
    setStatus("GPS: a centrar...");
    pollPos();
    startGpsTracking();
  }

  // ---- pan manual (botões) + teste de fluidez SEM depender de arrastar ----
  // Se o ecrã táctil não gerar eventos de "mover" contínuos, o Leaflet nunca
  // vê um drag. Os botões de seta deslocam o mapa de forma garantida, e o
  // "testar fluidez" anima um pan programático e mede os fps reais do motor
  // de desenho — sem precisar de tocar/arrastar.
  function panBy(dx, dy) { map.panBy([dx, dy], { animate: false }); } // instantâneo: mais rápido que animar
  function wireIfExists(id, fn) {
    var el = document.getElementById(id);
    if (el) el.onclick = fn;
  }
  wireIfExists("panUp", function () { panBy(0, -100); });
  wireIfExists("panDown", function () { panBy(0, 100); });
  wireIfExists("panLeft", function () { panBy(-100, 0); });
  wireIfExists("panRight", function () { panBy(100, 0); });

  var fluidTimer = null;
  function testFluidez() {
    if (fluidTimer) return;
    var n = 0, t0 = +new Date(), frames2 = 0;
    function raf() { frames2++; if (window.requestAnimationFrame) requestAnimationFrame(raf); }
    if (window.requestAnimationFrame) requestAnimationFrame(raf);
    fluidTimer = setInterval(function () {
      panBy((n % 2 === 0) ? 60 : -60, 0);
      n++;
      if (n >= 10) {
        clearInterval(fluidTimer); fluidTimer = null;
        var dt = (+new Date() - t0) / 1000;
        perfEl.innerHTML = Math.round(frames2 / dt) + " fps (teste)";
        setStatus("teste de fluidez concluído");
      }
    }, 400);
  }
  wireIfExists("testFps", testFluidez);

  // ---- diagnóstico de toque (temporário): conta eventos reais durante 5s,
  // para saber se este ecrã sequer envia eventos de "mover" contínuos (o
  // Leaflet precisa disso para arrastar; os taps/cliques já sabemos que sim).
  function runTouchDiag() {
    var counts = { touchstart: 0, touchmove: 0, touchend: 0, mousedown: 0, mousemove: 0, mouseup: 0, click: 0 };
    var names = ["touchstart", "touchmove", "touchend", "mousedown", "mousemove", "mouseup", "click"];
    var handlers = [];
    var mapEl = document.getElementById("map");
    for (var i = 0; i < names.length; i++) {
      (function (n) {
        var h = function () { counts[n]++; };
        handlers.push([n, h]);
        mapEl.addEventListener(n, h, false);
      })(names[i]);
    }
    setStatus("diagnóstico: toca e arrasta no mapa agora (5s)...");
    setTimeout(function () {
      for (var j = 0; j < handlers.length; j++) mapEl.removeEventListener(handlers[j][0], handlers[j][1], false);
      setStatus("toque: ts=" + counts.touchstart + " tm=" + counts.touchmove + " te=" + counts.touchend +
                " · rato: md=" + counts.mousedown + " mm=" + counts.mousemove + " mu=" + counts.mouseup +
                " · click=" + counts.click + " · ontouch=" + ("ontouchstart" in window));
    }, 5000);
  }
  wireIfExists("testTouch", runTouchDiag);

  // ---- UI ----
  wireIfExists("go", search); // botão antigo; só existe se o HTML o trouxer
  document.getElementById("q").onkeyup = function (e) { if (e.keyCode === 13) search(); };
  document.getElementById("zin").onclick = function () { map.zoomIn(); };
  document.getElementById("zout").onclick = function () { map.zoomOut(); };
  document.getElementById("loc").onclick = tryGps;
  document.getElementById("reload").onclick = function () {
    window.location.href = "index.html?_r=" + (+new Date());
  };

  connectBridge();
  startGpsTracking(); // segue a posição sozinho; não é preciso carregar em GPS
  setStatus("pronto — usa as setas ou testa a fluidez");
})();
