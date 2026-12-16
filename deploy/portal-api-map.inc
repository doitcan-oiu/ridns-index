# 用规范化的 $uri 限定方法和门户路径。查询参数由 proxy_pass 原样保留。
map "$request_method:$uri" $ridns_user_api {
    default 0;
    ~^GET:/api/user/(topup/self|oauth/bindings|sessions|access_tokens|access_tokens/catalog|2fa/status|passkey)$ 1;
    ~^GET:/api/(audit/self|verify/methods)$ 1;
    ~^POST:/api/(verify|oauth/email/bind|oauth/email/bind/start|oauth/email/bind/resend)$ 1;
    ~^POST:/api/user/(sessions/revoke-others|access_tokens|2fa/(setup|enable|disable|backup_codes))$ 1;
    ~^POST:/api/user/passkey/(login|register|verify)/(begin|finish)$ 1;
    ~^PUT:/api/user/(setting|self)$ 1;
    ~^DELETE:/api/user/(self|passkey|access_tokens/legacy|oauth/bindings/[1-9][0-9]*)$ 1;
    ~^(PATCH|DELETE):/api/user/access_tokens/[1-9][0-9]*$ 1;
    "~^DELETE:/api/user/sessions/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$" 1;
    ~^POST:/api/oauth/state$ 1;
    "~^GET:/api/oauth/(?!(?:state|wechat|email|bind|verify)$)[a-z0-9-]{1,64}$" 1;
    ~^GET:/api/(status|notice|pricing|perf-metrics|perf-metrics/summary|verification)$ 1;
    ~^GET:/api/user/(login/encryption-key|logout|self|self/groups|models|aff|topup/info)$ 1;
    ~^POST:/api/user/(login|login/2fa|register|auth/refresh|auth/logout|topup|aff_transfer)$ 1;
    ~^POST:/api/user/((stripe/|waffo/|waffo-pancake/)?(amount|pay)|creem/pay)$ 1;
    ~^GET:/api/subscription/(plans|self)$                                  1;
    ~^PUT:/api/subscription/self/preference$                               1;
    ~^POST:/api/subscription/(balance|epay|stripe|creem|waffo-pancake)/pay$ 1;
    ~^GET:/api/(log/self|log/self/stat|task/self|data/self)$                1;
    # 使用日志、单个用户详情与用量概览的全站只读查询，由 New API 验证管理员身份。
    ~^GET:/api/(log/|log/stat|task|data/|data/perf-metrics/summary)$       1;
    ~^GET:/api/user/[1-9][0-9]*$                                          1;
    "~^GET:/api/task/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,190}/artifacts$"      1;
    ~^(GET|POST|PUT):/api/token/$                                         1;
    ~^GET:/api/token/search$                                              1;
    ~^GET:/api/token/[1-9][0-9]*$                                         1;
    ~^POST:/api/token/[0-9]+/key$                                         1;
    ~^DELETE:/api/token/[0-9]+$                                           1;
}

# 赠金接口独立校验原始路径，不能由 New API 的允许列表转发。
map "$request_method:$request_uri" $ridns_bonus_api {
    default 0;
    ~^GET:/api/bonus/(self|admin)([?].*)?$       1;
    ~^POST:/api/bonus/admin([?].*)?$             1;
    ~^PUT:/api/bonus/admin/[1-9][0-9]*([?].*)?$  1;
    ~^POST:/api/bonus/claim/[1-9][0-9]*([?].*)?$ 1;
}
