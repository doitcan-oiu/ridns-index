# 仅供旧版浏览器直连方案参考。当前同源反代请使用 nginx.conf.example，不要加载此文件。
# 直连时仅在 api.ridns.com 已有的 /api/ 和 /pg/chat/completions 的 location 内加载。
# 先将门户来源改为实际的协议、域名和端口，不含路径或末尾斜线。
# 保留 API 站点现有的安全响应头，检查同级 add_header 对继承的影响。
set $ridns_cors_origin "";
if ($http_origin = "https://ridns.com") {
    set $ridns_cors_origin "https://ridns.com";
}
# 本机调试时按需临时启用下一行。不要在生产环境长期放行本机来源。
# if ($http_origin = "http://127.0.0.1:5173") { set $ridns_cors_origin "http://127.0.0.1:5173"; }

# 去掉 New API 上游返回的通配符，避免出现重复或相互冲突的 CORS 响应头。
proxy_hide_header Access-Control-Allow-Origin;
proxy_hide_header Access-Control-Allow-Credentials;
proxy_hide_header Access-Control-Allow-Headers;
proxy_hide_header Access-Control-Allow-Methods;
proxy_hide_header Access-Control-Expose-Headers;
proxy_hide_header Access-Control-Max-Age;

# 空字符串会省略 Allow-Origin。其他来源不能读取响应。
add_header Access-Control-Allow-Origin $ridns_cors_origin always;
add_header Access-Control-Allow-Credentials "true" always;
add_header Access-Control-Allow-Headers "Authorization, Content-Type, Accept, Accept-Language, New-Api-User, X-Auth-Session" always;
add_header Access-Control-Allow-Methods "GET, POST, PUT, DELETE, OPTIONS" always;
add_header Access-Control-Expose-Headers "Retry-After" always;
add_header Access-Control-Max-Age "600" always;
add_header Vary "Origin" always;

if ($request_method = OPTIONS) { return 204; }
