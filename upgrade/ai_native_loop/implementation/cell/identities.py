#!/usr/bin/env python3
"""AI Native dev cell identities (S12 P5, DX-319; A2 §6.3).

Turns the one-time credentials written by `cell.sh activate` into working
test identities on the cell only:

  python3 -I identities.py setup      # login, change password, open each personal workspace
  python3 -I identities.py check      # GET /api/auth/context per identity (role, status only)

Secrets: the one-time file and the new random passwords live only in the
owner-only directory ~/.config/ai-native-cell (mode 600). Nothing secret is
printed; output shows usernames, roles and HTTP statuses. Only the cell's
loopback origin is contacted.
"""
import json
import os
import secrets
import stat
import sys
import urllib.error
import urllib.request

HOME = os.environ.get("AI_NATIVE_CELL_HOME", os.path.expanduser("~/.config/ai-native-cell"))
ENV = os.path.join(HOME, "cell.env")
ONE_TIME = os.path.join(HOME, "one-time-credentials.txt")
STORE = os.path.join(HOME, "identities.json")
USERS = ("cell-admin", "cell-researcher", "cell-outsider", "cell-revoked")


def env_value(key):
    with open(ENV, encoding="utf-8") as handle:
        for line in handle:
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip()
    raise SystemExit(f"cell: {key} missing in {ENV}")


PORT = env_value("PORTAL_HTTP_PORT")
ORIGIN = f"http://localhost:{PORT}"
BASE = f"http://127.0.0.1:{PORT}"


def owner_only(path):
    mode = stat.S_IMODE(os.stat(path).st_mode)
    if mode & 0o077:
        raise SystemExit(f"cell: {path} must be owner-only (mode {oct(mode)})")


def dev_email(username):
    # AUTH_MODE=dev derives the access identity from this header; the code
    # accepts only *@azdag.com (auth.service.ts verifyAccessIdentity). Each
    # cell identity keeps its own dev access subject so bindings never collide.
    return f"{username}@azdag.com"


class Client:
    """Minimal cookie handling: the session cookies are `__Host-` + Secure,
    which http.cookiejar never returns over plain http, while browsers treat
    http://localhost as a secure context. Cookies are kept in memory only."""

    def __init__(self, username):
        self.username = username
        self.cookies = {}
        self.opener = urllib.request.build_opener()

    def csrf(self):
        return self.cookies.get("__Host-portal_csrf")

    def _store(self, headers):
        for header in headers.get_all("Set-Cookie") or []:
            name, _, rest = header.partition("=")
            value = rest.split(";", 1)[0]
            if value:
                self.cookies[name.strip()] = value
            else:
                self.cookies.pop(name.strip(), None)

    def call(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(BASE + path, data=data, method=method)
        request.add_header("Origin", ORIGIN)
        request.add_header("Content-Type", "application/json")
        request.add_header("x-dev-access-email", dev_email(self.username))
        if self.cookies:
            request.add_header("Cookie", "; ".join(f"{k}={v}" for k, v in self.cookies.items()))
        token = self.csrf()
        if token and method != "GET":
            request.add_header("x-portal-csrf", token)
        try:
            with self.opener.open(request, timeout=15) as response:
                self._store(response.headers)
                return response.status, json.loads(response.read() or b"null")
        except urllib.error.HTTPError as error:
            self._store(error.headers)
            payload = error.read()
            try:
                return error.code, json.loads(payload or b"null")
            except ValueError:
                return error.code, None


def read_one_time():
    owner_only(ONE_TIME)
    found = {}
    with open(ONE_TIME, encoding="utf-8") as handle:
        for line in handle:
            parts = line.split()
            if len(parts) == 3 and parts[0] == "ONE_TIME" and parts[1] in USERS:
                found[parts[1]] = parts[2]
    return found


def load_store():
    if not os.path.exists(STORE):
        return {}
    owner_only(STORE)
    with open(STORE, encoding="utf-8") as handle:
        return json.load(handle)


def save_store(store):
    fd = os.open(STORE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(store, handle, indent=2)


def login(username, credential):
    client = Client(username)
    status, body = client.call("POST", "/api/auth/login", {"username": username, "credential": credential})
    if status not in (200, 201):
        code = ((body or {}).get("error") or {}).get("code") if isinstance(body, dict) else None
        status = f"{status} {code or (body or {}).get('code') if isinstance(body, dict) else ''}".strip()
    return client, status


def setup():
    store = load_store()
    one_time = read_one_time()
    for username in USERS:
        if username in store:
            client, status = login(username, store[username])
            print(f"{username}: login {status} (existing)")
            continue
        if username not in one_time:
            print(f"{username}: no one-time credential; run cell.sh activate")
            continue
        client, status = login(username, one_time[username])
        if status not in (200, 201):
            print(f"{username}: one-time login {status}")
            continue
        new_password = secrets.token_urlsafe(24)
        status, _ = client.call("POST", "/api/auth/change-password",
                                {"current_password": one_time[username], "new_password": new_password})
        print(f"{username}: change-password {status}")
        if status in (200, 201, 204):
            store[username] = new_password
            save_store(store)
            client, status = login(username, new_password)
            # The first authenticated request provisions the personal workspace.
            ctx_status, ctx = client.call("GET", "/api/auth/context")
            print(f"{username}: relogin {status}, context {ctx_status}")


def check():
    store = load_store()
    for username in USERS:
        if username not in store:
            print(f"{username}: not set up")
            continue
        client, status = login(username, store[username])
        ctx_status, _ = client.call("GET", "/api/auth/context")
        # A façade route goes through SessionGuard, which provisions the
        # personal workspace on the first authenticated request.
        sessions_status, _ = client.call("GET", "/api/v1/quantbt/ai-native/sessions")
        print(f"{username}: login {status}, context {ctx_status}, ai-native sessions {sessions_status}")


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "setup":
        setup()
    elif command == "check":
        check()
    else:
        print(__doc__)
        sys.exit(2)
