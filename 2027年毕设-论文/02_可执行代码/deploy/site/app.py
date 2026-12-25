# 运行位置：宿主机（靶机即宿主机；WSL 或 Docker 单机）
"""
模拟业务站点（被攻击方）

存在意义：为任务①提供带登录语义的 Web 访问日志 + 登录日志，
并让扫描/爆破/越权/注入四类行为产生真实可被检测的 HTTP 状态码序列。

刻意保留的"缺陷"（都是检测的靶子，不是 bug）：
  - /login 无失败锁定、无验证码
  - /api/user/<id> 仅校验"是否登录"，不校验"是否本人" -> IDOR 越权
  - /admin、/admin/users 只有会话中的 role 判断
  - 无防目录扫描措施，任意不存在路径返回 404

日志：
  nginx 记录访问日志（combined + rt=）
  本服务只记录登录与鉴权类事件 -> /var/log/app/login.jsonl（一行一个 JSON）
"""

import json
import os
import time
import uuid
from datetime import datetime, timezone, timedelta

from flask import Flask, request, jsonify, make_response, abort
from waitress import serve

APP_NAME = "logdet-demo-site"
LOG_DIR = os.environ.get("LOG_DIR", "/var/log/app")
SESSION_TTL = int(os.environ.get("SESSION_TTL_SECONDS", "1800"))
TZ = timezone(timedelta(hours=8))

os.makedirs(LOG_DIR, exist_ok=True)
LOGIN_LOG = os.path.join(LOG_DIR, "login.jsonl")

app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False

# uid / 口令 / 角色 / 所属部门
USERS = {
    "admin": {"pw": "admin123", "role": "admin", "uid": 1, "dept": "ops"},
    "alice": {"pw": "alice123", "role": "user", "uid": 2, "dept": "sales"},
    "bob": {"pw": "bob123", "role": "user", "uid": 3, "dept": "sales"},
}

SESSIONS = {}  # token -> {"user":..., "expires": ts}


# ---------------------------------------------------------------- 工具函数
def now_iso():
    return datetime.now(TZ).isoformat(timespec="milliseconds")


def client_ip():
    xff = request.headers.get("X-Forwarded-For", "")
    return xff.split(",")[0].strip() if xff else (request.remote_addr or "-")


def emit(event, **kwargs):
    """写一行结构化日志，flush+fsync 保证 Filebeat 立刻可见。"""
    rec = {
        "ts": now_iso(),
        "ts_epoch": round(time.time(), 3),
        "event": event,
        "ip": client_ip(),
        "user": kwargs.pop("user", None),
        "status": kwargs.pop("status", 200),
        "ua": request.headers.get("User-Agent", "-"),
        "session_id": kwargs.pop("session_id", None),
        "path": request.path,
        "method": request.method,
        "detail": kwargs or None,
    }
    with open(LOGIN_LOG, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def current_session():
    token = request.cookies.get("sid")
    if not token:
        return None, None
    s = SESSIONS.get(token)
    if not s:
        return None, None
    if s["expires"] < time.time():
        SESSIONS.pop(token, None)
        return None, None
    return token, s["user"]


def require_login():
    token, user = current_session()
    if not user:
        abort(401)
    return token, user


# ---------------------------------------------------------------- 路由
@app.get("/")
def index():
    return (
        "<html><head><title>demo site</title></head><body>"
        "<h1>内部业务系统</h1>"
        "<ul><li><a href='/product/1'>商品</a></li>"
        "<li><a href='/login'>登录</a></li>"
        "<li><a href='/admin'>后台</a></li></ul>"
        "</body></html>"
    )


@app.get("/product/<int:pid>")
def product(pid):
    if pid > 50:
        abort(404)
    return jsonify({"id": pid, "name": f"商品{pid}", "price": 99.0 + pid})


@app.get("/search")
def search():
    q = request.args.get("q", "")
    return jsonify({"query": q, "hits": []})


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return (
            "<form method='post' action='/login'>"
            "<input name='username'><input name='password' type='password'>"
            "<button type='submit'>登录</button></form>"
        )

    user = (request.form.get("username") or "").strip().lower()
    pw = request.form.get("password") or ""
    rec = USERS.get(user)

    if rec is None or rec["pw"] != pw:
        emit("login_failed", user=user, status=401,
             detail={"reason": "bad_user" if rec is None else "bad_password",
                     "pwd_len": len(pw)})
        return jsonify({"ok": False, "msg": "用户名或口令错误"}), 401

    token = uuid.uuid4().hex
    SESSIONS[token] = {"user": user, "expires": time.time() + SESSION_TTL}
    emit("login_success", user=user, status=200, session_id=token,
         detail={"role": rec["role"], "dept": rec["dept"]})

    resp = make_response(jsonify({"ok": True, "user": user, "role": rec["role"]}))
    resp.set_cookie("sid", token, httponly=True, samesite="Lax")
    return resp


@app.get("/logout")
def logout():
    token, user = current_session()
    if token:
        SESSIONS.pop(token, None)
    emit("logout", user=user, status=200, session_id=token)
    resp = make_response(jsonify({"ok": True}))
    resp.delete_cookie("sid")
    return resp


@app.get("/admin")
def admin_home():
    token, user = require_login()
    if USERS[user]["role"] != "admin":
        emit("authz_denied", user=user, status=403, session_id=token,
             detail={"required": "admin", "role": USERS[user]["role"]})
        return jsonify({"ok": False, "msg": "forbidden"}), 403
    return jsonify({"ok": True, "page": "admin"})


@app.get("/admin/users")
def admin_users():
    token, user = require_login()
    if USERS[user]["role"] != "admin":
        emit("authz_denied", user=user, status=403, session_id=token,
             detail={"required": "admin"})
        return jsonify({"ok": False, "msg": "forbidden"}), 403
    return jsonify({"users": [{"uid": u["uid"], "name": n} for n, u in USERS.items()]})


@app.get("/api/user/<int:uid>")
def api_user(uid):
    """故意只校验登录态，不校验越权 —— 典型 IDOR 漏洞。"""
    token, user = require_login()
    me = USERS[user]
    if uid != me["uid"] and me["role"] != "admin":
        emit("idor_attempt", user=user, status=200, session_id=token,
             detail={"requested_uid": uid, "self_uid": me["uid"]})
        # 仍返回数据：真实越权往往拿得到数据，只是不该拿到
        name = next((n for n, u in USERS.items() if u["uid"] == uid), None)
        return jsonify({"uid": uid, "name": name, "leaked": True})
    name = next((n for n, u in USERS.items() if u["uid"] == uid), None)
    return jsonify({"uid": uid, "name": name, "leaked": False})


@app.errorhandler(401)
def unauthorized(e):
    return jsonify({"ok": False, "msg": "unauthorized"}), 401


@app.errorhandler(403)
def forbidden(e):
    return jsonify({"ok": False, "msg": "forbidden"}), 403


@app.errorhandler(404)
def not_found(e):
    return jsonify({"ok": False, "msg": "not found"}), 404


if __name__ == "__main__":
    app.logger.info("%s listening on :8000, log dir=%s", APP_NAME, LOG_DIR)
    # Waitress 3 默认会清除不可信代理头；nginx 在本机反代并把 X-Forwarded-For
    # 改写为演练公网源（realip + $proxy_add_x_forwarded_for）。显式信任本机代理，
    # 否则 login.jsonl 的 ip 永远是 127.0.0.1，登录类告警无法归到地图公网源。
    serve(app, host="0.0.0.0", port=8000, threads=8,
          trusted_proxy="127.0.0.1", trusted_proxy_count=1,
          trusted_proxy_headers={"x-forwarded-for"})
