#!/bin/sh
# Build or serve only a loopback graph from operator-provided OSM data.
set -eu
cd "$(dirname "$0")/.."
work="${OTP_GRAPH_DIR:-$PWD/routing/graph}"
image="${OTP_IMAGE:-docker.io/opentripplanner/opentripplanner:latest}"
mkdir -p "$work"
case "${1:-}" in
 build)
   test -r "${2:?provide an absolute path to a Winnipeg .osm.pbf extract}"
   cat public/gtfs-0?.bin > "$work/winnipeg.gtfs.zip"
   cp "$2" "$work/winnipeg.osm.pbf"
   docker run --rm -e JAVA_TOOL_OPTIONS=-Xmx4g -v "$work:/var/opentripplanner" "$image" --build --save
   ;;
 serve)
   docker run --rm -p 127.0.0.1:8080:8080 -e JAVA_TOOL_OPTIONS=-Xmx4g -v "$work:/var/opentripplanner" "$image" --load --serve
   ;;
 *) echo 'Usage: sh routing/local-otp.sh build /absolute/winnipeg.osm.pbf | serve' >&2; exit 2;;
esac
