#!/bin/bash
# Smoke test of the live site after a deploy (build skill §9): routes, the real 404, ship
# surfaces, head tags, asset caching, and that nothing outside the build output is served.
#   tools/smoke.sh                      # production
#   B=https://<preview-url> tools/smoke.sh
# Prints a FAIL line per broken expectation, then "smoke: passed/total"; exits 1 on any failure.
B=${B:-https://wanderseam.vercel.app}; fail=0; n=0
chk(){ n=$((n+1)); local p=$1 want=$2 got; got=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$p"); case "$got" in $want*) ;; *) echo "FAIL $p: got '$got', want '$want'"; fail=$((fail+1));; esac; }
chk / "200 text/html"
chk /no-such-page "404 text/html"
chk /deep/missing/path.html "404 text/html"
chk /og.jpg "200 image/jpeg"
chk /favicon.svg "200 image/svg+xml"
chk /favicon-32.png "200 image/png"
chk /apple-touch-icon.png "200 image/png"
chk /still.jpg "200 image/jpeg"
chk /still-tall.jpg "200 image/jpeg"
for p in /local/ /local/prd/elsewhere-prd.pdf /docs/gates/phase-0.md /tools/bench.mjs /README.md /package.json /.vercelignore /src/main.ts /vercel.json; do chk $p "404"; done
H=$(curl -s "$B/")
for t in 'name="description"' 'property="og:title"' 'property="og:description"' 'property="og:url"' 'content="https://wanderseam.vercel.app/og.jpg"' 'property="og:image:width"' 'property="og:image:alt"' 'name="twitter:card"' 'content="summary_large_image"' 'name="twitter:image:alt"' 'name="theme-color"' 'rel="apple-touch-icon"' '<title>Wanderseam'; do n=$((n+1)); grep -q "$t" <<<"$H" || { echo "FAIL head tag $t"; fail=$((fail+1)); }; done
n=$((n+1)); curl -s "$B/no-such-page" | grep -q "Back to the meadow" || { echo "FAIL 404 body"; fail=$((fail+1)); }
A=$(grep -o '/assets/main-[^"]*\.js' <<<"$H" | head -1); n=$((n+1)); curl -sI "$B$A" | grep -qi "cache-control: public, max-age=31536000, immutable" || { echo "FAIL asset cache $A"; fail=$((fail+1)); }
echo "bundle $A $(grep -o '/assets/main-[^"]*\.css' <<<"$H" | head -1)"
echo "smoke: $((n-fail))/$n passed"
[ "$fail" -eq 0 ]
