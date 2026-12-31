// qashqai-proxy — a tiny localhost TLS-terminating gateway for the Bosch
// lcn2kai head unit.
//
// Why this exists: the head unit's apps run on a 2015 QtWebKit 4.7 / node 0.8
// stack whose TLS implementation can no longer complete a handshake with
// modern HTTPS servers (current cipher suites / curves). This process runs ON
// the head unit, listens on loopback only, and forwards requests to modern
// HTTPS upstreams using Go's current TLS stack. The old web apps talk plain
// HTTP to 127.0.0.1 and never touch TLS themselves.
//
// It is NOT an open proxy: traffic is only forwarded to a fixed table of
// route prefixes, plus an optional /fetch endpoint restricted to an allowlist
// of host suffixes. It binds to loopback by default.
//
// Stdlib only, so it cross-compiles to a static ARMv6 binary with no module
// downloads:
//
//	CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=6 go build -ldflags="-s -w"
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// dnsCache resolves upstream host names rarely and keeps the result, because
// the head unit's Bluetooth-PAN DNS is slow and drops queries. Within the TTL a
// name is served from cache; on a lookup failure the last good answer is reused
// (stale-while-error), so map tiles keep loading even when DNS momentarily
// times out. Pre-warmed at start so the first requests already have an IP.
type dnsCache struct {
	mu  sync.Mutex
	m   map[string]dnsEntry
	ttl time.Duration
	r   *net.Resolver
}

type dnsEntry struct {
	ips []string
	at  time.Time
}

func newDNSCache(ttl time.Duration) *dnsCache {
	return &dnsCache{m: make(map[string]dnsEntry), ttl: ttl, r: net.DefaultResolver}
}

func (c *dnsCache) lookup(ctx context.Context, host string) ([]string, error) {
	c.mu.Lock()
	e, ok := c.m[host]
	c.mu.Unlock()
	if ok && time.Since(e.at) < c.ttl {
		return e.ips, nil
	}
	lctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	ips, err := c.r.LookupHost(lctx, host)
	if err != nil || len(ips) == 0 {
		if ok {
			return e.ips, nil // stale-while-error: reuse last good answer
		}
		if err == nil {
			err = errors.New("no addresses for " + host)
		}
		return nil, err
	}
	c.mu.Lock()
	c.m[host] = dnsEntry{ips: ips, at: time.Now()}
	c.mu.Unlock()
	return ips, nil
}

// warm pre-resolves the given hosts in the background, retrying over the flaky
// link, so a cached IP is ready before the apps make their first requests.
func (c *dnsCache) warm(hosts []string) {
	for _, h := range hosts {
		go func(host string) {
			for i := 0; i < 40; i++ {
				ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
				_, err := c.lookup(ctx, host)
				cancel()
				if err == nil {
					return
				}
				time.Sleep(3 * time.Second)
			}
		}(h)
	}
}

// upstreamHosts returns the unique host names of the configured routes.
func upstreamHosts(routes []Route) []string {
	seen := map[string]bool{}
	var out []string
	for _, r := range routes {
		if u, err := url.Parse(r.Upstream); err == nil && u.Host != "" {
			if h := u.Hostname(); !seen[h] {
				seen[h] = true
				out = append(out, h)
			}
		}
	}
	return out
}

// caBundle is a current Mozilla CA root bundle, embedded so the proxy can
// verify modern HTTPS certificates without relying on the head unit's own
// (missing / 2015-era) trust store. Refresh with: proxy/fetch-ca.sh
//
//go:embed cacert.pem
var caBundle []byte

// Route maps a local path prefix to an upstream base URL. A request to
// <prefix><rest> is forwarded to <upstream><rest> (the prefix is stripped and
// replaced by the upstream's own path).
type Route struct {
	Prefix   string `json:"prefix"`
	Upstream string `json:"upstream"`
	// KeyParam/KeyEnv (optional): inject a server-side API key as a query
	// parameter named KeyParam, read from environment variable KeyEnv. Keeps
	// the key out of the client app and out of the repo. If the env var is
	// empty the route still works but without the key appended.
	KeyParam string `json:"key_param,omitempty"`
	KeyEnv   string `json:"key_env,omitempty"`
}

// Config is read from a JSON file if one is given, otherwise the built-in
// defaults are used.
type Config struct {
	// Addr is the listen address. Loopback only by default.
	Addr string `json:"addr"`
	// Routes is the prefix -> upstream table.
	Routes []Route `json:"routes"`
	// FetchAllow is the list of host suffixes the generic /fetch endpoint may
	// reach, e.g. "api.open-meteo.com" or ".tomtom.com". Empty disables /fetch.
	FetchAllow []string `json:"fetch_allow"`
	// UpstreamTimeoutSec bounds a single upstream request.
	UpstreamTimeoutSec int `json:"upstream_timeout_sec"`
	// InsecureSkipVerify disables upstream TLS certificate verification.
	// Escape hatch only; the embedded CA bundle should make it unnecessary.
	InsecureSkipVerify bool `json:"insecure_skip_verify"`
	// NavLogPath is the HUP message log the GPS position is tailed from (the
	// socket.io bridge receives aqNavInfoStatus but never re-emits it to web
	// clients, so /pos reads the same notification straight from this log
	// instead). Empty disables /pos.
	NavLogPath string `json:"nav_log_path,omitempty"`
}

func defaultConfig() Config {
	return Config{
		Addr: "127.0.0.1:8099",
		Routes: []Route{
			// Proof-of-life upstream: open-meteo needs no API key and speaks
			// modern TLS. e.g. GET /w/v1/forecast?latitude=..&longitude=..&current=temperature_2m
			{Prefix: "/w/", Upstream: "https://api.open-meteo.com/"},
			// Geocoding for search (free, no key).
			{Prefix: "/geo/", Upstream: "https://geocoding-api.open-meteo.com/"},
			// Map tiles for the nav app (OSM raster). /tiles/{z}/{x}/{y}.png
			{Prefix: "/tiles/", Upstream: "https://tile.openstreetmap.org/"},
			// Routing (no key; no live traffic). /osrm/route/v1/driving/{lon,lat};{lon,lat}?...
			{Prefix: "/osrm/", Upstream: "https://router.project-osrm.org/"},
		},
		FetchAllow: []string{
			"api.open-meteo.com",
			"geocoding-api.open-meteo.com",
			"tile.openstreetmap.org",
			"router.project-osrm.org",
		},
		UpstreamTimeoutSec: 20,
		NavLogPath:         "/tmp/logs/hupMsg.log",
	}
}

func main() {
	cfgPath := flag.String("config", "", "path to JSON config (optional; built-in defaults otherwise)")
	addr := flag.String("addr", "", "override listen address, e.g. 127.0.0.1:8099")
	flag.Parse()

	cfg := defaultConfig()
	if *cfgPath != "" {
		loaded, err := loadConfig(*cfgPath)
		if err != nil {
			log.Fatalf("config %s: %v", *cfgPath, err)
		}
		cfg = loaded
	}
	if *addr != "" {
		cfg.Addr = *addr
	}
	if cfg.UpstreamTimeoutSec <= 0 {
		cfg.UpstreamTimeoutSec = 20
	}

	// Longest prefix first so "/geo/" wins over "/" if both exist.
	sort.Slice(cfg.Routes, func(i, j int) bool {
		return len(cfg.Routes[i].Prefix) > len(cfg.Routes[j].Prefix)
	})

	// Trust the embedded CA bundle (the device has no usable one).
	rootCAs := x509.NewCertPool()
	if ok := rootCAs.AppendCertsFromPEM(caBundle); !ok || len(caBundle) == 0 {
		log.Printf("WARNING: embedded CA bundle is empty; HTTPS verification will fail")
	}
	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: rootCAs}
	if cfg.InsecureSkipVerify {
		log.Printf("WARNING: upstream TLS verification DISABLED (insecure_skip_verify)")
		tlsCfg.InsecureSkipVerify = true
	}

	dnsc := newDNSCache(30 * time.Minute)
	dnsc.warm(upstreamHosts(cfg.Routes))
	baseDialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	transport := &http.Transport{
		Proxy: nil, // never chain through an ambient proxy
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil || net.ParseIP(host) != nil {
				return baseDialer.DialContext(ctx, network, addr)
			}
			ips, err := dnsc.lookup(ctx, host)
			if err != nil {
				return nil, err
			}
			var lastErr error
			for _, ip := range ips {
				conn, derr := baseDialer.DialContext(ctx, network, net.JoinHostPort(ip, port))
				if derr == nil {
					return conn, nil
				}
				lastErr = derr
			}
			return nil, lastErr
		},
		TLSClientConfig:       tlsCfg,
		TLSHandshakeTimeout:   10 * time.Second,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          50,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: time.Duration(cfg.UpstreamTimeoutSec) * time.Second,
	}
	client := &http.Client{
		Transport: transport,
		Timeout:   time.Duration(cfg.UpstreamTimeoutSec) * time.Second,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", handleHealth(cfg))
	posCache := startPosWatcher(cfg.NavLogPath, 1*time.Second)
	mux.Handle("/pos", withJSONP(handlePos(posCache)))
	if len(cfg.FetchAllow) > 0 {
		mux.HandleFunc("/fetch", handleFetch(client, cfg.FetchAllow))
	}
	mux.Handle("/", withJSONP(newRouter(cfg.Routes, transport)))

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           withCORS(withLog(mux)),
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Graceful shutdown on SIGINT/SIGTERM.
	idleClosed := make(chan struct{})
	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
		<-sig
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		close(idleClosed)
	}()

	log.Printf("qashqai-proxy listening on %s", cfg.Addr)
	for _, r := range cfg.Routes {
		log.Printf("  route %-10s -> %s", r.Prefix, r.Upstream)
	}
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("listen: %v", err)
	}
	<-idleClosed
	log.Printf("stopped")
}

func loadConfig(path string) (Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	cfg := defaultConfig()
	// Reset slices so the file fully defines them instead of appending.
	cfg.Routes = nil
	cfg.FetchAllow = nil
	if err := json.Unmarshal(b, &cfg); err != nil {
		return Config{}, err
	}
	if cfg.Addr == "" {
		cfg.Addr = "127.0.0.1:8099"
	}
	return cfg, nil
}

// newRouter builds a reverse proxy that rewrites each request onto the first
// matching route's upstream, stripping the matched prefix.
func newRouter(routes []Route, transport http.RoundTripper) http.Handler {
	// Pre-parse upstream URLs.
	type parsed struct {
		prefix   string
		u        *url.URL
		keyParam string
		keyVal   string // resolved once from the environment; never logged
	}
	var table []parsed
	for _, r := range routes {
		u, err := url.Parse(r.Upstream)
		if err != nil {
			log.Fatalf("bad upstream %q: %v", r.Upstream, err)
		}
		p := parsed{prefix: r.Prefix, u: u, keyParam: r.KeyParam}
		if r.KeyEnv != "" {
			p.keyVal = os.Getenv(r.KeyEnv)
			if p.keyVal == "" {
				log.Printf("route %s: env %s is empty, upstream key not injected", r.Prefix, r.KeyEnv)
			}
		}
		table = append(table, p)
	}

	proxy := &httputil.ReverseProxy{
		Transport: transport,
		Director: func(req *http.Request) {
			for _, p := range table {
				if strings.HasPrefix(req.URL.Path, p.prefix) {
					rest := strings.TrimPrefix(req.URL.Path, p.prefix)
					req.URL.Scheme = p.u.Scheme
					req.URL.Host = p.u.Host
					req.URL.Path = singleJoin(p.u.Path, rest)
					req.Host = p.u.Host
					// Inject a server-side API key (e.g. traffic provider) if configured.
					if p.keyParam != "" && p.keyVal != "" {
						q := req.URL.Query()
						q.Set(p.keyParam, p.keyVal)
						req.URL.RawQuery = q.Encode()
					}
					// Do not leak the client IP (nil => ReverseProxy omits it).
					req.Header["X-Forwarded-For"] = nil
					req.Header.Set("Accept-Encoding", "identity")
					if req.Header.Get("User-Agent") == "" {
						req.Header.Set("User-Agent", "qashqai-proxy")
					}
					return
				}
			}
			// No match: mark so ModifyResponse/ErrorHandler can 404.
			req.URL.Scheme = ""
			req.URL.Host = ""
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			log.Printf("proxy error %s: %v", r.URL.Path, err)
			http.Error(w, "upstream error: "+err.Error(), http.StatusBadGateway)
		},
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		matched := false
		for _, p := range table {
			if strings.HasPrefix(r.URL.Path, p.prefix) {
				matched = true
				break
			}
		}
		if !matched {
			http.Error(w, "no route for "+r.URL.Path, http.StatusNotFound)
			return
		}
		proxy.ServeHTTP(w, r)
	})
}

func singleJoin(a, b string) string {
	aslash := strings.HasSuffix(a, "/")
	bslash := strings.HasPrefix(b, "/")
	switch {
	case aslash && bslash:
		return a + b[1:]
	case !aslash && !bslash:
		return a + "/" + b
	}
	return a + b
}

func handleHealth(cfg Config) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":     true,
			"routes": len(cfg.Routes),
			"time":   time.Now().UTC().Format(time.RFC3339),
		})
	}
}

// handleFetch is a generic pass-through limited to an allowlist of host
// suffixes. GET /fetch?url=<encoded https url>.
func handleFetch(client *http.Client, allow []string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw := r.URL.Query().Get("url")
		if raw == "" {
			http.Error(w, "missing url param", http.StatusBadRequest)
			return
		}
		target, err := url.Parse(raw)
		if err != nil || (target.Scheme != "https" && target.Scheme != "http") {
			http.Error(w, "bad url", http.StatusBadRequest)
			return
		}
		if !hostAllowed(target.Hostname(), allow) {
			http.Error(w, "host not allowed: "+target.Hostname(), http.StatusForbidden)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), r.Method, target.String(), r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if ct := r.Header.Get("Content-Type"); ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		req.Header.Set("Accept-Encoding", "identity")
		req.Header.Set("User-Agent", "qashqai-proxy")

		resp, err := client.Do(req)
		if err != nil {
			log.Printf("fetch error %s: %v", target.Hostname(), err)
			http.Error(w, "upstream error: "+err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		if ct := resp.Header.Get("Content-Type"); ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}
}

func hostAllowed(host string, allow []string) bool {
	host = strings.ToLower(host)
	for _, a := range allow {
		a = strings.ToLower(strings.TrimSpace(a))
		if a == "" {
			continue
		}
		if strings.HasPrefix(a, ".") {
			if strings.HasSuffix(host, a) || host == a[1:] {
				return true
			}
			continue
		}
		if host == a {
			return true
		}
	}
	return false
}

// posCache holds the last GPS fix tailed from the HUP message log. The
// socket.io bridge receives aqNavInfoStatus notifications from the native
// side but never re-emits them to web clients, so this reads the same
// notification straight from the log file instead — no bridge needed.
type posCache struct {
	mu         sync.Mutex
	lat        float64
	lon        float64
	heading    float64
	have       bool
	at         time.Time
	lastOffset int64 // bytes of the log already scanned; avoids re-finding stale lines
}

// navInfoLineRe matches a single-line "receive notification: {...}" log
// entry; the JSON itself is parsed afterwards.
var navInfoLineRe = regexp.MustCompile(`receive notification: (\{.*\})`)

// navCoordScale converts the head unit's fixed-point coordinate encoding to
// degrees: degrees = (raw - 0.5) / navCoordScale (raw = round(deg*scale+0.5)).
const navCoordScale = 11930464.711111

func startPosWatcher(path string, interval time.Duration) *posCache {
	pc := &posCache{}
	if path == "" {
		return pc
	}
	go func() {
		for {
			pc.poll(path)
			time.Sleep(interval)
		}
	}()
	return pc
}

func (pc *posCache) poll(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return
	}
	size := st.Size()
	pc.mu.Lock()
	start := pc.lastOffset
	pc.mu.Unlock()
	if start > size {
		start = 0 // the log was rotated/truncated
	}
	const maxTail = 64 * 1024
	if size-start > maxTail {
		start = size - maxTail
	}
	if start >= size {
		return // nothing new since the last poll
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return
	}
	buf, err := io.ReadAll(f)
	if err != nil {
		return
	}
	pc.mu.Lock()
	pc.lastOffset = size
	pc.mu.Unlock()
	matches := navInfoLineRe.FindAllSubmatch(buf, -1)
	for _, m := range matches {
		var msg struct {
			MethodName   string `json:"MethodName"`
			S32Longitude string `json:"s32Longitude"`
			S32Latitude  string `json:"s32Latitude"`
			Heading      string `json:"Heading"`
		}
		if err := json.Unmarshal(m[1], &msg); err != nil || msg.MethodName != "aqNavInfoStatus" {
			continue
		}
		rawLat, err1 := strconv.ParseFloat(msg.S32Latitude, 64)
		rawLon, err2 := strconv.ParseFloat(msg.S32Longitude, 64)
		if err1 != nil || err2 != nil || (rawLat == 0 && rawLon == 0) {
			continue
		}
		hd, _ := strconv.ParseFloat(msg.Heading, 64)
		pc.mu.Lock()
		pc.lat = (rawLat - 0.5) / navCoordScale
		pc.lon = (rawLon - 0.5) / navCoordScale
		pc.heading = hd
		pc.have = true
		pc.at = time.Now()
		pc.mu.Unlock()
	}
}

func (pc *posCache) snapshot() (lat, lon, heading float64, age time.Duration, have bool) {
	pc.mu.Lock()
	defer pc.mu.Unlock()
	return pc.lat, pc.lon, pc.heading, time.Since(pc.at), pc.have
}

func handlePos(pc *posCache) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		lat, lon, heading, age, have := pc.snapshot()
		w.Header().Set("Content-Type", "application/json")
		if !have {
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": "sem posição ainda"})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok": true, "lat": lat, "lon": lon, "heading": heading,
			"age_sec": age.Seconds(),
		})
	}
}

// withCORS adds permissive CORS so QtWebKit XHR/fetch from the local apps is
// never blocked, and answers preflight requests.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "*")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// withJSONP lets the page load JSON through a <script> tag instead of XHR,
// when the request has ?callback=name. Needed because this QtWebKit loads the
// apps from file:// (no local web server serves them) and old WebKit blocks a
// file:// page from reading an XHR response to http://127.0.0.1 — even with
// permissive CORS — while <script src> (like <img src> for tiles) is not
// subject to that restriction. The callback param is stripped before
// forwarding upstream, and the JSON response comes back as "name(<json>);".
var jsonpCallbackRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

func withJSONP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cb := r.URL.Query().Get("callback")
		if cb == "" || !jsonpCallbackRe.MatchString(cb) {
			next.ServeHTTP(w, r)
			return
		}
		q := r.URL.Query()
		q.Del("callback")
		r.URL.RawQuery = q.Encode()

		rec := httptest.NewRecorder()
		next.ServeHTTP(rec, r)

		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.WriteHeader(rec.Code)
		_, _ = w.Write([]byte(cb + "("))
		_, _ = w.Write(rec.Body.Bytes())
		_, _ = w.Write([]byte(");"))
	})
}

func withLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s (%s)", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
	})
}
