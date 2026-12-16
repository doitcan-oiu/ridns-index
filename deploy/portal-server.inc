proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header Forwarded "";
proxy_set_header CF-Connecting-IP "";
proxy_set_header True-Client-IP "";

proxy_ssl_server_name on;
proxy_ssl_verify on;
proxy_ssl_verify_depth 3;
proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;

# 保留浏览器 Origin，由 New API 信任门户来源。无 Domain 的会话 Cookie 默认归门户。
proxy_set_header Origin $http_origin;
proxy_hide_header Access-Control-Allow-Origin;
proxy_hide_header Access-Control-Allow-Credentials;
proxy_hide_header Access-Control-Allow-Headers;
proxy_hide_header Access-Control-Allow-Methods;
proxy_hide_header Access-Control-Expose-Headers;
proxy_hide_header Access-Control-Max-Age;
proxy_hide_header Cache-Control;
proxy_hide_header Expires;
proxy_cache off;
proxy_next_upstream off;
proxy_intercept_errors off;
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Accept-Encoding "";

location = /api/bonus { return 404; }
location ^~ /api/bonus/ {
    if ($ridns_bonus_api = 0) { return 404; }
    # 只传用户会话与请求上下文，保留原始 Origin 供赠金服务核对。
    proxy_pass_request_headers off;
    proxy_set_header Host $proxy_host;
    proxy_set_header Connection "";
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Origin $http_origin;
    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;
    proxy_set_header Content-Type $content_type;
    proxy_set_header Accept-Language $http_accept_language;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Cookie $http_cookie;
    proxy_set_header New-Api-User $http_new_api_user;
    proxy_set_header X-Auth-Session $http_x_auth_session;
    proxy_hide_header Set-Cookie;
    proxy_pass $ridns_bonus_origin$uri$is_args$args;
    add_header Cache-Control "private, no-store" always;
}

location ^~ /api/ {
    if ($request_uri ~ ^/api/bonus/) { return 404; }
    if ($ridns_user_api = 0) { return 404; }
    # 转发允许列表验证过的规范化路径，保留原始查询参数。
    proxy_pass $ridns_origin$uri$is_args$args;
    add_header Cache-Control "no-store" always;
}

location = /pg/chat/completions {
    if ($request_method != POST) { return 404; }
    client_max_body_size 64m;
    proxy_pass $ridns_origin$uri$is_args$args;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_ignore_headers X-Accel-Buffering;
    gzip off;
    proxy_read_timeout 600s;
    add_header Cache-Control "no-store" always;
}

location = /api { return 404; }
location = /pg  { return 404; }
location ^~ /pg/ { return 404; }
location = /v1  { return 404; }
location ^~ /v1/ { return 404; }

location ^~ /assets/ {
    try_files $uri =404;
    add_header Cache-Control "public, max-age=31536000, immutable";
}
location = /index.html {
    add_header Cache-Control "no-cache";
}
location / {
    try_files $uri /index.html;
}
