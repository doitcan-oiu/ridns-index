#!/bin/sh
set -eu

# Render from a fresh template on every start. Never put proxy-only values in the web root.
cd /etc/nginx/ridns
njs -n QuickJS -m -p /etc/nginx/ridns -c '
  import fs from "fs"
  import { renderConfig } from "./docker-config.mjs"
  const config = renderConfig(process.env, fs.readFileSync("index.html.template", "utf8"))
  fs.writeFileSync("portal-hosts.inc", config.maps)
  fs.writeFileSync("upstream.inc", config.upstream)
  fs.writeFileSync("/srv/www/ridns/index.html", config.html)
'
nginx -t
